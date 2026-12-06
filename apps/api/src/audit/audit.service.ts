import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { newId, sha256Hex } from '../common/crypto.util';

export interface CreateAuditLogInput {
  organisationId: string;
  actorUserId?: string | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  status?: 'SUCCESS' | 'DENIED' | 'ERROR';
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  public async record(input: CreateAuditLogInput): Promise<void> {
    const id = newId();
    const createdAt = new Date().toISOString();
    const status = input.status || 'SUCCESS';
    const detailsJson = JSON.stringify(input.details || {});

    const latest = await this.db.queryOne<{ entry_hash: string; sequence_num: number }>(
      `SELECT entry_hash, sequence_num FROM audit_logs WHERE organisation_id = ? ORDER BY sequence_num DESC LIMIT 1`,
      [input.organisationId],
    );
    const prevHash = latest?.entry_hash || 'GENESIS_00000000000000000000000000000000';
    const nextSeq = (latest?.sequence_num || 0) + 1;

    const canonical = [
      String(nextSeq),
      prevHash,
      id,
      input.organisationId,
      input.actorEmail,
      input.actorRole,
      input.action,
      input.resourceType,
      input.resourceId || '',
      status,
      detailsJson,
      createdAt,
    ].join('|');
    const entryHash = sha256Hex(canonical);

    await this.db.execute(
      `INSERT INTO audit_logs (
        id, organisation_id, sequence_num, actor_user_id, actor_email, actor_role,
        action, resource_type, resource_id, status, ip_address, user_agent,
        details_json, prev_hash, entry_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.organisationId,
        nextSeq,
        input.actorUserId ?? null,
        input.actorEmail,
        input.actorRole,
        input.action,
        input.resourceType,
        input.resourceId ?? null,
        status,
        input.ipAddress ?? null,
        input.userAgent ?? null,
        detailsJson,
        prevHash,
        entryHash,
        createdAt,
      ],
    );
  }

  public async list(
    organisationId: string,
    filters: { action?: string; status?: string; search?: string; limit?: number },
  ) {
    const clauses = ['organisation_id = ?'];
    const params: unknown[] = [organisationId];

    if (filters.action) {
      clauses.push('action = ?');
      params.push(filters.action);
    }
    if (filters.status) {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    if (filters.search) {
      clauses.push('(actor_email LIKE ? OR action LIKE ? OR resource_type LIKE ?)');
      const term = `%${filters.search}%`;
      params.push(term, term, term);
    }

    const limit = Math.min(Math.max(Number(filters.limit || 100), 1), 500);
    params.push(limit);

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY sequence_num DESC LIMIT ?`,
      params,
    );

    return rows.map((r) => ({
      id: r.id,
      sequenceNum: Number(r.sequence_num),
      organisationId: r.organisation_id,
      actorUserId: r.actor_user_id,
      actorEmail: r.actor_email,
      actorRole: r.actor_role,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      status: r.status,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      details: JSON.parse(r.details_json || '{}'),
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
      createdAt: r.created_at,
    }));
  }

  public async verifyIntegrity(organisationId: string) {
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM audit_logs WHERE organisation_id = ? ORDER BY sequence_num ASC`,
      [organisationId],
    );

    let expectedPrev = 'GENESIS_00000000000000000000000000000000';
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.prev_hash !== expectedPrev) {
        return {
          valid: false,
          checkedEntries: i + 1,
          totalEntries: rows.length,
          brokenAtEntryId: r.id,
          reason: 'prev_hash mismatch',
        };
      }
      const canonical = [
        String(r.sequence_num),
        r.prev_hash,
        r.id,
        r.organisation_id,
        r.actor_email,
        r.actor_role,
        r.action,
        r.resource_type,
        r.resource_id || '',
        r.status,
        r.details_json,
        r.created_at,
      ].join('|');
      const recomputed = sha256Hex(canonical);
      if (recomputed !== r.entry_hash) {
        return {
          valid: false,
          checkedEntries: i + 1,
          totalEntries: rows.length,
          brokenAtEntryId: r.id,
          reason: 'entry_hash tamper detected',
        };
      }
      expectedPrev = r.entry_hash;
    }

    return {
      valid: true,
      checkedEntries: rows.length,
      totalEntries: rows.length,
      headHash: expectedPrev,
      verifiedAt: new Date().toISOString(),
    };
  }
}
