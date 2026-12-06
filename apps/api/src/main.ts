import { transactionMessage } from '@writarc/policy-ir/transaction-message';
import 'reflect-metadata';
import crypto from 'node:crypto';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ZodError } from 'zod';
import { AppModule } from './app.module.js';
import { getEnv } from './env.js';

@Catch()
class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiErrorFilter.name);
  constructor(private readonly isProd: boolean) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const requestId = crypto.randomUUID();

    if (exception instanceof ZodError) {
      res.status(HttpStatus.BAD_REQUEST).json({
        error: {
          code: 'E_VALIDATION',
          message: 'Request validation failed',
          requestId,
          details: exception.issues,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const resp = exception.getResponse() as any;
      res.status(status).json({
        error: {
          code: resp?.code ?? `HTTP_${status}`,
          message: resp?.message ?? exception.message,
          requestId,
          ...(resp?.details ? { details: resp.details } : {}),
        },
      });
      return;
    }

    const rawMsg = exception instanceof Error ? exception.message : 'Internal server error';
    this.logger.error(`[${requestId}] ${rawMsg}`, exception instanceof Error ? exception.stack : undefined);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: transactionMessage(exception, this.isProd ? 'Internal server error' : rawMsg),
        requestId,
      },
    });
  }
}

async function bootstrap() {
  const env = getEnv();
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, {
    logger: env.LOG_LEVEL === 'verbose' ? ['log', 'error', 'warn', 'debug', 'verbose'] : [env.LOG_LEVEL, 'error', 'warn'],
  });
  app.enableShutdownHooks();
  if (env.TRUST_PROXY) {
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
  }
  app.setGlobalPrefix('v1');
  const allowedOrigins = env.CORS_ORIGINS
    ? env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : [env.APP_ORIGIN];
  app.enableCors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    credentials: true,
  });
  app.useGlobalFilters(new ApiErrorFilter(env.NODE_ENV === 'production'));

  const shutdown = async (signal: string) => {
    logger.log(`Received ${signal}, shutting down gracefully...`);
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen(env.API_PORT, env.API_HOST);
  logger.log(`API listening on http://${env.API_HOST}:${env.API_PORT}/v1 (chainId=${env.CHAIN_ID})`);
}

bootstrap();
