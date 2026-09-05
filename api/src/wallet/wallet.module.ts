import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Contract,
  ContractSubject,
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
  User,
  Ward,
} from '../database/entities';
import { CommsModule } from '../comms/comms.module';
import { SessionsModule } from '../sessions/sessions.module';
import { AdminMoneyController, WalletController } from './wallet.controller';
import { EarningsService } from './earnings.service';
import { EscrowLifecycleService } from './escrow-lifecycle.service';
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
      ContractSubject,
          Ward,
      User,
      FeeRule,
      TeacherProfile,
    ]),
    SessionsModule, // SessionEventsService for settlement transitions
    CommsModule, // billing reminders — CommsModule is a leaf, so no cycle
  ],
  controllers: [WalletController, AdminMoneyController],
  providers: [
    LedgerService,
    EscrowService,
    EscrowLifecycleService,
    EarningsService,
    SettlementService,
    PayoutService,
    ReconciliationService,
    PaystackTransferClient,
    { provide: PAYOUT_PROVIDER, useExisting: PaystackTransferClient },
  ],
  exports: [
    LedgerService,
    EscrowService,
    EscrowLifecycleService,
    SettlementService,
    PayoutService,
    ReconciliationService,
  ],
})
export class WalletModule {}
