import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ALL_ENTITIES } from './entities';

/**
 * Root database connection. `synchronize` and `migrationsRun` are OFF — the SQL
 * schema in docs/sua_engine_init.sql is the single source of truth and is
 * applied by our own migration runner, never by TypeORM.
 */
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        type: 'postgres',
        url: config.env.DATABASE_URL,
        entities: ALL_ENTITIES,
        synchronize: false,
        migrationsRun: false,
        logging: false,
      }),
    }),
  ],
})
export class DatabaseModule {}
