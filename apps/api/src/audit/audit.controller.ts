import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuditService } from './audit.service';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/audit-logs')
@UseGuards(AuthAndTenantGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('audit:read')
  async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('action') action?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    const items = await this.auditService.list(user.organisationId, {
      action,
      status,
      search,
      limit: limit ? Number(limit) : 100,
    });
    return { items };
  }

  @Get('verify')
  @RequirePermission('audit:read')
  async verify(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.auditService.verifyIntegrity(user.organisationId);
  }
}
