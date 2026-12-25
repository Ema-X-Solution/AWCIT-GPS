import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { REPORT_TYPES, reportFileName, reportFormat, reportTypeById } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { PrismaService } from '../common/prisma.service';
import { GenerateReportDto, SavedReportDto } from './reports.dto';
import { ReportGenerationLimiter } from './report-limits';
import { assertReportRange, ReportsService } from './reports.service';
import { renderReportHtml } from './render/html';
import { renderReportPdf } from './render/pdf';
import { renderJson, renderXls, renderXlsx } from './render/spreadsheet';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

/**
 * The parts of the response this route uses, declared here so the api needs no express types: a
 * report is written straight to the socket, and nothing else about the response is touched.
 */
interface FileResponse {
  setHeader(name: string, value: string): void;
  end(body: Buffer): void;
}

function isoDate(value: string | undefined, name: string): Date {
  if (!value) throw new BadRequestException(`${name} is required`);
  const d = new Date(value);
  if (isNaN(d.getTime())) throw new BadRequestException(`${name} must be an ISO date`);
  return d;
}

/** A timezone the database understands, or UTC when the caller sent something else. */
function zone(value: string | undefined): string {
  if (!value) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return 'UTC';
  }
}

/** One row of the daily summary: a vehicle on one local day. */
export interface DailySummaryRow {
  vehicleId: string; day: string; trips: number; distanceM: number;
  maxSpeedKmh: number; driveMinutes: number; stopMinutes: number;
}

/**
 * Reports: the daily summary the page used to compute in the browser, the generator behind the
 * report form, and the saved rows the reports screen lists.
 *
 * Generation is a POST that answers with the file itself, so the browser downloads it in one round
 * trip and the token never rides in a URL.
 */
@Controller('reports')
export class ReportsController {
  private readonly generationLimiter = new ReportGenerationLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly service: ReportsService,
  ) {}

  @Get('summary')
  async summary(
    @Req() req: Authed,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('vehicleId') vehicleId?: string,
    @Query('tz') tz?: string,
  ): Promise<DailySummaryRow[]> {
    const f = isoDate(from, 'from');
    const t = isoDate(to, 'to');
    if (t < f) throw new BadRequestException('to must not be before from');
    assertReportRange(f, t);

    const scope = await vehicleScope(this.prisma, req.user);
    // A vehicle outside this account's scope is answered as missing, like every other route.
    if (vehicleId && vehicleId !== 'all' && scope !== null && !scope.includes(vehicleId)) return [];
    const only = vehicleId && vehicleId !== 'all' ? vehicleId : null;
    if (!only && scope !== null && scope.length === 0) return [];

    const filter = only
      ? Prisma.sql`AND t.vehicle_id = ${only}::uuid`
      : scope === null
        ? Prisma.empty
        : Prisma.sql`AND t.vehicle_id = ANY(ARRAY[${Prisma.join(scope.map((id) => Prisma.sql`${id}::uuid`))}])`;

    const rows = await this.prisma.$queryRaw<DailySummaryRow[]>(Prisma.sql`
      WITH scoped AS (
        SELECT t.vehicle_id, t.started_at,
               COALESCE(t.ended_at, t.last_moving_at) AS ended_at,
               t.ended_at AS closed_at,
               t.distance_m, t.max_speed_kmh,
               lead(t.started_at) OVER (PARTITION BY t.vehicle_id ORDER BY t.started_at) AS next_start
        FROM trips t
        WHERE t.started_at >= ${f.toISOString()}::timestamptz AND t.started_at <= ${t.toISOString()}::timestamptz ${filter}
      ),
      drive AS (
        SELECT vehicle_id,
               (started_at AT TIME ZONE ${zone(tz)})::date AS day,
               count(*)::int AS trips,
               COALESCE(sum(distance_m), 0)::float8 AS distance_m,
               COALESCE(max(max_speed_kmh), 0)::float8 AS max_speed_kmh,
               sum(GREATEST(1, round(EXTRACT(EPOCH FROM (COALESCE(ended_at, ${t.toISOString()}::timestamptz) - started_at)) / 60)))::int AS drive_minutes
        FROM scoped
        GROUP BY 1, 2
      ),
      -- A stop is the gap between the end of a closed trip and the start of the next one, cut at the
      -- end of the range, exactly as the page used to build it in the browser.
      gaps AS (
        SELECT vehicle_id, ended_at AS stop_start, LEAST(COALESCE(next_start, ${t.toISOString()}::timestamptz), ${t.toISOString()}::timestamptz) AS stop_end
        FROM scoped
        WHERE closed_at IS NOT NULL AND ended_at IS NOT NULL AND COALESCE(next_start, ${t.toISOString()}::timestamptz) > ended_at
      ),
      stop_days AS (
        SELECT vehicle_id, day, round(seconds / 60)::int AS minutes
        FROM (
          SELECT g.vehicle_id, d::date AS day,
                 sum(EXTRACT(EPOCH FROM (
                   LEAST(g.stop_end, (d + interval '1 day') AT TIME ZONE ${zone(tz)})
                   - GREATEST(g.stop_start, d AT TIME ZONE ${zone(tz)})
                 ))) AS seconds
          FROM gaps g
          CROSS JOIN LATERAL generate_series(
            date_trunc('day', g.stop_start AT TIME ZONE ${zone(tz)}),
            date_trunc('day', g.stop_end AT TIME ZONE ${zone(tz)}),
            interval '1 day'
          ) AS d
          GROUP BY 1, 2
        ) slices
        WHERE round(seconds / 60) >= 1
      )
      SELECT COALESCE(d.vehicle_id, s.vehicle_id)::text AS "vehicleId",
             to_char(COALESCE(d.day, s.day), 'YYYY-MM-DD') AS day,
             COALESCE(d.trips, 0) AS trips,
             COALESCE(d.distance_m, 0) AS "distanceM",
             COALESCE(d.max_speed_kmh, 0) AS "maxSpeedKmh",
             COALESCE(d.drive_minutes, 0) AS "driveMinutes",
             COALESCE(s.minutes, 0) AS "stopMinutes"
      FROM drive d
      FULL OUTER JOIN stop_days s ON s.vehicle_id = d.vehicle_id AND s.day = d.day
      ORDER BY day DESC, "vehicleId"
    `);
    return rows;
  }

  /** The catalog, so a client can show the picker without carrying its own copy. */
  @Get('types')
  types() {
    return REPORT_TYPES;
  }

  /** Generates one report and answers with the file itself. */
  @Post('generate')
  async generate(@Req() req: Authed, @Body() dto: GenerateReportDto, @Res() res: FileResponse): Promise<void> {
    // Counted before the work starts, so a burst sent together cannot all pass; released however
    // the generation ends.
    const release = this.generationLimiter.take(req.user?.sub ?? 'anonymous');
    try {
      await this.generateFile(req, dto, res);
    } finally {
      release();
    }
  }

  private async generateFile(req: Authed, dto: GenerateReportDto, res: FileResponse): Promise<void> {
    const type = reportTypeById(dto.typeId);
    const format = reportFormat(dto.format);
    if (!type || !format) throw new BadRequestException('unknown report type or format');
    const doc = await this.service.build({
      typeId: dto.typeId,
      from: dto.from ? new Date(dto.from) : null,
      to: dto.to ? new Date(dto.to) : null,
      vehicleIds: dto.vehicleIds,
      speedLimit: dto.speedLimit ?? null,
      skipEmpty: dto.skipEmpty ?? false,
      addresses: dto.addresses ?? true,
      zonesInstead: dto.zonesInstead ?? false,
      lang: dto.lang ?? 'ar',
      weekdays: dto.weekdays ?? [],
      tz: zone(dto.tz),
      title: dto.title ?? null,
      geofenceIds: dto.geofenceIds ?? [],
      minStopMinutes: dto.minStopMinutes ?? null,
      metaColumns: dto.metaColumns ?? [],
    }, req.user);

    const name = reportFileName(type, format, doc.from, doc.to, Date.now());
    let body: Buffer;
    switch (format.key) {
      case 'json':
        body = Buffer.from(renderJson(doc), 'utf8');
        break;
      case 'xls':
        body = Buffer.from(renderXls(doc), 'utf8');
        break;
      case 'xlsx':
        body = renderXlsx(doc);
        break;
      case 'pdf':
      case 'pdf-landscape':
        body = await renderReportPdf(doc, !!format.landscape);
        break;
      default:
        body = Buffer.from(renderReportHtml(doc), 'utf8');
    }

    await this.service.logGeneration(
      {
        name, typeId: doc.typeId, format: format.key, sizeBytes: body.length,
        contentType: format.mime, bytes: body, savedReportId: dto.savedReportId ?? null,
      },
      req.user,
    );

    res.setHeader('Content-Type', format.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  }

  /**
   * The stored name is one the generator built, so it is already plain ASCII; this is the header's
   * own rule rather than a guess about the name, and it keeps a quote out of the Content-Disposition
   * value if the name ever stops being ours.
   */
  private static downloadName(name: string): string {
    return name.replace(/[^\w.\-]/g, '_') || 'report';
  }

  @Get('saved')
  saved(@Req() req: Authed) {
    return this.service.listSaved(req.user);
  }

  @Post('saved')
  createSaved(@Req() req: Authed, @Body() dto: SavedReportDto) {
    return this.service.createSaved({
      ...dto,
      fromAt: dto.fromAt ? new Date(dto.fromAt) : null,
      toAt: dto.toAt ? new Date(dto.toAt) : null,
    }, req.user);
  }

  @Patch('saved/:id')
  updateSaved(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SavedReportDto) {
    return this.service.updateSaved(id, {
      ...dto,
      fromAt: dto.fromAt ? new Date(dto.fromAt) : null,
      toAt: dto.toAt ? new Date(dto.toAt) : null,
    }, req.user);
  }

  /** Injaz has no delete at all; ours does, because a saved row that cannot go is a trap. */
  @Delete('saved/:id') @HttpCode(204)
  deleteSaved(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteSaved(id, req.user);
  }

  @Get('logs')
  logs(@Req() req: Authed) {
    return this.service.listLogs(req.user);
  }

  /** The file this log line is about, exactly as it was generated: never a second render. */
  @Get('logs/:id/file')
  async logFile(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string, @Res() res: FileResponse): Promise<void> {
    const file = await this.service.logFile(id, req.user);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${ReportsController.downloadName(file.name)}"`);
    res.setHeader('Content-Length', String(file.bytes.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.bytes);
  }

  /** One line of the log, and the file it holds. */
  @Delete('logs/:id') @HttpCode(204)
  deleteLog(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deleteLog(id, req.user);
  }
}
