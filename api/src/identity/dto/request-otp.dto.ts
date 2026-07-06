import { Matches } from 'class-validator';

/** Ghana mobile number in E.164: +233 followed by 9 digits. */
export const GHANA_E164 = /^\+233\d{9}$/;

export class RequestOtpDto {
  @Matches(GHANA_E164, {
    message: 'phoneE164 must be a Ghana number in E.164 format, e.g. +233241234567',
  })
  phoneE164!: string;
}
