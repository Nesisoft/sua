import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { UserRole } from '@sua/shared';
import { AppConfigService } from '../../config/app-config.service';
import { parseDurationToSeconds } from '../../common/duration';
import { User } from '../../database/entities';
import { RedisService } from '../../redis/redis.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

interface RefreshPayload {
  sub: string;
  role: UserRole;
  type: string;
  jti: string;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
    // The repository directly, not UsersService: this only needs to read a
    // status, and a service edge here would be a cycle waiting to happen.
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  private refreshKey(jti: string): string {
    return `refresh:${jti}`;
  }

  async issuePair(user: { id: string; role: UserRole }): Promise<TokenPair> {
    // jsonwebtoken@9 (via @nestjs/jwt@11) types `expiresIn` as number | StringValue,
    // so pass the resolved seconds (identical behaviour to the duration string).
    const accessTtlSeconds = parseDurationToSeconds(this.config.env.JWT_ACCESS_TTL);
    const refreshTtlSeconds = parseDurationToSeconds(this.config.env.JWT_REFRESH_TTL);

    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, type: 'access' },
      {
        secret: this.config.env.JWT_ACCESS_SECRET,
        expiresIn: accessTtlSeconds,
      },
    );

    const jti = randomUUID();
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, type: 'refresh', jti },
      {
        secret: this.config.env.JWT_REFRESH_SECRET,
        expiresIn: refreshTtlSeconds,
      },
    );

    await this.redis.client.set(this.refreshKey(jti), user.id, 'EX', refreshTtlSeconds);

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: accessTtlSeconds,
    };
  }

  /** Rotate a refresh token: validate, detect reuse, revoke the old jti, issue a new pair. */
  async rotate(refreshToken: string): Promise<TokenPair> {
    const payload = await this.verifyRefresh(refreshToken);

    const key = this.refreshKey(payload.jti);
    const ownerId = await this.redis.client.get(key);
    if (!ownerId) {
      // Validly signed but not in the allowlist => already rotated/revoked (reuse).
      throw new UnauthorizedException('Refresh token has been revoked');
    }
    if (ownerId !== payload.sub) {
      await this.redis.client.del(key);
      throw new UnauthorizedException('Refresh token mismatch');
    }

    // The account must still be usable. Rotation never checked, so a suspended
    // (or erased) user's client rotated a perfectly good token, 401'd on the very
    // next request because the access guard DOES re-check status, and rotated
    // again — forever. The app was bricked with no error, no sign-out and no
    // route back to the login screen, which is also the only place we tell them
    // how to reach us. Failing the rotation is what makes the client log them
    // out; the refresh jti is revoked either way.
    const user = await this.users.findOne({ where: { id: payload.sub } });
    await this.redis.client.del(key);
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('Account is not active');
    }

    // Role comes from the row, not the old token: an account whose role changed
    // must not carry the stale claim forward on every rotation.
    return this.issuePair({ id: user.id, role: user.role });
  }

  async revoke(refreshToken: string): Promise<void> {
    try {
      const payload = await this.verifyRefresh(refreshToken);
      await this.redis.client.del(this.refreshKey(payload.jti));
    } catch {
      // Revoking an invalid/expired token is a no-op.
    }
  }

  private async verifyRefresh(token: string): Promise<RefreshPayload> {
    let payload: RefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshPayload>(token, {
        secret: this.config.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh' || !payload.jti) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return payload;
  }
}
