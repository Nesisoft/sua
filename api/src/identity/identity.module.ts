import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { User, UserDevice } from '../database/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DevicesController } from './devices.controller';
import { LogOtpSender, otpSenderProvider } from './otp/otp-sender';
import { OtpService } from './otp/otp.service';
import { ReviewAccountsModule } from './review/review-accounts.module';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token/token.service';
import { UsersService } from './users/users.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserDevice]),
    PassportModule,
    JwtModule.register({}),
    ComplianceModule,
    CommsModule, // SMS_SENDER for OTP delivery when OTP_SENDER=hubtel
    ReviewAccountsModule, // store-review demo accounts sign in with a fixed code
  ],
  controllers: [AuthController, DevicesController],
  providers: [
    AuthService,
    OtpService,
    TokenService,
    UsersService,
    JwtStrategy,
    LogOtpSender,
    otpSenderProvider,
  ],
  exports: [UsersService],
})
export class IdentityModule {}
