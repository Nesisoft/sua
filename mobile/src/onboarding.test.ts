import type { TeacherVerificationStatusDto } from '@sua/shared';
import {
  firstIncompleteStep,
  isValidGhanaPhone,
  missingRequiredDocuments,
  validateGhanaCard,
} from './onboarding';

type Checklist = TeacherVerificationStatusDto['checklist'];

const fullChecklist = (over: Partial<Checklist> = {}): Checklist => ({
  hasProfile: true,
  hasSubjects: true,
  hasGhanaCard: true,
  requiredDocuments: [
    { docType: 'ghana_card_front', uploaded: true, status: 'pending' },
    { docType: 'ghana_card_back', uploaded: true, status: 'pending' },
    { docType: 'academic_certificate', uploaded: true, status: 'pending' },
  ],
  referencesProvided: 2,
  safetyDeclarationSigned: true,
  kycConsentGranted: true,
  canSubmit: true,
  ...over,
});

describe('firstIncompleteStep', () => {
  it('returns review when everything is done', () => {
    expect(firstIncompleteStep(fullChecklist())).toBe('review');
  });

  it('walks the gates in order', () => {
    expect(firstIncompleteStep(fullChecklist({ hasSubjects: false }))).toBe('subjects');
    expect(firstIncompleteStep(fullChecklist({ hasGhanaCard: false }))).toBe('ghana_card');
    expect(firstIncompleteStep(fullChecklist({ kycConsentGranted: false }))).toBe('ghana_card');
    expect(
      firstIncompleteStep(
        fullChecklist({
          requiredDocuments: [{ docType: 'ghana_card_front', uploaded: false, status: null }],
        }),
      ),
    ).toBe('documents');
    expect(firstIncompleteStep(fullChecklist({ referencesProvided: 1 }))).toBe('references');
    expect(firstIncompleteStep(fullChecklist({ safetyDeclarationSigned: false }))).toBe('safety');
  });

  it('lists outstanding required documents', () => {
    const missing = missingRequiredDocuments(
      fullChecklist({
        requiredDocuments: [
          { docType: 'ghana_card_front', uploaded: true, status: 'accepted' },
          { docType: 'academic_certificate', uploaded: false, status: null },
        ],
      }),
    );
    expect(missing).toEqual(['academic certificate']);
  });
});

describe('field validation', () => {
  it('validates the Ghana Card PIN', () => {
    expect(validateGhanaCard('GHA-123456789-0')).toBe(true);
    expect(validateGhanaCard('gha-123456789-0')).toBe(true);
    expect(validateGhanaCard('123456789')).toBe(false);
    expect(validateGhanaCard('GHA-12345-0')).toBe(false);
  });

  it('validates Ghana phone numbers (E.164)', () => {
    expect(isValidGhanaPhone('+233241234567')).toBe(true);
    expect(isValidGhanaPhone('0241234567')).toBe(false);
    expect(isValidGhanaPhone('+1234567890')).toBe(false);
  });
});
