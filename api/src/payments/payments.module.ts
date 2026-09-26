import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, Contract, ParentProfile, Payment, User } from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { CommsModule } from '../comms/comms.module';
import { AdminPaymentsController } from './admin-payments.controller';
import { EscrowController, MyEscrowController } from './escrow.controller';
import { PAYMENT_PROVIDER } from './payment-provider';
import { PaystackClient } from './paystack.client';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentReturnPageController } from './pay-return-page.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Booking, Contract, ParentProfile, User]), WalletModule, SessionsModule, CommsModule],
  controllers: [
    PaystackWebhookController,
    EscrowController,
    MyEscrowController,
    PaymentsController,
    AdminPaymentsController,
    PaymentReturnPageController,
  ],
  providers: [PaymentsService, PaystackClient, { provide: PAYMENT_PROVIDER, useExisting: PaystackClient }],
  exports: [PaymentsService],
})
export class PaymentsModule {}
