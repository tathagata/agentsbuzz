import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnQueue, IDLE_MS } from '../web/turns.js';

const now = 1_800_000_000_000;
const min = 60000;
let id = 0;
const ev = (o) => ({ id: ++id, harness: 'claude-code', agent: 'claude', session_id: 's', kind: 'progress', summary: 'x', needs_you: 0, resolved: 0, ...o });
const names = (q) => q.map((t) => `${t.project}:${t.ask ? 'ask' : 'idle'}`);

test('questions come before finished turns, and the one waiting longest goes first', () => {
  const events = [
    ev({ project: 'web', kind: 'done', ts: now - 30 * min }),
    ev({ project: 'api', kind: 'blocked', needs_you: 1, ts: now - 5 * min }),
    ev({ project: 'cli', kind: 'done', ts: now - 50 * min }),
    ev({ project: 'db', kind: 'blocked', needs_you: 1, ts: now - 20 * min }),
  ];
  assert.deepEqual(names(turnQueue({ events, now })), ['db:ask', 'api:ask', 'cli:idle', 'web:idle']);
});

test('one entry per project: its oldest open question', () => {
  const a = ev({ project: 'api', kind: 'blocked', needs_you: 1, ts: now - 9 * min });
  const b = ev({ project: 'api', kind: 'blocked', needs_you: 1, ts: now - 2 * min, session_id: 't' });
  const q = turnQueue({ events: [b, a], now });
  assert.equal(q.length, 1);
  assert.equal(q[0].event.id, a.id);
});

test('an agent you have answered, or handled, is no longer waiting on you', () => {
  const ask = ev({ project: 'api', kind: 'blocked', needs_you: 1, ts: now - 9 * min });
  const done = ev({ project: 'web', kind: 'done', ts: now - 9 * min });
  const handled = ev({ project: 'cli', kind: 'blocked', needs_you: 1, resolved: 1, ts: now - 9 * min });
  const replies = [
    { project: 'api', session_id: 's', ts: now - 1 * min },
    { project: 'web', session_id: '', ts: now - 1 * min }, // a note for the project counts for a finished turn
  ];
  assert.deepEqual(turnQueue({ events: [ask, done, handled], replies, now }), []);
});

test('a message sent before the agent spoke does not count as an answer', () => {
  const done = ev({ project: 'web', kind: 'done', ts: now - 1 * min });
  assert.deepEqual(names(turnQueue({ events: [done], replies: [{ project: 'web', session_id: 's', ts: now - 5 * min }], now })), ['web:idle']);
});

test('a project whose agent is still working, or finished long ago, is not waiting', () => {
  const events = [
    ev({ project: 'web', kind: 'done', ts: now - 10 * min }),
    ev({ project: 'web', kind: 'progress', ts: now - 1 * min }), // it carried on
    ev({ project: 'old', kind: 'done', ts: now - IDLE_MS - min }),
    ev({ project: 'cli', harness: 'git', kind: 'progress', ts: now }), // commits are not an agent
  ];
  assert.deepEqual(turnQueue({ events, now }), []);
});

test('a commit after a finished turn does not hide it', () => {
  const events = [ev({ project: 'web', kind: 'done', ts: now - 10 * min }), ev({ project: 'web', harness: 'git', kind: 'progress', ts: now - 1 * min })];
  assert.deepEqual(names(turnQueue({ events, now })), ['web:idle']);
});

test('paused and done projects do not ask for a next step; Later puts an item aside', () => {
  const a = ev({ project: 'paused-one', kind: 'done', ts: now - min });
  const b = ev({ project: 'web', kind: 'done', ts: now - min });
  const c = ev({ project: 'api', kind: 'blocked', needs_you: 1, ts: now - min });
  const projects = new Map([['paused-one', { status: 'paused' }]]);
  assert.deepEqual(names(turnQueue({ events: [a, b, c], projects, later: new Set([c.id]), now })), ['web:idle']);
});

test('a finished turn you marked Handled does not come back as idle', () => {
  const done = ev({ project: 'web', kind: 'done', needs_you: 1, resolved: 1, ts: now - min });
  assert.deepEqual(names(turnQueue({ events: [done], now })), []);
});
