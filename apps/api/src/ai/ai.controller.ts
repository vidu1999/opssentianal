import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AiInvestigationService } from './ai.service';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1')
@UseGuards(AuthAndTenantGuard)
export class AiInvestigationController {
  constructor(private readonly aiService: AiInvestigationService) {}

  @Post('incidents/:id/investigate')
  @HttpCode(200)
  @RequirePermission('ai:investigate')
  async investigateIncident(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    return this.aiService.runInvestigation(user, id);
  }

  @Get('incidents/:id/ai-report')
  @RequirePermission('incidents:read')
  async getLatestIncidentReport(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    const report = await this.aiService.getLatestForIncident(user.organisationId, id);
    return { report };
  }

  @Get('ai-investigations')
  @RequirePermission('incidents:read')
  async listRuns(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('incidentId') incidentId?: string,
  ) {
    const items = await this.aiService.listRuns(user.organisationId, incidentId);
    return { items };
  }

  @Get('ai-investigations/:runId')
  @RequirePermission('incidents:read')
  async getRunById(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('runId') runId: string,
  ) {
    return this.aiService.getRunById(user.organisationId, runId);
  }
}
