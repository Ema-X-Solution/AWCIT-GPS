import { ArrayUnique, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateGeofenceGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  /** Zones that join the group right away; empty creates an empty group. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) geofenceIds?: string[];
}

export class RenameGeofenceGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
}

export class SetGeofenceGroupZonesDto {
  /** The full membership after the call. */
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) geofenceIds!: string[];
}

/** GET /geofences/groups: the search box and the "has zones" filter on the groups page. */
export class GeofenceGroupsQuery {
  @IsOptional() @IsString() @MaxLength(60) q?: string;
  @IsOptional() @IsIn(['with', 'without']) hasZones?: 'with' | 'without';
}
