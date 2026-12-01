import { Suspense } from 'react';
import { TripsPage } from '@/components/trips/TripsPage';

export default function Page() {
  return <Suspense><TripsPage /></Suspense>;
}
