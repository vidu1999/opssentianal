import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadEnvConfig } from '@opssentinel/config';
import { AppModule } from './app.module';

async function bootstrap() {
  const env = loadEnvConfig();
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  app.enableCors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-org-id',
      'x-ingestion-key',
      'traceparent',
    ],
  });

  // Security headers (allowing preview iframe embedding in dev while protecting content-type & XSS)
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const host = process.env.API_HOST || '0.0.0.0';
  await app.listen(env.apiPort, host);
  // eslint-disable-next-line no-console
  console.log(`[OpsSentinel API] Listening on http://${host}:${env.apiPort}`);
}

void bootstrap();
