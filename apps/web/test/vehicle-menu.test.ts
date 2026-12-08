import { vehicleMenuItems } from '../src/components/vehicles/menu/vehicleMenuItems';
import { MENU_ICONS } from '../src/components/ui/menu-icons';
import type { Strings } from '../src/lib/i18n';
import type { Vehicle } from '../src/lib/types';

const t = {
  menu: { edit: 'تعديل', lastHour: 'آخر ساعة', today: 'اليوم', yesterday: 'أمس', commands: 'إرسال الأوامر', follow: 'المتابعة', share: 'مشاركة', sharings: 'Sharings', activateGps: 'تفعيل', alerts: 'تنبيهات' },
} as unknown as Strings;

const vehicle: Vehicle = {
  id: 'v1', name: 'ALBASET 1002', plate: '2256 أ ب ج', type: null, speedLimitKmh: 120,
  lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(),
  status: 'stopped', batteryPct: 80, address: null,
  online: true, engineStatus: 'off', isExpired: false, deviceEnabled: true,
};

describe('vehicleMenuItems', () => {
  test('keeps the platform order: the three history shortcuts, then the commands', () => {
    const keys = vehicleMenuItems(vehicle, t, { onEdit: () => {}, onFollow: () => {} }).map((i) => i.key);
    expect(keys).toEqual(['hour', 'today', 'yesterday', 'commands', 'edit', 'follow', 'share', 'sharings', 'activate']);
  });

  test('every entry carries a glyph from the shared map', () => {
    for (const item of vehicleMenuItems(vehicle, t, { onEdit: () => {}, onFollow: () => {} })) {
      expect(item.icon).toBeDefined();
      expect(MENU_ICONS[item.icon!]).toBeDefined();
    }
  });

  test('the alerts entry comes last, and only when the screen can open them', () => {
    const keys = vehicleMenuItems(vehicle, t, { onEdit: () => {}, onFollow: () => {}, onAlerts: () => {} }).map((i) => i.key);
    expect(keys).toEqual(['hour', 'today', 'yesterday', 'commands', 'edit', 'follow', 'share', 'sharings', 'activate', 'alerts']);
  });

  test('a screen without edit or follow simply drops those entries', () => {
    expect(vehicleMenuItems(vehicle, t).map((i) => i.key)).toEqual(['hour', 'today', 'yesterday', 'commands', 'share', 'sharings', 'activate']);
  });
});
