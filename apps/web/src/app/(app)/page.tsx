import { Suspense } from 'react';
import { LiveMap } from '@/components/map/LiveMap';

export default function HomePage() {
  return <Suspense><LiveMap /></Suspense>;
}
