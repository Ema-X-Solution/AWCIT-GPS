import { createHash } from 'node:crypto';
import { SharesService, shareTokenHash } from '../src/shares/shares.service';

/**
 * Share tokens at rest: only the SHA-256 is stored, the plaintext is answered once at creation,
 * a link handed out before hashing still opens (by hash), and a legacy plaintext row written by a
 * previous release during a deploy opens once and is upgraded.
 */
describe('share token hashing', () => {
  const baseRow = {
    id: 'share-1', name: 'عميل', description: null, emails: null, token: null as string | null,
    expiresAt: null, revokedAt: null, createdAt: new Date(),
    vehicles: [], geofences: [], landmarks: [], roads: [],
  };

  it('create stores only the hash and answers the plaintext once', async () => {
    let stored: Record<string, unknown> = {};
    const prisma = {
      vehicleShare: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          stored = data;
          return { ...baseRow };
        }),
      },
    };
    const service = new SharesService(prisma as never);
    const made = await service.create({ name: 'عميل', vehicleIds: [] } as never);
    expect(made.token).toBeTruthy();
    expect(made.path).toBe(`/share/${made.token}`);
    expect(stored.token).toBeNull();
    expect(stored.tokenHash).toBe(createHash('sha256').update(made.token as string).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(made.token as string);
  });

  it('list answers no token and no path: the hash cannot rebuild the link', async () => {
    const prisma = { vehicleShare: { findMany: jest.fn(async () => [{ ...baseRow }]) } };
    const service = new SharesService(prisma as never);
    const rows = await service.list();
    expect(rows[0].token).toBeNull();
    expect(rows[0].path).toBeNull();
  });

  it('open looks the presented token up by its hash (existing links keep working)', async () => {
    const findUnique = jest.fn(async ({ where }: { where: Record<string, string> }) =>
      where.tokenHash === shareTokenHash('the-old-link-token') ? { ...baseRow } : null);
    const service = new SharesService({ vehicleShare: { findUnique } } as never);
    const opened = await service.open('the-old-link-token');
    expect(opened.available).toBe(true);
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { tokenHash: shareTokenHash('the-old-link-token') },
    }));
  });

  it('a legacy plaintext row opens and is upgraded to a hash', async () => {
    const update = jest.fn(async () => ({}));
    const findUnique = jest.fn(async ({ where }: { where: Record<string, string> }) =>
      where.token === 'legacy-token' ? { ...baseRow, token: 'legacy-token' } : null);
    const service = new SharesService({ vehicleShare: { findUnique, update } } as never);
    const opened = await service.open('legacy-token');
    expect(opened.available).toBe(true);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'share-1' },
      data: { token: null, tokenHash: shareTokenHash('legacy-token') },
    });
  });
});
