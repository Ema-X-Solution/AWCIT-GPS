import { Suspense } from 'react';
import { HistoryPage } from '@/components/history/HistoryPage';

export default function Page() {
  return <Suspense><HistoryPage /></Suspense>;
}
