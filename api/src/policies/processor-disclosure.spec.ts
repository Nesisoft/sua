import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * `SMS_SENDER` is the one data processor a deployment can swap with an env var,
 * and the gateway it picks receives a user's mobile number and the message text.
 * So the published "Who we share data with" table has to name whichever gateway
 * is actually configured — and nothing in the code can go wrong when it does
 * not: the API works perfectly while the legal document is quietly untrue.
 *
 * `PoliciesService` warns about that at boot. This pins the other half — that
 * the gateway production runs IS disclosed — so removing it from the document
 * fails here rather than in a regulator's hands.
 */
describe('privacy policy processor disclosure', () => {
  const privacy = readFileSync(
    resolve(__dirname, '../../../docs/legal/privacy-policy.md'),
    'utf8',
  );

  it('names the SMS gateway production runs', () => {
    // `.env.production.example` and render.yaml lead with Hubtel; Arkesel is the
    // documented alternative and is NOT disclosed, which is why the boot warning
    // exists rather than the table naming every gateway we could use.
    expect(privacy).toContain('Hubtel');
  });

  it('names the payment and push processors too', () => {
    expect(privacy).toContain('Paystack');
    expect(privacy).toContain('Firebase');
  });

  it('keeps them in the section that says what each one receives', () => {
    const section = privacy.slice(privacy.indexOf('## 4. Who we share data with'));
    expect(section.slice(0, section.indexOf('## 5.'))).toContain('Hubtel');
  });
});
