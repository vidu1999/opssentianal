import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IngestInfraBatchSchema,
  IngestLogsBatchSchema,
  IngestMetricsBatchSchema,
  IngestTracesBatchSchema,
} from '@opssentinel/api-contracts';
import { TelemetryService } from './telemetry.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentIngestion,
  CurrentUser,
  IngestionKeyGuard,
  RequirePermission,
  type AuthenticatedPrincipal,
  type IngestionPrincipal,
} from '../common/auth.context';

@Controller()
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  // --- Prometheus Scrape Exposition ---
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async prometheusScrape() {
    return this.telemetryService.renderPrometheusMetrics();
  }

  // --- Secure SDK / OTLP Ingestion Endpoints ---
  @Post('api/v1/ingest/metrics')
  @HttpCode(202)
  @UseGuards(IngestionKeyGuard)
  async ingestMetrics(@CurrentIngestion() ingestion: IngestionPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(IngestMetricsBatchSchema, body);
    return this.telemetryService.ingestMetrics(ingestion, dto.metrics);
  }

  @Post('api/v1/ingest/logs')
  @HttpCode(202)
  @UseGuards(IngestionKeyGuard)
  async ingestLogs(@CurrentIngestion() ingestion: IngestionPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(IngestLogsBatchSchema, body);
    return this.telemetryService.ingestLogs(ingestion, dto.logs);
  }

  @Post('api/v1/ingest/traces')
  @HttpCode(202)
  @UseGuards(IngestionKeyGuard)
  async ingestTraces(@CurrentIngestion() ingestion: IngestionPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(IngestTracesBatchSchema, body);
    return this.telemetryService.ingestTraces(ingestion, dto.spans);
  }

  @Post('api/v1/ingest/infrastructure')
  @HttpCode(202)
  @UseGuards(IngestionKeyGuard)
  async ingestInfra(@CurrentIngestion() ingestion: IngestionPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(IngestInfraBatchSchema, body);
    return this.telemetryService.ingestInfrastructure(ingestion, dto.snapshots);
  }

  // --- Authenticated Tenant-Isolated Query Endpoints ---
  @Get('api/v1/infrastructure/overview')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async infraOverview(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('rangeMinutes') rangeMinutes?: string,
  ) {
    return this.telemetryService.getInfrastructureOverview(
      user.organisationId,
      rangeMinutes ? Number(rangeMinutes) : 60,
    );
  }

  @Get('api/v1/metrics/catalog')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async metricsCatalog(@CurrentUser() user: AuthenticatedPrincipal) {
    const items = await this.telemetryService.getMetricsCatalog(user.organisationId);
    return { items };
  }

  @Get('api/v1/metrics/query')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async queryMetrics(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('metricName') metricName?: string,
    @Query('serviceName') serviceName?: string,
    @Query('environment') environment?: string,
    @Query('rangeMinutes') rangeMinutes?: string,
  ) {
    return this.telemetryService.queryMetrics(user.organisationId, {
      metricName,
      serviceName,
      environment,
      rangeMinutes: rangeMinutes ? Number(rangeMinutes) : 60,
    });
  }

  @Get('api/v1/logs/search')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async searchLogs(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('severity') severity?: string,
    @Query('serviceName') serviceName?: string,
    @Query('environment') environment?: string,
    @Query('traceId') traceId?: string,
    @Query('search') search?: string,
    @Query('rangeMinutes') rangeMinutes?: string,
    @Query('limit') limit?: string,
  ) {
    const items = await this.telemetryService.searchLogs(user.organisationId, {
      severity,
      serviceName,
      environment,
      traceId,
      search,
      rangeMinutes: rangeMinutes ? Number(rangeMinutes) : 120,
      limit: limit ? Number(limit) : 150,
    });
    return { items };
  }

  @Get('api/v1/logs/error-groups')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async errorGroups(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('rangeMinutes') rangeMinutes?: string,
  ) {
    const items = await this.telemetryService.getLogErrorGroups(
      user.organisationId,
      rangeMinutes ? Number(rangeMinutes) : 180,
    );
    return { items };
  }

  @Get('api/v1/traces/search')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async searchTraces(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('serviceName') serviceName?: string,
    @Query('statusCode') statusCode?: string,
    @Query('minDurationMs') minDurationMs?: string,
    @Query('rangeMinutes') rangeMinutes?: string,
    @Query('limit') limit?: string,
  ) {
    const items = await this.telemetryService.searchTraces(user.organisationId, {
      serviceName,
      statusCode,
      minDurationMs: minDurationMs ? Number(minDurationMs) : undefined,
      rangeMinutes: rangeMinutes ? Number(rangeMinutes) : 120,
      limit: limit ? Number(limit) : 80,
    });
    return { items };
  }

  @Get('api/v1/traces/:traceId')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async traceDetail(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('traceId') traceId: string,
  ) {
    return this.telemetryService.getTraceDetail(user.organisationId, traceId);
  }

  @Get('api/v1/dependencies/map')
  @UseGuards(AuthAndTenantGuard)
  @RequirePermission('telemetry:read')
  async dependencyMap(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('rangeMinutes') rangeMinutes?: string,
  ) {
    return this.telemetryService.buildDependencyMap(
      user.organisationId,
      rangeMinutes ? Number(rangeMinutes) : 60,
    );
  }
}
