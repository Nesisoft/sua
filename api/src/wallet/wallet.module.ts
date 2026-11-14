import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AuditLog,
  Contract,
  ContractSubject,
  EscrowHold,
  FeeRule,
  LedgerAccount,
  LedgerEntry,
  LedgerTransaction,
  Payment,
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
import { AdminRefundsController, MyRefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { EarningsService } from './earnings.service';
import { EscrowLifecycleService } from './escrow-lifecycle.service';
import { EscrowService } from './escrow.service';
import { LedgerService } from './ledger.service';
import { PAYOUT_PROVIDER } from './payout-provider';
import { TreasuryMovementsService } from './treasury-movements.service';
import { TreasuryService } from './treasury.service';
import { PaystackTransferClient } from './paystack-transfer.client';
import { PayoutService } from './payout.service';
import { PayoutControlService } from './payout-control.service';
import { ReconciliationService } from './reconciliation.service';
import { SettlementService } from './settlement.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LedgerAccount,
      LedgerTransaction,
      LedgerEntry,
      EscrowHold,
      Payment,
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
      AuditLog, // read-only: the payout switch is derived from its own audit trail
    ]),
    SessionsModule, // SessionEventsService for settlement transitions
    CommsModule, // billing reminders — CommsModule is a leaf, so no cycle
  ],
  controllers: [WalletController, AdminMoneyController, AdminRefundsController, MyRefundsController],
  providers: [
    LedgerService,
    RefundsService,
    EscrowService,
    EscrowLifecycleService,
    EarningsService,
    TreasuryService,
    TreasuryMovementsService,
    SettlementService,
    PayoutService,
    PayoutControlService,
    ReconciliationService,
    PaystackTransferClient,
    { provide: PAYOUT_PROVIDER, useExisting: PaystackTransferClient },
  ],
  exports: [
    LedgerService,
    PayoutControlService,
    RefundsService,
    EscrowService,
    EscrowLifecycleService,
    SettlementService,
    PayoutService,
    ReconciliationService,
    TreasuryService,
  ],
})
export class WalletModule {}
