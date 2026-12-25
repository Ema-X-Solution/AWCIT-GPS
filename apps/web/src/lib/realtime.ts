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

function wsBase(): string {
  return process.env.NEXT_PUBLIC_WS_URL ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

/** How long a ticket is reused. The api hands out one-minute tickets, so this leaves a margin. */
const TICKET_TTL_MS = 45_000;

let ticket: { value: string; expiresAt: number } | null = null;
let ticketInFlight: Promise<string | null> | null = null;

/**
 * A one-minute ticket for the socket. The session token stays in the Authorization header: a token in
 * a URL ends up in the proxy's access log.
 *
 * The ticket is asked for once and kept until it is nearly expired, and two screens opening at the
 * same moment share the one request instead of racing each other.
 */
async function wsTicket(): Promise<string | null> {
  const now = Date.now();
  if (ticket && ticket.expiresAt > now) return ticket.value;
  if (ticketInFlight) return ticketInFlight;
  ticketInFlight = (async () => {
    try {
      const r = await api<{ ticket: string }>('/auth/ws-ticket');
      if (!r.ticket) return null;
      ticket = { value: r.ticket, expiresAt: Date.now() + TICKET_TTL_MS };
      return r.ticket;
    } catch {
      return null;
    } finally {
      ticketInFlight = null;
    }
  })();
  return ticketInFlight;
}

/** Drops the kept ticket, so the next connection asks for a fresh one. */
export function clearTicket(): void {
  ticket = null;
}

type Handler = (m: RealtimeMessage) => void;
type OpenHandler = () => void;

const handlers = new Set<Handler>();
const openHandlers = new Set<OpenHandler>();
let socket: WebSocket | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let connecting = false;

/**
 * One socket for the whole tab. Every screen that wants live data subscribes here; the ticket is
 * asked for once, the connection is made once, and a reconnect after a drop is one reconnect rather
 * than one per screen.
 */
function ensureSocket(): void {
  if (typeof window === 'undefined') return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  if (connecting) return;
  connecting = true;
  clearTimeout(retry);

  const connect = async () => {
    const fresh = await wsTicket();
    if (!fresh) {
      connecting = false;
      retry = setTimeout(() => { void connect(); }, 5000);
      return;
    }
    socket = new WebSocket(`${wsBase()}/ws?token=${encodeURIComponent(fresh)}`);
    socket.onopen = () => {
      connecting = false;
      for (const handler of openHandlers) handler();
    };
    socket.onmessage = (e) => {
      let message: RealtimeMessage;
      try {
        message = JSON.parse(e.data) as RealtimeMessage;
      } catch {
        return;
      }
      for (const handler of handlers) handler(message);
    };
    // The server closes the socket when the ticket expires, so a reconnect is the normal path. The
    // ticket is dropped first so the retry does not present one the server has already used up.
    socket.onclose = () => {
      socket = undefined;
      connecting = false;
      clearTicket();
      if (handlers.size === 0) return;
      retry = setTimeout(() => ensureSocket(), 3000);
    };
    socket.onerror = () => { socket?.close(); };
  };

  void connect();
}

/**
 * Subscribes to the tab's live socket without a component around it: the data stores use this so one
 * screen's list is patched by one subscription, not one per mounted component.
 */
export function onRealtime(handler: Handler, onOpen?: OpenHandler): () => void {
  handlers.add(handler);
  if (onOpen) openHandlers.add(onOpen);
  ensureSocket();
  return () => {
    handlers.delete(handler);
    if (onOpen) openHandlers.delete(onOpen);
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
export function useRealtime(onMessage: (m: RealtimeMessage) => void, onOpen?: () => void): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => onRealtime(
    (m) => handler.current(m),
    () => open.current?.(),
  ), []);
}
