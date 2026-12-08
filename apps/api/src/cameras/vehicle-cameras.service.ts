import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CameraModel, VehicleCamera } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { pageArgs, pageOf } from '../common/pagination';
import {
  CameraModelsQuery, CreateCameraModelDto, CreateVehicleCameraDto, VehicleCamerasQuery,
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
        ? { OR: [{ name: { contains: text, mode: 'insensitive' as const } }, { cameraModel: { name: { contains: text, mode: 'insensitive' as const } } }] }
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
      data: { vehicleId, cameraModelId: dto.cameraModelId, name },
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
