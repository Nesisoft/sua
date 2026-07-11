import { checksum, stripOuterTransaction } from './migrator';

describe('migration checksum', () => {
  it('is insensitive to CRLF vs LF line endings (git autocrlf safe)', () => {
    const lf = 'ALTER TABLE t ADD COLUMN c int;\n-- comment\n';
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(checksum(crlf)).toBe(checksum(lf));
  });

  it('still changes when the actual content changes', () => {
    expect(checksum('ADD COLUMN a int;\n')).not.toBe(checksum('ADD COLUMN b int;\n'));
  });
});

describe('stripOuterTransaction', () => {
  it('removes standalone BEGIN;/COMMIT; but keeps PL/pgSQL block keywords', () => {
    const out = stripOuterTransaction('BEGIN;\nDO $$ BEGIN PERFORM 1; END; $$;\nCOMMIT;\n');
    expect(out).not.toMatch(/^\s*BEGIN;\s*$/m);
    expect(out).not.toMatch(/^\s*COMMIT;\s*$/m);
    expect(out).toContain('DO $$ BEGIN PERFORM 1; END; $$;');
  });
});
