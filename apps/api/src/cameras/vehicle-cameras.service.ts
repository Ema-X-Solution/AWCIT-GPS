import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CameraModel, VehicleCamera } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { encryptSecret } from '../common/crypto';
import { pageArgs, pageOf } from '../common/pagination';
import {
  CameraModelsQuery, CreateCameraModelDto, CreateVehicleCameraDto, UpdateVehicleCameraDto, VehicleCamerasQuery,
} from './cameras.dto';

type CameraRow = VehicleCamera & { cameraModel: CameraModel };
type ModelRow = CameraModel & { _count?: { cameras: number } };

const DUPLICATE = 'يوجد نوع كاميرا بنفس الاسم';
const IN_USE = 'النوع مستخدم في عربية، افصله الأول';

@Injectable()
export class VehicleCamerasService {
  constructor(private readonly prisma: PrismaService) {}

  private view(c: CameraRow) {
    return {
      id: c.id,
      vehicleId: c.vehicleId,
      cameraModelId: c.cameraModelId,
      modelName: c.cameraModel?.name ?? null,
      name: c.name,
      showPiece: c.showPiece,
      ftpUsername: c.ftpUsername,
      // The password itself is never returned; only whether one is stored.
      hasFtpPassword: !!c.ftpPasswordEnc,
      createdAt: c.createdAt,
    };
  }

  private modelView(m: ModelRow) {
    return {
      id: m.id,
      name: m.name,
      cameraCount: m._count?.cameras ?? 0,
      createdAt: m.createdAt,
    };
  }

  private async assertVehicle(vehicleId: string): Promise<void> {
    const vehicle = await this.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
    if (!vehicle) throw new NotFoundException('vehicle not found');
  }

  // --- The cameras linked to one vehicle ---

  async listForVehicle(vehicleId: string, query: VehicleCamerasQuery = {}) {
    await this.assertVehicle(vehicleId);
    const { page, pageSize, skip, take } = pageArgs(query);
    const text = query.q?.trim();
    const where = {
      vehicleId,
      ...(text
        ? {
            OR: [
              { name: { contains: text, mode: 'insensitive' as const } },
              { ftpUsername: { contains: text, mode: 'insensitive' as const } },
              { cameraModel: { name: { contains: text, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const dir = query.dir ?? 'asc';
    const orderBy =
      query.sort === 'model' ? { cameraModel: { name: dir } }
        : query.sort === 'createdAt' ? { createdAt: dir }
          : { name: dir };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicleCamera.findMany({ where, orderBy, skip, take, include: { cameraModel: true } }),
      this.prisma.vehicleCamera.count({ where }),
    ]);
    return pageOf(rows.map((row) => this.view(row)), total, page, pageSize);
  }

  async add(vehicleId: string, dto: CreateVehicleCameraDto) {
    await this.assertVehicle(vehicleId);
    const model = await this.prisma.cameraModel.findUnique({ where: { id: dto.cameraModelId } });
    if (!model) throw new NotFoundException('camera model not found');
    const name = dto.name?.trim() || null;
    const clash = await this.prisma.vehicleCamera.findFirst({
      where: { vehicleId, cameraModelId: dto.cameraModelId, name },
    });
    if (clash) throw new ConflictException('الكاميرا مربوطة بالعربية بالفعل');
    const row = await this.prisma.vehicleCamera.create({
      data: {
        vehicleId,
        cameraModelId: dto.cameraModelId,
        name,
        showPiece: dto.showPiece ?? false,
        ftpUsername: dto.ftpUsername?.trim() || null,
        ftpPasswordEnc: dto.ftpPassword ? encryptSecret(dto.ftpPassword) : null,
      },
      include: { cameraModel: true },
    });
    return this.view(row);
  }

  /** Edits one camera on a vehicle. A missing field keeps its value. */
  async update(vehicleId: string, cameraId: string, dto: UpdateVehicleCameraDto) {
    const existing = await this.prisma.vehicleCamera.findFirst({ where: { id: cameraId, vehicleId } });
    if (!existing) throw new NotFoundException('camera not found');
    const row = await this.prisma.vehicleCamera.update({
      where: { id: cameraId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name?.trim() || null } : {}),
        ...(dto.showPiece !== undefined ? { showPiece: dto.showPiece } : {}),
        ...(dto.ftpUsername !== undefined ? { ftpUsername: dto.ftpUsername?.trim() || null } : {}),
        // An empty password clears the stored one, a value replaces it.
        ...(dto.ftpPassword !== undefined
          ? { ftpPasswordEnc: dto.ftpPassword ? encryptSecret(dto.ftpPassword) : null }
          : {}),
      },
      include: { cameraModel: true },
    });
    return this.view(row);
  }

  async remove(vehicleId: string, cameraId: string): Promise<void> {
    const row = await this.prisma.vehicleCamera.findFirst({ where: { id: cameraId, vehicleId } });
    if (!row) throw new NotFoundException('camera not found');
    await this.prisma.vehicleCamera.delete({ where: { id: cameraId } });
  }

  // --- The catalogue the dialog picks from ---

  async listModels(query: CameraModelsQuery = {}) {
    const { page, pageSize, skip, take } = pageArgs(query);
    const text = query.q?.trim();
    const where = text ? { name: { contains: text, mode: 'insensitive' as const } } : {};
    const dir = query.dir ?? 'asc';
    const orderBy = query.sort === 'createdAt' ? { createdAt: dir } : { name: dir };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.cameraModel.findMany({ where, orderBy, skip, take, include: { _count: { select: { cameras: true } } } }),
      this.prisma.cameraModel.count({ where }),
    ]);
    return pageOf(rows.map((row) => this.modelView(row)), total, page, pageSize);
  }

  async createModel(dto: CreateCameraModelDto) {
    const name = dto.name.trim();
    try {
      const row = await this.prisma.cameraModel.create({ data: { name } });
      return this.modelView(row);
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE });
    }
  }

  async renameModel(id: string, dto: CreateCameraModelDto) {
    const name = dto.name.trim();
    try {
      const row = await this.prisma.cameraModel.update({
        where: { id }, data: { name }, include: { _count: { select: { cameras: true } } },
      });
      return this.modelView(row);
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE, notFound: 'camera model not found' });
    }
  }

  async removeModel(id: string): Promise<void> {
    const model = await this.prisma.cameraModel.findUnique({
      where: { id }, include: { _count: { select: { cameras: true } } },
    });
    if (!model) throw new NotFoundException('camera model not found');
    if (model._count.cameras > 0) throw new ConflictException(IN_USE);
    await this.prisma.cameraModel.delete({ where: { id } });
  }
}
