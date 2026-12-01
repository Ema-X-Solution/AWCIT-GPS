'use client';
import { useEffect, useRef } from 'react';
import { getToken } from './auth';
import { Alert, Vehicle } from './types';

export type RealtimeMessage = { type: 'vehicle'; vehicle: Vehicle } | { type: 'alert'; alert: Alert };

function wsUrl(): string {
  const base = process.env.NEXT_PUBLIC_WS_URL ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  return `${base}/ws?token=${encodeURIComponent(getToken() ?? '')}`;
}

/** Keeps a WebSocket open (reconnects on loss) and calls onMessage for each push. */
export function useRealtime(onMessage: (m: RealtimeMessage) => void): void {
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;

    const connect = () => {
      socket = new WebSocket(wsUrl());
      socket.onmessage = (e) => handler.current(JSON.parse(e.data));
      socket.onclose = () => { if (!closed) timer = setTimeout(connect, 3000); };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); socket?.close(); };
  }, []);
}
