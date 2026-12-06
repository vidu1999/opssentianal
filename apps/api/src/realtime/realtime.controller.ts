import { Controller, Get, Sse, UseGuards } from '@nestjs/common';
import { Observable, interval, merge } from 'rxjs';
import { map } from 'rxjs/operators';
import { DatabaseService } from '../database/database.service';
import { QueueAndCacheService } from '../common/queue.service';
import { RealtimeService } from './realtime.service';
import {
  AuthAndTenantGuard,
  CurrentUser,
  type AuthenticatedPrincipal,
} from '../common/auth.context';
import { loadEnvConfig } from '@opssentinel/config';

@Controller('api/v1')
export class RealtimeController {
  private readonly env = loadEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly queue: QueueAndCacheService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get('health')
  async health() {
    const dbCheck = await this.db.queryOne<{ ok: number }>(`SELECT 1 AS ok`);
    let aiEngineReachable = false;
    try {
      const resp = await fetch(`${this.env.aiEngineUrl}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      aiEngineReachable = resp.ok;
    } catch {
      aiEngineReachable = false;
    }

    return {
      status: 'ok',
      service: 'opssentinel-api',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      database: {
        status: dbCheck?.ok === 1 ? 'connected' : 'degraded',
        dialect: this.db.getDialect(),
      },
      queue: this.queue.getStats(),
      aiEngine: {
        url: this.env.aiEngineUrl,
        reachable: aiEngineReachable,
      },
    };
  }

  @Sse('events/stream')
  @UseGuards(AuthAndTenantGuard)
  stream(@CurrentUser() user: AuthenticatedPrincipal): Observable<MessageEvent> {
    const heartbeat$ = interval(15000).pipe(
      map(
        () =>
          ({
            data: { type: 'heartbeat', timestamp: new Date().toISOString() },
          }) as MessageEvent,
      ),
    );
    return merge(this.realtime.subscribeForOrg(user.organisationId), heartbeat$);
  }
}
