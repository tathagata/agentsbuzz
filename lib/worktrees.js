// Status of each worktree (branch) of a project, for one row of indicators: which agent is waiting on
// you, which hit an error, which is working right now, which finished, which is quiet. Worked out from
// recorded events only. A worktree drops off after two quiet days, unless something there needs you.

export const QUIET_MS = 2 * 24 * 3600 * 1000;
export const LIVE_MS = 2 * 60 * 1000;
const ORDER = { needs: 0, error: 1, working: 2, done: 3, idle: 4 };
const FINISHED = new Set(['done', 'milestone', 'pr']);

// rows: { project, worktree, ts, kind, needs_you, resolved }, newest first.
// Returns { [project]: [{ name, status, last_ts, needs }] }, most urgent first.
export function worktreeStatus(rows, now = Date.now()) {
  const by = new Map(); // project -> Map(worktree -> acc)
  for (const r of rows) {
    if (!r.worktree) continue;
    if (!by.has(r.project)) by.set(r.project, new Map());
    const wts = by.get(r.project);
    let w = wts.get(r.worktree);
    if (!w) {
      w = { name: r.worktree, last_ts: r.ts, latest: r, needs: 0 };
      wts.set(r.worktree, w);
    }
    if (r.needs_you && !r.resolved) w.needs++;
  }
  const out = {};
  for (const [project, wts] of by) {
    const list = [];
    for (const w of wts.values()) {
      if (!w.needs && now - w.last_ts > QUIET_MS) continue;
      const k = w.latest.kind;
      const status = w.needs
        ? 'needs'
        : (k === 'error' || k === 'blocked') && !w.latest.resolved
          ? 'error'
          : now - w.last_ts < LIVE_MS
            ? 'working'
            : FINISHED.has(k)
              ? 'done'
              : 'idle';
      list.push({ name: w.name, status, last_ts: w.last_ts, needs: w.needs });
    }
    list.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.last_ts - a.last_ts);
    if (list.length) out[project] = list;
  }
  return out;
}
