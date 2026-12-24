import { Suspense } from 'react';
import { LiveMap } from '@/components/map/LiveMap';

/** «تفعيل جهاز GPS» is a route of its own: the map stays, and its list column turns into the panel. */
export default function ActivationPage() {
  return <Suspense><LiveMap variant="activation" /></Suspense>;
}
