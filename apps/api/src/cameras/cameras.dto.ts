import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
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
