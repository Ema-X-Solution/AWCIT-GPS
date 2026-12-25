'use client';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { Alert, Vehicle } from './types';
import { DeviceSeenUpdate } from './device-updates';

export type RealtimeMessage =
  | { type: 'vehicle'; vehicle: Vehicle }
  | { type: 'alert'; alert: Alert }
  /** Devices that just reported. Sent to admins only, at most once a second. */
  | { type: 'device'; devices: DeviceSeenUpdate[] }
  /** A device answered a command, and the answer was matched to it. Admins only. */
  | { type: 'command.reply'; commandId: string; device: { id: string; name: string }; reply: { text: string; at: string } };

export function wsBase(): string {
  return process.env.NEXT_PUBLIC_WS_URL ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

/** How long a ticket is reused. The api hands out one-minute tickets, so this leaves a margin. */
const TICKET_TTL_MS = 45_000;
/** How long to wait before trying again when the api would not hand out a ticket. */
const RETRY_NO_TICKET_MS = 5_000;
/**
 * How long to wait after the socket drops. The server closes it when its one-minute ticket expires,
 * so this is the normal path once a minute, not an error path - and every millisecond here is a
 * millisecond the screen is not receiving live updates. The first retry is immediate; the delays
 * only grow while connections keep failing, and the first success resets them.
 */
const RETRY_BACKOFF_MS = [0, 250, 500, 1_000, 2_000, 4_000];

type Handler = (m: RealtimeMessage) => void;
type OpenHandler = (gapMs: number) => void;

interface RealtimeState {
  ticket: { value: string; expiresAt: number } | null;
  ticketInFlight: Promise<string | null> | null;
  handlers: Set<Handler>;
  openHandlers: Set<OpenHandler>;
  socket?: WebSocket;
  retry?: ReturnType<typeof setTimeout>;
  connecting: boolean;
  /** How many connections in a row have failed, which picks the next retry delay. */
  failures: number;
  /** When the last connection dropped, so a screen can tell a real gap from a rotation. */
  closedAt?: number;
}

/**
 * The tab's socket, kept on the page's global object.
 *
 * The dashboard ships as several chunks and a module can be included in more than one of them, which
 * would give this file two copies, two sockets and two tickets per tab. One state object on
 * `globalThis` means every copy shares the one connection.
 */
const STATE_KEY = '__awcit_realtime__';
const scope = globalThis as typeof globalThis & { [STATE_KEY]?: RealtimeState };
const state: RealtimeState = (scope[STATE_KEY] ??= {
  ticket: null,
  ticketInFlight: null,
  handlers: new Set<Handler>(),
  openHandlers: new Set<OpenHandler>(),
  connecting: false,
  failures: 0,
});

/**
 * A one-minute ticket for the socket. The session token stays in the Authorization header: a token in
 * a URL ends up in the proxy's access log.
 *
 * The ticket is asked for once and kept until it is nearly expired, and two screens opening at the
 * same moment share the one request instead of racing each other.
 */
async function wsTicket(): Promise<string | null> {
  if (state.ticket && state.ticket.expiresAt > Date.now()) return state.ticket.value;
  if (state.ticketInFlight) return state.ticketInFlight;
  state.ticketInFlight = (async () => {
    try {
      const r = await api<{ ticket: string }>('/auth/ws-ticket');
      if (!r.ticket) return null;
      state.ticket = { value: r.ticket, expiresAt: Date.now() + TICKET_TTL_MS };
      return r.ticket;
    } catch {
      return null;
    } finally {
      state.ticketInFlight = null;
    }
  })();
  return state.ticketInFlight;
}

/** Drops the kept ticket, so the next connection asks for a fresh one. */
export function clearTicket(): void {
  state.ticket = null;
}

/**
 * One socket for the whole tab. Every screen that wants live data subscribes here; the ticket is
 * asked for once, the connection is made once, and a reconnect after a drop is one reconnect rather
 * than one per screen.
 *
 * A reconnect is quiet by design: the server closes the socket when its one-minute ticket expires
 * (realtime.gateway.ts), so this runs once a minute for the life of the tab. It never logs and never
 * tears the page down; the subscribers keep their data and the next push carries on from there.
 */
function ensureSocket(): void {
  if (typeof window === 'undefined') return;
  if (state.connecting) return;
  if (state.socket && (state.socket.readyState === WebSocket.OPEN || state.socket.readyState === WebSocket.CONNECTING)) return;
  state.connecting = true;
  clearTimeout(state.retry);

  const connect = async () => {
    const fresh = await wsTicket();
    if (!fresh) {
      state.connecting = false;
      state.retry = setTimeout(() => ensureSocket(), RETRY_NO_TICKET_MS);
      return;
    }
    const socket = new WebSocket(`${wsBase()}/ws?token=${encodeURIComponent(fresh)}`);
    state.socket = socket;
    socket.onopen = () => {
      state.connecting = false;
      state.failures = 0;
      // Every subscriber refetches what it shows: the socket only carries deltas, so anything that
      // changed while it was down has to be read back once, immediately. The gap tells them how long
      // the connection was down, so a screen can skip the read when the socket never really left.
      const gapMs = state.closedAt ? Date.now() - state.closedAt : 0;
      state.closedAt = undefined;
      for (const handler of state.openHandlers) handler(gapMs);
    };
    socket.onmessage = (e) => {
      let message: RealtimeMessage;
      try {
        message = JSON.parse(e.data) as RealtimeMessage;
      } catch {
        return;
      }
      for (const handler of state.handlers) handler(message);
    };
    // The ticket is spent: the next connection needs a new one.
    socket.onclose = (event) => {
      if (state.socket === socket) state.socket = undefined;
      // The server closes the socket with 4401 'expired' when its one-minute ticket runs out, and the
      // browser reconnects on the next line. That is not a gap: nothing was missed while it happened,
      // and counting it would make every screen read the fleet once a minute again.
      state.closedAt = event.code === 4401 ? undefined : Date.now();
      state.connecting = false;
      clearTicket();
      if (state.handlers.size === 0) return;
      const wait = RETRY_BACKOFF_MS[Math.min(state.failures, RETRY_BACKOFF_MS.length - 1)];
      state.failures += 1;
      state.retry = setTimeout(() => ensureSocket(), wait);
    };
    socket.onerror = () => { socket.close(); };
  };

  void connect();
}

/**
 * Subscribes to the tab's live socket without a component around it: the data stores use this so one
 * screen's list is patched by one subscription, not one per mounted component.
 */
export function onRealtime(handler: Handler, onOpen?: OpenHandler): () => void {
  state.handlers.add(handler);
  if (onOpen) state.openHandlers.add(onOpen);
  ensureSocket();
  return () => {
    state.handlers.delete(handler);
    if (onOpen) state.openHandlers.delete(onOpen);
  };
}

/**
 * Keeps a WebSocket open (reconnects on loss) and calls onMessage for each push.
 *
 * `onOpen` runs after every successful connection, including a reconnect. A screen that patches pushed
 * updates into a list has to refetch when the socket comes back: whatever arrived while it was down was
 * never delivered, and the pushes only ever carry deltas.
 *
 * Several components may call this; they all share the one socket.
 */
export function useRealtime(onMessage: (m: RealtimeMessage) => void, onOpen?: (gapMs: number) => void): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => onRealtime(
    (m) => handler.current(m),
    (gapMs) => open.current?.(gapMs),
  ), []);
}
