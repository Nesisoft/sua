import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ComplianceModule } from '../compliance/compliance.module';
import { User, UserDevice } from '../database/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LogOtpSender, otpSenderProvider } from './otp/otp-sender';
import { OtpService } from './otp/otp.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token/token.service';
import { UsersService } from './users/users.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserDevice]),
    PassportModule,
    JwtModule.register({}),
    ComplianceModule,
  ],
  controllers: [AuthController],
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
