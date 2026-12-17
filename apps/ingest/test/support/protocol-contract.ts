import { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@awcit/db';
import { PROTOCOLS, portInventory, readManifest, protocolManifests } from '@awcit/protocols';
import { AppModule } from '../../src/app.module';
import { ForwardIngest } from '../../src/forward/forward-ingest.service';
import { ProtocolStatus } from '../../src/persistence/protocol-status.service';
import { parseForwardBody } from '../../src/forward/traccar-payload';
import { createTestPrisma } from './test-database';

/**
 * The checks every protocol has to pass, written once.
 *
 * A batch of twenty protocols must not become twenty copies of the same test file, and the twenty
 * copies would drift: one would assert the suspension refusal, another would forget it. So the checks
 * live here, and a protocol's own test is a fixture that names the protocol and its identifier.
 *
 * What this suite proves is everything except the device itself: the manifest and its port, the
 * projection into `protocols`, that a suspended protocol refuses records, that an active one stores a
 * record exactly once, and that a record of another protocol is refused. What it cannot prove is that a
 * real device of the protocol reports through the deployment - that is the lab run, and it is what
 * `lifecycle: verified` claims.
 */
export interface ProtocolContractOptions {
  /** The protocol id, which is also its manifest file name. */
  protocolId: string;
  /** The device identifier the fixture record carries, as the protocol names itself. */
  identifier: string;
  /** The protocol name Traccar reports on the record. Defaults to the id. */
  reportedProtocol?: string;
}

const MINUTE_MS = 60_000;

export function runProtocolContract(options: ProtocolContractOptions): void {
  const { protocolId, identifier } = options;
  const reportedProtocol = options.reportedProtocol ?? protocolId;

  describe(`protocol contract: ${protocolId}`, () => {
    // --- facts that need no database -------------------------------------------------------------
    it('has a manifest that validates, with an id that matches its file', () => {
      const manifests = protocolManifests();
      const manifest = manifests.find((entry) => entry.id === protocolId);
      expect(manifest).toBeDefined();
      expect(manifest!.decoder).toBe('traccar');
      expect(manifest!.route).toBe('gateway');
      expect(manifest!.identifierType).toBe('imei');
      // The loader reads every file in the directory and refuses to build on an invalid one; this
      // asserts the same rules from the outside, so a protocol's own test says why it is valid.
      expect(readManifest(manifest).problems).toEqual([]);
    });

    it('owns exactly one port, and no other protocol claims it', () => {
      const entry = PROTOCOLS.find((p) => p.id === protocolId);
      expect(entry).toBeDefined();
      const owned = portInventory().filter((row) => row.port === entry!.listener.port);
      const others = owned.filter((row) => row.protocol !== protocolId);
      expect(others).toEqual([]);
    });

    // --- the projection and the pipeline, which need a database -----------------------------------
    const run = process.env.DATABASE_URL ? describe : describe.skip;

    run('against a disposable database', () => {
      const prisma: PrismaClient = createTestPrisma();
      let app: INestApplicationContext;
      let ingest: ForwardIngest;
      let deviceId = '';
      let positionId = 90_000;

      /** A record Traccar could have forwarded for this protocol. */
      const record = (overrides: { reportedProtocol?: string; at?: Date; positionId?: number } = {}) => {
        const at = overrides.at ?? new Date('2026-12-17T00:00:00Z');
        const parsed = parseForwardBody({
          device: { id: 9001, uniqueId: identifier, name: identifier },
          position: {
            // A row Traccar has already stored: that id is what a receipt proves. A forward-path record
            // carries 0 and writes no receipt, which is correct and would make the receipt check prove
            // nothing, so the fixtures carry an id and one case below exercises the live path too.
            id: overrides.positionId ?? (positionId += 1),
            deviceId: 9001,
            protocol: overrides.reportedProtocol ?? reportedProtocol,
            deviceTime: at.toISOString(),
            fixTime: at.toISOString(),
            serverTime: at.toISOString(),
            valid: true,
            latitude: 31.2,
            longitude: 29.95,
            altitude: 12,
            speed: 20,
            course: 90,
            attributes: { sat: 8 },
          },
        });
        expect(parsed.rejected).toEqual([]);
        expect(parsed.records).toHaveLength(1);
        return parsed.records[0];
      };

      /** The switch, set explicitly by each test: no test may depend on what the one before it left. */
      const setSwitch = async (status: 'active' | 'suspended') => {
        await prisma.protocol.update({ where: { id: protocolId }, data: { operationalStatus: status, statusReason: null } });
        // The hot path reuses an answer for two seconds; a caller that just changed the switch asks fresh.
        app.get(ProtocolStatus).forget(protocolId);
      };

      const clearRecords = async () => {
        if (!deviceId) return;
        await prisma.position.deleteMany({ where: { deviceId } });
        await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
      };

      beforeAll(async () => {
        process.env.INGEST_PORT = '0';
        process.env.FORWARD_PORT = '0';
        process.env.REPLAY_ENABLED = '0';
        process.env.LINKING_ENABLED = '0';
        // A record whose protocol contradicts the device row is refused, which is what the deployment
        // runs. Without the flag it would be stored and counted, and this suite would pass on a build
        // that lets a GT06 record land on a GL200.
        process.env.PROTOCOL_ENFORCEMENT = '1';

        await prisma.device.deleteMany({ where: { imei: identifier } });
        const device = await prisma.device.create({
          data: { imei: identifier, route: 'gateway', protocol: protocolId, traccarDeviceId: 9001 },
        });
        deviceId = device.id;

        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = await moduleRef.init();
        ingest = app.get(ForwardIngest);
      }, 60_000);

      afterAll(async () => {
        // Restored whatever the tests did, and restored even when one of them failed: a suite that
        // leaves a protocol active or a position behind is a suite the next run cannot trust.
        try {
          await clearRecords();
          await prisma.protocol.update({ where: { id: protocolId }, data: { operationalStatus: 'suspended', statusReason: null } });
        } finally {
          if (deviceId) await prisma.device.deleteMany({ where: { imei: identifier } });
          await app?.close();
          await prisma.$disconnect();
        }
      });

      it('is projected into protocols, switched off', async () => {
        const row = await prisma.protocol.findUnique({ where: { id: protocolId } });
        expect(row).not.toBeNull();
        // A release adds a definition; it never switches a protocol on. Only an operator does that.
        expect(row!.operationalStatus).toBe('suspended');
      });

      it('refuses a record while the protocol is switched off, without storing it', async () => {
        await clearRecords();
        await setSwitch('suspended');

        const outcome = await ingest.ingest([record()], 'replay');
        expect(outcome.stored).toBe(0);
        expect(outcome.receipts).toBe(0);
        expect(outcome.rejected.map((r) => r.reason)).toContain('protocol-suspended');
        expect(await prisma.position.count({ where: { deviceId } })).toBe(0);
      });

      it('stores a replayed record once, with a receipt, and never twice', async () => {
        await clearRecords();
        await setSwitch('active');

        const one = record();
        const first = await ingest.ingest([one], 'replay');
        expect(first.stored).toBe(1);
        expect(first.receipts).toBe(1);

        const again = await ingest.ingest([record({ positionId: Number(one.traccarPositionId) })], 'replay');
        expect(again.stored).toBe(0);
        expect(again.duplicate).toBe(1);
        expect(await prisma.position.count({ where: { deviceId } })).toBe(1);
      }, 30_000);

      it('stores a live record too, on the path a forwarded position takes', async () => {
        await clearRecords();
        await setSwitch('active');

        const live = await ingest.ingest([record({ at: new Date('2026-12-17T00:20:00Z') })], 'live');
        expect(live.stored).toBe(1);
        expect(await prisma.position.count({ where: { deviceId } })).toBe(1);
      }, 30_000);

      it('refuses a record Traccar says belongs to another protocol', async () => {
        await clearRecords();
        await setSwitch('active');

        const outcome = await ingest.ingest([record({ reportedProtocol: 'gt06', at: new Date('2026-12-17T00:30:00Z') })], 'replay');
        expect(outcome.stored).toBe(0);
        expect(outcome.rejected.map((r) => r.reason)).toContain('protocol-mismatch');
      });
    });
  });
}
