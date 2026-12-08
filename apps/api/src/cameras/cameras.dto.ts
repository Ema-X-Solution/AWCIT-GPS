import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

export const CAMERA_SORTS = ['name', 'model', 'createdAt'] as const;
export type CameraSort = (typeof CAMERA_SORTS)[number];

/** GET /vehicles/:id/cameras */
export class VehicleCamerasQuery extends PageQuery {
  @IsOptional() @IsIn(CAMERA_SORTS) sort?: CameraSort;
}

export class CreateVehicleCameraDto {
  /** One of the catalogue models (GET /camera-models). */
  @IsUUID() cameraModelId!: string;
  /** What this camera is called on the vehicle, e.g. "أمامية". */
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  /** "إظهار القطعة": show the camera's piece on the map. */
  @IsOptional() @IsBoolean() showPiece?: boolean;
  @IsOptional() @IsString() @MaxLength(120) ftpUsername?: string | null;
  /** Write-only. Stored encrypted and never returned by any response. */
  @IsOptional() @IsString() @MaxLength(200) ftpPassword?: string | null;
}

/** PATCH of one camera on a vehicle; leave a field out to keep its value. */
export class UpdateVehicleCameraDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string | null;
  @IsOptional() @IsBoolean() showPiece?: boolean;
  @IsOptional() @IsString() @MaxLength(120) ftpUsername?: string | null;
  /** A new password re-encrypts; an empty string or null clears the stored one. */
  @IsOptional() @IsString() @MaxLength(200) ftpPassword?: string | null;
}

/** GET /camera-models: the list the dialog picks from. */
export class CameraModelsQuery extends PageQuery {
  @IsOptional() @IsIn(['name', 'createdAt'] as const) sort?: 'name' | 'createdAt';
}

export class CreateCameraModelDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
}

export class UpdateCameraModelDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
}
