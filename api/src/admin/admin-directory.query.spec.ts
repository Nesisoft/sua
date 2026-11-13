import { parseDirectoryQuery, parseRoles } from './admin-directory.service';

/**
 * How the console's search box is read. The point of the directory is that an
 * operator types what they actually know — a name, or a number written the way
 * a Ghanaian writes it — so these cases are the ways people really type them.
 */
describe('parseDirectoryQuery', () => {
  it('ignores a query too short to narrow anything', () => {
    expect(parseDirectoryQuery('')).toBeNull();
    expect(parseDirectoryQuery('  a ')).toBeNull();
    expect(parseDirectoryQuery(undefined)).toBeNull();
  });

  it('treats anything with a letter as a name, word by word', () => {
    expect(parseDirectoryQuery('  Ama   Mensah ')).toEqual({ nameTokens: ['Ama', 'Mensah'] });
    // A Ghanaian name with a non-ASCII letter is still a name, not a number.
    expect(parseDirectoryQuery('Ɛsi')).toEqual({ nameTokens: ['Ɛsi'] });
  });

  it('reads a locally written mobile number as the E.164 digits it is stored as', () => {
    // Stored "+233244556677"; typed the way people write it at home.
    expect(parseDirectoryQuery('024 455 6677')).toEqual({ phoneDigits: '244556677' });
    expect(parseDirectoryQuery('+233 24 455 6677')).toEqual({ phoneDigits: '233244556677' });
    expect(parseDirectoryQuery('6677')).toEqual({ phoneDigits: '6677' });
  });

  it('will not run a phone search on fewer than three digits', () => {
    // Two digits match half the directory.
    expect(parseDirectoryQuery('02 4')).toBeNull();
    expect(parseDirectoryQuery('77')).toBeNull();
  });

  it('takes a pasted UUID as an exact id', () => {
    expect(parseDirectoryQuery(' 0AE4AD58-1C2B-4D3E-8F90-1A2B3C4D5E6F ')).toEqual({
      id: '0ae4ad58-1c2b-4d3e-8f90-1a2b3c4d5e6f',
    });
  });
});

describe('parseRoles', () => {
  it('keeps real roles and drops anything else', () => {
    expect(parseRoles('admin, super_admin')).toEqual(['admin', 'super_admin']);
    expect(parseRoles('teacher,nonsense')).toEqual(['teacher']);
    expect(parseRoles('')).toBeUndefined();
    expect(parseRoles('nonsense')).toBeUndefined();
  });

  it('never lets a search reach the System Sentinel', () => {
    // It owns system-originated rows; it is not a person anyone can act on.
    expect(parseRoles('system')).toBeUndefined();
  });
});
