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

const noPhoto = {
  status: 'none' as const,
  pendingPhotoUrl: null,
  pendingSince: null,
  reviewNote: null,
};

const baseProfile = (over: Partial<TeacherProfile> = {}): TeacherProfile =>
  ({
    userId: 't1',
    ghanaCardNumber: null,
    ghanaCardBlindIndex: null,
    bio: 'Experienced SHS maths tutor',
    photoKey: null,
    photoContentType: null,
    pendingPhotoKey: null,
    pendingPhotoContentType: null,
    pendingPhotoAt: null,
    photoReviewNote: null,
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
      photoReview: noPhoto,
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

  // The public DTO must publish a URL WE mint. The field it replaced accepted
  // any string a tutor sent and emitted it raw on the unauthenticated
  // GET /teachers, so rendering it would have aimed every searching parent's
  // browser at a host of the tutor's choosing.
  it('publishes an approved photo as a URL on this API, never a stored value', () => {
    const profile = baseProfile({
      photoKey: 'uploads/t1/abc',
      photoContentType: 'image/jpeg',
    });
    const dto = buildPublicTeacherDto(
      profile,
      user,
      [],
      [],
      [],
      [],
      'https://api.sua.test',
    );
    expect(dto.photoUrl).toBe('https://api.sua.test/teachers/t1/photo');
    // The key is an internal detail; publishing it would hand out a handle to
    // the private bucket.
    expect(JSON.stringify(dto)).not.toContain('uploads/t1/abc');
  });

  it('never publishes a photo that is still awaiting review', () => {
    const profile = baseProfile({
      photoKey: null,
      photoContentType: null,
      pendingPhotoKey: 'uploads/t1/pending',
      pendingPhotoContentType: 'image/jpeg',
      pendingPhotoAt: new Date('2026-03-01T00:00:00Z'),
    });
    const dto = buildPublicTeacherDto(profile, user, [], [], [], [], 'https://api.sua.test');
    expect(dto.photoUrl).toBeNull();
    expect(JSON.stringify(dto)).not.toContain('pending');
  });

  // The whole point of the pending/live pair: a tutor who changes their photo
  // keeps the approved one on show until the new one is approved.
  it('keeps serving the approved photo while a replacement waits', () => {
    const profile = baseProfile({
      photoKey: 'uploads/t1/live',
      photoContentType: 'image/jpeg',
      pendingPhotoKey: 'uploads/t1/new',
      pendingPhotoContentType: 'image/png',
      pendingPhotoAt: new Date('2026-03-01T00:00:00Z'),
    });
    const dto = buildPublicTeacherDto(profile, user, [], [], [], [], 'https://api.sua.test');
    expect(dto.photoUrl).toBe('https://api.sua.test/teachers/t1/photo');
  });
});
