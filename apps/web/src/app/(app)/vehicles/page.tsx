import { Suspense } from 'react';
import { VehiclesTablePage } from '@/components/vehicles/table/VehiclesTablePage';

/**
 * The vehicles screen is the table. It used to be a second, simpler list page (the one the map
 * panel's filter opened), and `/vehicles/table` was a third screen holding the platform's full
 * table. One fleet, one table: the table is now this route, and the simple list is gone.
 */
export default function Page() {
  return <Suspense><VehiclesTablePage /></Suspense>;
}
