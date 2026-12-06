import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { TriggerChaosScenarioSchema } from '@opssentinel/api-contracts';
import { DemoChaosService } from './demo.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  RequirePermission,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1/demo')
@UseGuards(AuthAndTenantGuard)
export class DemoChaosController {
  constructor(private readonly demoService: DemoChaosService) {}

  @Get('scenarios')
  @RequirePermission('telemetry:read')
  getScenarios() {
    return this.demoService.getStatus();
  }

  @Post('trigger')
  @HttpCode(200)
  @RequirePermission('demo:control')
  async trigger(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(TriggerChaosScenarioSchema, body);
    return this.demoService.triggerScenario(user, dto.scenarioId);
  }
}
