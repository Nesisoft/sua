import { NOTIFICATION_TEMPLATES } from '@sua/shared';
import { TEMPLATE, templateMeta } from './templates';

describe('inbox template map', () => {
  // The map is a hand-maintained copy of a list the server already owns, which is
  // how it fell 24 entries behind once and then missed `verification_reopened` —
  // the alert telling a rejected tutor they have a route back to earning. It
  // rendered as the raw string "verification reopened".
  it('renders every notification the server can send', () => {
    const missing = NOTIFICATION_TEMPLATES.filter((t) => !(t in TEMPLATE));
    expect(missing).toEqual([]);
  });

  it('has no entry for a template the server cannot send', () => {
    // A stale entry is dead weight, and usually means a template was renamed.
    const stale = Object.keys(TEMPLATE).filter(
      (t) => !(NOTIFICATION_TEMPLATES as readonly string[]).includes(t),
    );
    expect(stale).toEqual([]);
  });

  it('falls back readably for a template from a newer server', () => {
    // An installed build must not crash or show a blank row when the API adds one.
    expect(templateMeta('some_future_template')).toEqual({
      title: 'some future template',
      icon: 'bell-outline',
    });
  });
});
