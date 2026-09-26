import { Controller, Get, Header } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { renderPayReturnPage, renderPayReturnScript } from './pay-return-page';

/**
 * The public page the gateway returns a parent's browser to after checkout.
 *
 * Unauthenticated by design — the browser coming back from Paystack carries no
 * Sua session — and therefore says nothing about the payment. It only hands off
 * to the app, which re-verifies the charge with the parent's own token.
 *
 * Served by the API because that is the only public host Sua controls today,
 * exactly like the legal pages and the student join page. Everything is
 * client-side, so pointing `PAYMENT_RETURN_BASE` at a static site later needs no
 * code change here.
 */
@Controller('pay')
export class PaymentReturnPageController {
  /**
   * Declared BEFORE `:paymentId` — Nest matches in order, so the param route
   * would otherwise swallow this and serve HTML as JavaScript.
   */
  @Get('app.js')
  @Header('content-type', 'application/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=300')
  script(): string {
    return renderPayReturnScript();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':paymentId')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page(): string {
    return renderPayReturnPage();
  }
}
