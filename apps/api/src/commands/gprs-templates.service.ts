import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { SaveGprsTemplateDto, TemplatesQuery } from './gprs-templates.dto';
import { cleanOptional, templatesOrderBy, templatesWhere, type GprsTemplateView } from './gprs-templates.logic';

const WITH_DEVICES = { devices: { select: { deviceId: true } } } as const;
const NOT_FOUND = 'template not found';

type RowWithDevices = {
  id: string; title: string | null; scope: string; message: string; createdByEmail: string | null;
  createdAt: Date; updatedAt: Date; devices: { deviceId: string }[];
};

function toView(row: RowWithDevices): GprsTemplateView {
  return {
    id: row.id,
    title: row.title,
    scope: row.scope,
    message: row.message,
    deviceIds: row.devices.map((d) => d.deviceId),
    createdByEmail: row.createdByEmail,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * «قوالب جي بي آر إس»: the saved command texts.
 *
 * A template is not a command and sends nothing. It is the text an operator would otherwise retype, kept
 * with the devices it is meant for, and picked in the send dialog. That is why nothing here talks to the
 * gateway: a template that reached a device on save would be a command nobody confirmed.
 */
@Injectable()
export class GprsTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: Actor | undefined, query: TemplatesQuery) {
    const scope = await vehicleScope(this.prisma, actor);
    const mine = scope === null ? undefined : { device: { vehicleId: { in: scope } } };
    const where: Prisma.GprsTemplateWhereInput = mine
      ? { AND: [templatesWhere(query), { devices: { some: mine } }] }
      : templatesWhere(query);
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.gprsTemplate.findMany({
        where, include: { devices: { ...(mine ? { where: mine } : {}), select: { deviceId: true } } }, orderBy: templatesOrderBy(query.sort, query.dir), take: limit, skip: offset,
      }),
      this.prisma.gprsTemplate.count({ where }),
    ]);
    const view = (row: unknown) => {
      const full = toView(row as RowWithDevices);
      return scope === null ? full : { ...full, createdByEmail: null };
    };
    return { rows: rows.map(view), total, limit, offset };
  }

  async get(id: string) {
    const row = await this.prisma.gprsTemplate.findUnique({ where: { id }, include: WITH_DEVICES });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toView(row as unknown as RowWithDevices);
  }

  async create(input: SaveGprsTemplateDto, actor: Actor) {
    const email = actor?.sub
      ? (await this.prisma.user.findUnique({ where: { id: actor.sub }, select: { email: true } }))?.email ?? null
      : null;
    const id = await this.prisma.$transaction(async (tx) => {
      const template = await tx.gprsTemplate.create({
        data: {
          title: cleanOptional(input.title),
          scope: input.scope,
          message: input.message.trim(),
          createdById: actor?.sub ?? null,
          createdByEmail: email,
        },
      });
      await this.assignDevices(tx, template.id, input);
      return template.id;
    });
    return this.get(id);
  }

  /** The form sends the whole template, so an edit replaces every field and the whole device set. */
  async update(id: string, input: SaveGprsTemplateDto) {
    await this.get(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.gprsTemplate.update({
        where: { id },
        data: { title: cleanOptional(input.title), scope: input.scope, message: input.message.trim() },
      });
      await tx.gprsTemplateDevice.deleteMany({ where: { templateId: id } });
      await this.assignDevices(tx, id, input);
    });
    return this.get(id);
  }

  async remove(id: string) {
    await this.get(id);
    // The device rows go with it: the foreign key cascades, so nothing is left pointing at a template
    // that no longer exists.
    await this.prisma.gprsTemplate.delete({ where: { id } });
  }

  /**
   * The chosen devices, or none.
   *
   * A scope of `devices` with nothing chosen is refused rather than stored: it is a template that reads
   * as "for some devices" and names none, which nobody can act on.
   */
  private async assignDevices(tx: Prisma.TransactionClient, templateId: string, input: SaveGprsTemplateDto) {
    if (input.scope !== 'devices') return;
    const ids = Array.from(new Set(input.deviceIds ?? []));
    if (ids.length === 0) throw new BadRequestException('اختر جهازًا واحدًا على الأقل للقوالب المخصّصة');
    // Checked inside the transaction, so a device deleted between the check and the write cannot leave a
    // row behind.
    const known = await tx.device.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (known.length !== ids.length) throw new BadRequestException('يوجد جهاز غير موجود في القائمة');
    await tx.gprsTemplateDevice.createMany({ data: ids.map((deviceId) => ({ templateId, deviceId })) });
  }
}
