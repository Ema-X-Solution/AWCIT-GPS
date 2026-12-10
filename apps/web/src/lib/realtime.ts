'use client';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { Alert, Vehicle } from './types';

export type RealtimeMessage = { type: 'vehicle'; vehicle: Vehicle } | { type: 'alert'; alert: Alert };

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

/** Keeps a WebSocket open (reconnects on loss) and calls onMessage for each push. */
export function useRealtime(onMessage: (m: RealtimeMessage) => void): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;

    const connect = async () => {
      const ticket = await wsTicket();
      if (closed) return;
      if (!ticket) { timer = setTimeout(connect, 5000); return; }
      socket = new WebSocket(`${wsBase()}/ws?token=${encodeURIComponent(ticket)}`);
      socket.onmessage = (e) => handler.current(JSON.parse(e.data));
      // The server closes the socket when the ticket expires, so a reconnect is the normal path.
      socket.onclose = () => { if (!closed) timer = setTimeout(connect, 3000); };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); socket?.close(); };
  }, []);
}
