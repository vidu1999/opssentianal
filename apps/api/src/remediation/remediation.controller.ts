import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateRemediationRequestSchema,
  DecideRemediationSchema,
} from '@opssentinel/api-contracts';
import { ALLOWLISTED_REMEDIATION_ACTIONS } from '@opssentinel/shared-types';
import { RemediationService } from './remediation.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/remediation')
@UseGuards(AuthAndTenantGuard)
export class RemediationController {
  constructor(private readonly remediationService: RemediationService) {}

  @Get('allowlist')
  @RequirePermission('remediation:read')
  getAllowlist() {
    return {
      defaultMode: 'SIMULATION',
      actions: ALLOWLISTED_REMEDIATION_ACTIONS,
    };
  }

  @Get('requests')
  @RequirePermission('remediation:read')
  async list(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('status') status?: string,
  ) {
    const items = await this.remediationService.list(user.organisationId, status);
    return { items };
  }

  @Post('requests')
  @RequirePermission('remediation:request')
  async create(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(CreateRemediationRequestSchema, body);
    return this.remediationService.createRequest(user, dto);
  }

  @Post('requests/:id/decide')
  @HttpCode(200)
  @RequirePermission('remediation:approve')
  async decide(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = validateWithZod(DecideRemediationSchema, body);
    return this.remediationService.decideAndExecute(user, id, dto.decision, dto.comment);
  }

  @Post('requests/:id/rollback')
  @HttpCode(200)
  @RequirePermission('remediation:approve')
  async rollback(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    return this.remediationService.rollbackRemediation(user, id);
  }
}
