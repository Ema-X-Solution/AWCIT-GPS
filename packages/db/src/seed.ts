import { hashPassword } from '@awcit/core';
import { createPrisma } from './client';
import { APN_PRESETS, MANUFACTURERS } from './data/gps-activation';

/** Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD. Idempotent. Optional demo data with SEED_DEMO=1. */
async function main(): Promise<void> {
  const prisma = createPrisma();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD');
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, passwordHash: await hashPassword(password), role: 'admin' },
  });
  // GPS activation reference data: APN presets and the manufacturer SMS templates.
  for (const a of APN_PRESETS) {
    await prisma.apnPreset.upsert({
      where: { countryCode_operator_apnName: { countryCode: a.countryCode, operator: a.operator, apnName: a.apnName } },
      update: { apnUsername: a.apnUsername, apnPassword: a.apnPassword, active: true },
      create: a,
    });
  }
  for (const m of MANUFACTURERS) {
    const row = await prisma.deviceManufacturer.upsert({
      where: { slug: m.slug },
      update: { brand: m.brand, model: m.model, fullName: m.fullName, protocolFamily: m.protocolFamily, supported: m.supported },
      create: { slug: m.slug, brand: m.brand, model: m.model, fullName: m.fullName, protocolFamily: m.protocolFamily, supported: m.supported },
    });
    await prisma.deviceCommandTemplate.deleteMany({ where: { manufacturerId: row.id } });
    await prisma.deviceCommandTemplate.createMany({
      data: m.commands.map((template, i) => ({ manufacturerId: row.id, position: i, template })),
    });
  }
  if (process.env.SEED_DEMO === '1') {
    const demo = [
      { name: 'شاحنة 1', plate: 'أ ب ج 1234', imei: '356307042441001', limit: 90 },
      { name: 'شاحنة 2', plate: 'د هـ و 5678', imei: '356307042441002', limit: 80 },
      { name: 'ميكروباص 3', plate: 'ز ح ط 9012', imei: '356307042441003', limit: 100 },
    ];
    for (const d of demo) {
      if (await prisma.device.findUnique({ where: { imei: d.imei } })) continue;
      const v = await prisma.vehicle.create({ data: { name: d.name, plate: d.plate, speedLimitKmh: d.limit } });
      await prisma.device.create({ data: { imei: d.imei, vehicleId: v.id, model: 'FMB920' } });
    }
  }
  await prisma.$disconnect();
}

void main();
