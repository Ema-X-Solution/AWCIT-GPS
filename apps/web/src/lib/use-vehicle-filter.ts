'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { VehicleFilter, parseFilter, toQuery } from '@/components/vehicles/filter/vehicleFilter';

/**
 * The filter of the vehicles screen, read from the URL and written back to it, so a refresh
 * or a shared link opens the same view and the map and the list always agree.
 */
export function useVehicleFilter() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const filter = useMemo(() => parseFilter(params), [params]);
  const setFilter = useCallback((next: VehicleFilter) => {
    router.replace(`${pathname}${toQuery(next)}`, { scroll: false });
  }, [pathname, router]);
  return { filter, setFilter };
}
