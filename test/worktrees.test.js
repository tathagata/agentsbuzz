import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { worktreeStatus, QUIET_MS } from '../lib/worktrees.js';
import { worktreeBranch } from '../lib/discover.js';

const now = Date.UTC(2026, 11, 20, 12);
const ev = (worktree, kind, ago, extra = {}) => ({ project: 'p', worktree, kind, ts: now - ago, needs_you: 0, resolved: 0, ...extra });

test('each worktree gets one status: waiting on you, error, working, finished or quiet', () => {
  const rows = [
    ev('main', 'progress', 20 * 1000),
    ev('a', 'blocked', 5 * 60000, { needs_you: 1 }),
    ev('b', 'error', 20 * 60000),
    ev('c', 'done', 60 * 60000),
    ev('d', 'progress', 5 * 3600000),
  ].sort((x, y) => y.ts - x.ts);
  assert.deepEqual(worktreeStatus(rows, now).p.map((w) => [w.name, w.status]), [
    ['a', 'needs'],
    ['b', 'error'],
    ['main', 'working'],
    ['c', 'done'],
    ['d', 'idle'],
  ]);
});

test('a worktree quiet for two days drops off, unless something there still needs you', () => {
  const rows = [ev('old', 'done', QUIET_MS + 1000), ev('waiting', 'blocked', QUIET_MS + 1000, { needs_you: 1 })];
  assert.deepEqual(worktreeStatus(rows, now).p.map((w) => w.name), ['waiting']);
  assert.deepEqual(worktreeStatus([ev('', 'done', 1000)], now), {}, 'posts with no worktree are not a worktree');
});

test('the branch comes from HEAD: of the repository, and of a linked worktree', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-home-'));
  const repo = path.join(home, 'code', 'app');
  const git = (...a) => execFileSync('git', a, { stdio: 'ignore' });
  git('init', '-q', '-b', 'main', repo);
  git('-C', repo, '-c', 'user.email=a@example.invalid', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'x');
  fs.mkdirSync(path.join(repo, 'src'));
  assert.equal(worktreeBranch(path.join(repo, 'src'), { home }), 'main');
  const wt = path.join(home, 'code', 'app.worktrees', 'feature-x');
  git('-C', repo, 'worktree', 'add', '-q', '-b', 'feature-x', wt);
  assert.equal(worktreeBranch(wt, { home }), 'feature-x');
  git('-C', wt, 'checkout', '-q', '--detach');
  assert.equal(worktreeBranch(wt, { home }), '', 'a detached HEAD has no branch to show');
  for (const bad of ['', 'relative', null, 42, home]) assert.equal(worktreeBranch(bad, { home }), '', String(bad));
});
