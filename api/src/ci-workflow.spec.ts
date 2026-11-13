import { spawnSync } from 'child_process';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Every `run:` block in the GitHub workflows must at least parse as bash.
 *
 * CI is the only thing that executes these, so a syntax error in one surfaces
 * only as a red job after a push. That happened: a comment with an apostrophe
 * inside a single-quoted `sh -c '…'` block ended the string early and broke the
 * docker-image job — while a hand-copied version of the same checks had passed
 * locally. `bash -n` reads the block exactly as the runner will.
 */
const WORKFLOWS = join(__dirname, '../../.github/workflows');

/** `run: |` block scalars: every following line indented deeper than the `run:` key. */
function runBlocks(yaml: string): { line: number; script: string }[] {
  const lines = yaml.split(/\r?\n/);
  const blocks: { line: number; script: string }[] = [];
  lines.forEach((text, i) => {
    const m = /^(\s*)(?:-\s+)?run:\s*\|[-+]?\s*$/.exec(text);
    if (!m) return;
    const keyIndent = text.indexOf('run:');
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (next.trim() !== '' && next.length - next.trimStart().length <= keyIndent) break;
      body.push(next);
    }
    const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
    blocks.push({ line: i + 1, script: body.map((l) => l.slice(indent)).join('\n') });
  });
  return blocks;
}

describe('.github/workflows run blocks', () => {
  const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));

  it('finds the workflows and their multi-line steps', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => runBlocks(readFileSync(join(WORKFLOWS, f), 'utf8'))).length).toBeGreaterThan(2);
  });

  it.each(files)('%s: every multi-line run block parses as bash', (file) => {
    for (const { line, script } of runBlocks(readFileSync(join(WORKFLOWS, file), 'utf8'))) {
      const result = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
      expect({ at: `${file}:${line}`, error: result.stderr.trim() }).toEqual({ at: `${file}:${line}`, error: '' });
    }
  });
});
