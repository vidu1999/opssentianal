import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private mode: 'sqlite' | 'postgres' = 'sqlite';
  private sqlite?: DatabaseSync;
  private pgPool?: Pool;
  private initialized = false;

  public getDialect(): 'sqlite' | 'postgres' {
    return this.mode;
  }

  async onModuleInit(): Promise<void> {
    if (this.initialized) return;
    const dbUrl = process.env.DATABASE_URL || 'file:./data/opssentinel.sqlite';
    if (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://')) {
      this.mode = 'postgres';
      this.pgPool = new Pool({ connectionString: dbUrl, max: 10 });
    } else {
      this.mode = 'sqlite';
      const rawPath = dbUrl.replace(/^file:/, '');
      const resolvedPath =
        rawPath === ':memory:' ? ':memory:' : path.resolve(process.cwd(), rawPath);
      if (resolvedPath !== ':memory:') {
        fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
      }
      this.sqlite = new DatabaseSync(resolvedPath);
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
      this.sqlite.exec('PRAGMA foreign_keys = ON;');
      this.sqlite.exec('PRAGMA synchronous = NORMAL;');
    }

    await this.runMigrations();
    this.initialized = true;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
    }
    if (this.sqlite) {
      try {
        this.sqlite.close();
      } catch {
        // already closed
      }
    }
  }

  private convertPlaceholders(sql: string): string {
    if (this.mode === 'sqlite') return sql;
    let idx = 0;
    return sql.replace(/\?/g, () => `$${++idx}`);
  }

  public async execute(sql: string, params: unknown[] = []): Promise<void> {
    if (this.mode === 'sqlite') {
      const stmt = this.sqlite!.prepare(sql);
      stmt.run(...(params as any[]));
    } else {
      await this.pgPool!.query(this.convertPlaceholders(sql), params);
    }
  }

  public async queryAll<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (this.mode === 'sqlite') {
      const stmt = this.sqlite!.prepare(sql);
      return stmt.all(...(params as any[])) as unknown as T[];
    }
    const res = await this.pgPool!.query(this.convertPlaceholders(sql), params);
    return res.rows as T[];
  }

  public async queryOne<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  private async runMigrations(): Promise<void> {
    const migrationFile = path.resolve(
      __dirname,
      '../../prisma/migrations/20261205000000_init/migration.sql',
    );
    const coreDdl = fs.readFileSync(migrationFile, 'utf8');
    const telemetryDdl = `
      CREATE TABLE IF NOT EXISTS telemetry_metrics (
        id TEXT PRIMARY KEY,
        organisation_id TEXT NOT NULL,
        application_id TEXT,
        service_name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'production',
        metric_name TEXT NOT NULL,
        metric_type TEXT NOT NULL DEFAULT 'gauge',
        value REAL NOT NULL,
        unit TEXT NOT NULL DEFAULT 'count',
        labels_json TEXT NOT NULL DEFAULT '{}',
        recorded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_metrics_org_name_time
        ON telemetry_metrics (organisation_id, metric_name, recorded_at);
      CREATE INDEX IF NOT EXISTS idx_metrics_org_service_time
        ON telemetry_metrics (organisation_id, service_name, recorded_at);

      CREATE TABLE IF NOT EXISTS telemetry_logs (
        id TEXT PRIMARY KEY,
        organisation_id TEXT NOT NULL,
        application_id TEXT,
        service_name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'production',
        severity TEXT NOT NULL,
        message TEXT NOT NULL,
        signature TEXT NOT NULL,
        trace_id TEXT,
        span_id TEXT,
        correlation_id TEXT,
        exception_type TEXT,
        stack_trace TEXT,
        prompt_injection_flag INTEGER NOT NULL DEFAULT 0,
        attributes_json TEXT NOT NULL DEFAULT '{}',
        recorded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_logs_org_time
        ON telemetry_logs (organisation_id, recorded_at);
      CREATE INDEX IF NOT EXISTS idx_logs_org_trace
        ON telemetry_logs (organisation_id, trace_id);
      CREATE INDEX IF NOT EXISTS idx_logs_org_sig
        ON telemetry_logs (organisation_id, signature);

      CREATE TABLE IF NOT EXISTS telemetry_spans (
        id TEXT PRIMARY KEY,
        organisation_id TEXT NOT NULL,
        application_id TEXT,
        trace_id TEXT NOT NULL,
        span_id TEXT NOT NULL,
        parent_span_id TEXT,
        service_name TEXT NOT NULL,
        peer_service TEXT,
        peer_type TEXT,
        environment TEXT NOT NULL DEFAULT 'production',
        operation_name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'SERVER',
        status_code TEXT NOT NULL DEFAULT 'OK',
        http_status_code INTEGER,
        status_message TEXT,
        start_time TEXT NOT NULL,
        duration_ms REAL NOT NULL,
        attributes_json TEXT NOT NULL DEFAULT '{}',
        events_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE INDEX IF NOT EXISTS idx_spans_org_trace
        ON telemetry_spans (organisation_id, trace_id);
      CREATE INDEX IF NOT EXISTS idx_spans_org_time
        ON telemetry_spans (organisation_id, start_time);

      CREATE TABLE IF NOT EXISTS infrastructure_snapshots (
        id TEXT PRIMARY KEY,
        organisation_id TEXT NOT NULL,
        application_id TEXT,
        host_name TEXT NOT NULL,
        service_name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'production',
        container_id TEXT NOT NULL,
        container_status TEXT NOT NULL DEFAULT 'running',
        process_healthy INTEGER NOT NULL DEFAULT 1,
        cpu_percent REAL NOT NULL,
        memory_percent REAL NOT NULL,
        memory_used_mb REAL NOT NULL,
        memory_total_mb REAL NOT NULL,
        disk_percent REAL NOT NULL,
        network_rx_kbps REAL NOT NULL,
        network_tx_kbps REAL NOT NULL,
        uptime_seconds REAL NOT NULL DEFAULT 0,
        recorded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_infra_org_service_time
        ON infrastructure_snapshots (organisation_id, service_name, recorded_at);
    `;

    const fullSql = `${coreDdl}\n${telemetryDdl}`;
    if (this.mode === 'sqlite') {
      this.sqlite!.exec(fullSql);
    } else {
      const statements = fullSql
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('--'));
      for (const stmt of statements) {
        await this.pgPool!.query(stmt);
      }
    }
  }
}
