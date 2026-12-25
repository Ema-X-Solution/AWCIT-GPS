import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { ImportTasksDto, SaveTaskDto, SaveTaskGroupDto, SetTaskStatusDto, TasksQuery } from './tasks.dto';
import { TasksService } from './tasks.service';

type Authed = { user: Actor };

/**
 * The tasks screen. An account reads the tasks of the vehicles shared with it;
 * adding, editing, deleting and importing are the administrator's, so the writes carry the guard
 * and the reads do not. The controller parses and delegates.
 */
@Controller('tasks')
export class TasksController {
  constructor(private readonly service: TasksService) {}

  @Get()
  list(@Req() req: Authed, @Query() query: TasksQuery) {
    return this.service.list(req.user, query);
  }

  /** The groups tab. Declared before `:id`, or «groups» would be parsed as an id. */
  @Get('groups')
  groups(@Req() req: Authed) {
    return this.service.listGroups(req.user);
  }

  @AdminOnly()
  @Post('groups')
  createGroup(@Body() dto: SaveTaskGroupDto) {
    return this.service.createGroup(dto);
  }

  @AdminOnly()
  @Patch('groups/:id')
  updateGroup(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveTaskGroupDto) {
    return this.service.updateGroup(id, dto);
  }

  @AdminOnly()
  @Delete('groups/:id')
  @HttpCode(204)
  removeGroup(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeGroup(id);
  }

  @AdminOnly()
  @Post('import')
  import(@Body() dto: ImportTasksDto) {
    return this.service.import(dto);
  }

  @Get(':id')
  one(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getFor(req.user, id);
  }

  @AdminOnly()
  @Post()
  create(@Body() dto: SaveTaskDto) {
    return this.service.create(dto);
  }

  @AdminOnly()
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveTaskDto) {
    return this.service.update(id, dto);
  }

  @AdminOnly()
  @Patch(':id/status')
  @HttpCode(204)
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetTaskStatusDto) {
    return this.service.setStatus(id, dto.status);
  }

  @AdminOnly()
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}
