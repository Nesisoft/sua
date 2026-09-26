import { Controller, Get, Header } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { SupportChannelsDto } from '@sua/shared';
import { renderHelpPage } from './help-page';
import { SupportService } from './support.service';

/**
 * How to reach Sua — as JSON for the apps, and as a web page for everyone else.
 *
 * UNAUTHENTICATED BY DESIGN, and that is the whole point. Every existing inbound
 * route (dispute, conduct complaint, welfare report) sits behind the JWT guard,
 * so the people most likely to need help — anyone who cannot sign in — were
 * categorically outside all of them. The help route must be reachable from the
 * login screen, from a locked account, and from a browser with no app at all.
 */
@Controller()
export class SupportController {
  constructor(private readonly support: SupportService) {}

  /**
   * Read by both apps so the in-app help screen shows the same details as the
   * page, and by the public website's help page.
   *
   * Readable from any origin on purpose. `CORS_ORIGINS` is restrictive in
   * production, and the website is a different origin — without this its help
   * page would silently fall back to "we couldn't load our contact details" on
   * the very URL both app stores list as Support. There is nothing for CORS to
   * protect here: no guard, no cookie, no credential, and the same content is
   * already served as HTML at /help to anyone who asks.
   */
  @Header('access-control-allow-origin', '*')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('support')
  channels(): SupportChannelsDto {
    return this.support.channels();
  }

  /** The public page. This is the Support URL an app-store listing requires. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('help')
  @Header('content-type', 'text/html; charset=utf-8')
  page(): string {
    return renderHelpPage(this.support.channels());
  }
}
