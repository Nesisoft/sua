import { Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { PayBookingResponse } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { Booking, Payment, User } from '../database/entities';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider';
import { mapPaystackChannel, verifyPaystackSignature } from './paystack-signature';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /** Initialize a booking-fee charge: create the payment row + a gateway transaction. */
  async initializeBookingFee(booking: Booking, parent: User): Promise<PayBookingResponse> {
    const reference = `sua_${randomUUID()}`;
    const email = parent.email ?? `${(parent.phoneE164 ?? 'unknown').replace(/[^0-9]/g, '')}@momo.sua`;

    const payment = await this.payments.save(
      this.payments.create({
        parentId: parent.id,
        bookingId: booking.id,
        paymentType: 'booking_fee',
        channel: 'card', // refined from the webhook's actual channel
        amountMinor: booking.bookingFeeMinor,
        currency: booking.currency,
        status: 'initiated',
        provider: this.provider.name,
        providerRef: reference,
      }),
    );

    const init = await this.provider.initialize({
      reference,
      amountMinor: booking.bookingFeeMinor,
      currency: booking.currency,
      email,
      metadata: { bookingId: booking.id, paymentId: payment.id },
    });

    payment.status = 'pending';
    await this.payments.save(payment);
    booking.status = 'payment_pending';
    await this.bookings.save(booking);

    return { paymentId: payment.id, reference: init.reference, authorizationUrl: init.authorizationUrl };
  }

  /** Handle a Paystack webhook. Verifies the signature; settles on charge.success. */
  async handleWebhook(rawBody: Buffer, signature: string | undefined): Promise<void> {
    if (!verifyPaystackSignature(rawBody, signature, this.config.env.PAYSTACK_SECRET_KEY)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    const event = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      data?: { reference?: string; amount?: number; channel?: string };
    };
    if (event.event !== 'charge.success' || !event.data?.reference) {
      return; // not a success event we act on — acknowledge
    }

    const payment = await this.payments.findOne({
      where: { provider: this.provider.name, providerRef: event.data.reference },
    });
    if (!payment) {
      this.logger.warn(`webhook for unknown reference ${event.data.reference}`);
      return;
    }
    if (payment.status === 'success') {
      return; // idempotent — already settled
    }
    if (typeof event.data.amount === 'number' && event.data.amount !== payment.amountMinor) {
      this.logger.warn(
        `amount mismatch for ${payment.id}: webhook ${event.data.amount} vs ${payment.amountMinor}`,
      );
      return; // do not settle a mismatched amount
    }

    payment.status = 'success';
    payment.channel = (mapPaystackChannel(event.data.channel) as Payment['channel']) ?? payment.channel;
    payment.rawResponse = event.data as Record<string, unknown>;
    await this.payments.save(payment);

    if (payment.bookingId) {
      const booking = await this.bookings.findOne({ where: { id: payment.bookingId } });
      // booking fee paid → enters matching (awaiting admin match confirmation)
      if (booking && ['draft', 'payment_pending', 'paid'].includes(booking.status)) {
        booking.status = 'matching';
        await this.bookings.save(booking);
      }
    }
    await this.audit.record({
      actorId: payment.parentId,
      action: 'payment.succeeded',
      entityType: 'payments',
      entityId: payment.id,
      changes: { type: payment.paymentType },
    });
  }
}
