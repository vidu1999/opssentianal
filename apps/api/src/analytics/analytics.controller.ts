import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1')
@UseGuards(AuthAndTenantGuard)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('dashboard/overview')
  @RequirePermission('telemetry:read')
  async overview(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('rangeMinutes') rangeMinutes?: string,
  ) {
    return this.analyticsService.getOverviewDashboard(
      user.organisationId,
      rangeMinutes ? Number(rangeMinutes) : 60,
    );
  }

  @Get('analytics/operational')
  @RequirePermission('telemetry:read')
  async operational(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('rangeHours') rangeHours?: string,
  ) {
    return this.analyticsService.getOperationalAnalytics(
      user.organisationId,
      rangeHours ? Number(rangeHours) : 24,
    );
  }
}
