import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ROLE_PERMISSIONS, USER_ROLES, type UserRole } from '@opssentinel/shared-types';
import { loadEnvConfig } from '@opssentinel/config';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { generateOpaqueToken, newId, sha256Hex } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class OrganisationsService {
  private readonly env = loadEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  public async listForUser(userId: string) {
    return this.db.queryAll(
      `SELECT o.*, m.role_name AS role
       FROM organisation_members m
       JOIN organisations o ON o.id = m.organisation_id
       WHERE m.user_id = ? AND m.status = 'ACTIVE'
       ORDER BY m.joined_at ASC`,
      [userId],
    );
  }

  public async createOrganisation(
    principal: AuthenticatedPrincipal,
    input: {
      name: string;
      slug?: string;
      telemetryRetentionDays: number;
      logRetentionDays: number;
      traceRetentionDays: number;
    },
  ) {
    const baseSlug =
      input.slug ||
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    const existing = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM organisations WHERE slug = ?`,
      [baseSlug],
    );
    const finalSlug = existing
      ? `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`
      : baseSlug;

    const now = new Date().toISOString();
    const orgId = newId();
    await this.db.execute(
      `INSERT INTO organisations (
        id, name, slug, plan_tier, telemetry_retention_days,
        log_retention_days, trace_retention_days, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, 'ENTERPRISE_LOCAL', ?, ?, ?, ?, ?, ?)`,
      [
        orgId,
        input.name,
        finalSlug,
        input.telemetryRetentionDays,
        input.logRetentionDays,
        input.traceRetentionDays,
        principal.userId,
        now,
        now,
      ],
    );

    await this.db.execute(
      `INSERT INTO organisation_members (
        id, organisation_id, user_id, role_name, status, joined_at
      ) VALUES (?, ?, ?, 'ORG_OWNER', 'ACTIVE', ?)`,
      [newId(), orgId, principal.userId, now],
    );

    await this.db.execute(
      `INSERT INTO notification_settings (
        id, organisation_id, user_id, email_enabled, webhook_enabled,
        in_app_enabled, min_severity, digest_frequency, updated_at
      ) VALUES (?, ?, ?, 1, 0, 1, 'SEV2_HIGH', 'IMMEDIATE', ?)`,
      [newId(), orgId, principal.userId, now],
    );

    await this.audit.record({
      organisationId: orgId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: 'ORG_OWNER',
      action: 'organisation.created',
      resourceType: 'ORGANISATION',
      resourceId: orgId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { name: input.name, slug: finalSlug },
    });

    return this.getOrganisation(orgId);
  }

  public async getOrganisation(organisationId: string) {
    const org = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM organisations WHERE id = ?`,
      [organisationId],
    );
    if (!org) throw new NotFoundException('Organisation not found');
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      planTier: org.plan_tier,
      telemetryRetentionDays: org.telemetry_retention_days,
      logRetentionDays: org.log_retention_days,
      traceRetentionDays: org.trace_retention_days,
      createdAt: org.created_at,
      updatedAt: org.updated_at,
    };
  }

  public async updateOrganisation(
    principal: AuthenticatedPrincipal,
    input: {
      name?: string;
      telemetryRetentionDays?: number;
      logRetentionDays?: number;
      traceRetentionDays?: number;
    },
  ) {
    const current = await this.getOrganisation(principal.organisationId);
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE organisations
       SET name = ?, telemetry_retention_days = ?, log_retention_days = ?, trace_retention_days = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.name ?? current.name,
        input.telemetryRetentionDays ?? current.telemetryRetentionDays,
        input.logRetentionDays ?? current.logRetentionDays,
        input.traceRetentionDays ?? current.traceRetentionDays,
        now,
        principal.organisationId,
      ],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'organisation.settings_updated',
      resourceType: 'ORGANISATION',
      resourceId: principal.organisationId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: input as Record<string, unknown>,
    });

    return this.getOrganisation(principal.organisationId);
  }

  public async listTeam(organisationId: string) {
    const members = await this.db.queryAll<Record<string, any>>(
      `SELECT m.id, m.user_id, m.role_name, m.status, m.joined_at,
              u.email, u.full_name, u.last_login_at
       FROM organisation_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.organisation_id = ?
       ORDER BY m.joined_at ASC`,
      [organisationId],
    );

    const invitations = await this.db.queryAll<Record<string, any>>(
      `SELECT id, email, role_name, status, expires_at, created_at
       FROM organisation_invitations
       WHERE organisation_id = ?
       ORDER BY created_at DESC`,
      [organisationId],
    );

    const roleMatrix = USER_ROLES.map((r) => ({
      role: r,
      permissions: ROLE_PERMISSIONS[r],
    }));

    return {
      members: members.map((m) => ({
        id: m.id,
        userId: m.user_id,
        email: m.email,
        fullName: m.full_name,
        role: m.role_name,
        status: m.status,
        joinedAt: m.joined_at,
        lastLoginAt: m.last_login_at,
      })),
      invitations: invitations.map((inv) => ({
        id: inv.id,
        email: inv.email,
        role: inv.role_name,
        status: inv.status,
        expiresAt: inv.expires_at,
        createdAt: inv.created_at,
      })),
      roleMatrix,
    };
  }

  public async inviteMember(
    principal: AuthenticatedPrincipal,
    input: { email: string; role: UserRole },
  ) {
    const existingMember = await this.db.queryOne<{ id: string }>(
      `SELECT m.id
       FROM organisation_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.organisation_id = ? AND u.email = ?`,
      [principal.organisationId, input.email],
    );
    if (existingMember) {
      throw new ConflictException('User is already a member of this organisation');
    }

    const rawToken = generateOpaqueToken('ops_inv_');
    const tokenHash = sha256Hex(rawToken);
    const id = newId();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

    await this.db.execute(
      `INSERT INTO organisation_invitations (
        id, organisation_id, email, role_name, token_hash,
        invited_by_id, status, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      [id, principal.organisationId, input.email, input.role, tokenHash, principal.userId, expiresAt, now],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'team.member_invited',
      resourceType: 'INVITATION',
      resourceId: id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { invitedEmail: input.email, role: input.role },
    });

    return {
      id,
      email: input.email,
      role: input.role,
      expiresAt,
      invitationToken: rawToken,
    };
  }

  public async acceptInvitation(principal: AuthenticatedPrincipal, rawToken: string) {
    const tokenHash = sha256Hex(rawToken);
    const inv = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM organisation_invitations WHERE token_hash = ? AND status = 'PENDING'`,
      [tokenHash],
    );
    if (!inv || new Date(inv.expires_at).getTime() < Date.now()) {
      throw new BadRequestException('Invitation is invalid or expired');
    }

    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO organisation_members (
        id, organisation_id, user_id, role_name, invited_by_id, status, joined_at
      ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [newId(), inv.organisation_id, principal.userId, inv.role_name, inv.invited_by_id, now],
    );
    await this.db.execute(
      `UPDATE organisation_invitations SET status = 'ACCEPTED', accepted_at = ? WHERE id = ?`,
      [now, inv.id],
    );

    await this.audit.record({
      organisationId: inv.organisation_id,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: inv.role_name,
      action: 'team.invitation_accepted',
      resourceType: 'INVITATION',
      resourceId: inv.id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });

    return { success: true, organisationId: inv.organisation_id };
  }

  public async revokeInvitation(principal: AuthenticatedPrincipal, invitationId: string) {
    await this.db.execute(
      `UPDATE organisation_invitations SET status = 'REVOKED' WHERE id = ? AND organisation_id = ?`,
      [invitationId, principal.organisationId],
    );
    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'team.invitation_revoked',
      resourceType: 'INVITATION',
      resourceId: invitationId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });
    return { success: true };
  }

  public async updateMemberRole(
    principal: AuthenticatedPrincipal,
    memberId: string,
    newRole: UserRole,
  ) {
    const member = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM organisation_members WHERE id = ? AND organisation_id = ?`,
      [memberId, principal.organisationId],
    );
    if (!member) throw new NotFoundException('Member not found');

    if (member.role_name === 'ORG_OWNER' && newRole !== 'ORG_OWNER') {
      const owners = await this.db.queryAll<{ id: string }>(
        `SELECT id FROM organisation_members WHERE organisation_id = ? AND role_name = 'ORG_OWNER' AND status = 'ACTIVE'`,
        [principal.organisationId],
      );
      if (owners.length <= 1) {
        throw new BadRequestException('Cannot demote the sole Organisation Owner');
      }
    }

    await this.db.execute(
      `UPDATE organisation_members SET role_name = ? WHERE id = ? AND organisation_id = ?`,
      [newRole, memberId, principal.organisationId],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'team.member_role_updated',
      resourceType: 'ORGANISATION_MEMBER',
      resourceId: memberId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { previousRole: member.role_name, newRole },
    });

    return { success: true };
  }

  public async getSettings(principal: AuthenticatedPrincipal) {
    const org = await this.getOrganisation(principal.organisationId);
    const notif = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM notification_settings WHERE organisation_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [principal.organisationId],
    );

    let aiStatus: Record<string, unknown> = { reachable: false };
    try {
      const resp = await fetch(`${this.env.aiEngineUrl}/api/v1/models/status`, {
        signal: AbortSignal.timeout(2000),
      });
      if (resp.ok) {
        aiStatus = (await resp.json()) as Record<string, unknown>;
      }
    } catch {
      aiStatus = { reachable: false, fallback_mode: 'deterministic_fallback' };
    }

    return {
      organisation: org,
      notifications: notif
        ? {
            emailEnabled: Boolean(notif.email_enabled),
            webhookEnabled: Boolean(notif.webhook_enabled),
            webhookUrl: notif.webhook_url,
            inAppEnabled: Boolean(notif.in_app_enabled),
            minSeverity: notif.min_severity,
            digestFrequency: notif.digest_frequency,
          }
        : {
            emailEnabled: true,
            webhookEnabled: false,
            webhookUrl: null,
            inAppEnabled: true,
            minSeverity: 'SEV2_HIGH',
            digestFrequency: 'IMMEDIATE',
          },
      aiEngine: {
        serviceUrl: this.env.aiEngineUrl,
        ollamaBaseUrl: this.env.ollamaBaseUrl,
        configuredModel: this.env.ollamaModel,
        remediationMode: this.env.remediationExecutionMode,
        status: aiStatus,
      },
    };
  }

  public async updateNotificationSettings(
    principal: AuthenticatedPrincipal,
    input: {
      emailEnabled?: boolean;
      webhookEnabled?: boolean;
      webhookUrl?: string | null;
      inAppEnabled?: boolean;
      minSeverity?: string;
      digestFrequency?: string;
    },
  ) {
    const existing = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM notification_settings WHERE organisation_id = ? LIMIT 1`,
      [principal.organisationId],
    );
    const now = new Date().toISOString();
    if (!existing) {
      await this.db.execute(
        `INSERT INTO notification_settings (
          id, organisation_id, user_id, email_enabled, webhook_enabled, webhook_url,
          in_app_enabled, min_severity, digest_frequency, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          principal.userId,
          input.emailEnabled === false ? 0 : 1,
          input.webhookEnabled ? 1 : 0,
          input.webhookUrl || null,
          input.inAppEnabled === false ? 0 : 1,
          input.minSeverity || 'SEV2_HIGH',
          input.digestFrequency || 'IMMEDIATE',
          now,
        ],
      );
    } else {
      await this.db.execute(
        `UPDATE notification_settings
         SET email_enabled = ?, webhook_enabled = ?, webhook_url = ?,
             in_app_enabled = ?, min_severity = ?, digest_frequency = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.emailEnabled !== undefined ? (input.emailEnabled ? 1 : 0) : existing.email_enabled,
          input.webhookEnabled !== undefined
            ? input.webhookEnabled
              ? 1
              : 0
            : existing.webhook_enabled,
          input.webhookUrl !== undefined ? input.webhookUrl || null : existing.webhook_url,
          input.inAppEnabled !== undefined ? (input.inAppEnabled ? 1 : 0) : existing.in_app_enabled,
          input.minSeverity || existing.min_severity,
          input.digestFrequency || existing.digest_frequency,
          now,
          existing.id,
        ],
      );
    }

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'settings.notifications_updated',
      resourceType: 'NOTIFICATION_SETTINGS',
      resourceId: principal.organisationId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });

    return this.getSettings(principal);
  }
}
