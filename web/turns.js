// Whose turn is it: the agents waiting on you, one per project, in the order to work through them.
// Pure (plain rows in, a list out), so it runs the same in the browser and in node's tests.
//
// A project is waiting on you when
//   ask   an agent asked you something (needs you) that is not handled and you have not answered, or
//   idle  its newest agent post is a finished turn from the last day, and you have sent nothing since.
// Questions come first, since an agent is stuck on them; within each, the one waiting longest.

export const IDLE_MS = 24 * 3600 * 1000;

export function turnQueue({ events = [], replies = [], projects = new Map(), later = new Set(), now = Date.now() } = {}) {
  const sent = new Map(); // project -> when you last wrote to it
  const sentTo = new Map(); // project:session -> when you last wrote to that agent
  for (const r of replies) {
    if ((sent.get(r.project) || 0) < r.ts) sent.set(r.project, r.ts);
    if (r.session_id && (sentTo.get(`${r.project}:${r.session_id}`) || 0) < r.ts) sentTo.set(`${r.project}:${r.session_id}`, r.ts);
  }
  const resting = (name) => ['done', 'paused'].includes(projects.get(name)?.status);

  const asks = new Map();
  const newest = new Map(); // project -> its newest post from an agent (not a commit)
  for (const e of events) {
    if (e.harness !== 'git') {
      const n = newest.get(e.project);
      if (!n || e.ts > n.ts || (e.ts === n.ts && e.id > n.id)) newest.set(e.project, e);
    }
    if (!e.needs_you || e.resolved || later.has(e.id)) continue;
    const answered = Math.max(sentTo.get(`${e.project}:${e.session_id}`) || 0, e.session_id ? 0 : sent.get(e.project) || 0);
    if (answered > e.ts) continue;
    const have = asks.get(e.project);
    if (!have || e.ts < have.ts) asks.set(e.project, e);
  }

  const out = [...asks.values()].map((event) => ({ project: event.project, event, ask: true }));
  for (const [project, e] of newest) {
    if (asks.has(project) || later.has(e.id) || e.resolved || resting(project)) continue;
    if (e.kind !== 'done' || now - e.ts > IDLE_MS || (sent.get(project) || 0) > e.ts) continue;
    out.push({ project, event: e, ask: false });
  }
  return out.sort((a, b) => b.ask - a.ask || a.event.ts - b.event.ts || a.event.id - b.event.id);
}
