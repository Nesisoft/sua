import {
  buildPublicTeacherDto,
  buildTeacherProfileDto,
  toTeacherDocumentDto,
  toTeacherSubjectDto,
  type ProfileParts,
} from './teacher-view';
import type {
  SafetyDeclaration,
  TeacherDocument,
  TeacherProfile,
  TeacherSubject,
  User,
} from '../database/entities';

const baseProfile = (over: Partial<TeacherProfile> = {}): TeacherProfile =>
  ({
    userId: 't1',
    ghanaCardNumber: null,
    ghanaCardBlindIndex: null,
    bio: 'Experienced SHS maths tutor',
    photoUrl: null,
    yearsExperience: 6,
    capability: 'both',
    serviceGeohash5: 'gbjk2',
    serviceRadiusKm: 15,
    languages: ['English', 'Twi'],
    verificationStatus: 'approved',
    approvedAt: new Date('2026-02-01T00:00:00Z'),
    rejectedReason: null,
    ratingAvg: 4.5,
    completedSessions: 12,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  }) as TeacherProfile;

const user = { id: 't1', fullName: 'Kofi Mensah', phoneE164: '+233241234567' } as User;

describe('teacher-view mappers', () => {
  it('maps a subject with level metadata', () => {
    const sub = {
      id: 's1',
      subjectId: 'subj1',
      mode: 'in_person',
      hourlyRateMinor: 9000,
      currency: 'GHS',
    } as TeacherSubject;
    const dto = toTeacherSubjectDto(sub, { name: 'Mathematics', levelId: 3, levelCode: 'SHS' });
    expect(dto).toMatchObject({
      subjectName: 'Mathematics',
      levelCode: 'SHS',
      hourlyRateMinor: 9000,
      currency: 'GHS',
    });
  });

  it('falls back gracefully when subject metadata is missing', () => {
    const sub = { id: 's1', subjectId: 'gone', mode: 'virtual', hourlyRateMinor: 5000, currency: 'GHS' } as TeacherSubject;
    expect(toTeacherSubjectDto(sub, undefined).subjectName).toBe('Unknown');
  });

  it('includes a download URL only when one is supplied', () => {
    const doc = {
      id: 'd1',
      docType: 'ghana_card_front',
      status: 'pending',
      reviewNote: null,
      uploadedAt: new Date('2026-01-02T00:00:00Z'),
      reviewedAt: null,
    } as TeacherDocument;
    expect(toTeacherDocumentDto(doc).downloadUrl).toBeUndefined();
    expect(toTeacherDocumentDto(doc, 'https://signed').downloadUrl).toBe('https://signed');
  });

  it('derives hasGhanaCard from the blind index, never exposing the number', () => {
    const parts: ProfileParts = {
      profile: baseProfile({ ghanaCardNumber: 'v1:cipher', ghanaCardBlindIndex: 'abc' }),
      user,
      levels: [],
      subjects: [],
      documents: [],
      references: [],
      badges: [],
      safetyDeclaration: { id: 'sd1' } as SafetyDeclaration,
      kycConsentGranted: true,
      availabilityWindows: [],
    };
    const dto = buildTeacherProfileDto(parts);
    expect(dto.hasGhanaCard).toBe(true);
    expect(dto.safetyDeclarationSigned).toBe(true);
    expect(JSON.stringify(dto)).not.toContain('cipher');
    expect(JSON.stringify(dto)).not.toContain('abc');
  });

  it('builds a public DTO with only safe fields', () => {
    const dto = buildPublicTeacherDto(baseProfile(), user, [], [], []);
    expect(dto.id).toBe('t1');
    expect(dto.ratingAvg).toBe(4.5);
    expect(dto).not.toHaveProperty('ghanaCardNumber');
    expect(dto).not.toHaveProperty('verificationStatus');
  });
});
