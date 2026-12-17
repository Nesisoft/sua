import { isAllowedMeetingLink, isGoogleMeetLink, MEETING_LINK_MAX_LENGTH } from './meeting-room';

describe('isAllowedMeetingLink', () => {
  it.each([
    'https://meet.google.com/abc-mnop-xyz',
    'https://MEET.GOOGLE.COM/abc-mnop-xyz',
    'HTTPS://meet.google.com/abc-mnop-xyz',
    'https://zoom.us/j/98765432101?pwd=abc',
    'https://us02web.zoom.us/j/98765432101',
    'https://teams.microsoft.com/l/meetup-join/19%3ameeting',
    'https://teams.live.com/meet/9876',
    'https://meet.google.com',
    'https://meet.google.com./abc-mnop-xyz',
  ])('accepts %s', (link) => {
    expect(isAllowedMeetingLink(link)).toBe(true);
  });

  it.each([
    ['plain http', 'http://meet.google.com/abc-mnop-xyz'],
    ['another site', 'https://example.com/meet'],
    ['a look-alike suffix', 'https://meet.google.com.evil.com/abc'],
    ['a look-alike prefix', 'https://evilzoom.us/j/1'],
    ['a user name before the host', 'https://meet.google.com@evil.com/abc'],
    ['a port', 'https://meet.google.com:8443/abc'],
    ['a backslash', 'https://evil.com\\@meet.google.com/abc'],
    ['a space', 'https://meet.google.com /abc'],
    ['a tab', 'https://meet.google.com\t/abc'],
    ['a newline', 'https://meet.google.com/abc\n'],
    ['javascript:', 'javascript:alert(1)'],
    ['a data URL', 'data:text/html,<b>hi</b>'],
    ['no host', 'https:///abc'],
    ['WhatsApp', 'https://chat.whatsapp.com/abc'],
    ['an empty Zoom label', 'https://.zoom.us/j/1'],
    ['a Zoom label ending in a hyphen', 'https://us02web-.zoom.us/j/1'],
    ['empty', ''],
  ])('refuses %s', (_why, link) => {
    expect(isAllowedMeetingLink(link)).toBe(false);
  });

  it('refuses anything that is not a string', () => {
    for (const v of [null, undefined, 42, {}, ['https://meet.google.com/a']]) {
      expect(isAllowedMeetingLink(v)).toBe(false);
    }
  });

  it('refuses a link longer than the limit', () => {
    const base = 'https://meet.google.com/';
    expect(isAllowedMeetingLink(base + 'a'.repeat(MEETING_LINK_MAX_LENGTH - base.length))).toBe(true);
    expect(isAllowedMeetingLink(base + 'a'.repeat(MEETING_LINK_MAX_LENGTH - base.length + 1))).toBe(false);
  });
});

describe('isGoogleMeetLink', () => {
  it('is true only for Google Meet', () => {
    expect(isGoogleMeetLink('https://meet.google.com/abc-mnop-xyz')).toBe(true);
    expect(isGoogleMeetLink('https://zoom.us/j/1')).toBe(false);
    // A Zoom-shaped subdomain that merely starts with the Meet host.
    expect(isGoogleMeetLink('https://meet.google.comx.zoom.us/j/1')).toBe(false);
    expect(isGoogleMeetLink('http://meet.google.com/abc')).toBe(false);
  });
});
