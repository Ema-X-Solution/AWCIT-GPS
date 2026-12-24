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

/**
 * A one-minute ticket for the socket. The session token stays in the Authorization header: a token in
 * a URL ends up in the proxy's access log.
 */
async function wsTicket(): Promise<string | null> {
  try {
    const r = await api<{ ticket: string }>('/auth/ws-ticket');
    return r.ticket ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps a WebSocket open (reconnects on loss) and calls onMessage for each push.
 *
 * `onOpen` runs after every successful connection, including a reconnect. A screen that patches pushed
 * updates into a list has to refetch when the socket comes back: whatever arrived while it was down was
 * never delivered, and the pushes only ever carry deltas.
 */
export function useRealtime(onMessage: (m: RealtimeMessage) => void, onOpen?: () => void): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;

    const connect = async () => {
      const ticket = await wsTicket();
      if (closed) return;
      if (!ticket) { timer = setTimeout(connect, 5000); return; }
      socket = new WebSocket(`${wsBase()}/ws?token=${encodeURIComponent(ticket)}`);
      socket.onopen = () => open.current?.();
      socket.onmessage = (e) => handler.current(JSON.parse(e.data));
      // The server closes the socket when the ticket expires, so a reconnect is the normal path.
      socket.onclose = () => { if (!closed) timer = setTimeout(connect, 3000); };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); socket?.close(); };
  }, []);
}
