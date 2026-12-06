import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateOrganisationSchema,
  InviteMemberSchema,
  UpdateMemberRoleSchema,
  UpdateNotificationSettingsSchema,
  UpdateOrganisationSettingsSchema,
} from '@opssentinel/api-contracts';
import { OrganisationsService } from './organisations.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1')
@UseGuards(AuthAndTenantGuard)
export class OrganisationsController {
  constructor(private readonly orgsService: OrganisationsService) {}

  @Get('organisations')
  @RequirePermission('org:read')
  async list(@CurrentUser() user: AuthenticatedPrincipal) {
    const items = await this.orgsService.listForUser(user.userId);
    return { items };
  }

  @Post('organisations')
  async create(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(CreateOrganisationSchema, body);
    return this.orgsService.createOrganisation(user, dto);
  }

  @Get('organisations/current')
  @RequirePermission('org:read')
  async current(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.orgsService.getOrganisation(user.organisationId);
  }

  @Patch('organisations/current')
  @RequirePermission('org:write')
  async updateCurrent(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(UpdateOrganisationSettingsSchema, body);
    return this.orgsService.updateOrganisation(user, dto);
  }

  @Get('team')
  @RequirePermission('org:read')
  async listTeam(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.orgsService.listTeam(user.organisationId);
  }

  @Post('team/invitations')
  @RequirePermission('org:members:manage')
  async invite(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(InviteMemberSchema, body);
    return this.orgsService.inviteMember(user, dto);
  }

  @Post('team/invitations/:token/accept')
  async acceptInvitation(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('token') token: string,
  ) {
    return this.orgsService.acceptInvitation(user, token);
  }

  @Delete('team/invitations/:id')
  @RequirePermission('org:members:manage')
  async revokeInvitation(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    return this.orgsService.revokeInvitation(user, id);
  }

  @Patch('team/members/:memberId/role')
  @RequirePermission('org:members:manage')
  async updateMemberRole(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('memberId') memberId: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(UpdateMemberRoleSchema, body);
    return this.orgsService.updateMemberRole(user, memberId, dto.role);
  }

  @Get('settings')
  @RequirePermission('org:read')
  async getSettings(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.orgsService.getSettings(user);
  }

  @Patch('settings/notifications')
  @RequirePermission('settings:write')
  async updateNotifications(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(UpdateNotificationSettingsSchema, body);
    return this.orgsService.updateNotificationSettings(user, dto);
  }
}
