import { IsArray, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export class PointDto {
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lon!: number;
}

export class CreateLandmarkDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  /** The pin glyph the list shows, e.g. "pin", "home", "fuel". */
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lon!: number;
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

export class UpdateLandmarkDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lon?: number;
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

export class CreateRoadDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(20) color?: string;
  @IsArray() points!: PointDto[];
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

export class UpdateRoadDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(20) color?: string;
  @IsOptional() @IsArray() points?: PointDto[];
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

export class CreateGroupDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  /** "landmark" or "road": the platform keeps one list of groups per layer. */
  @IsOptional() @IsString() @MaxLength(20) kind?: string;
}
