import { DynamicModule, Global, Module } from '@nestjs/common';
import * as dotenv from 'dotenv';
import { AppConfigService } from './app-config.service';
import { parseEnv } from './env.schema';

@Global()
@Module({})
export class ConfigModule {
  static forRoot(): DynamicModule {
    // Load ./.env if present (no-op when the file is absent). Existing process
    // env vars always win, so CI / container env overrides the file.
    dotenv.config();
    const env = parseEnv(process.env);
    const provider = { provide: AppConfigService, useValue: new AppConfigService(env) };
    return {
      module: ConfigModule,
      providers: [provider],
      exports: [provider],
    };
  }
}
