import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CameraModelsQuery, CreateCameraModelDto, UpdateCameraModelDto } from './cameras.dto';
import { VehicleCamerasService } from './vehicle-cameras.service';

/** The camera models the dialog offers, the platform's own catalogue. */
@Controller('camera-models')
export class CameraModelsController {
  constructor(private readonly cameras: VehicleCamerasService) {}

  @Get() list(@Query() query: CameraModelsQuery) { return this.cameras.listModels(query); }

  @AdminOnly() @Post() create(@Body() dto: CreateCameraModelDto) { return this.cameras.createModel(dto); }

  @AdminOnly() @Patch(':id')
  rename(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCameraModelDto) {
    return this.cameras.renameModel(id, dto);
  }

  @AdminOnly() @Delete(':id') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) { await this.cameras.removeModel(id); }
}
