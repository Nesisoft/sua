import type { DataExportDto } from '@sua/shared';
import { exportFilename, serializeExport, summariseExport } from './data-export';

function fixture(over: Partial<DataExportDto> = {}): DataExportDto {
  return {
    generatedAt: '2026-09-11T08:30:00.000Z',
    user: {
      id: 'u1',
      role: 'parent',
      phoneE164: '+233244556677',
      email: null,
      fullName: 'Ama Parent',
      status: 'active',
      createdAt: '2026-01-02T00:00:00.000Z',
    },
    teacherProfile: null,
    parentProfile: null,
    wards: [],
    consents: [],
    sessions: [],
    payments: [],
    reviews: [],
    lessonLocations: [],
    ...over,
  };
}

describe('exportFilename', () => {
  it('dates the file by the export, not the device clock', () => {
    // The server stamps generatedAt; a device with a wrong clock must not
    // mislabel what the person received.
    expect(exportFilename('2026-09-11T08:30:00.000Z', new Date('2019-01-01'))).toBe(
      'sua-data-export-2026-09-11.json',
    );
  });

  it('falls back to today when the timestamp is unusable', () => {
    expect(exportFilename('', new Date('2026-03-04T12:00:00Z'))).toBe(
      'sua-data-export-2026-03-04.json',
    );
  });
});

describe('serializeExport', () => {
  it('round-trips the payload verbatim — a DSAR must not lose anything', () => {
    const data = fixture({
      lessonLocations: [
        { contractId: 'c1', latitude: 5.6037, longitude: -0.187, label: 'Home', suggested: null },
      ],
      consents: [
        {
          consentType: 'privacy',
          policyVersion: '2026-09-10',
          granted: true,
          onBehalfOfWard: null,
          grantedAt: '2026-09-10T00:00:00.000Z',
          withdrawnAt: null,
        },
      ],
    });
    expect(JSON.parse(serializeExport(data))).toEqual(data);
  });

  it('is readable rather than minified — the recipient is a person', () => {
    expect(serializeExport(fixture())).toContain('\n  "user": {');
  });
});

describe('summariseExport', () => {
  it('counts what was handed over, singular and plural', () => {
    const data = fixture({
      consents: [
        {
          consentType: 'terms',
          policyVersion: '2026-09-10',
          granted: true,
          onBehalfOfWard: null,
          grantedAt: '2026-09-10T00:00:00.000Z',
          withdrawnAt: null,
        },
      ],
      sessions: [{ id: 's1' }, { id: 's2' }],
    });
    expect(summariseExport(data)).toBe('1 consent · 2 sessions · 0 payments');
  });
});
