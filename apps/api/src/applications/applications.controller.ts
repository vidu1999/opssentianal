import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateApplicationSchema,
  CreateEnvironmentSchema,
  CreateIngestionCredentialSchema,
  RecordDeploymentSchema,
} from '@opssentinel/api-contracts';
import { ApplicationsService } from './applications.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/applications')
@UseGuards(AuthAndTenantGuard)
export class ApplicationsController {
  constructor(private readonly appsService: ApplicationsService) {}

  @Get()
  @RequirePermission('apps:read')
  async list(@CurrentUser() user: AuthenticatedPrincipal) {
    const items = await this.appsService.list(user.organisationId);
    return { items };
  }

  @Post()
  @RequirePermission('apps:write')
  async create(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(CreateApplicationSchema, body);
    return this.appsService.create(user, dto);
  }

  @Get(':id')
  @RequirePermission('apps:read')
  async getById(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.appsService.getById(user.organisationId, id);
  }

  @Post(':id/environments')
  @RequirePermission('apps:write')
  async createEnvironment(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(CreateEnvironmentSchema, body);
    return this.appsService.createEnvironment(user, id, dto);
  }

  @Post(':id/credentials')
  @RequirePermission('apps:credentials:manage')
  async createCredential(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(CreateIngestionCredentialSchema, body);
    return this.appsService.createCredential(user, id, dto);
  }

  @Delete(':id/credentials/:credentialId')
  @RequirePermission('apps:credentials:manage')
  async revokeCredential(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Param('credentialId') credentialId: string,
  ) {
    return this.appsService.revokeCredential(user, id, credentialId);
  }

  @Post(':id/deployments')
  @RequirePermission('apps:write')
  async recordDeployment(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(RecordDeploymentSchema, body);
    return this.appsService.recordDeployment(user, id, dto);
  }
}
