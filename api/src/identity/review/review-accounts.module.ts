import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog, User } from '../../database/entities';
import { ReviewAccountsService } from './review-accounts.service';

/** A leaf module: identity, discovery and booking all ask it, and it asks nothing back. */
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog, User])],
  providers: [ReviewAccountsService],
  exports: [ReviewAccountsService],
})
export class ReviewAccountsModule {}
