import { Module } from '@nestjs/common';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

/**
 * The one route a user can always reach. Leaf module — depends only on config,
 * so it can never be knocked out by a cycle or a failing dependency elsewhere.
 */
@Module({
  controllers: [SupportController],
  providers: [SupportService],
  exports: [SupportService],
})
export class SupportModule {}
