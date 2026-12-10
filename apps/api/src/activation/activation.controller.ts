import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { ActivationService } from './activation.service';

class RenderBody {
  @IsString() @MinLength(1) @MaxLength(100) apnName!: string;
  @IsOptional() @IsString() @MaxLength(100) apnUsername?: string;
  @IsOptional() @IsString() @MaxLength(100) apnPassword?: string;
  @IsString() @MinLength(1) @MaxLength(100) serverIp!: string;
  @IsInt() @Min(1) @Max(65535) serverPort!: number;
}

class PreviewDto extends RenderBody {
  @IsUUID('4') manufacturerId!: string;
}

class ConfigureDto extends RenderBody {
  @IsUUID('4') deviceId!: string;
  @IsUUID('4') manufacturerId!: string;
  @IsOptional() @IsUUID('4') apnPresetId?: string | null;
}

/** The GPS activation screen: the lists it shows, the command preview, and the تهيئة run. */
@Controller('activation')
export class ActivationController {
  constructor(private readonly activation: ActivationService) {}

  @Get('manufacturers')
  manufacturers() {
    return this.activation.manufacturers();
  }

  @Get('apn-presets')
  apnPresets(@Query('country') country?: string) {
    return this.activation.apnPresets(country);
  }

  @AdminOnly()
  @Post('preview')
  preview(@Body() body: PreviewDto) {
    return this.activation.preview({
      manufacturerId: body.manufacturerId,
      apnName: body.apnName,
      apnUsername: body.apnUsername ?? '',
      apnPassword: body.apnPassword ?? '',
      serverIp: body.serverIp,
      serverPort: body.serverPort,
    });
  }

  @AdminOnly()
  @Post('configure')
  configure(@Body() body: ConfigureDto) {
    return this.activation.configure({
      deviceId: body.deviceId,
      manufacturerId: body.manufacturerId,
      apnPresetId: body.apnPresetId ?? null,
      apnName: body.apnName,
      apnUsername: body.apnUsername ?? '',
      apnPassword: body.apnPassword ?? '',
      serverIp: body.serverIp,
      serverPort: body.serverPort,
    });
  }
}
