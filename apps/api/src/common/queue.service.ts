import { Injectable, OnModuleDestroy } from '@nestjs/common';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface QueuedJob<T = unknown> {
  id: string;
  queueName: string;
  payload: T;
  attempts: number;
  maxAttempts: number;
  status: 'queued' | 'active' | 'completed' | 'failed';
  createdAt: string;
  error?: string;
}

@Injectable()
export class QueueAndCacheService implements OnModuleDestroy {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly handlers = new Map<string, (payload: any) => Promise<void>>();
  private readonly jobHistory: QueuedJob[] = [];
  private timers: NodeJS.Timeout[] = [];

  public getCache<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  public setCache<T>(key: string, value: T, ttlSeconds = 15): void {
    if (this.cache.size > 2000) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  public invalidatePrefix(prefix: string): void {
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  public registerWorker<T>(queueName: string, handler: (payload: T) => Promise<void>): void {
    this.handlers.set(queueName, handler);
  }

  public async enqueue<T>(queueName: string, payload: T, maxAttempts = 2): Promise<QueuedJob<T>> {
    const job: QueuedJob<T> = {
      id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      queueName,
      payload,
      attempts: 0,
      maxAttempts,
      status: 'queued',
      createdAt: new Date().toISOString(),
    };
    this.jobHistory.unshift(job);
    if (this.jobHistory.length > 200) this.jobHistory.pop();

    setImmediate(async () => {
      await this.executeJob(job);
    });
    return job;
  }

  private async executeJob(job: QueuedJob): Promise<void> {
    const handler = this.handlers.get(job.queueName);
    if (!handler) return;
    while (job.attempts < job.maxAttempts) {
      job.attempts += 1;
      job.status = 'active';
      try {
        await handler(job.payload);
        job.status = 'completed';
        return;
      } catch (err: any) {
        job.error = err?.message || String(err);
        if (job.attempts >= job.maxAttempts) {
          job.status = 'failed';
        }
      }
    }
  }

  public registerInterval(fn: () => Promise<void> | void, intervalMs: number): void {
    const timer = setInterval(() => {
      void fn();
    }, intervalMs);
    timer.unref();
    this.timers.push(timer);
  }

  public getStats() {
    return {
      adapter: process.env.REDIS_URL ? 'redis-compatible' : 'in-process-queue',
      cacheEntries: this.cache.size,
      recentJobs: this.jobHistory.slice(0, 20),
    };
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}
