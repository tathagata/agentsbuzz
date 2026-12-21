import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openTeams } from '../server/teams.js';
import { brief, roster } from '../web/team-rules.js';

const sample = {
  projects: ['atlas', 'cedar'], lead: 'backend', tags: ['data', 'retries'],
  goal: 'Review retry handling', acceptance: 'Only one effect',
};
const report = {
  project: 'atlas', harness: 'paper', evidence: 'atlas-only evidence',
  question: 'Does Atlas preserve a single result?', exception: 'An atlas-only case', topic: 'retries',
};

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE projects(name TEXT); CREATE TABLE events(id INTEGER); CREATE TABLE replies(id INTEGER);
    INSERT INTO projects VALUES ('atlas'),('cedar'),('harbor');`);
  let now = Date.now();
  const route = openTeams(db, 'personal', () => now);
  const run = (path = '', data, owner = true) => route(data ? 'POST' : 'GET',
    new URL('http://localhost/api/teams' + path), data, owner);
  const create = (data = sample) => {
    const { id } = run('', data);
    return run().missions.find((m) => m.id === id);
  };
  const advance = (minutes) => { now += minutes * 60000; };
  return { db, run, create, advance };
}

function propose(ctx, data = report) {
  const { run, create } = ctx;
  const task = create().tasks.find((x) => x.role === 'qa' && x.project === 'atlas');
  const { result } = run(`/tasks/${task.id}/record`, data);
  run(`/tasks/${task.id}/accept`, { project: 'atlas', result_id: result });
  return run().lessons.find((l) => l.source === result).id;
}

test('one mission uses the selected projects and de-duplicates added specialists', (t) => {
  const { create, run, db } = setup(t);
  const m = create({ ...sample, extra: ['sre', 'pm'] });
  assert.deepEqual(m.tasks.map((x) => x.role), ['backend', 'sre', 'pm', 'qa', 'backend', 'sre', 'pm', 'qa']);
  assert.deepEqual(roster({ lead: 'ui', tags: ['scope', 'interface'] }), ['ui', 'pm', 'qa']);
  assert.deepEqual(roster({ lead: 'ops', tags: ['rollout'] }), ['ops', 'sre', 'qa']);
  assert.deepEqual(roster({ lead: 'backend', tags: ['access'] }), ['backend', 'security', 'qa']);
  assert.equal(run('/tasks?project=cedar').tasks.length, 4);
  assert.equal(run('/tasks?project=harbor').tasks.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replies').get().n, 0);
  assert.equal(openTeams(db)('GET', new URL('http://localhost/api/teams'), null, true).missions[0].id, m.id);
});

test('invalid projects, tags or roles leave no partial mission', (t) => {
  const { run } = setup(t);
  for (const patch of [{ projects: [] }, { projects: ['atlas', 'missing'] }, { projects: ['atlas', 'atlas'] },
    { lead: 'constructor' }, { goal: ' ' }, { extra: ['__proto__'] }, { tags: ['other'] }, { tags: [] }]) {
    assert.throws(() => run('', { ...sample, ...patch }));
  }
  assert.equal(run().missions.length, 0);
});

test('only the current claim can submit, including after expiry or reassignment', (t) => {
  const { create, run, advance } = setup(t);
  const path = `/tasks/${create().tasks[0].id}`;
  const opts = { project: 'atlas', harness: 'fixture' };
  const a = run(path + '/claim', opts);
  assert.throws(() => run(path + '/claim', opts), /Already claimed/);
  assert.throws(() => run(path + '/record', report), /no longer/);
  assert.throws(() => run(path + '/submit', { ...report, lease: 'stale' }), /Invalid/);
  advance(31);
  const b = run(path + '/claim', opts);
  assert.notEqual(a.lease, b.lease);
  assert.throws(() => run(path + '/release', { ...opts, until_ts: a.expires }), /changed/);
  assert.throws(() => run(path + '/submit', { ...report, lease: a.lease }), /expired/);
  run(path + '/release', { ...opts, until_ts: b.expires });
  assert.throws(() => run(path + '/submit', { ...report, lease: b.lease }), /Invalid/);
  assert.equal(run('/tasks?project=atlas').tasks.length, 3);
});

test('rework invalidates stale acceptance, records tool history and proposes nothing', (t) => {
  const { create, run } = setup(t);
  const path = `/tasks/${create().tasks[0].id}`;
  const { result } = run(path + '/record', report);
  const verdict = { project: 'atlas', result_id: result };
  run(path + '/rework', verdict);
  run(path + '/record', report);
  assert.throws(() => run(path + '/accept', verdict), /changed/);
  assert.equal(run().stats[0].accepted, 0);
  assert.equal(run().lessons.length, 0);
});

test('accepting all tasks closes one mission without changing project plans or waking agents', (t) => {
  const { create, run, db } = setup(t);
  const m = create();
  for (const task of m.tasks) {
    const path = `/tasks/${task.id}`;
    const { result } = run(path + '/record', { project: task.project, harness: 'fixture', evidence: 'seen' });
    run(path + '/accept', { project: task.project, result_id: result });
  }
  assert.ok(run().missions[0].closed);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replies').get().n, 0);
});

test('cancel invalidates outstanding claims and prevents stale results', (t) => {
  const { create, run } = setup(t);
  const m = create();
  const path = `/tasks/${m.tasks[0].id}`;
  const { lease } = run(path + '/claim', report);
  run(`/${m.id}/cancel`, {});
  assert.throws(() => run(path + '/submit', { ...report, lease }), /unavailable/);
  assert.ok(run().missions[0].tasks.every((task) => task.state === 'cancelled'));
});

test('pending, project, retired and expired lessons respect role and project', (t) => {
  const ctx = setup(t);
  const { create, run, advance } = ctx;
  const path = '/lessons/' + propose(ctx);
  assert.ok(create().tasks.every((task) => !task.questions.length));
  run(path, { scope: 'project' });
  const matches = () => create().tasks.filter((task) => task.questions.length).map((task) => [task.project, task.role]);
  assert.deepEqual(matches(), [['atlas', 'qa']]);
  run(path, { scope: 'retired' });
  assert.deepEqual(matches(), []);
  assert.throws(() => run(path, { scope: 'project' }), /unavailable/);
  run('/lessons/' + propose(ctx), { scope: 'project' });
  advance(90 * 1440);
  assert.deepEqual(matches(), []);
});

test('sharing requires separate wording and evidence, sends no private metadata, and supports a baseline', (t) => {
  const ctx = setup(t);
  const { create, run } = ctx;
  const path = '/lessons/' + propose(ctx);
  const generic = { scope: 'shared', question: 'Which retry key is stable?', exception: 'Read-only requests' };
  assert.throws(() => run(path, generic));
  run(path, { ...generic, proof: 'private proof' });
  for (const use_shared of [undefined, false, 'true', 1]) {
    assert.ok(create({ ...sample, use_shared }).tasks.every((t) => !t.questions.length));
  }
  const task = create({ ...sample, use_shared: true }).tasks.find((x) => x.project === 'cedar' && x.role === 'qa');
  assert.match(brief(task), /retry key/);
  assert.doesNotMatch(brief(task, false), /retry key/);
  const claim = run(`/tasks/${task.id}/claim`, { project: 'cedar', harness: 'fixture' });
  assert.doesNotMatch(claim.brief, /atlas|private proof|evidence from/i);
  assert.match(claim.brief, /retry key/);
  assert.ok(create({ ...sample, tags: ['interface'], use_shared: true }).tasks.every((x) => !x.questions.length));
});

test('lesson retrieval is bounded, favoring local questions', (t) => {
  const ctx = setup(t);
  ctx.run('/lessons/' + propose(ctx), { scope: 'project' });
  for (let i = 0; i < 4; i++) ctx.run('/lessons/' + propose(ctx), { scope: 'shared', proof: 'synthetic check',
    question: `Example ${i}?`, exception: 'read only' });
  const qs = ctx.create({ ...sample, use_shared: true }).tasks.find((x) => x.project === 'atlas' && x.role === 'qa').questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].question, report.question);
  assert.equal(qs[1].question, 'Example 3?');
});
