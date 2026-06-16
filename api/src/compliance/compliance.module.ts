import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Consent } from '../database/entities';
import { ConsentService } from './consent.service';
import { CryptoService } from './crypto.service';

@Module({
  imports: [TypeOrmModule.forFeature([Consent])],
  providers: [ConsentService, CryptoService],
  exports: [ConsentService, CryptoService],
})
export class ComplianceModule {}
