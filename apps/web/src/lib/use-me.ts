'use client';
import { api } from './api';
import { useResource } from './live-store';

export interface Me { id: string; email: string; role: 'admin' | 'viewer' }

const fetchMe = () => api<Me>('/auth/me');

/**
 * The signed-in account, for the sidebar footer and the screens that ask who is looking. Read once
 * per page: the sidebar, the account tab and the sharing screen all want the same answer.
 */
export function useMe(): Me | null {
  const { data } = useResource<Me>('me', fetchMe);
  return data ?? null;
}
