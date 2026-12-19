import fs from 'node:fs';
import path from 'node:path';
import { link } from '../src/components/vehicles/list/VehicleRow';
import { STATUS_COLOR } from '../src/components/ui/StatusBadge';

/**
 * One colour vocabulary for a vehicle, everywhere: the map arrow, the status badge and now the list
 * light all take STATUS_COLOR[status]. The list used to paint its own three colours from online and
 * speed, so a vehicle standing with the engine on was red in the list and amber on the map.
 */
const mapView = () => fs.readFileSync(path.join(__dirname, '../src/components/map/MapView.tsx'), 'utf8');

describe('vehicles list light', () => {
  test('paints the same four status colours as the map arrow and the badge', () => {
    expect(link('moving', true, 42).color).toBe(STATUS_COLOR.moving);
    expect(link('idle', true, 0).color).toBe(STATUS_COLOR.idle);
    expect(link('stopped', true, 0).color).toBe(STATUS_COLOR.stopped);
    expect(link('offline', false, 0).color).toBe(STATUS_COLOR.offline);
  });

  test('keeps the row label words the list shows today', () => {
    expect(link('idle', true, 0).key).toBe('ack');
    expect(link('stopped', true, 0).key).toBe('ack');
    expect(link('moving', true, 42).key).toBe('online');
    expect(link('offline', false, 0).key).toBe('offline');
  });

  test('the cluster hover card keeps the four-state colour it has on main', () => {
    expect(mapView()).toContain('STATUS_COLOR[v.status]');
  });
});
