import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const web = path.join(import.meta.dirname, '..', 'web');

test('every module the app imports is in the offline shell, so an offline reload still starts', () => {
  const sw = fs.readFileSync(path.join(web, 'sw.js'), 'utf8');
  const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
  for (const file of fs.readdirSync(web).filter((f) => f.endsWith('.js') && f !== 'sw.js')) {
    for (const [, mod] of fs.readFileSync(path.join(web, file), 'utf8').matchAll(/^import\b[^'"]*['"](\/[^'"]+)['"]/gm)) {
      assert.ok(shell.includes(mod), `${file} imports ${mod}, which sw.js does not cache`);
    }
  }
});
