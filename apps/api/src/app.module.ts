import { Module } from '@nestjs/common';
import { DatabaseService } from './database/database.service';
import { SeedService } from './database/seed.service';
import { QueueAndCacheService } from './common/queue.service';
import {
  AuthAndTenantGuard,
  IngestionKeyGuard,
  RateLimitService,
} from './common/auth.context';
import { AuditService } from './audit/audit.service';
import { AuditController } from './audit/audit.controller';
import { RealtimeService } from './realtime/realtime.service';
import { RealtimeController } from './realtime/realtime.controller';
import { AuthService } from './auth/auth.service';
import { AuthController } from './auth/auth.controller';
import { OrganisationsService } from './organisations/organisations.service';
import { OrganisationsController } from './organisations/organisations.controller';
import { ApplicationsService } from './applications/applications.service';
import { ApplicationsController } from './applications/applications.controller';
import { TelemetryService } from './telemetry/telemetry.service';
import { TelemetryController } from './telemetry/telemetry.controller';
import { IncidentsService } from './incidents/incidents.service';
import { IncidentsController } from './incidents/incidents.controller';
import { AlertsService } from './alerts/alerts.service';
import { AlertsController } from './alerts/alerts.controller';
import { AiInvestigationService } from './ai/ai.service';
import { AiInvestigationController } from './ai/ai.controller';
import { RemediationService } from './remediation/remediation.service';
import { RemediationController } from './remediation/remediation.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { AnalyticsController } from './analytics/analytics.controller';
import { DemoChaosService } from './demo/demo.service';
import { DemoChaosController } from './demo/demo.controller';

@Module({
  controllers: [
    RealtimeController,
    AuthController,
    OrganisationsController,
    ApplicationsController,
    TelemetryController,
    AlertsController,
    IncidentsController,
    AiInvestigationController,
    RemediationController,
    AnalyticsController,
    AuditController,
    DemoChaosController,
  ],
  providers: [
    DatabaseService,
    SeedService,
    QueueAndCacheService,
    RateLimitService,
    AuthAndTenantGuard,
    IngestionKeyGuard,
    AuditService,
    RealtimeService,
    AuthService,
    OrganisationsService,
    ApplicationsService,
    TelemetryService,
    IncidentsService,
    AlertsService,
    AiInvestigationService,
    RemediationService,
    AnalyticsService,
    DemoChaosService,
  ],
})
export class AppModule {}
