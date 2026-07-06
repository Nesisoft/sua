import { Body, Controller, ForbiddenException, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { UssdRequest, UssdResponse } from '@sua/shared';
import { AppConfigService } from '../../config/app-config.service';
import { UssdService } from './ussd.service';

/**
 * Public USSD callback (Hubtel). Not JWT-authenticated; optionally guarded by a
 * shared secret header. Feature-phone users dial the service code to check
 * session status without the app.
 */
@Controller('ussd')
export class UssdController {
  constructor(
    private readonly ussd: UssdService,
    private readonly config: AppConfigService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  handle(
    @Body() body: UssdRequest,
    @Headers('x-ussd-secret') secret?: string,
  ): Promise<UssdResponse> {
    const expected = this.config.env.USSD_SHARED_SECRET;
    if (expected && secret !== expected) {
      throw new ForbiddenException('Invalid USSD secret');
    }
    return this.ussd.handle(body);
  }
}
