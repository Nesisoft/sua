import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Contract,
  EscrowHold,
  FeeRule,
  LedgerAccount,
  LedgerEntry,
  LedgerTransaction,
  Payout,
  PayoutPreference,
  Session,
  SessionLog,
  TeacherProfile,
} from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { AdminMoneyController, WalletController } from './wallet.controller';
import { EarningsService } from './earnings.service';
import { EscrowService } from './escrow.service';
import { LedgerService } from './ledger.service';
import { PAYOUT_PROVIDER } from './payout-provider';
import { PaystackTransferClient } from './paystack-transfer.client';
import { PayoutService } from './payout.service';
import { ReconciliationService } from './reconciliation.service';
import { SettlementService } from './settlement.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LedgerAccount,
      LedgerTransaction,
      LedgerEntry,
      EscrowHold,
      Payout,
      PayoutPreference,
      Session,
      SessionLog,
      Contract,
      FeeRule,
      TeacherProfile,
    ]),
    SessionsModule, // SessionEventsService for settlement transitions
  ],
  controllers: [WalletController, AdminMoneyController],
  providers: [
    LedgerService,
    EscrowService,
    EarningsService,
    SettlementService,
    PayoutService,
    ReconciliationService,
    PaystackTransferClient,
    { provide: PAYOUT_PROVIDER, useExisting: PaystackTransferClient },
  ],
  exports: [LedgerService, EscrowService, SettlementService, PayoutService, ReconciliationService],
})
export class WalletModule {}
