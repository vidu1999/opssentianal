import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ROLE_PERMISSIONS,
  type PermissionCode,
  type UserRole,
} from '@opssentinel/shared-types';
import { loadEnvConfig } from '@opssentinel/config';
import { sha256Hex, verifyAccessToken } from './crypto.util';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';

export interface AuthenticatedPrincipal {
  userId: string;
  email: string;
  fullName: string;
  organisationId: string;
  role: UserRole;
  sessionId: string;
  ipAddress: string;
  userAgent: string;
}

export interface IngestionPrincipal {
  credentialId: string;
  organisationId: string;
  applicationId: string;
  applicationSlug: string;
  environmentId: string | null;
  scopes: string[];
}

export const PERMISSION_METADATA_KEY = 'required_permission';
export const RequirePermission = (permission: PermissionCode) =>
  SetMetadata(PERMISSION_METADATA_KEY, permission);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest();
    return req.user as AuthenticatedPrincipal;
  },
);

export const CurrentIngestion = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): IngestionPrincipal => {
    const req = ctx.switchToHttp().getRequest();
    return req.ingestion as IngestionPrincipal;
  },
);

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = decodeURIComponent(pair.slice(idx + 1).trim());
      result[k] = v;
    }
  }
  return result;
}

@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  public check(key: string, maxRequests: number, windowSeconds: number): void {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || now > existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return;
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      throw new HttpException(
        {
          error: 'RATE_LIMITED',
          message: 'Too many requests. Please retry after cooldown window.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}

@Injectable()
export class AuthAndTenantGuard implements CanActivate {
  private readonly env = loadEnvConfig();

  constructor(
    private readonly reflector: Reflector,
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const authHeader = req.headers['authorization'] as string | undefined;
    const cookies = parseCookieHeader(req.headers['cookie'] as string | undefined);

    let token: string | undefined;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (cookies['ops_access_token']) {
      token = cookies['ops_access_token'];
    } else if (typeof req.query?.access_token === 'string') {
      // Used strictly for EventSource (SSE) connections in browser
      token = req.query.access_token;
    }

    if (!token) {
      throw new UnauthorizedException('Authentication token is required');
    }

    const decoded = verifyAccessToken(token, this.env.jwtAccessSecret);
    if (!decoded) {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }

    // Verify session has not been revoked
    const session = await this.db.queryOne<{ id: string; revoked_at: string | null }>(
      `SELECT id, revoked_at FROM sessions WHERE id = ? AND user_id = ?`,
      [decoded.sessionId, decoded.sub],
    );
    if (!session || session.revoked_at) {
      throw new UnauthorizedException('Session has been revoked');
    }

    // Resolve requested tenant organisation (header override or token default)
    const headerOrgId =
      (req.headers['x-org-id'] as string | undefined) ||
      (req.headers['x-organisation-id'] as string | undefined);
    const requestedOrgId = headerOrgId?.trim() || decoded.orgId;

    const membership = await this.db.queryOne<{
      role_name: UserRole;
      status: string;
    }>(
      `SELECT role_name, status FROM organisation_members WHERE organisation_id = ? AND user_id = ?`,
      [requestedOrgId, decoded.sub],
    );

    const userRow = await this.db.queryOne<{ platform_role: string; is_active: number }>(
      `SELECT platform_role, is_active FROM users WHERE id = ?`,
      [decoded.sub],
    );

    if (!userRow || !userRow.is_active) {
      throw new UnauthorizedException('User account is inactive');
    }

    let effectiveRole: UserRole;
    if (membership && membership.status === 'ACTIVE') {
      effectiveRole = membership.role_name;
    } else if (userRow.platform_role === 'PLATFORM_ADMIN') {
      effectiveRole = 'PLATFORM_ADMIN';
    } else {
      throw new ForbiddenException('Cross-tenant access denied: not a member of this organisation');
    }

    const principal: AuthenticatedPrincipal = {
      userId: decoded.sub,
      email: decoded.email,
      fullName: decoded.fullName,
      organisationId: requestedOrgId,
      role: effectiveRole,
      sessionId: decoded.sessionId,
      ipAddress:
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        req.socket?.remoteAddress ||
        '127.0.0.1',
      userAgent: (req.headers['user-agent'] as string) || 'unknown',
    };
    req.user = principal;

    const requiredPermission = this.reflector.getAllAndOverride<PermissionCode | undefined>(
      PERMISSION_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredPermission) {
      const allowed = ROLE_PERMISSIONS[effectiveRole] || [];
      if (!allowed.includes(requiredPermission)) {
        await this.audit.record({
          organisationId: principal.organisationId,
          actorUserId: principal.userId,
          actorEmail: principal.email,
          actorRole: principal.role,
          action: `permission.denied:${requiredPermission}`,
          resourceType: 'RBAC_GUARD',
          resourceId: req.url,
          status: 'DENIED',
          ipAddress: principal.ipAddress,
          userAgent: principal.userAgent,
          details: { method: req.method, path: req.url, requiredPermission },
        });
        throw new ForbiddenException(
          `Role '${effectiveRole}' lacks required permission '${requiredPermission}'`,
        );
      }
    }

    return true;
  }
}

@Injectable()
export class IngestionKeyGuard implements CanActivate {
  constructor(
    private readonly db: DatabaseService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const headerKey =
      (req.headers['x-ingestion-key'] as string | undefined) ||
      ((req.headers['authorization'] as string | undefined)?.startsWith('Bearer ops_live_')
        ? (req.headers['authorization'] as string).slice(7).trim()
        : undefined);

    if (!headerKey || !headerKey.startsWith('ops_live_')) {
      throw new UnauthorizedException('Valid ingestion credential (ops_live_*) is required');
    }

    const keyHash = sha256Hex(headerKey);
    this.rateLimit.check(`ingest:${keyHash}`, 600, 60);

    const cred = await this.db.queryOne<{
      id: string;
      organisation_id: string;
      application_id: string;
      environment_id: string | null;
      scopes_json: string;
      expires_at: string | null;
      revoked_at: string | null;
      app_slug: string;
    }>(
      `SELECT c.*, a.slug AS app_slug
       FROM ingestion_credentials c
       JOIN monitored_applications a ON a.id = c.application_id
       WHERE c.key_hash = ?`,
      [keyHash],
    );

    if (!cred) {
      throw new UnauthorizedException('Invalid ingestion credential');
    }
    if (cred.revoked_at) {
      throw new UnauthorizedException('Ingestion credential has been revoked');
    }
    if (cred.expires_at && new Date(cred.expires_at).getTime() < Date.now()) {
      throw new UnauthorizedException('Ingestion credential has expired');
    }

    const nowIso = new Date().toISOString();
    await this.db.execute(`UPDATE ingestion_credentials SET last_used_at = ? WHERE id = ?`, [
      nowIso,
      cred.id,
    ]);
    await this.db.execute(
      `UPDATE monitored_applications SET last_telemetry_at = ?, updated_at = ? WHERE id = ?`,
      [nowIso, nowIso, cred.application_id],
    );

    const principal: IngestionPrincipal = {
      credentialId: cred.id,
      organisationId: cred.organisation_id,
      applicationId: cred.application_id,
      applicationSlug: cred.app_slug,
      environmentId: cred.environment_id,
      scopes: JSON.parse(cred.scopes_json || '[]'),
    };
    req.ingestion = principal;
    return true;
  }
}
