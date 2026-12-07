import { Suspense } from 'react';
import { VehiclesPage } from '@/components/vehicles/VehiclesPage';

export default function Page() {
  return <Suspense><VehiclesPage /></Suspense>;
}
