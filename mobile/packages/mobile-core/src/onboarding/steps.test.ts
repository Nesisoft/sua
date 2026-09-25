import type { TeacherVerificationStatusDto } from '@sua/shared';
import {
  firstIncompleteStep,
  isValidGhanaPhone,
  missingRequiredDocuments,
  validateGhanaCard,
} from './steps';

type Checklist = TeacherVerificationStatusDto['checklist'];

const base: Checklist = {
  hasProfile: true,
  hasLevels: true,
  hasSubjects: true,
  hasServiceArea: true,
  hasGhanaCard: true,
  kycConsentGranted: true,
  requiredDocuments: [
    { docType: 'ghana_card_front', uploaded: true, status: 'accepted' },
    { docType: 'academic_certificate', uploaded: true, status: 'accepted' },
  ],
  referencesProvided: 2,
  safetyDeclarationSigned: true,
  canSubmit: true,
};

describe('onboarding steps', () => {
  it('finds the first incomplete gate in order', () => {
    expect(firstIncompleteStep(base)).toBe('review');
    expect(firstIncompleteStep({ ...base, hasServiceArea: false })).toBe('profile');
    expect(firstIncompleteStep({ ...base, hasLevels: false })).toBe('levels');
    expect(firstIncompleteStep({ ...base, kycConsentGranted: false })).toBe('ghana_card');
    expect(firstIncompleteStep({ ...base, referencesProvided: 1 })).toBe('references');
    expect(firstIncompleteStep({ ...base, safetyDeclarationSigned: false })).toBe('safety');
  });

  it('lists outstanding required documents as labels', () => {
    const checklist: Checklist = {
      ...base,
      requiredDocuments: [
        { docType: 'ghana_card_front', uploaded: true, status: 'accepted' },
        { docType: 'academic_certificate', uploaded: false, status: null },
      ],
    };
    expect(missingRequiredDocuments(checklist)).toEqual(['academic certificate']);
  });

  it('validates Ghana Card PINs and phone numbers', () => {
    expect(validateGhanaCard('GHA-123456789-0')).toBe(true);
    expect(validateGhanaCard('123456789')).toBe(false);
    expect(isValidGhanaPhone('+233241234567')).toBe(true);
    expect(isValidGhanaPhone('0241234567')).toBe(false);
  });
});
