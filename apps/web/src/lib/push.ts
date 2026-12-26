'use client';

import { api } from './api';

/**
 * Browser notifications, from the page's side.
 *
 * The deployment decides whether this exists at all: the first call asks the api whether a push can
 * be signed, and an unconfigured api answers `enabled: false`, after which nothing here runs - no
 * permission prompt, no worker registered, no button. That is what keeps an installation without
 * keys behaving exactly as it did before this feature existed.
 *
 * The subscription itself is the browser's: it holds a private key it never hands out, and the
 * endpoint plus the two public halves are what the api is given. The api can send to it, and only
 * the browser can read what arrives.
 */

/** Where this browser stands. `off-server` is a deployment that has not configured the feature. */
export type PushState = 'unsupported' | 'off-server' | 'off' | 'on' | 'denied';

const WORKER_URL = '/sw.js';

/** What the api says about the feature, and the one value the browser needs to subscribe. */
export async function pushConfig(): Promise<{ enabled: boolean; publicKey: string | null }> {
  return api<{ enabled: boolean; publicKey: string | null }>('/push/config');
}

/** Whether this browser can do it at all: Chrome and Firefox can, an old one cannot. */
export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** The VAPID key, in the bytes `subscribe` wants rather than the base64url it is written in. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const toBase64Url = (buffer: ArrayBuffer | null): string => {
  if (!buffer) return '';
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** The worker, registered once. A registration that already exists is reused. */
async function worker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration(WORKER_URL);
  return existing ?? navigator.serviceWorker.register(WORKER_URL, { scope: '/' });
}

/** What this browser has now, without asking for anything. */
export async function currentPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const config = await pushConfig().catch(() => ({ enabled: false, publicKey: null }));
  if (!config.enabled || !config.publicKey) return 'off-server';
  if (Notification.permission === 'denied') return 'denied';
  const subscription = await (await worker()).pushManager.getSubscription().catch(() => null);
  return subscription && Notification.permission === 'granted' ? 'on' : 'off';
}

/**
 * Asks for permission, subscribes, and tells the api.
 *
 * The permission prompt is the browser's and cannot be shown twice after a refusal: a `denied`
 * answer is reported as such and the button stops offering.
 */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const config = await pushConfig();
  if (!config.enabled || !config.publicKey) return 'off-server';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const registration = await worker();
  await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.publicKey) }));
  await api('/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      keys: {
        p256dh: toBase64Url(subscription.getKey('p256dh')),
        auth: toBase64Url(subscription.getKey('auth')),
      },
      platform: 'web',
    }),
  });
  return 'on';
}

/**
 * Switches this browser off, here and on the server.
 *
 * The row is found by its endpoint - the browser's own address, which is what the api filed it
 * under - and switched off rather than deleted, so a person who asks why their laptop stopped gets
 * an answer instead of a missing row.
 */
export async function disablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const registration = await worker();
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    const mine = await api<{ rows: Array<{ id: string; endpoint: string; enabled: boolean }> }>('/push/subscriptions').catch(
      () => ({ rows: [] as Array<{ id: string; endpoint: string; enabled: boolean }> }),
    );
    const row = mine.rows.find((r) => r.endpoint === subscription.endpoint && r.enabled);
    if (row) await api(`/push/subscriptions/${row.id}`, { method: 'DELETE' }).catch(() => undefined);
    await subscription.unsubscribe();
  }
  return 'off';
}
