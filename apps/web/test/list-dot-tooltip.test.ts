import fs from 'node:fs';
import path from 'node:path';
import { ar } from '../src/lib/i18n/locales/ar';
import { en } from '../src/lib/i18n/locales/en';

/**
 * The coloured dot in the vehicles list carries a hover tooltip that names what the colour means,
 * in the same words the status badge and the vehicle card use. It used to carry the connection word
 * (online / ACK / offline), which says nothing about amber.
 */
const row = () => fs.readFileSync(path.join(__dirname, '../src/components/vehicles/list/VehicleRow.tsx'), 'utf8');

describe('vehicles list dot tooltip', () => {
  test('shows the status label, not the connection word', () => {
    const source = row();
    expect(source).toContain('{statusLabel}');
    expect(source).toContain('const statusLabel = t.status[v.status];');
    expect(source).not.toContain("light.key === 'ack' ? 'ACK'");
  });

  test('the bubble follows the theme and keeps a gap from the panel edge', () => {
    const source = row();
    expect(source).toContain('bg-shell');
    expect(source).toContain('text-ink');
    expect(source).not.toContain('bg-[#0a1530]');
    expect(source).toContain('-translate-x-[calc(50%-12px)]');
    expect(source).toContain('rtl:translate-x-[calc(50%+12px)]');
  });

  test('the words come from the app dictionary, so the tooltip reads like the badge', () => {
    expect(en.status.idle).toBe('Idle (engine on)');
    expect(en.status.stopped).toBe('Stopped (engine off)');
    expect(en.status.moving).toBe('Moving');
    expect(en.status.offline).toBe('Offline');
    expect(ar.status.idle).toBe('متوقفة والمحرك يعمل');
    expect(ar.status.stopped).toBe('متوقفة والمحرك متوقف');
    expect(ar.status.moving).toBe('متحركة');
    expect(ar.status.offline).toBe('غير متصلة');
  });
});
