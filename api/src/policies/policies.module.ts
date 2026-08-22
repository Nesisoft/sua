import { Module } from '@nestjs/common';
import { LegalPageController, PoliciesController } from './policies.controller';
import { PoliciesService } from './policies.service';

/** Publishes the Terms of Service and Privacy Policy (API + a public web page). */
@Module({
  controllers: [PoliciesController, LegalPageController],
  providers: [PoliciesService],
  exports: [PoliciesService],
})
export class PoliciesModule {}
