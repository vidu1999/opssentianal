import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { generateIngestionKey, newId } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private deriveConnectionStatus(lastTelemetryAt: string | null): string {
    if (!lastTelemetryAt) return 'AWAITING_TELEMETRY';
    const ageMs = Date.now() - new Date(lastTelemetryAt).getTime();
    if (ageMs < 5 * 60 * 1000) return 'CONNECTED';
    if (ageMs < 60 * 60 * 1000) return 'IDLE';
    return 'STALE';
  }

  public async list(organisationId: string) {
    const apps = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM monitored_applications WHERE organisation_id = ? ORDER BY created_at ASC`,
      [organisationId],
    );

    const envs = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM application_environments WHERE organisation_id = ?`,
      [organisationId],
    );

    return apps.map((app) => {
      const appEnvs = envs
        .filter((e) => e.application_id === app.id)
        .map((e) => ({
          id: e.id,
          name: e.name,
          slug: e.slug,
          region: e.region,
          currentVersion: e.current_version,
          deployedAt: e.deployed_at,
          healthStatus: e.health_status,
        }));

      return {
        id: app.id,
        organisationId: app.organisation_id,
        name: app.name,
        slug: app.slug,
        serviceNamespace: app.service_namespace,
        language: app.language,
        framework: app.framework,
        repositoryUrl: app.repository_url,
        ownerTeam: app.owner_team,
        description: app.description,
        status: app.status,
        connectionStatus: this.deriveConnectionStatus(app.last_telemetry_at),
        lastTelemetryAt: app.last_telemetry_at,
        environments: appEnvs,
        createdAt: app.created_at,
        updatedAt: app.updated_at,
      };
    });
  }

  public async create(
    principal: AuthenticatedPrincipal,
    input: {
      name: string;
      slug?: string;
      serviceNamespace: string;
      language: string;
      framework: string;
      repositoryUrl?: string;
      ownerTeam: string;
      description: string;
      environments: string[];
    },
  ) {
    const slug =
      input.slug ||
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

    const exists = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM monitored_applications WHERE organisation_id = ? AND slug = ?`,
      [principal.organisationId, slug],
    );
    if (exists) {
      throw new ConflictException(`Application with slug '${slug}' already exists in organisation`);
    }

    const now = new Date().toISOString();
    const appId = newId();

    await this.db.execute(
      `INSERT INTO monitored_applications (
        id, organisation_id, name, slug, service_namespace, language,
        framework, repository_url, owner_team, description, status,
        instrumentation_config_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`,
      [
        appId,
        principal.organisationId,
        input.name,
        slug,
        input.serviceNamespace,
        input.language,
        input.framework,
        input.repositoryUrl || null,
        input.ownerTeam,
        input.description,
        JSON.stringify({ samplingRatio: 1.0, logCapture: true, metricsIntervalSeconds: 15 }),
        now,
        now,
      ],
    );

    let firstEnvId: string | undefined;
    for (const envName of input.environments) {
      const envId = newId();
      if (!firstEnvId) firstEnvId = envId;
      const envSlug = envName.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      await this.db.execute(
        `INSERT INTO application_environments (
          id, organisation_id, application_id, name, slug,
          region, current_version, deployed_at, health_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'local-1', 'v1.0.0', ?, 'HEALTHY', ?, ?)`,
        [envId, principal.organisationId, appId, envName, envSlug, now, now, now],
      );
    }

    // Automatically issue an initial ingestion credential (plaintext returned once)
    const initialCredential = await this.createCredential(principal, appId, {
      name: `${slug}-default-key`,
      environmentId: firstEnvId,
      scopes: ['metrics:write', 'logs:write', 'traces:write', 'infra:write'],
    });

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'application.registered',
      resourceType: 'APPLICATION',
      resourceId: appId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { name: input.name, slug },
    });

    const detail = await this.getById(principal.organisationId, appId);
    return {
      ...detail,
      initialPlainIngestionKey: initialCredential.plainKey,
    };
  }

  public async getById(organisationId: string, appId: string) {
    const app = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM monitored_applications WHERE id = ? AND organisation_id = ?`,
      [appId, organisationId],
    );
    if (!app) throw new NotFoundException('Application not found');

    const environments = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM application_environments WHERE application_id = ? AND organisation_id = ? ORDER BY created_at ASC`,
      [appId, organisationId],
    );

    const credentials = await this.db.queryAll<Record<string, any>>(
      `SELECT id, name, key_prefix, environment_id, scopes_json, last_used_at, expires_at, revoked_at, created_at
       FROM ingestion_credentials
       WHERE application_id = ? AND organisation_id = ?
       ORDER BY created_at DESC`,
      [appId, organisationId],
    );

    const deployments = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM deployment_events WHERE application_id = ? AND organisation_id = ? ORDER BY deployed_at DESC LIMIT 20`,
      [appId, organisationId],
    );

    const integrationInstructions = this.buildIntegrationInstructions(app.slug);

    return {
      id: app.id,
      organisationId: app.organisation_id,
      name: app.name,
      slug: app.slug,
      serviceNamespace: app.service_namespace,
      language: app.language,
      framework: app.framework,
      repositoryUrl: app.repository_url,
      ownerTeam: app.owner_team,
      description: app.description,
      status: app.status,
      connectionStatus: this.deriveConnectionStatus(app.last_telemetry_at),
      lastTelemetryAt: app.last_telemetry_at,
      instrumentationConfig: JSON.parse(app.instrumentation_config_json || '{}'),
      environments: environments.map((e) => ({
        id: e.id,
        name: e.name,
        slug: e.slug,
        region: e.region,
        currentVersion: e.current_version,
        deployedAt: e.deployed_at,
        healthStatus: e.health_status,
      })),
      credentials: credentials.map((c) => ({
        id: c.id,
        name: c.name,
        keyPrefix: c.key_prefix,
        environmentId: c.environment_id,
        scopes: JSON.parse(c.scopes_json || '[]'),
        lastUsedAt: c.last_used_at,
        expiresAt: c.expires_at,
        revokedAt: c.revoked_at,
        createdAt: c.created_at,
      })),
      deployments: deployments.map((d) => ({
        id: d.id,
        environmentId: d.environment_id,
        version: d.version,
        gitSha: d.git_sha,
        changelog: d.changelog,
        triggeredBy: d.triggered_by,
        deployedAt: d.deployed_at,
      })),
      integrationInstructions,
      createdAt: app.created_at,
      updatedAt: app.updated_at,
    };
  }

  public async createEnvironment(
    principal: AuthenticatedPrincipal,
    appId: string,
    input: { name: string; region: string; currentVersion: string },
  ) {
    await this.ensureAppBelongsToOrg(principal.organisationId, appId);
    const slug = input.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    const now = new Date().toISOString();
    const id = newId();

    await this.db.execute(
      `INSERT INTO application_environments (
        id, organisation_id, application_id, name, slug, region,
        current_version, deployed_at, health_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'HEALTHY', ?, ?)`,
      [id, principal.organisationId, appId, input.name, slug, input.region, input.currentVersion, now, now, now],
    );

    return this.getById(principal.organisationId, appId);
  }

  public async createCredential(
    principal: AuthenticatedPrincipal,
    appId: string,
    input: {
      name: string;
      environmentId?: string;
      scopes: string[];
      expiresInDays?: number;
    },
  ) {
    await this.ensureAppBelongsToOrg(principal.organisationId, appId);
    const { plainKey, keyPrefix, keyHash } = generateIngestionKey();
    const id = newId();
    const now = new Date().toISOString();
    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 24 * 3600 * 1000).toISOString()
      : null;

    await this.db.execute(
      `INSERT INTO ingestion_credentials (
        id, organisation_id, application_id, environment_id, name,
        key_prefix, key_hash, scopes_json, expires_at, created_by_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        principal.organisationId,
        appId,
        input.environmentId || null,
        input.name,
        keyPrefix,
        keyHash,
        JSON.stringify(input.scopes),
        expiresAt,
        principal.userId,
        now,
      ],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'application.credential_created',
      resourceType: 'INGESTION_CREDENTIAL',
      resourceId: id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { applicationId: appId, keyPrefix, scopes: input.scopes },
    });

    return {
      id,
      name: input.name,
      keyPrefix,
      plainKey, // Shown once only; never persisted in plaintext
      scopes: input.scopes,
      expiresAt,
      createdAt: now,
    };
  }

  public async revokeCredential(
    principal: AuthenticatedPrincipal,
    appId: string,
    credentialId: string,
  ) {
    await this.ensureAppBelongsToOrg(principal.organisationId, appId);
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE ingestion_credentials
       SET revoked_at = ?
       WHERE id = ? AND application_id = ? AND organisation_id = ?`,
      [now, credentialId, appId, principal.organisationId],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'application.credential_revoked',
      resourceType: 'INGESTION_CREDENTIAL',
      resourceId: credentialId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { applicationId: appId },
    });

    return { success: true, revokedAt: now };
  }

  public async recordDeployment(
    principal: AuthenticatedPrincipal,
    appId: string,
    input: {
      environmentId: string;
      version: string;
      gitSha: string;
      changelog: string;
      triggeredBy: string;
    },
  ) {
    await this.ensureAppBelongsToOrg(principal.organisationId, appId);
    const id = newId();
    const now = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO deployment_events (
        id, organisation_id, application_id, environment_id, version, git_sha, changelog, triggered_by, deployed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        principal.organisationId,
        appId,
        input.environmentId,
        input.version,
        input.gitSha,
        input.changelog,
        input.triggeredBy,
        now,
      ],
    );

    await this.db.execute(
      `UPDATE application_environments
       SET current_version = ?, deployed_at = ?, updated_at = ?
       WHERE id = ? AND application_id = ? AND organisation_id = ?`,
      [input.version, now, now, input.environmentId, appId, principal.organisationId],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'application.deployment_recorded',
      resourceType: 'DEPLOYMENT',
      resourceId: id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { applicationId: appId, version: input.version, gitSha: input.gitSha },
    });

    return this.getById(principal.organisationId, appId);
  }

  private async ensureAppBelongsToOrg(organisationId: string, appId: string) {
    const row = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM monitored_applications WHERE id = ? AND organisation_id = ?`,
      [appId, organisationId],
    );
    if (!row) throw new NotFoundException('Application not found in organisation');
  }

  private buildIntegrationInstructions(slug: string) {
    return {
      nodeSdk: `import { OpsSentinelSDK } from '@opssentinel/config';

const telemetry = new OpsSentinelSDK({
  apiEndpoint: process.env.OPSSENTINEL_API_URL || 'http://localhost:4000',
  ingestionKey: process.env.OPSSENTINEL_INGESTION_KEY!, // Server-side env var ONLY
  serviceName: '${slug}',
  environment: 'production',
});

telemetry.recordMetric('http_request_duration_ms', 42.6, 'ms', 'histogram');
telemetry.log('INFO', 'Service started cleanly', { attributes: { version: 'v1.0.0' } });`,
      openTelemetryEnv: `OTEL_SERVICE_NAME=${slug}
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_EXPORTER_OTLP_HEADERS="x-ingestion-key=\${OPSSENTINEL_INGESTION_KEY}"
OTEL_TRACES_SAMPLER=parentbased_always_on`,
      curlExample: `curl -X POST http://localhost:4000/api/v1/ingest/metrics \\
  -H "Content-Type: application/json" \\
  -H "x-ingestion-key: \$OPSSENTINEL_INGESTION_KEY" \\
  -d '{"metrics":[{"name":"http_latency_ms","value":48.2,"unit":"ms","serviceName":"${slug}","environment":"production"}]}'`,
    };
  }
}
