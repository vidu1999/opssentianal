import { z } from 'zod';

// --- Auth & Session Schemas ---
export const RegisterSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.toLowerCase().trim()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must contain an uppercase letter')
    .regex(/[a-z]/, 'Password must contain a lowercase letter')
    .regex(/[0-9]/, 'Password must contain a digit'),
  fullName: z.string().min(2).max(120).trim(),
  organisationName: z.string().min(2).max(100).trim().optional(),
});

export const LoginSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1).max(128),
});

export const RefreshTokenSchema = z.object({
  refreshToken: z.string().min(16).max(512).optional(),
});

export const ForgotPasswordSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.toLowerCase().trim()),
});

export const ResetPasswordSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/)
    .regex(/[a-z]/)
    .regex(/[0-9]/),
});

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/)
    .regex(/[a-z]/)
    .regex(/[0-9]/),
});

export const UpdateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).trim(),
  avatarUrl: z.string().url().max(512).optional().nullable(),
});

// --- Organisation & RBAC Schemas ---
export const CreateOrganisationSchema = z.object({
  name: z.string().min(2).max(100).trim(),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens')
    .optional(),
  telemetryRetentionDays: z.number().int().min(1).max(90).default(7),
  logRetentionDays: z.number().int().min(1).max(90).default(14),
  traceRetentionDays: z.number().int().min(1).max(90).default(7),
});

export const UpdateOrganisationSettingsSchema = z.object({
  name: z.string().min(2).max(100).trim().optional(),
  telemetryRetentionDays: z.number().int().min(1).max(90).optional(),
  logRetentionDays: z.number().int().min(1).max(90).optional(),
  traceRetentionDays: z.number().int().min(1).max(90).optional(),
});

export const InviteMemberSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.toLowerCase().trim()),
  role: z.enum(['ORG_OWNER', 'ORG_ADMIN', 'ENGINEER', 'VIEWER']),
});

export const UpdateMemberRoleSchema = z.object({
  role: z.enum(['ORG_OWNER', 'ORG_ADMIN', 'ENGINEER', 'VIEWER']),
});

// --- Application Registry & Credentials ---
export const CreateApplicationSchema = z.object({
  name: z.string().min(2).max(100).trim(),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  serviceNamespace: z.string().min(1).max(80).default('default'),
  language: z.string().min(1).max(40).default('TypeScript'),
  framework: z.string().min(1).max(60).default('Node.js'),
  repositoryUrl: z.string().url().optional().or(z.literal('')),
  ownerTeam: z.string().min(1).max(80).default('Platform Engineering'),
  description: z.string().max(500).default(''),
  environments: z.array(z.string().min(2).max(32)).default(['production', 'staging']),
});

export const CreateEnvironmentSchema = z.object({
  name: z.string().min(2).max(40).trim(),
  region: z.string().min(2).max(40).default('local-1'),
  currentVersion: z.string().min(1).max(40).default('v1.0.0'),
});

export const CreateIngestionCredentialSchema = z.object({
  name: z.string().min(2).max(80).trim(),
  environmentId: z.string().min(1).optional(),
  scopes: z
    .array(z.enum(['metrics:write', 'logs:write', 'traces:write', 'infra:write']))
    .min(1)
    .default(['metrics:write', 'logs:write', 'traces:write', 'infra:write']),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const RecordDeploymentSchema = z.object({
  environmentId: z.string().min(1),
  version: z.string().min(1).max(64),
  gitSha: z.string().min(4).max(64).default('HEAD'),
  changelog: z.string().max(1000).default(''),
  triggeredBy: z.string().max(120).default('CI/CD Pipeline'),
});

// --- Telemetry Ingestion Schemas ---
export const MetricPointInputSchema = z.object({
  name: z.string().min(1).max(120),
  value: z.number().finite(),
  unit: z.string().max(32).default('count'),
  metricType: z.enum(['gauge', 'counter', 'histogram']).default('gauge'),
  serviceName: z.string().min(1).max(80).optional(),
  environment: z.string().max(40).default('production'),
  labels: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  timestamp: z.string().datetime().optional(),
});

export const IngestMetricsBatchSchema = z.object({
  metrics: z.array(MetricPointInputSchema).min(1).max(500),
});

export const LogEntryInputSchema = z.object({
  severity: z.enum(['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']).default('INFO'),
  message: z.string().min(1).max(8000),
  serviceName: z.string().min(1).max(80).optional(),
  environment: z.string().max(40).default('production'),
  traceId: z.string().max(64).optional().nullable(),
  spanId: z.string().max(32).optional().nullable(),
  correlationId: z.string().max(64).optional().nullable(),
  exceptionType: z.string().max(120).optional().nullable(),
  stackTrace: z.string().max(12000).optional().nullable(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  timestamp: z.string().datetime().optional(),
});

export const IngestLogsBatchSchema = z.object({
  logs: z.array(LogEntryInputSchema).min(1).max(500),
});

export const TraceSpanInputSchema = z.object({
  traceId: z.string().min(8).max(64),
  spanId: z.string().min(8).max(32),
  parentSpanId: z.string().max(32).optional().nullable(),
  serviceName: z.string().min(1).max(80),
  peerService: z.string().max(80).optional().nullable(),
  peerType: z.enum(['SERVICE', 'DATABASE', 'CACHE', 'EXTERNAL']).optional().nullable(),
  environment: z.string().max(40).default('production'),
  operationName: z.string().min(1).max(160),
  kind: z.enum(['SERVER', 'CLIENT', 'INTERNAL', 'PRODUCER', 'CONSUMER']).default('SERVER'),
  statusCode: z.enum(['OK', 'ERROR', 'UNSET']).default('OK'),
  httpStatusCode: z.number().int().optional().nullable(),
  statusMessage: z.string().max(500).optional().nullable(),
  startTime: z.string().datetime(),
  durationMs: z.number().nonnegative(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  events: z
    .array(
      z.object({
        name: z.string().max(120),
        timestamp: z.string().optional(),
        attributes: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .default([]),
});

export const IngestTracesBatchSchema = z.object({
  spans: z.array(TraceSpanInputSchema).min(1).max(500),
});

export const InfraSnapshotInputSchema = z.object({
  hostName: z.string().min(1).max(120),
  serviceName: z.string().min(1).max(80),
  environment: z.string().max(40).default('production'),
  containerId: z.string().max(80).default('local-proc'),
  containerStatus: z.enum(['running', 'degraded', 'unhealthy', 'restarting', 'stopped']).default('running'),
  processHealthy: z.boolean().default(true),
  cpuPercent: z.number().min(0).max(100),
  memoryPercent: z.number().min(0).max(100),
  memoryUsedMb: z.number().nonnegative(),
  memoryTotalMb: z.number().positive().default(16384),
  diskPercent: z.number().min(0).max(100),
  networkRxKbps: z.number().nonnegative(),
  networkTxKbps: z.number().nonnegative(),
  uptimeSeconds: z.number().nonnegative().default(0),
  timestamp: z.string().datetime().optional(),
});

export const IngestInfraBatchSchema = z.object({
  snapshots: z.array(InfraSnapshotInputSchema).min(1).max(100),
});

// --- Alert Rule Schemas ---
export const CreateAlertRuleSchema = z.object({
  name: z.string().min(3).max(120).trim(),
  description: z.string().max(500).default(''),
  applicationId: z.string().optional().nullable(),
  environment: z.string().max(40).default('production'),
  ruleType: z.enum(['METRIC_THRESHOLD', 'ERROR_RATE', 'LATENCY_P95', 'RESOURCE_USAGE', 'AVAILABILITY']),
  metricName: z.string().min(1).max(120),
  operator: z.enum(['GT', 'GTE', 'LT', 'LTE', 'EQ']).default('GT'),
  threshold: z.number().finite(),
  windowSeconds: z.number().int().min(15).max(3600).default(120),
  cooldownSeconds: z.number().int().min(15).max(86400).default(180),
  severity: z.enum(['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW']).default('SEV2_HIGH'),
  autoCreateIncident: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

export const UpdateAlertRuleSchema = CreateAlertRuleSchema.partial();

// --- Incident Schemas ---
export const CreateIncidentSchema = z.object({
  title: z.string().min(4).max(200).trim(),
  summary: z.string().min(4).max(2000).trim(),
  applicationId: z.string().optional().nullable(),
  environment: z.string().max(40).default('production'),
  severity: z.enum(['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW']),
});

export const UpdateIncidentSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATING', 'RESOLVED', 'CLOSED']).optional(),
  severity: z.enum(['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW']).optional(),
  rootCauseSummary: z.string().max(2000).optional(),
  resolutionNotes: z.string().max(4000).optional(),
});

export const AddIncidentNoteSchema = z.object({
  note: z.string().min(2).max(4000).trim(),
});

export const AssignIncidentSchema = z.object({
  assigneeUserId: z.string().min(1),
  role: z.enum(['COMMANDER', 'INVESTIGATOR', 'COMMUNICATIONS']).default('INVESTIGATOR'),
});

// --- Remediation Schemas ---
export const CreateRemediationRequestSchema = z.object({
  incidentId: z.string().min(1),
  recommendationId: z.string().optional().nullable(),
  actionType: z.enum([
    'RESTART_DEMO_SERVICE',
    'ROLLBACK_DEMO_DEPLOYMENT',
    'DISABLE_UNHEALTHY_INSTANCE',
    'RESET_CONNECTION_POOL',
    'TRIGGER_DIAGNOSTIC_TASK',
  ]),
  targetService: z.string().min(2).max(80),
  targetEnvironment: z.string().max(40).default('production'),
  executionMode: z.enum(['SIMULATION', 'CONTROLLED_DEMO']).default('SIMULATION'),
  parameters: z.record(z.string(), z.unknown()).default({}),
  rationale: z.string().max(1000).default(''),
});

export const DecideRemediationSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().min(2).max(1000).trim(),
});

// --- Notification Settings ---
export const UpdateNotificationSettingsSchema = z.object({
  emailEnabled: z.boolean().optional(),
  webhookEnabled: z.boolean().optional(),
  webhookUrl: z.string().url().optional().or(z.literal('')).nullable(),
  inAppEnabled: z.boolean().optional(),
  minSeverity: z.enum(['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW']).optional(),
  digestFrequency: z.enum(['IMMEDIATE', 'HOURLY', 'DAILY']).optional(),
});

// --- Demo Chaos Control ---
export const TriggerChaosScenarioSchema = z.object({
  scenarioId: z.enum([
    'normal',
    'latency_spike',
    'http_500_storm',
    'db_connection_exhaustion',
    'memory_pressure',
    'service_unavailability',
    'dependency_failure',
  ]),
});
