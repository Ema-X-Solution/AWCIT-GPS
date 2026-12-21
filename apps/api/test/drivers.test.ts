import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SaveDriverDto, EMAIL_INVALID, NAME_REQUIRED } from '../src/drivers/drivers.dto';
import { cleanName, cleanOptional, driversOrderBy, driversWhere, toDriverView, type DriverWithVehicles } from '../src/drivers/drivers.logic';

/**
 * The drivers screen's rules, without a database.
 *
 * The screen is meant to be indistinguishable from the platform AWCIT compares with, so the two things
 * that decide what it accepts and what it draws - the form's validation and the row it renders - are
 * pinned here: an empty name is refused with the platform's own sentence, a blank email is not an
 * error while a malformed one is, and a row never reports a car twice.
 */
describe('drivers: the form', () => {
  const check = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(SaveDriverDto, body);
    return validate(dto, { whitelist: true });
  };

  it('requires a name, with the platform\'s own sentence', async () => {
    const errors = await check({ name: '' });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('name');
    expect(Object.values(errors[0].constraints ?? {})).toContain(NAME_REQUIRED);
  });

  it('takes a driver with only a name: every other field is optional', async () => {
    expect(await check({ name: 'سائق' })).toHaveLength(0);
  });

  it('treats a blank email as no email, not as an invalid one', async () => {
    expect(await check({ name: 'سائق', email: '' })).toHaveLength(0);
  });

  it('refuses a malformed email with the platform\'s own sentence', async () => {
    const errors = await check({ name: 'سائق', email: 'abc' });
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0].constraints ?? {})).toContain(EMAIL_INVALID);
  });

  it('accepts a list of cars and refuses one that is not an id', async () => {
    expect(await check({ name: 'سائق', vehicleIds: ['6f1b7a2e-3a1f-4a6d-9d0f-1b2c3d4e5f60'] })).toHaveLength(0);
    expect(await check({ name: 'سائق', vehicleIds: ['not-an-id'] })).toHaveLength(1);
  });
});

describe('drivers: the values', () => {
  it('stores an empty box as nothing, and trims what is there', () => {
    expect(cleanOptional('')).toBeNull();
    expect(cleanOptional('   ')).toBeNull();
    expect(cleanOptional(undefined)).toBeNull();
    expect(cleanOptional(' 0500000001 ')).toBe('0500000001');
  });

  it('collapses the runs of spaces in a name', () => {
    expect(cleanName('  سائق   اختبار ')).toBe('سائق اختبار');
  });
});

describe('drivers: the query', () => {
  it('asks for nothing when nothing was typed', () => {
    expect(driversWhere({})).toEqual({});
    expect(driversWhere({ q: '   ' })).toEqual({});
  });

  it('searches the name, the card, the phone and the email, without case', () => {
    const where = driversWhere({ q: 'ali' });
    expect(where).toEqual({
      AND: [{
        OR: [
          { name: { contains: 'ali', mode: 'insensitive' } },
          { rfid: { contains: 'ali', mode: 'insensitive' } },
          { phone: { contains: 'ali', mode: 'insensitive' } },
          { email: { contains: 'ali', mode: 'insensitive' } },
        ],
      }],
    });
  });

  it('looks in one column when the settings chose one', () => {
    expect(driversWhere({ q: '0500', field: 'phone' })).toEqual({
      AND: [{ phone: { contains: '0500', mode: 'insensitive' } }],
    });
    expect(driversWhere({ q: 'AWCIT', field: 'currentVehicle' })).toEqual({
      AND: [{ currentVehicle: { name: { contains: 'AWCIT', mode: 'insensitive' } } }],
    });
  });

  it('narrows to the drivers on any of the chosen cars', () => {
    expect(driversWhere({ vehicleIds: ['a'] })).toEqual({ AND: [{ vehicles: { some: { vehicleId: { in: ['a'] } } } }] });
  });
});

describe('drivers: the order', () => {
  it('opens on the name, ascending, with the id as the tiebreak', () => {
    expect(driversOrderBy()).toEqual([{ name: 'asc' }, { id: 'asc' }]);
    expect(driversOrderBy('name', 'desc')).toEqual([{ name: 'desc' }, { id: 'desc' }]);
  });

  it('sorts by another column and keeps the name behind it', () => {
    expect(driversOrderBy('email', 'desc')).toEqual([{ email: 'desc' }, { name: 'desc' }, { id: 'desc' }]);
    expect(driversOrderBy('currentVehicle', 'asc')).toEqual([{ currentVehicle: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }]);
  });
});

describe('drivers: the row', () => {
  const row = {
    id: 'd1', name: 'سائق', rfid: null, phone: null, email: null, description: null, nationalId: null,
    currentVehicleId: null, createdAt: new Date('2026-12-21T00:00:00Z'), updatedAt: new Date('2026-12-21T00:00:00Z'),
    vehicles: [
      { driverId: 'd1', vehicleId: 'v1', createdAt: new Date(), vehicle: { id: 'v1', name: 'AWCIT_1' } },
      { driverId: 'd1', vehicleId: 'v2', createdAt: new Date(), vehicle: { id: 'v2', name: 'AWCIT_2' } },
    ],
  } as unknown as DriverWithVehicles;

  it('names the cars in the order they were assigned', () => {
    const view = toDriverView(row);
    expect(view.vehicles.map((v) => v.name)).toEqual(['AWCIT_1', 'AWCIT_2']);
  });

  it('leaves «الجهاز الحالي» empty while nothing sets it', () => {
    expect(toDriverView(row).currentVehicleName).toBeNull();
  });

  it('names the current car once one is set', () => {
    const view = toDriverView({ ...row, currentVehicleId: 'v2' } as unknown as DriverWithVehicles);
    expect(view.currentVehicleName).toBe('AWCIT_2');
  });
});
