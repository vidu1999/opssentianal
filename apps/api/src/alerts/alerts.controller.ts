import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CreateAlertRuleSchema, UpdateAlertRuleSchema } from '@opssentinel/api-contracts';
import { AlertsService } from './alerts.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/alerts')
@UseGuards(AuthAndTenantGuard)
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  @Get('rules')
  @RequirePermission('alerts:read')
  async listRules(@CurrentUser() user: AuthenticatedPrincipal) {
    const items = await this.alertsService.listRules(user.organisationId);
    return { items };
  }

  @Post('rules')
  @RequirePermission('alerts:write')
  async createRule(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(CreateAlertRuleSchema, body);
    return this.alertsService.createRule(user, dto);
  }

  @Patch('rules/:id')
  @RequirePermission('alerts:write')
  async updateRule(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(UpdateAlertRuleSchema, body);
    return this.alertsService.updateRule(user, id, dto);
  }

  @Get('events')
  @RequirePermission('alerts:read')
  async listEvents(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('severity') severity?: string,
    @Query('limit') limit?: string,
  ) {
    const items = await this.alertsService.listEvents(user.organisationId, {
      status,
      severity,
      limit: limit ? Number(limit) : 100,
    });
    return { items };
  }

  @Post('events/:id/acknowledge')
  @HttpCode(200)
  @RequirePermission('alerts:acknowledge')
  async acknowledge(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.alertsService.acknowledgeEvent(user, id);
  }

  @Post('events/:id/resolve')
  @HttpCode(200)
  @RequirePermission('alerts:acknowledge')
  async resolve(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.alertsService.resolveEvent(user, id);
  }

  @Post('evaluate')
  @HttpCode(200)
  @RequirePermission('alerts:write')
  async evaluateNow(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.alertsService.evaluateOrganisationRules(user.organisationId);
  }
}
