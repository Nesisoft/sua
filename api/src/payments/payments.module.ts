import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, Contract, Payment, User } from '../database/entities';
import { WalletModule } from '../wallet/wallet.module';
import { EscrowController } from './escrow.controller';
import { PAYMENT_PROVIDER } from './payment-provider';
import { PaystackClient } from './paystack.client';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Booking, Contract, User]), WalletModule],
  controllers: [PaystackWebhookController, EscrowController],
  providers: [PaymentsService, PaystackClient, { provide: PAYMENT_PROVIDER, useExisting: PaystackClient }],
  exports: [PaymentsService],
})
export class PaymentsModule {}
