import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';

/**
 * For a PUBLIC route that answers differently to a signed-in caller.
 *
 * With no Authorization header the request goes through anonymously, exactly as
 * before. With one, the token must be valid, as on any guarded route: an expired
 * token is a 401, so the app refreshes and retries, rather than being quietly
 * served the anonymous answer as if nobody had signed in.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  override canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (!req.headers.authorization) return true;
    return super.canActivate(context);
  }
}
