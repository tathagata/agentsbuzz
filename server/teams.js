import { randomUUID } from 'node:crypto';
import { roles, patterns, roster, brief } from '../web/team-rules.js';

const LEASE = 30 * 60_000;
const LIFETIME = 90 * 86400_000;

export class TeamError extends Error {
  constructor(message, code = 400) {
    super(message);
    this.code = code;
  }
}

function check(ok, message, code) {
  if (!ok) throw new TeamError(message, code);
}

function field(v, max) {
  check(typeof v === 'string' && v.trim() && v.length <= max && !/[\x00-\x1f\x7f]/.test(v), 'Invalid or missing text');
  return v.trim();
}

function choices(input, max, allowed) {
  check(Array.isArray(input) && input.length <= max && input.every((x) => typeof x === 'string' && allowed(x)), 'Invalid selection');
  check(new Set(input).size === input.length, 'Duplicate selection');
  return input;
}

function transaction(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// An instance is one trust domain. Do not turn an existing feed into a work profile.
export function openTeams(db, profile = 'personal', clock = Date.now, protectedOwner = false) {
  check(['personal', 'work'].includes(profile), 'Unknown profile');
  transaction(db, () => {
    db.exec(`CREATE TABLE IF NOT EXISTS team_profile (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, require_owner INTEGER NOT NULL)`);
    const bound = db.prepare('SELECT name, require_owner FROM team_profile WHERE id=1').get();
    if (bound) {
      check(bound.name === profile, 'Use a separate database for this profile');
      check(!bound.require_owner || protectedOwner, 'This database requires a Teams owner key');
      if (protectedOwner) db.exec('UPDATE team_profile SET require_owner=1 WHERE id=1');
    } else {
      if (profile === 'work') {
        for (const table of ['projects', 'events', 'replies']) {
          check(!db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get(), 'Work requires a fresh database');
        }
      }
      db.prepare('INSERT INTO team_profile VALUES (1, ?, ?)').run(profile, Number(protectedOwner));
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS missions (
        id INTEGER PRIMARY KEY, created INTEGER NOT NULL, goal TEXT NOT NULL,
        acceptance TEXT NOT NULL, lead TEXT NOT NULL, tags TEXT NOT NULL,
        use_shared INTEGER NOT NULL DEFAULT 0, closed INTEGER
      );
      CREATE TABLE IF NOT EXISTS team_tasks (
        id INTEGER PRIMARY KEY, mission INTEGER NOT NULL, project TEXT NOT NULL, role TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'ready', lease TEXT, until_ts INTEGER, harness TEXT, result_id INTEGER,
        UNIQUE(mission, project, role)
      );
      CREATE INDEX IF NOT EXISTS tasks_by_project ON team_tasks(project, state);
      CREATE TABLE IF NOT EXISTS team_results (
        id INTEGER PRIMARY KEY, task INTEGER NOT NULL, created INTEGER NOT NULL,
        harness TEXT NOT NULL, evidence TEXT NOT NULL, question TEXT, exception TEXT, topic TEXT,
        decision TEXT, decided INTEGER
      );
      CREATE TABLE IF NOT EXISTS team_lessons (
        id INTEGER PRIMARY KEY, source INTEGER UNIQUE NOT NULL, project TEXT NOT NULL,
        role TEXT NOT NULL, topic TEXT NOT NULL, question TEXT NOT NULL, exception TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'pending', proof TEXT, expires INTEGER, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS lessons_by_role ON team_lessons(role, scope, expires);
    `);
  });

  const byProject = db.prepare('SELECT 1 FROM projects WHERE name=?');
  const joinTask = `SELECT t.id, t.project, t.mission, t.role, t.state, t.harness, t.until_ts, t.result_id,
    m.goal, m.acceptance, m.lead, m.tags, m.use_shared, m.closed
    FROM team_tasks t JOIN missions m ON m.id=t.mission`;
  const lookup = db.prepare(joinTask + ' WHERE t.id=?');
  const questions = db.prepare(`SELECT question, exception FROM team_lessons
    WHERE role=? AND expires>? AND ((scope='shared' AND ?=1) OR (scope='project' AND project=?))
    AND topic IN (SELECT value FROM json_each(?))
    ORDER BY (scope='project') DESC, updated DESC, id DESC LIMIT 3`);

  function taskView(row, now) {
    const { tags, ...task } = row;
    if (task.state === 'claimed' && task.until_ts <= now) {
      task.state = 'ready';
      task.harness = null;
      task.until_ts = null;
    }
    return { ...task, tags: JSON.parse(tags) };
  }

  function packet(row, now) {
    const task = taskView(row, now);
    const qs = questions.all(row.role, now, row.use_shared, row.project, row.tags);
    return { ...task, questions: qs };
  }

  function dashboard() {
    const now = clock();
    const missions = db.prepare(`SELECT * FROM missions WHERE closed IS NULL OR id IN
      (SELECT id FROM missions WHERE closed IS NOT NULL ORDER BY closed DESC LIMIT 25)
      ORDER BY id DESC`).all();
    const tasks = db.prepare(joinTask + ' WHERE m.id=? ORDER BY t.id');
    const receipt = db.prepare('SELECT evidence, question, exception, topic FROM team_results WHERE id=?');
    for (const m of missions) {
      m.tags = JSON.parse(m.tags);
      m.tasks = tasks.all(m.id).map((row) => {
        const t = packet(row, now);
        if (t.result_id) t.result = receipt.get(t.result_id);
        return t;
      });
    }
    const lessons = db.prepare("SELECT * FROM team_lessons WHERE scope!='retired' AND (expires IS NULL OR expires>?) ORDER BY updated DESC,id DESC").all(now);
    const stats = db.prepare(`SELECT t.role, r.harness, COUNT(*) reviews, SUM(r.decision='accept') accepted
      FROM team_results r JOIN team_tasks t ON t.id=r.task WHERE r.decision IS NOT NULL
      GROUP BY t.role, r.harness ORDER BY t.role,r.harness`).all();
    return { profile, missions, lessons, stats };
  }

  function create(body, now) {
    const goal = field(body.goal, 300);
    const acceptance = field(body.acceptance, 400);
    const projects = choices(body.projects, 12, (v) => v === field(v, 80) && byProject.get(v));
    const tags = choices(body.tags, 7, (v) => Object.hasOwn(patterns, v));
    const extra = choices(body.extra ?? [], 7, (v) => Object.hasOwn(roles, v));
    const lead = field(body.lead, 20);
    check(Object.hasOwn(roles, lead) && projects.length && tags.length, 'Choose a lead, project and topic');
    const id = db.prepare('INSERT INTO missions (created,goal,acceptance,lead,tags,use_shared) VALUES (?,?,?,?,?,?)')
      .run(now, goal, acceptance, lead, JSON.stringify(tags), Number(body.use_shared === true)).lastInsertRowid;
    const add = db.prepare('INSERT INTO team_tasks (mission,project,role) VALUES (?,?,?)');
    for (const project of projects) for (const role of roster({ lead, tags, extra })) add.run(id, project, role);
    return { id };
  }

  // An opaque lease belongs to exactly one claim. No task is ever put on the wake or replies queue.
  function taskAction(id, action, body, now) {
    const row = lookup.get(id);
    check(row && row.closed === null && row.project === body.project, 'Task unavailable', 404);
    const t = taskView(row, now);
    if (action === 'claim') {
      check(t.state === 'ready', 'Already claimed or submitted', 409);
      const lease = randomUUID();
      db.prepare("UPDATE team_tasks SET state='claimed', harness=?, lease=?, until_ts=? WHERE id=?")
        .run(field(body.harness, 40), lease, now + LEASE, id);
      return { id, lease, expires: now + LEASE, brief: brief(packet(row, now)) };
    }
    if (action === 'release') {
      check(row.state === 'claimed' && row.until_ts === body.until_ts, 'Claim changed', 409);
      db.prepare("UPDATE team_tasks SET state='ready', harness=NULL, lease=NULL, until_ts=NULL WHERE id=?").run(id);
      return { id };
    }
    if (action === 'submit' || action === 'record') {
      if (action === 'submit') {
        // Keep leases out of every read model, including the owner dashboard.
        check(t.state === 'claimed' && typeof body.lease === 'string' &&
          db.prepare('SELECT 1 FROM team_tasks WHERE id=? AND lease=?').get(id, body.lease),
          'Invalid or expired claim', 409);
      } else check(t.state === 'ready', 'Task is no longer available', 409);
      const harness = action === 'submit' ? row.harness : field(body.harness, 40);
      const evidence = field(body.evidence, 800);
      let question = null, exception = null, topic = null;
      if (body.question) {
        question = field(body.question, 240);
        exception = field(body.exception, 200);
        topic = field(body.topic, 30);
        check(question.endsWith('?') && t.tags.includes(topic), 'Supply a question and a matching topic');
      }
      const result = db.prepare(`INSERT INTO team_results (task,created,harness,evidence,question,exception,topic)
        VALUES (?,?,?,?,?,?,?)`).run(id, now, harness, evidence, question, exception, topic).lastInsertRowid;
      db.prepare("UPDATE team_tasks SET state='review', harness=?, result_id=?, lease=NULL, until_ts=NULL WHERE id=?")
        .run(harness, result, id);
      return { id, result };
    }
    check(t.state === 'review' && t.result_id === body.result_id, 'Result changed', 409);
    const r = db.prepare('UPDATE team_results SET decision=?, decided=? WHERE id=? RETURNING *').get(action, now, t.result_id);
    if (action === 'accept') {
      db.prepare("UPDATE team_tasks SET state='accepted' WHERE id=?").run(id);
      if (r.question) db.prepare(`INSERT INTO team_lessons (source,project,role,topic,question,exception,updated)
          VALUES (?,?,?,?,?,?,?)`).run(r.id, t.project, t.role, r.topic, r.question, r.exception, now);
      db.prepare(`UPDATE missions SET closed=? WHERE id=? AND NOT EXISTS
        (SELECT 1 FROM team_tasks WHERE mission=? AND state!='accepted')`).run(now, t.mission, t.mission);
    } else {
      db.prepare("UPDATE team_tasks SET state='ready', harness=NULL, result_id=NULL WHERE id=?").run(id);
    }
    return { id };
  }

  function decide(id, body, now) {
    const candidate = db.prepare("SELECT * FROM team_lessons WHERE id=? AND scope!='retired'").get(id);
    check(candidate, 'Lesson unavailable', 404);
    const scope = body.scope;
    check(['project', 'shared', 'retired'].includes(scope), 'Invalid decision');
    if (scope === 'retired') {
      db.prepare("UPDATE team_lessons SET scope='retired', updated=? WHERE id=?").run(now, id);
    } else {
      check(candidate.scope === 'pending', 'Already reviewed', 409);
      // Sharing always uses newly supplied wording. The original evidence stays in team_results.
      const shared = scope === 'shared';
      const question = shared ? field(body.question, 240) : candidate.question;
      const exception = shared ? field(body.exception, 200) : candidate.exception;
      const proof = shared ? field(body.proof, 200) : null;
      check(question.endsWith('?'), 'Use a review question');
      db.prepare(`UPDATE team_lessons SET scope=?, question=?, exception=?, proof=?, expires=?, updated=? WHERE id=?`)
        .run(scope, question, exception, proof, now + LIFETIME, now, id);
    }
    return { id };
  }

  function route(method, url, body, owner) {
    const now = clock();
    const path = url.pathname.slice('/api/teams'.length);
    if (method === 'GET' && path === '/tasks') {
      const project = field(url.searchParams.get('project'), 80);
      const tasks = db.prepare(joinTask + " WHERE t.project=? AND m.closed IS NULL AND t.state IN ('ready','claimed') ORDER BY t.id")
        .all(project).map((r) => taskView(r, now)).filter((t) => t.state === 'ready')
        .map(({ id, goal, role, tags }) => ({ id, goal, role, tags }));
      return { tasks };
    }
    const task = path.match(/^\/tasks\/([1-9]\d*)\/(claim|submit|record|release|accept|rework)$/);
    if (!task || !['claim', 'submit'].includes(task[2])) check(owner, 'Owner access required', 403);
    if (method === 'GET' && path === '') return dashboard();
    check(method === 'POST', 'Unknown team route', 404);
    check(body && typeof body === 'object' && !Array.isArray(body), 'Expected an object');
    return transaction(db, () => {
      if (path === '') return create(body, now);
      if (task) return taskAction(Number(task[1]), task[2], body, now);
      const lesson = path.match(/^\/lessons\/([1-9]\d*)$/);
      if (lesson) return decide(Number(lesson[1]), body, now);
      const cancel = path.match(/^\/([1-9]\d*)\/cancel$/);
      if (cancel) {
        const id = Number(cancel[1]);
        const changed = db.prepare('UPDATE missions SET closed=? WHERE id=? AND closed IS NULL').run(now, id);
        check(changed.changes, 'Already closed', 409);
        db.prepare("UPDATE team_tasks SET state='cancelled', lease=NULL, until_ts=NULL WHERE mission=? AND state!='accepted'").run(id);
        return { id };
      }
      throw new TeamError('Unknown team route', 404);
    });
  }
  return route;
}
