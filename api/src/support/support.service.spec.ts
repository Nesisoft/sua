import { AppConfigService } from '../config/app-config.service';
import type { Env } from '../config/env.schema';
import { SupportService } from './support.service';

const svc = (env: Record<string, string>) =>
  new SupportService({ env: { ...env } } as never);

describe('SupportService.channels', () => {
  it('publishes nothing when nothing is configured', () => {
    const c = svc({}).channels();
    expect(c).toEqual({
      phoneE164: null,
      whatsappE164: null,
      email: null,
      hours: null,
      available: false,
      // `svc({})` supplies no EMERGENCY_* either, so this is a deployment with
      // literally nothing set — see the emergency suite for the shipped defaults.
      emergency: [],
    });
  });

  it('trims — a trailing newline from a dashboard paste breaks a tel: link', () => {
    const c = svc({ SUPPORT_PHONE_E164: ' +233302000000\n' }).channels();
    expect(c.phoneE164).toBe('+233302000000');
    expect(c.available).toBe(true);
  });

  it('treats whitespace-only as unset rather than as an empty link', () => {
    expect(svc({ SUPPORT_EMAIL: '   ' }).channels().email).toBeNull();
  });

  it('refuses a local-format number — wa.me/0244556677 reaches nobody', () => {
    // The rule is "never publish a contact that does not work". A value that is
    // merely non-empty would be published as the PRIMARY channel and fail silently.
    const c = svc({ SUPPORT_WHATSAPP_E164: '0244556677' }).channels();
    expect(c.whatsappE164).toBeNull();
    expect(c.available).toBe(false);
  });

  it('accepts an E.164 number a human spaced out', () => {
    expect(svc({ SUPPORT_PHONE_E164: '+233 (24) 455-6677' }).channels().phoneE164).toBe(
      '+233 (24) 455-6677',
    );
  });

  it('refuses something that is not an email address', () => {
    expect(svc({ SUPPORT_EMAIL: 'call the office' }).channels().email).toBeNull();
  });

  it('does not let hours alone imply a contact line exists', () => {
    const c = svc({ SUPPORT_HOURS: 'Mon-Fri' }).channels();
    expect(c.hours).toBe('Mon-Fri');
    expect(c.available).toBe(false);
  });
});

function service(overrides: Partial<Env> = {}): SupportService {
  const env = {
    SUPPORT_PHONE_E164: '',
    SUPPORT_WHATSAPP_E164: '',
    SUPPORT_EMAIL: '',
    SUPPORT_HOURS: '',
    EMERGENCY_POLICE_NUMBERS: '112',
    EMERGENCY_DOVVSU_NUMBERS: '055 100 0900',
    EMERGENCY_CHILD_HELPLINE_NUMBERS: '0800 800 800,0800 900 900',
    EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS: '0800 111 222',
    ...overrides,
  } as Env;
  return new SupportService(new AppConfigService(env));
}

describe('SupportService.emergency', () => {
  it('publishes the national numbers even with no Sua channel configured', () => {
    // The opposite rule to SUPPORT_*: these answer whether or not we do, so an
    // unconfigured deployment must still be able to tell someone who to call.
    const s = service();
    expect(s.channels().available).toBe(false);
    expect(s.emergency().map((c) => c.id)).toEqual([
      'police',
      'dovvsu',
      'child_helpline',
      'domestic_violence',
    ]);
  });

  it('keeps a contact with more than one line', () => {
    expect(service().emergency().find((c) => c.id === 'child_helpline')?.numbers).toEqual([
      '0800 800 800',
      '0800 900 900',
    ]);
  });

  it('drops a contact whose var is emptied — the correction valve', () => {
    // A wrong number must be removable by an env change, with no deploy.
    const ids = service({ EMERGENCY_DOVVSU_NUMBERS: '' }).emergency().map((c) => c.id);
    expect(ids).not.toContain('dovvsu');
    expect(ids).toContain('police');
  });

  it('refuses a value that cannot be dialled, and keeps the ones that can', () => {
    const contact = service({ EMERGENCY_POLICE_NUMBERS: 'call the police,112' })
      .emergency()
      .find((c) => c.id === 'police');
    expect(contact?.numbers).toEqual(['112']);
  });

  it('accepts the local forms an emergency number actually takes', () => {
    // 112 is a short code, 0800 800 800 is toll-free, 055 100 0900 is a local
    // mobile — E.164 validation would reject all three.
    const s = service({
      EMERGENCY_POLICE_NUMBERS: '112, 191 ,+233302773906',
    });
    expect(s.emergency().find((c) => c.id === 'police')?.numbers).toEqual([
      '112',
      '191',
      '+233302773906',
    ]);
  });

  it('is independent of `available` — an emergency list is not a Sua channel', () => {
    const s = service({ SUPPORT_EMAIL: 'help@example.com' });
    const c = s.channels();
    expect(c.available).toBe(true);
    expect(c.emergency.length).toBe(4);
  });

  it('reports nothing rather than a placeholder when every var is emptied', () => {
    const s = service({
      EMERGENCY_POLICE_NUMBERS: '',
      EMERGENCY_DOVVSU_NUMBERS: '',
      EMERGENCY_CHILD_HELPLINE_NUMBERS: '',
      EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS: '',
    });
    expect(s.emergency()).toEqual([]);
  });
});
