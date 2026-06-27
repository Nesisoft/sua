import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, Payment } from '../database/entities';
import { PAYMENT_PROVIDER } from './payment-provider';
import { PaystackClient } from './paystack.client';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Booking])],
  controllers: [PaystackWebhookController],
  providers: [PaymentsService, PaystackClient, { provide: PAYMENT_PROVIDER, useExisting: PaystackClient }],
  exports: [PaymentsService],
})
export class PaymentsModule {}
