import { Suspense } from 'react';
import { VehiclesTablePage } from '@/components/vehicles/table/VehiclesTablePage';

export default function Page() {
  return <Suspense><VehiclesTablePage /></Suspense>;
}
