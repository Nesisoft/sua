import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isSentryEnabled, Sentry } from '../../observability/sentry';

/**
 * Catches everything. HttpExceptions return Nest-conventional bodies; unexpected
 * errors are logged, forwarded to Sentry (when enabled), and returned as a
 * sanitised 500 with no internal details leaked.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const res = exception.getResponse();
      const body =
        typeof res === 'string' ? { message: res } : (res as Record<string, unknown>);

      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.reportServerError(request, status, exception);
      }

      response.status(status).json({
        ...body,
        statusCode: status,
        path: request.url,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    this.reportServerError(request, status, exception);
    response.status(status).json({
      statusCode: status,
      error: 'Internal Server Error',
      message: 'Internal server error',
      path: request.url,
      timestamp: new Date().toISOString(),
    });
  }

  private reportServerError(request: Request, status: number, exception: unknown): void {
    this.logger.error(
      `${request.method} ${request.url} -> ${status}`,
      exception instanceof Error ? exception.stack : String(exception),
    );
    if (isSentryEnabled()) {
      Sentry.captureException(exception);
    }
  }
}
