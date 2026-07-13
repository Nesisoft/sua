import { BadRequestException, Injectable } from '@nestjs/common';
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

    await this.users.addDevice(user.id, dto.device);

    const tokens = await this.tokens.issuePair({ id: user.id, role: user.role });
    return { user: toPublicUser(user), created, ...tokens };
  }

  refresh(refreshToken: string): Promise<TokenPair> {
    return this.tokens.rotate(refreshToken);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }

  async me(userId: string): Promise<PublicUser | null> {
    const user = await this.users.findById(userId);
    return user ? toPublicUser(user) : null;
  }
}
