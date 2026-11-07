import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { roleAllowedForApp, wrongAppMessage } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { AuditService } from '../common/audit.service';
import { ConsentService } from '../compliance/consent.service';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { OtpService } from './otp/otp.service';
import { TokenService, type TokenPair } from './token/token.service';
import { PublicUser, toPublicUser, UsersService } from './users/users.service';

export interface AuthResult extends TokenPair {
  user: PublicUser;
  created: boolean;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly consents: ConsentService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  async requestOtp(phoneE164: string): Promise<void> {
    await this.otp.requestOtp(phoneE164);
  }

  async verifyOtp(dto: VerifyOtpDto, sourceIp?: string | null): Promise<AuthResult> {
    // Verify the code but DON'T consume it yet. A new user who logged in without
    // a role/consent gets bounced to registration and must reuse this same code
    // there — so consuming here would strand them behind the request cooldown.
    // Verifying before the user lookup preserves anti-enumeration: an invalid
    // code fails identically for known and unknown numbers.
    await this.otp.verifyOtp(dto.phoneE164, dto.code, { consume: false });

    // Registering a NEW account requires a role and explicit Act 843 consent.
    // An existing user (any role) simply logs in — no role/consent re-prompt.
    const existing = await this.users.findByPhone(dto.phoneE164);
    if (!existing) {
      if (!dto.role) {
        throw new BadRequestException('Registration requires a role (parent or teacher)');
      }
      if (dto.acceptTerms !== true || dto.acceptPrivacy !== true) {
        throw new BadRequestException(
          'You must accept the Terms of Service and Privacy Policy to register',
        );
      }
      // A registration whose declared role contradicts the app it was sent from
      // is a client bug, not a user error — refuse rather than silently minting
      // an account the app cannot use.
      if (dto.app && !roleAllowedForApp(dto.app, dto.role)) {
        throw new BadRequestException(`A ${dto.role} account cannot be created from this app`);
      }
    }

    // Sua ships one app per audience, so an account may only sign in to its own.
    // Deliberately placed AFTER the OTP check (so a role cannot be probed without
    // holding the SIM) and BEFORE consume() (so the still-valid code can be reused
    // in the correct app rather than stranding the user behind the resend
    // cooldown and daily cap). Skipped when the client sends no `app` — the field
    // is optional so already-installed clients keep working.
    if (existing && dto.app && !roleAllowedForApp(dto.app, existing.role)) {
      this.logger.warn(
        `Rejected ${existing.role} account signing in to the ${dto.app} app (user ${existing.id})`,
      );
      await this.audit.record({
        actorId: existing.id,
        action: 'user.login_rejected_wrong_app',
        entityType: 'users',
        entityId: existing.id,
        changes: { app: dto.app, role: existing.role },
      });
      throw new ForbiddenException(wrongAppMessage());
    }

    // A suspended or closed account cannot sign in. The access guard and the
    // refresh rotation both re-check `users.status`, so without this the account
    // simply gets a token pair that 401s on its first real request — the client
    // then refreshes, is refused, and logs back in, looping through the OTP
    // daily cap and the SMS minute-budget that interactive logins share. Placed
    // alongside the wrong-app guard for the same reasons: after the OTP check so
    // an account's state cannot be probed without holding the SIM, and before
    // `consume()` so a code is not burned on a login that can never succeed.
    if (existing && existing.status !== 'active') {
      this.logger.warn(`Rejected ${existing.status} account signing in (user ${existing.id})`);
      await this.audit.record({
        actorId: existing.id,
        action: 'user.login_rejected_inactive',
        entityType: 'users',
        entityId: existing.id,
        changes: { status: existing.status },
      });
      throw new ForbiddenException(
        existing.status === 'deactivated'
          ? 'This account has been closed.'
          : 'This account is not active. Please contact Sua support.',
      );
    }

    // Committed to logging in / registering — consume the single-use code now.
    await this.otp.consume(dto.phoneE164);

    const { user, created } = await this.users.registerOrVerify(
      dto.phoneE164,
      dto.role,
      dto.fullName,
    );

    if (created) {
      // Act 843: capture terms + privacy consent at registration.
      await this.consents.recordMany([
        {
          userId: user.id,
          consentType: 'terms',
          policyVersion: this.config.env.POLICY_VERSION_TERMS,
          sourceIp,
        },
        {
          userId: user.id,
          consentType: 'privacy',
          policyVersion: this.config.env.POLICY_VERSION_PRIVACY,
          sourceIp,
        },
      ]);
      await this.audit.record({
        actorId: user.id,
        action: 'user.registered',
        entityType: 'users',
        entityId: user.id,
        changes: { role: user.role },
      });
    } else {
      await this.audit.record({
        actorId: user.id,
        action: 'user.login',
        entityType: 'users',
        entityId: user.id,
      });
    }

    // Through upsertDevice, like PUT /me/devices: a phone already registered to
    // another account is taken over rather than shared, and signing in again on
    // the same phone does not add a second row for it.
    if (dto.device) await this.users.upsertDevice(user.id, dto.device);

    const tokens = await this.tokens.issuePair({ id: user.id, role: user.role });
    return { user: toPublicUser(user), created, ...tokens };
  }

  refresh(refreshToken: string): Promise<TokenPair> {
    return this.tokens.rotate(refreshToken);
  }

  /**
   * End this session, and stop this phone receiving the account's notifications.
   *
   * The device is removed for the AUTHENTICATED caller, never for whoever the
   * refresh token in the body belongs to: this route does not tie that token to
   * the caller, so trusting it would let anyone unregister another account's
   * phone by naming its token. The revoke runs first and a failed cleanup cannot
   * undo it; a phone left registered is taken over by the next account to sign
   * in on it (UsersService.upsertDevice).
   */
  async logout(userId: string, refreshToken: string, pushToken?: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
    if (!pushToken) return;
    try {
      await this.users.removeDevice(userId, pushToken);
    } catch (err) {
      this.logger.warn(`Could not unregister a device at sign-out (user ${userId}): ${(err as Error).message}`);
    }
  }

  async me(userId: string): Promise<PublicUser | null> {
    const user = await this.users.findById(userId);
    return user ? toPublicUser(user) : null;
  }
}
