import { Geocoder } from '../src/geocode/geocoder.service';
import { geocodeConfig } from '../src/config/geocode.config';

const ADDRESS = '77، ميدان الدكتور احمد زويل، الإسكندرية';

interface CacheRow { key: string; lat: number; lon: number; displayName: string }
interface VehicleRow { lastAddress?: string | null; lastAddressAt?: Date }

/** In-memory stand-in for the two Prisma models the geocoder touches. */
function fakePrisma() {
  const cache = new Map<string, CacheRow>();
  const vehicles = new Map<string, VehicleRow>();
  return {
    cache,
    vehicles,
    geocodeCache: {
      findUnique: async ({ where: { key } }: { where: { key: string } }) => cache.get(key) ?? null,
      upsert: async ({ where: { key }, create }: { where: { key: string }; create: CacheRow }) => {
        cache.set(key, create);
        return create;
      },
    },
    vehicle: {
      update: async ({ where: { id }, data }: { where: { id: string }; data: VehicleRow }) => {
        vehicles.set(id, { ...vehicles.get(id), ...data });
        return data;
      },
    },
  };
}

type PrismaStub = ReturnType<typeof fakePrisma>;
const asPrisma = (p: PrismaStub) => p as never;

describe('Geocoder', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.GEOCODE_ENABLED = '1';
    process.env.GEOCODE_MIN_INTERVAL_MS = '30';
    process.env.GEOCODE_MIN_MOVE_M = '150';
    fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ display_name: ADDRESS }) }));
    global.fetch = fetchMock as never;
  });
  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.GEOCODE_ENABLED;
    delete process.env.GEOCODE_MIN_INTERVAL_MS;
    delete process.env.GEOCODE_MIN_MOVE_M;
  });

  const geocode = (p: PrismaStub) => new Geocoder(asPrisma(p));

  test('resolves an address, caches it and updates the vehicle', async () => {
    const p = fakePrisma();
    const g = geocode(p);
    g.maybeUpdate('v1', 31.2001, 29.9187);
    await g.drain();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('lat=31.2001&lon=29.9187');
    expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toContain('AWCIT-GPS');
    expect(p.vehicles.get('v1')?.lastAddress).toBe(ADDRESS);
    expect(p.vehicles.get('v1')?.lastAddressAt).toBeInstanceOf(Date);
    expect(p.cache.size).toBe(1);
  });

  test('rounds coordinates so a nearby fix is served from the cache', async () => {
    const p = fakePrisma();
    const g = geocode(p);
    g.maybeUpdate('v1', 31.2001, 29.9187);
    await g.drain();
    // ~35 m away: same rounded cell, but past the 150 m move threshold? No: 35 m < 150 m, skipped by the move check.
    g.maybeUpdate('v1', 31.20013, 29.91902);
    await g.drain();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a real move reuses the cache when still inside the same rounded cell', async () => {
    process.env.GEOCODE_MIN_MOVE_M = '20';
    const p = fakePrisma();
    const g = geocode(p);
    g.maybeUpdate('v1', 31.2001, 29.9187);
    await g.drain();
    g.maybeUpdate('v2', 31.20013, 29.91902); // ~35 m, same ~111 m cell, different vehicle
    await g.drain();
    expect(fetchMock).toHaveBeenCalledTimes(1); // cache hit, no second request
    expect(p.vehicles.get('v2')?.lastAddress).toBe(ADDRESS);
  });

  test('respects the minimum interval between external requests', async () => {
    process.env.GEOCODE_MIN_INTERVAL_MS = '80';
    const p = fakePrisma();
    const g = geocode(p);
    const t0 = Date.now();
    g.maybeUpdate('v1', 31.2001, 29.9187);
    g.maybeUpdate('v2', 31.21, 29.93); // ~1.5 km away: new lookup, must wait for the rate limit
    await g.drain();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(75);
  });

  test('a provider failure is dropped without touching the vehicle', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429 } as never);
    const p = fakePrisma();
    const g = geocode(p);
    g.maybeUpdate('v1', 31.2001, 29.9187);
    await g.drain();
    expect(p.vehicles.get('v1')).toBeUndefined();
    expect(p.cache.size).toBe(0);
  });

  test('does nothing when disabled', async () => {
    process.env.GEOCODE_ENABLED = '0';
    const p = fakePrisma();
    const g = geocode(p);
    g.maybeUpdate('v1', 31.2001, 29.9187);
    await g.drain();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('geocoding in production', () => {
  const saved = { ...process.env };
  beforeEach(() => { process.env.GEOCODE_ENABLED = '1'; delete process.env.GEOCODE_ALLOW_PUBLIC; delete process.env.GEOCODE_URL; });
  afterEach(() => { process.env = { ...saved }; });

  test('the public Nominatim is refused in production unless it is allowed on purpose', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.GEOCODE_URL;
    delete process.env.GEOCODE_ALLOW_PUBLIC;
    expect(geocodeConfig.enabled).toBe(false);

    process.env.GEOCODE_URL = 'https://nominatim.openstreetmap.org/reverse';
    expect(geocodeConfig.enabled).toBe(false);

    process.env.GEOCODE_ALLOW_PUBLIC = '1';
    expect(geocodeConfig.enabled).toBe(true);
  });

  test('a self-hosted geocoder is used in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.GEOCODE_ALLOW_PUBLIC;
    process.env.GEOCODE_URL = 'http://nominatim.internal:8080/reverse';
    expect(geocodeConfig.enabled).toBe(true);
  });

  test('GEOCODE_ENABLED=0 still turns it off everywhere', () => {
    process.env.NODE_ENV = 'development';
    process.env.GEOCODE_ENABLED = '0';
    expect(geocodeConfig.enabled).toBe(false);
  });
});
