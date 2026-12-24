import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { PrismaService } from '../common/prisma.service';
import { ApnSecretMissingError, encryptApnPassword } from './apn-secret';
import { CreateDeviceConfigDto } from './device-config.dto';
import { configProblems } from './device-config.logic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The row as a screen may see it: the password's ciphertext never leaves the database. */
const PUBLIC_FIELDS = {
  id: true, deviceId: true, configId: true, apnName: true, apnUsername: true,
  apnPasswordCipher: true, createdById: true, createdAt: true, updatedAt: true,
} as const;

/**
 * Preparing a device: one row per «تهيئة», bound to the device it was prepared on.
 *
 * The device must already exist. This route never creates a device and never creates a vehicle - on
 * the platform AWCIT compares with, the vehicle is made first and activation is what sets the tracker
 * up on it - so a missing device is a 404, not a registration.
 */
@Injectable()
export class DeviceConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateDeviceConfigDto, actor: Actor | undefined) {
    const errors = configProblems(dto);
    if (Object.keys(errors).length > 0) {
      // 422 rather than 400: the request is understood and the shape is right, the values are not.
      throw new UnprocessableEntityException({ message: 'validation failed', errors });
    }

    // An id that is not a uuid cannot name a device; asking the database would turn that into a driver
    // error, so it is answered the same way as an unknown device.
    if (!UUID.test(dto.deviceId!)) throw new NotFoundException();
    const device = await this.prisma.device.findUnique({
      where: { id: dto.deviceId }, select: { id: true, vehicleId: true },
    });
    if (!device) throw new NotFoundException();
    await this.assertInScope(device.vehicleId, actor);

    // Encrypted before the write, so a deployment without a key refuses the password rather than
    // storing it in the clear (the same rule the device's own APN fields follow).
    let cipher: string | null = null;
    if (dto.apnPassword) {
      try {
        cipher = encryptApnPassword(dto.apnPassword);
      } catch (error) {
        if (error instanceof ApnSecretMissingError) throw new BadRequestException(error.message);
        throw error;
      }
    }

    const row = await this.prisma.deviceConfig.create({
      data: {
        deviceId: device.id,
        configId: dto.configId?.trim() || null,
        apnName: dto.apnName?.trim() || null,
        apnUsername: dto.apnUsername?.trim() || null,
        apnPasswordCipher: cipher,
        createdById: actor?.sub ?? null,
      },
      select: PUBLIC_FIELDS,
    });
    return this.publicRow(row);
  }

  /** A viewer may only prepare a device on a vehicle it can already see. */
  private async assertInScope(vehicleId: string | null, actor: Actor | undefined): Promise<void> {
    if (!vehicleId) return;
    const scope = await vehicleScope(this.prisma, actor);
    if (scope === null) return;
    if (!scope.includes(vehicleId)) throw new NotFoundException();
  }

  private publicRow(row: {
    id: string; deviceId: string; configId: string | null; apnName: string | null; apnUsername: string | null;
    apnPasswordCipher: string | null; createdById: string | null; createdAt: Date; updatedAt: Date;
  }) {
    const { apnPasswordCipher, ...rest } = row;
    return { ...rest, hasApnPassword: Boolean(apnPasswordCipher) };
  }
}
