import { Global, Module } from '@nestjs/common';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { UploadQuotaService } from './upload-quota.service';

@Global()
@Module({
  controllers: [StorageController],
  providers: [StorageService, UploadQuotaService],
  exports: [StorageService],
})
export class StorageModule {}
