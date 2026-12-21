'use client';
import { ObjectWidgets } from '@/components/vehicles/ObjectWidgets';
import type { Vehicle } from '@/lib/types';

const v = {
  id: 'harness-1', name: 'AWCIT_1', status: 'offline', online: true, speedKmh: 0, ignition: false,
  battery: 87, speedLimitKmh: 100, lat: 31.2, lon: 29.9, lastPositionAt: new Date().toISOString(),
  odometerKm: 558, engineHours: 102.6, plate: 'ABC-123', groupId: null, trailColor: null,
} as unknown as Vehicle;

export default function Harness() {
  return (
    <div className="relative min-h-dvh w-full" style={{ background: 'repeating-linear-gradient(45deg,#c9d6c2 0 12px,#c2cfbb 12px 24px)' }}>
      <ObjectWidgets vehicle={v} pinned={false} panelOpen={false} onTogglePin={() => {}} onCollapse={() => {}} onLocate={() => {}} />
    </div>
  );
}
