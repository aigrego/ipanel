import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = path.join(repoRoot, '.github', 'workflows');

test('all GitHub Actions uses are pinned to 40-hex commit SHAs', () => {
  const files = fs.readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  assert.ok(files.length >= 4);
  let usesCount = 0;
  for (const f of files) {
    const text = fs.readFileSync(path.join(wfDir, f), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*-\s+uses:\s+(\S+)|^\s+uses:\s+(\S+)/);
      if (m) {
        usesCount += 1;
        const spec = m[1] || m[2];
        assert.match(spec, /^[^@]+@[0-9a-f]{40}$/, `${f}: unpinned action ${spec}`);
      }
    }
  }
  assert.ok(usesCount >= 5, 'expected several pinned actions across workflows');
});

test('workflows use ignore-scripts npm ci and PR check has read-only token and no secrets', () => {
  const publish = fs.readFileSync(path.join(wfDir, 'publish.yaml'), 'utf8');
  assert.match(publish, /npm ci --ignore-scripts --no-audit --no-fund/);
  assert.doesNotMatch(publish, /npm ci\n/);

  const pr = fs.readFileSync(path.join(wfDir, 'pr-check.yml'), 'utf8');
  assert.match(pr, /^permissions: \{\}/m);
  assert.match(pr, /permissions:\n\s+contents: read/);
  assert.doesNotMatch(pr, /secrets\./);
  assert.match(pr, /\n  build:\n/);
});
