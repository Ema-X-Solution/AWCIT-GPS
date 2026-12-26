import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PICKUP_REQUIRED, SaveTaskDto } from '../src/tasks/tasks.dto';
import { cleanOptional, parseTaskCsv, tasksOrderBy, tasksWhere } from '../src/tasks/tasks.logic';

/**
 * The tasks screen's rules, without a database.
 *
 * The screen is meant to be indistinguishable from the platform AWCIT compares with, so the two
 * things that decide what it accepts and what it draws - the form's validation and the file it
 * imports - are pinned here: the pickup address is the one field refused, and it is refused in
 * Arabic rather than with the platform's raw translation key.
 */
describe('tasks: the form', () => {
  const check = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(SaveTaskDto, body);
    return validate(dto, { whitelist: true });
  };

  it('requires the pickup address, in Arabic', async () => {
    const errors = await check({ title: 'مهمة', pickupAddress: '' });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('pickupAddress');
    expect(Object.values(errors[0].constraints ?? {})).toContain(PICKUP_REQUIRED);
  });

  it('takes a task with only a pickup address: every other field is optional', async () => {
    expect(await check({ pickupAddress: 'الرياض' })).toHaveLength(0);
  });

  it('refuses a status or a priority the screen does not draw', async () => {
    expect(await check({ pickupAddress: 'الرياض', status: 'closed' })).toHaveLength(1);
    expect(await check({ pickupAddress: 'الرياض', priority: 'urgent' })).toHaveLength(1);
  });
});

describe('tasks: the row', () => {
  it('stores a cleared box as nothing, never as an empty string', () => {
    expect(cleanOptional('   ')).toBeNull();
    expect(cleanOptional('  الرياض ')).toBe('الرياض');
  });

  it('searches the title, the invoice and both addresses', () => {
    const where = tasksWhere({ q: 'فاتورة' }) as { AND: { OR: unknown[] }[] };
    expect(where.AND[0].OR).toHaveLength(4);
  });

  it('filters by car and by status', () => {
    const where = tasksWhere({ vehicleIds: ['a'], statuses: ['new', 'done'] }) as { AND: unknown[] };
    expect(where.AND).toHaveLength(2);
  });

  it('orders the newest first unless the table asked otherwise', () => {
    expect(tasksOrderBy()).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(tasksOrderBy('title', 'asc')[0]).toEqual({ title: 'asc' });
  });
});

describe('tasks: the import', () => {
  it('reads the header the platform exports', () => {
    const file = [
      'العنوان,جهاز,الحالة,أفضلية,رقم الفاتورة,عنوان الاستلام,وقت الاستلام,عنوان التسليم,موعد التسليم,تعليق',
      'مهمة,ALBASET 1002,المهمة قيد التقدم,أولوية عالية,INV-1,"الرياض، السعودية",2026-12-22 09:30,,,ملاحظة',
    ].join('\r\n');
    const { rows, errors } = parseTaskCsv(file, true);
    expect(errors).toHaveLength(0);
    expect(rows[0]).toMatchObject({
      title: 'مهمة', vehicleName: 'ALBASET 1002', status: 'in_progress', priority: 'high',
      invoiceNo: 'INV-1', pickupAddress: 'الرياض، السعودية', comment: 'ملاحظة',
    });
    // The CSV carries a wall clock with no zone: it is the platform's clock, so 09:30 Riyadh.
    expect(rows[0].pickupAt?.toISOString()).toBe(new Date('2026-12-22T09:30:00+03:00').toISOString());
  });

  it('keeps commas and doubled quotes inside a quoted cell', () => {
    const { rows } = parseTaskCsv('"عنوان, بفاصلة",,,,,الرياض,,,,', false);
    expect(rows[0].title).toBe('عنوان, بفاصلة');
    expect(rows[0].pickupAddress).toBe('الرياض');
  });

  it('reports a row with no pickup address by its line and still imports the rest', () => {
    const file = ['العنوان,عنوان الاستلام', 'بلا عنوان,', 'بعنوان,جدة'].join('\n');
    const { rows, errors } = parseTaskCsv(file, true);
    expect(rows).toHaveLength(1);
    expect(errors).toEqual([{ line: 2, message: PICKUP_REQUIRED }]);
  });

  it('falls back to the platform\'s own state and priority when the cell is empty', () => {
    const { rows } = parseTaskCsv('العنوان,عنوان الاستلام\nمهمة,الرياض', true);
    expect(rows[0].status).toBe('new');
    expect(rows[0].priority).toBe('normal');
  });
});
