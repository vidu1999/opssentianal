import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AddIncidentNoteSchema,
  AssignIncidentSchema,
  CreateIncidentSchema,
  UpdateIncidentSchema,
} from '@opssentinel/api-contracts';
import { IncidentsService } from './incidents.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/incidents')
@UseGuards(AuthAndTenantGuard)
export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get()
  @RequirePermission('incidents:read')
  async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('severity') severity?: string,
    @Query('applicationId') applicationId?: string,
  ) {
    return this.incidentsService.list(user.organisationId, {
      status,
      severity,
      applicationId,
    });
  }

  @Post()
  @RequirePermission('incidents:write')
  async create(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(CreateIncidentSchema, body);
    return this.incidentsService.createManual(user, dto);
  }

  @Get(':id')
  @RequirePermission('incidents:read')
  async getById(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.incidentsService.getById(user.organisationId, id);
  }

  @Patch(':id')
  @RequirePermission('incidents:write')
  async update(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(UpdateIncidentSchema, body);
    return this.incidentsService.updateIncident(user, id, dto);
  }

  @Post(':id/notes')
  @RequirePermission('incidents:write')
  async addNote(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(AddIncidentNoteSchema, body);
    return this.incidentsService.addNote(user, id, dto.note);
  }

  @Post(':id/assignments')
  @RequirePermission('incidents:write')
  async assign(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(AssignIncidentSchema, body);
    return this.incidentsService.assignMember(user, id, dto.assigneeUserId, dto.role);
  }
}
