import 'reflect-metadata';
import crypto from 'node:crypto';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ZodError } from 'zod';
import { AppModule } from './app.module.js';
import { getEnv } from './env.js';

@Catch()
class ApiErrorFilter implements ExceptionFilter {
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

    const msg = exception instanceof Error ? exception.message : 'Internal server error';
    console.error(`[${requestId}]`, exception);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: msg,
        requestId,
      },
    });
  }
}

async function bootstrap() {
  const env = getEnv();
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('v1');
  app.enableCors({
    origin: env.APP_ORIGIN,
    credentials: true,
  });
  app.useGlobalFilters(new ApiErrorFilter());
  await app.listen(env.API_PORT, env.API_HOST);
  console.log(`API listening on http://${env.API_HOST}:${env.API_PORT}/v1`);
}

bootstrap();
