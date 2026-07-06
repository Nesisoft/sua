import { Injectable } from '@nestjs/common';
import type { Env } from './env.schema';

/** Strongly-typed, validated application configuration. */
@Injectable()
export class AppConfigService {
  constructor(public readonly env: Readonly<Env>) {}

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  get isTest(): boolean {
    return this.env.NODE_ENV === 'test';
  }

  get isDevelopment(): boolean {
    return this.env.NODE_ENV === 'development';
  }
}
