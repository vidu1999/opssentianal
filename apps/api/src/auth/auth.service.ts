import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { loadEnvConfig } from '@opssentinel/config';
import type { UserRole } from '@opssentinel/shared-types';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { RateLimitService, type AuthenticatedPrincipal } from '../common/auth.context';
import {
  generateOpaqueToken,
  hashPassword,
  newId,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from '../common/crypto.util';

@Injectable()
export class AuthService {
  private readonly env = loadEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private slugify(text: string): string {
    return (
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'org'
    );
  }

  public async register(
    input: {
      email: string;
      password: string;
      fullName: string;
      organisationName?: string;
    },
    meta: { ipAddress: string; userAgent: string },
  ) {
    this.rateLimit.check(`register:${meta.ipAddress}`, 15, 60);

    const existing = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM users WHERE email = ?`,
      [input.email],
    );
    if (existing) {
      throw new ConflictException('An account with this email address already exists');
    }

    const now = new Date().toISOString();
    const userId = newId();
    const passwordHash = hashPassword(input.password);

    await this.db.execute(
      `INSERT INTO users (
        id, email, password_hash, full_name, platform_role,
        email_verified_at, last_login_at, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'USER', ?, ?, 1, ?, ?)`,
      [userId, input.email, passwordHash, input.fullName, now, now, now, now],
    );

    const orgName = input.organisationName?.trim() || `${input.fullName}'s Workspace`;
    const baseSlug = this.slugify(orgName);
    const orgSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
    const orgId = newId();

    await this.db.execute(
      `INSERT INTO organisations (
        id, name, slug, plan_tier, telemetry_retention_days,
        log_retention_days, trace_retention_days, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, 'ENTERPRISE_LOCAL', 7, 14, 7, ?, ?, ?)`,
      [orgId, orgName, orgSlug, userId, now, now],
    );

    await this.db.execute(
      `INSERT INTO organisation_members (
        id, organisation_id, user_id, role_name, status, joined_at
      ) VALUES (?, ?, ?, 'ORG_OWNER', 'ACTIVE', ?)`,
      [newId(), orgId, userId, now],
    );

    await this.db.execute(
      `INSERT INTO notification_settings (
        id, organisation_id, user_id, email_enabled, webhook_enabled,
        in_app_enabled, min_severity, digest_frequency, updated_at
      ) VALUES (?, ?, ?, 1, 0, 1, 'SEV2_HIGH', 'IMMEDIATE', ?)`,
      [newId(), orgId, userId, now],
    );

    const sessionBundle = await this.issueSessionAndTokens(
      {
        userId,
        email: input.email,
        fullName: input.fullName,
        organisationId: orgId,
        role: 'ORG_OWNER',
      },
      meta,
    );

    await this.audit.record({
      organisationId: orgId,
      actorUserId: userId,
      actorEmail: input.email,
      actorRole: 'ORG_OWNER',
      action: 'auth.register',
      resourceType: 'USER',
      resourceId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      details: { organisationId: orgId, organisationSlug: orgSlug },
    });

    return sessionBundle;
  }

  public async login(
    input: { email: string; password: string },
    meta: { ipAddress: string; userAgent: string },
  ) {
    this.rateLimit.check(`login:${meta.ipAddress}:${input.email}`, 20, 60);

    const user = await this.db.queryOne<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      avatar_url: string | null;
      platform_role: string;
      is_active: number;
    }>(`SELECT * FROM users WHERE email = ?`, [input.email]);

    if (!user || !user.is_active || !verifyPassword(input.password, user.password_hash)) {
      if (user) {
        const firstOrg = await this.db.queryOne<{ organisation_id: string }>(
          `SELECT organisation_id FROM organisation_members WHERE user_id = ? LIMIT 1`,
          [user.id],
        );
        if (firstOrg) {
          await this.audit.record({
            organisationId: firstOrg.organisation_id,
            actorUserId: user.id,
            actorEmail: user.email,
            actorRole: 'UNAUTHENTICATED',
            action: 'auth.login.failed',
            resourceType: 'SESSION',
            status: 'DENIED',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            details: { reason: 'Invalid credentials' },
          });
        }
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    const memberships = await this.db.queryAll<{
      organisation_id: string;
      role_name: UserRole;
      org_name: string;
      org_slug: string;
    }>(
      `SELECT m.organisation_id, m.role_name, o.name AS org_name, o.slug AS org_slug
       FROM organisation_members m
       JOIN organisations o ON o.id = m.organisation_id
       WHERE m.user_id = ? AND m.status = 'ACTIVE'
       ORDER BY m.joined_at ASC`,
      [user.id],
    );

    if (memberships.length === 0) {
      throw new UnauthorizedException('User has no active organisation memberships');
    }

    const primary = memberships[0];
    const now = new Date().toISOString();
    await this.db.execute(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`, [
      now,
      now,
      user.id,
    ]);

    const sessionBundle = await this.issueSessionAndTokens(
      {
        userId: user.id,
        email: user.email,
        fullName: user.full_name,
        organisationId: primary.organisation_id,
        role: primary.role_name,
      },
      meta,
    );

    await this.audit.record({
      organisationId: primary.organisation_id,
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: primary.role_name,
      action: 'auth.login',
      resourceType: 'SESSION',
      resourceId: sessionBundle.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return sessionBundle;
  }

  public async rotateRefreshToken(
    rawRefreshToken: string | undefined,
    meta: { ipAddress: string; userAgent: string },
  ) {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is missing');
    }
    const tokenHash = sha256Hex(rawRefreshToken);
    const session = await this.db.queryOne<{
      id: string;
      user_id: string;
      organisation_id: string;
      token_family: string;
      expires_at: string;
      revoked_at: string | null;
      replaced_by_session_id: string | null;
    }>(`SELECT * FROM sessions WHERE refresh_token_hash = ?`, [tokenHash]);

    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Reuse detection: if token was already rotated, revoke the entire token_family!
    if (session.replaced_by_session_id) {
      const now = new Date().toISOString();
      await this.db.execute(
        `UPDATE sessions SET revoked_at = ? WHERE token_family = ? AND revoked_at IS NULL`,
        [now, session.token_family],
      );
      if (session.organisation_id) {
        await this.audit.record({
          organisationId: session.organisation_id,
          actorUserId: session.user_id,
          actorEmail: 'security-monitor@opssentinel.local',
          actorRole: 'SYSTEM',
          action: 'auth.refresh_token.replay_detected',
          resourceType: 'SESSION_FAMILY',
          resourceId: session.token_family,
          status: 'DENIED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          details: { compromisedSessionId: session.id },
        });
      }
      throw new UnauthorizedException('Refresh token reuse detected; session family revoked');
    }

    if (session.revoked_at || new Date(session.expires_at).getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token has expired or been revoked');
    }

    const user = await this.db.queryOne<{
      id: string;
      email: string;
      full_name: string;
      is_active: number;
    }>(`SELECT id, email, full_name, is_active FROM users WHERE id = ?`, [session.user_id]);

    if (!user || !user.is_active) {
      throw new UnauthorizedException('User account is inactive');
    }

    const membership = await this.db.queryOne<{ role_name: UserRole }>(
      `SELECT role_name FROM organisation_members WHERE organisation_id = ? AND user_id = ? AND status = 'ACTIVE'`,
      [session.organisation_id, user.id],
    );
    if (!membership) {
      throw new UnauthorizedException('Organisation membership inactive');
    }

    const nextBundle = await this.issueSessionAndTokens(
      {
        userId: user.id,
        email: user.email,
        fullName: user.full_name,
        organisationId: session.organisation_id,
        role: membership.role_name,
      },
      meta,
      session.token_family,
    );

    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE sessions SET revoked_at = ?, replaced_by_session_id = ? WHERE id = ?`,
      [now, nextBundle.sessionId, session.id],
    );

    return nextBundle;
  }

  public async logout(principal: AuthenticatedPrincipal) {
    const now = new Date().toISOString();
    await this.db.execute(`UPDATE sessions SET revoked_at = ? WHERE id = ?`, [
      now,
      principal.sessionId,
    ]);
    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'auth.logout',
      resourceType: 'SESSION',
      resourceId: principal.sessionId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });
    return { success: true };
  }

  public async requestPasswordReset(email: string) {
    const user = await this.db.queryOne<{ id: string }>(`SELECT id FROM users WHERE email = ?`, [
      email,
    ]);
    if (!user) {
      // Do not leak account existence
      return {
        message: 'If that email is registered, a password reset token has been generated.',
      };
    }
    const rawToken = generateOpaqueToken('ops_rst_');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await this.db.execute(
      `UPDATE users SET password_reset_token_hash = ?, password_reset_expires_at = ?, updated_at = ? WHERE id = ?`,
      [tokenHash, expiresAt, new Date().toISOString(), user.id],
    );

    return {
      message: 'Password reset token generated (local development preview token included below).',
      localDevResetToken: process.env.NODE_ENV !== 'production' ? rawToken : undefined,
    };
  }

  public async resetPassword(rawToken: string, newPassword: string) {
    const tokenHash = sha256Hex(rawToken);
    const user = await this.db.queryOne<{
      id: string;
      password_reset_expires_at: string | null;
    }>(`SELECT id, password_reset_expires_at FROM users WHERE password_reset_token_hash = ?`, [
      tokenHash,
    ]);

    if (
      !user ||
      !user.password_reset_expires_at ||
      new Date(user.password_reset_expires_at).getTime() < Date.now()
    ) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE users
       SET password_hash = ?, password_reset_token_hash = NULL, password_reset_expires_at = NULL, updated_at = ?
       WHERE id = ?`,
      [hashPassword(newPassword), now, user.id],
    );
    await this.db.execute(
      `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
      [now, user.id],
    );

    return { success: true };
  }

  public async getMe(principal: AuthenticatedPrincipal) {
    const user = await this.db.queryOne<{
      id: string;
      email: string;
      full_name: string;
      avatar_url: string | null;
      platform_role: string;
      last_login_at: string | null;
      created_at: string;
    }>(`SELECT * FROM users WHERE id = ?`, [principal.userId]);

    if (!user) throw new NotFoundException('User not found');

    const organisations = await this.db.queryAll<{
      id: string;
      name: string;
      slug: string;
      plan_tier: string;
      role_name: UserRole;
    }>(
      `SELECT o.id, o.name, o.slug, o.plan_tier, m.role_name
       FROM organisation_members m
       JOIN organisations o ON o.id = m.organisation_id
       WHERE m.user_id = ? AND m.status = 'ACTIVE'
       ORDER BY m.joined_at ASC`,
      [principal.userId],
    );

    const activeOrg =
      organisations.find((o) => o.id === principal.organisationId) || organisations[0];

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        avatarUrl: user.avatar_url,
        platformRole: user.platform_role,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
      },
      activeOrganisation: activeOrg,
      activeRole: principal.role,
      organisations,
    };
  }

  public async updateProfile(
    principal: AuthenticatedPrincipal,
    input: { fullName: string; avatarUrl?: string | null },
  ) {
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE users SET full_name = ?, avatar_url = ?, updated_at = ? WHERE id = ?`,
      [input.fullName, input.avatarUrl ?? null, now, principal.userId],
    );
    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'profile.updated',
      resourceType: 'USER',
      resourceId: principal.userId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });
    return this.getMe(principal);
  }

  public async changePassword(
    principal: AuthenticatedPrincipal,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.db.queryOne<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = ?`,
      [principal.userId],
    );
    if (!user || !verifyPassword(currentPassword, user.password_hash)) {
      throw new BadRequestException('Current password is incorrect');
    }
    const now = new Date().toISOString();
    await this.db.execute(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, [
      hashPassword(newPassword),
      now,
      principal.userId,
    ]);
    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'profile.password_changed',
      resourceType: 'USER',
      resourceId: principal.userId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });
    return { success: true };
  }

  public async listSessions(principal: AuthenticatedPrincipal) {
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT id, organisation_id, user_agent, ip_address, expires_at, revoked_at, created_at
       FROM sessions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`,
      [principal.userId],
    );
    return rows.map((r) => ({
      id: r.id,
      organisationId: r.organisation_id,
      userAgent: r.user_agent,
      ipAddress: r.ip_address,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at,
      createdAt: r.created_at,
      isCurrent: r.id === principal.sessionId,
    }));
  }

  public async revokeSession(principal: AuthenticatedPrincipal, sessionId: string) {
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?`,
      [now, sessionId, principal.userId],
    );
    return { success: true };
  }

  public async revokeOtherSessions(principal: AuthenticatedPrincipal) {
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`,
      [now, principal.userId, principal.sessionId],
    );
    return { success: true };
  }

  private async issueSessionAndTokens(
    subject: {
      userId: string;
      email: string;
      fullName: string;
      organisationId: string;
      role: UserRole;
    },
    meta: { ipAddress: string; userAgent: string },
    existingTokenFamily?: string,
  ) {
    const sessionId = newId();
    const tokenFamily = existingTokenFamily || newId();
    const rawRefreshToken = generateOpaqueToken('ops_rt_');
    const refreshTokenHash = sha256Hex(rawRefreshToken);
    const now = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + this.env.refreshTokenExpiresDays * 24 * 3600 * 1000,
    ).toISOString();

    await this.db.execute(
      `INSERT INTO sessions (
        id, user_id, organisation_id, refresh_token_hash, token_family,
        user_agent, ip_address, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sessionId,
        subject.userId,
        subject.organisationId,
        refreshTokenHash,
        tokenFamily,
        meta.userAgent,
        meta.ipAddress,
        expiresAt,
        now,
      ],
    );

    const accessToken = signAccessToken(
      {
        sub: subject.userId,
        email: subject.email,
        fullName: subject.fullName,
        orgId: subject.organisationId,
        role: subject.role,
        sessionId,
      },
      this.env.jwtAccessSecret,
      this.env.jwtAccessExpiresSeconds,
    );

    const organisations = await this.db.queryAll<{
      id: string;
      name: string;
      slug: string;
      role_name: UserRole;
    }>(
      `SELECT o.id, o.name, o.slug, m.role_name
       FROM organisation_members m
       JOIN organisations o ON o.id = m.organisation_id
       WHERE m.user_id = ? AND m.status = 'ACTIVE'`,
      [subject.userId],
    );

    return {
      sessionId,
      accessToken,
      refreshToken: rawRefreshToken,
      expiresInSeconds: this.env.jwtAccessExpiresSeconds,
      user: {
        id: subject.userId,
        email: subject.email,
        fullName: subject.fullName,
      },
      activeOrganisationId: subject.organisationId,
      activeRole: subject.role,
      organisations,
    };
  }
}
