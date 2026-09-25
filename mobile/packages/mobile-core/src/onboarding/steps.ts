import type { TeacherVerificationStatusDto, TeachingCapability } from '@sua/shared';

/**
 * Onboarding domain logic (RN-free, unit-tested). Mirrors the @sua/shared enums
 * as local runtime values so screens don't pull the shared package at runtime.
 */
export const MIN_TEACHER_REFERENCES = 2;
export const TEACHING_CAPABILITIES: TeachingCapability[] = ['in_person', 'virtual', 'both'];
export const GHANA_CARD_PIN = /^GHA-\d{9}-\d$/i;
export const GHANA_E164 = /^\+233\d{9}$/;

type Checklist = TeacherVerificationStatusDto['checklist'];

export const ONBOARDING_STEPS = [
  'profile',
  'levels',
  'ghana_card',
  'documents',
  'references',
  'safety',
  'review',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** The first gated step the teacher still needs to complete (for resume / hints). */
export function firstIncompleteStep(checklist: Checklist): OnboardingStep {
  // The service area lives on the profile step, which comes first. A tutor who
  // teaches online only is exempt, and the server reports that as satisfied.
  if (!checklist.hasServiceArea) return 'profile';
  // Per-session model: a priced level is the pricing gate (subjects are strengths).
  if (!checklist.hasLevels) return 'levels';
  if (!checklist.hasGhanaCard || !checklist.kycConsentGranted) return 'ghana_card';
  if (!checklist.requiredDocuments.every((d) => d.uploaded)) return 'documents';
  if (checklist.referencesProvided < MIN_TEACHER_REFERENCES) return 'references';
  if (!checklist.safetyDeclarationSigned) return 'safety';
  return 'review';
}

export function stepTitle(step: OnboardingStep): string {
  switch (step) {
    case 'profile':
      return 'Your profile';
    case 'levels':
      return 'Levels & rates';
    case 'ghana_card':
      return 'Ghana Card & consent';
    case 'documents':
      return 'Upload documents';
    case 'references':
      return 'Referees';
    case 'safety':
      return 'Child Safety declaration';
    case 'review':
      return 'Review & submit';
  }
}

export function validateGhanaCard(input: string): boolean {
  return GHANA_CARD_PIN.test(input.trim());
}

export function isValidGhanaPhone(input: string): boolean {
  return GHANA_E164.test(input.trim());
}

export function humanize(value: string): string {
  return value.replace(/_/g, ' ');
}

/** Required document types still outstanding, as human-readable labels. */
export function missingRequiredDocuments(checklist: Checklist): string[] {
  return checklist.requiredDocuments.filter((d) => !d.uploaded).map((d) => humanize(d.docType));
}
