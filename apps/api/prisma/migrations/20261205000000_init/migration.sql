-- OpsSentinel Initial PostgreSQL Migration (20261205000000_init)
-- Matches prisma/schema.prisma and DatabaseService SQLite/Postgres portable DDL.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  platform_role TEXT NOT NULL DEFAULT 'USER',
  email_verified_at TEXT,
  password_reset_token_hash TEXT,
  password_reset_expires_at TEXT,
  last_login_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan_tier TEXT NOT NULL DEFAULT 'ENTERPRISE_LOCAL',
  telemetry_retention_days INTEGER NOT NULL DEFAULT 7,
  log_retention_days INTEGER NOT NULL DEFAULT 14,
  trace_retention_days INTEGER NOT NULL DEFAULT 7,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  organisation_id TEXT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS organisation_members (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_name TEXT NOT NULL,
  invited_by_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  joined_at TEXT NOT NULL,
  UNIQUE (organisation_id, user_id)
);

CREATE TABLE IF NOT EXISTS organisation_invitations (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organisation_id TEXT,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  token_family TEXT NOT NULL,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  replaced_by_session_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS monitored_applications (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  service_namespace TEXT NOT NULL DEFAULT 'default',
  language TEXT NOT NULL DEFAULT 'TypeScript',
  framework TEXT NOT NULL DEFAULT 'Node.js',
  repository_url TEXT,
  owner_team TEXT NOT NULL DEFAULT 'Platform',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  last_telemetry_at TEXT,
  instrumentation_config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (organisation_id, slug)
);

CREATE TABLE IF NOT EXISTS application_environments (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL REFERENCES monitored_applications(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'local-1',
  current_version TEXT NOT NULL DEFAULT 'v1.0.0',
  deployed_at TEXT,
  health_status TEXT NOT NULL DEFAULT 'HEALTHY',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (application_id, slug)
);

CREATE TABLE IF NOT EXISTS ingestion_credentials (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL REFERENCES monitored_applications(id) ON DELETE CASCADE,
  environment_id TEXT,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployment_events (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL REFERENCES monitored_applications(id) ON DELETE CASCADE,
  environment_id TEXT NOT NULL,
  version TEXT NOT NULL,
  git_sha TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  triggered_by TEXT NOT NULL,
  deployed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  application_id TEXT,
  environment TEXT NOT NULL DEFAULT 'production',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  rule_type TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  operator TEXT NOT NULL DEFAULT 'GT',
  threshold REAL NOT NULL,
  window_seconds INTEGER NOT NULL DEFAULT 120,
  cooldown_seconds INTEGER NOT NULL DEFAULT 180,
  severity TEXT NOT NULL DEFAULT 'SEV2_HIGH',
  auto_create_incident INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_triggered_at TEXT,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  alert_rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  application_id TEXT,
  environment TEXT NOT NULL DEFAULT 'production',
  fingerprint TEXT NOT NULL,
  group_key TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'FIRING',
  observed_value REAL NOT NULL,
  threshold_value REAL NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  first_fired_at TEXT NOT NULL,
  last_fired_at TEXT NOT NULL,
  acknowledged_by_id TEXT,
  acknowledged_at TEXT,
  resolved_at TEXT,
  incident_id TEXT
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  incident_number INTEGER NOT NULL,
  application_id TEXT,
  environment TEXT NOT NULL DEFAULT 'production',
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  source TEXT NOT NULL DEFAULT 'AUTO_ALERT',
  root_cause_summary TEXT,
  resolution_notes TEXT,
  detected_at TEXT NOT NULL,
  acknowledged_at TEXT,
  resolved_at TEXT,
  mtta_seconds INTEGER,
  mttr_seconds INTEGER,
  created_by_id TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (organisation_id, incident_number)
);

CREATE TABLE IF NOT EXISTS incident_events (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  actor_type TEXT NOT NULL DEFAULT 'SYSTEM',
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS incident_assignments (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  assignee_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'INVESTIGATOR',
  assigned_at TEXT NOT NULL,
  unassigned_at TEXT
);

CREATE TABLE IF NOT EXISTS investigation_runs (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  requested_by_id TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  inference_mode TEXT NOT NULL,
  model_name TEXT NOT NULL,
  duration_ms REAL NOT NULL,
  agent_trace_json TEXT NOT NULL,
  verified_facts_json TEXT NOT NULL,
  hypotheses_json TEXT NOT NULL,
  unknown_factors_json TEXT NOT NULL,
  executive_summary TEXT NOT NULL,
  confidence_score REAL NOT NULL,
  prompt_injection_detected INTEGER NOT NULL DEFAULT 0,
  prompt_injection_notes_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS investigation_evidence (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  investigation_run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL,
  source_ref_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  summary TEXT NOT NULL,
  raw_excerpt_json TEXT NOT NULL,
  relevance_score REAL NOT NULL,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_recommendations (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  investigation_run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  priority TEXT NOT NULL,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL,
  action_type TEXT,
  target_service TEXT,
  risk_level TEXT NOT NULL,
  confidence REAL NOT NULL,
  supporting_evidence_ids_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS remediation_requests (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  recommendation_id TEXT,
  requested_by_id TEXT,
  action_type TEXT NOT NULL,
  target_service TEXT NOT NULL,
  target_environment TEXT NOT NULL DEFAULT 'production',
  execution_mode TEXT NOT NULL DEFAULT 'SIMULATION',
  parameters_json TEXT NOT NULL DEFAULT '{}',
  risk_level TEXT NOT NULL DEFAULT 'LOW',
  preconditions_json TEXT NOT NULL DEFAULT '[]',
  rollback_plan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  precondition_check_json TEXT,
  execution_output_json TEXT,
  post_health_check_json TEXT,
  executed_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS remediation_approvals (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  remediation_request_id TEXT NOT NULL REFERENCES remediation_requests(id) ON DELETE CASCADE,
  reviewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decision TEXT NOT NULL,
  comment TEXT NOT NULL,
  decided_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  sequence_num INTEGER NOT NULL DEFAULT 1,
  actor_user_id TEXT,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  status TEXT NOT NULL DEFAULT 'SUCCESS',
  ip_address TEXT,
  user_agent TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_settings (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  user_id TEXT,
  email_enabled INTEGER NOT NULL DEFAULT 1,
  webhook_enabled INTEGER NOT NULL DEFAULT 0,
  webhook_url TEXT,
  in_app_enabled INTEGER NOT NULL DEFAULT 1,
  min_severity TEXT NOT NULL DEFAULT 'SEV2_HIGH',
  digest_frequency TEXT NOT NULL DEFAULT 'IMMEDIATE',
  updated_at TEXT NOT NULL
);
