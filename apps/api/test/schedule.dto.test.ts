import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateScheduleDto } from '../src/commands/commands.dto';

/**
 * What POST /commands/schedules accepts, checked without a database.
 *
 * The five rules each ask for a different time block, and the screen sends exactly one of them. A shape
 * that the screen sends and the server refuses is a 400 the operator cannot act on, so every shape the
 * dialog can produce is asserted here, and every shape it must never produce is refused.
 */
const DEVICE = '11111111-1111-4111-8111-111111111111';
const base = { deviceIds: [DEVICE], kind: 'custom', text: 'getinfo' };
const errorsOf = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(CreateScheduleDto, body);
  return (await validate(dto, { whitelist: true })).map((e) => e.property);
};

describe('the payload each rule sends', () => {
  it('accepts the five shapes the dialog builds', async () => {
    expect(await errorsOf({ ...base, recurrence: 'exact', runAt: new Date(Date.now() + 60_000).toISOString() })).toEqual([]);
    expect(await errorsOf({ ...base, recurrence: 'hourly', minute: 15, timezone: 'Africa/Cairo' })).toEqual([]);
    expect(await errorsOf({ ...base, recurrence: 'daily', time: '08:00', timezone: 'Africa/Cairo' })).toEqual([]);
    expect(await errorsOf({ ...base, recurrence: 'weekly', days: [{ day: 0, time: '08:00' }, { day: 2, time: '17:45' }], timezone: 'Africa/Cairo' })).toEqual([]);
    expect(await errorsOf({ ...base, recurrence: 'monthly', day: 31, time: '09:00', timezone: 'Africa/Cairo' })).toEqual([]);
  });

  it('refuses a rule without its own time block', async () => {
    // «الوقت بالضبط» without an instant, «باستمرار» without a minute, «يوميًا» without a time.
    expect(await errorsOf({ ...base, recurrence: 'exact' })).toContain('runAt');
    expect(await errorsOf({ ...base, recurrence: 'hourly' })).toContain('minute');
    expect(await errorsOf({ ...base, recurrence: 'daily' })).toContain('time');
    expect(await errorsOf({ ...base, recurrence: 'weekly' })).toContain('days');
    expect(await errorsOf({ ...base, recurrence: 'monthly', time: '09:00' })).toContain('day');
  });

  it('refuses a time or a minute that is not one', async () => {
    expect(await errorsOf({ ...base, recurrence: 'hourly', minute: 0 })).toContain('minute');
    expect(await errorsOf({ ...base, recurrence: 'hourly', minute: 60 })).toContain('minute');
    expect(await errorsOf({ ...base, recurrence: 'daily', time: '24:00' })).toContain('time');
    expect(await errorsOf({ ...base, recurrence: 'monthly', day: 32, time: '09:00' })).toContain('day');
  });

  it('still refuses an unknown rule', async () => {
    expect(await errorsOf({ ...base, recurrence: 'once' })).toContain('recurrence');
  });
});
