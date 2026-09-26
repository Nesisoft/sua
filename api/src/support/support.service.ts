import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  EMERGENCY_CONTACT_IDS,
  isDialable,
  type EmergencyContactDto,
  type SupportChannelsDto,
} from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { EMERGENCY_CONTACT_COPY } from './emergency-contacts';

/**
 * The published ways to reach Sua.
 *
 * Every channel is optional. A channel that is not configured is not offered —
 * the help surfaces never render a placeholder or an example number, because a
 * number nobody answers is worse than none at all. When nothing is configured
 * the surfaces fall back to routing people into the things they can already do
 * for themselves, and say so plainly.
 */
@Injectable()
export class SupportService implements OnModuleInit {
  private readonly logger = new Logger('Support');

  constructor(private readonly config: AppConfigService) {}

  /**
   * Warn once at boot rather than at the moment a distressed user taps Help.
   * Both app stores require a support contact on a listing, and the published
   * Privacy Policy tells users they can reach us — so an unconfigured
   * deployment is a live compliance gap, not a cosmetic one.
   */
  onModuleInit(): void {
    if (!this.channels().available) {
      this.logger.warn(
        'No support channel configured (SUPPORT_PHONE_E164 / SUPPORT_WHATSAPP_E164 / SUPPORT_EMAIL). ' +
          '/help still serves, but no direct contact is published — app-store listings require one.',
      );
    }
    if (this.emergency().length === 0) {
      // Louder than the one above: this is the child-safety path. Every surface
      // that tells someone to call the police first now has nothing to give them.
      this.logger.error(
        'No emergency contact published (EMERGENCY_* are all empty or unusable). ' +
          'Every "contact the police first" notice will show no number.',
      );
    }
  }

  /**
   * Drop a configured value that cannot produce a working link, and say so in
   * the log.
   *
   * The rule this protects is "never publish a contact that does not work". A
   * locally-formatted `0244556677` passes a non-empty check but `wa.me/0244556677`
   * reaches nobody — so it would be published as the PRIMARY channel and fail
   * silently, which is exactly the outcome an unset value is meant to avoid.
   * Refusing it is louder than accepting it, and the boot warning names it.
   */
  private usable(name: string, value: string | null, ok: (v: string) => boolean): string | null {
    if (value === null) return null;
    if (ok(value)) return value;
    this.logger.warn(`${name} is not a usable value ("${value}") — not published.`);
    return null;
  }

  /**
   * Who to call before Sua when a child is at risk.
   *
   * A contact with no usable number is dropped rather than rendered empty —
   * which is also the correction valve: setting its env var empty removes it
   * from every surface on the next request, with no deploy. The list is
   * returned in `EMERGENCY_CONTACT_IDS` order, which is urgency order.
   */
  emergency(): EmergencyContactDto[] {
    const contacts: EmergencyContactDto[] = [];
    for (const id of EMERGENCY_CONTACT_IDS) {
      const copy = EMERGENCY_CONTACT_COPY[id];
      const numbers = String(this.config.env[copy.envVar] ?? '')
        .split(',')
        .map((n) => n.trim())
        .filter((n) => n.length > 0)
        .filter((n) => {
          if (isDialable(n)) return true;
          this.logger.warn(`${copy.envVar} contains a number that cannot be dialled ("${n}") — not published.`);
          return false;
        });
      if (numbers.length > 0) contacts.push({ id, name: copy.name, numbers, detail: copy.detail });
    }
    return contacts;
  }

  channels(): SupportChannelsDto {
    // Trimmed on read: a trailing newline from a dashboard paste would produce a
    // tel: link that silently fails to dial (the same class of ops slip the SMS
    // credentials hit).
    const phoneE164 = this.usable('SUPPORT_PHONE_E164', clean(this.config.env.SUPPORT_PHONE_E164), isE164);
    const whatsappE164 = this.usable(
      'SUPPORT_WHATSAPP_E164',
      clean(this.config.env.SUPPORT_WHATSAPP_E164),
      isE164,
    );
    const email = this.usable('SUPPORT_EMAIL', clean(this.config.env.SUPPORT_EMAIL), isEmail);
    return {
      phoneE164,
      whatsappE164,
      email,
      hours: clean(this.config.env.SUPPORT_HOURS),
      available: !!(phoneE164 || whatsappE164 || email),
      emergency: this.emergency(),
    };
  }
}

/** E.164: a leading + and 7-15 digits. Anything else cannot be dialled abroad. */
function isE164(v: string): boolean {
  return /^\+[1-9]\d{6,14}$/.test(v.replace(/[\s()-]/g, ''));
}

/** Deliberately loose — just enough to reject something that is not an address. */
function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** Whitespace-only counts as unset, so a blank env var never becomes an empty link. */
function clean(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}
