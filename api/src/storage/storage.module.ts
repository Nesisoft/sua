import { Global, Module } from '@nestjs/common';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { UploadQuotaService } from './upload-quota.service';

@Global()
@Module({
  controllers: [StorageController],
  providers: [StorageService, UploadQuotaService],
  // The quota is shared with the KYC upload route, which counts against the
  // same daily allowance as an upload link.
  exports: [StorageService, UploadQuotaService],
})
export class StorageModule {}
