import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { PaymentsService } from './payments.service';

/** Public Paystack webhook. Authenticated by signature, not JWT. */
@Controller('payments/paystack')
export class PaystackWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-paystack-signature') signature: string,
  ): Promise<{ received: true }> {
    // rawBody is required for HMAC verification (enabled via rawBody:true at bootstrap).
    await this.payments.handleWebhook(req.rawBody ?? Buffer.from(''), signature);
    return { received: true };
  }
}
