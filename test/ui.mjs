// Manual browser check of the feed UI: markdown, wrapping code, and the floating project dock.
// Needs Playwright (not a project dependency):  node test/ui.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 19000 + Math.floor(Math.random() * 900), BASE = `http://127.0.0.1:${PORT}`;
const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ui-')), 'ui.db');
const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, AGENTSBUZZ_TOKEN: '', PORT: String(PORT), AGENTSBUZZ_DB: db }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// wait for the server to answer, not a fixed time: slow CI runners need longer
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {
    /* not up yet */
  }
  await sleep(100);
}
const j = (p, b, m = 'POST') => fetch(BASE + p, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const now = Date.now(), min = 60000, day = 86400000;
const body1 = `## What changed

I reworked the **rules compiler** so layered constraints resolve in one pass. Key points:

- \`compile()\` now returns a \`Plan\` instead of a raw list
- Blocked routes carry an *explanation* with the failing layer
- Tests: **42 passing**, 0 failing

\`\`\`ts
export async function explainBlockedRoute(routeId: string, opts: { layer?: string; includeHistory?: boolean } = {}): Promise<Explanation> {
  const rules = await loadRulesForMap(routeId, { includeHistory: opts.includeHistory ?? false });
  return rules.reduce((acc, r) => acc.merge(r.evaluate(routeId)), Explanation.empty());
}
\`\`\`

| Layer | Result |
|---|---|
| Desk | ok |
| Counterparty | **blocked** |

See [the PR](https://github.com/example/trailmap/pull/12) or https://example.com/very/long/path/that/keeps/going/and/going/for/a/while/to/test/wrapping.`;
await j('/api/events', [
  { project: 'trailmap', harness: 'claude-code', agent: 'claude', session_id: 's1', kind: 'milestone', summary: '**Rules compiler** now resolves layered constraints in one pass', body: body1, ts: now - 4 * min },
  { project: 'trailmap', harness: 'claude-code', agent: 'claude', session_id: 's1', kind: 'progress', summary: 'Wiring the `audit` trail into the explainer', ts: now - 1 * min },
  { project: 'agentsbuzz', harness: 'codex', agent: 'codex', session_id: 'a1', kind: 'done', summary: 'Dock switcher works', body: 'Added the floating switcher.\n\n```bash\nnpm test && ./buzz status --verbose --projects ~/projects/with/a/really/long/path/name\n```', ts: now - 9 * min },
  { project: 'latency-lab', harness: 'cursor', agent: 'cursor', session_id: 'l1', kind: 'blocked', needs_you: true, summary: 'Need the **staging** capture sample', ts: now - 30 * min },
  { project: 'cookbook', harness: 'git', agent: 'T', session_id: 'c1', kind: 'progress', summary: 'Add the miso soup recipe', ts: now - 2 * day },
  { project: 'dotfiles', harness: 'git', agent: 'T', session_id: 'd1', kind: 'progress', summary: 'Tidy zshrc', ts: now - 9 * day },
  { project: 'gitops-plane', harness: 'claude-code', agent: 'claude', session_id: 'g1', kind: 'progress', summary: 'Form validation fixed', ts: now - 3 * 3600000 },
  // a thread for the ordering check: two earlier updates under the newest post
  { project: 'gitops-plane', harness: 'claude-code', agent: 'claude', session_id: 'g1', kind: 'progress', summary: 'Older update one', ts: now - 5 * 3600000 },
  { project: 'gitops-plane', harness: 'claude-code', agent: 'claude', session_id: 'g1', kind: 'progress', summary: 'Older update two', ts: now - 4 * 3600000 },
]);
{
  const g1 = (await (await fetch(BASE + '/api/events?session_id=g1&limit=1')).json()).events[0];
  await j(`/api/events/${g1.id}/reply`, { prompt: 'first message' });
  await j(`/api/events/${g1.id}/reply`, { prompt: 'second message' });
  // a reply the agent has already picked up: its fold shows no waiting state
  const a1 = (await (await fetch(BASE + '/api/events?session_id=a1&limit=1')).json()).events[0];
  await j(`/api/events/${a1.id}/reply`, { prompt: 'picked up already' });
  await j('/api/replies/claim', { session_id: 'a1', project: 'agentsbuzz' });
}
for (const [n, st] of [['cookbook', 'paused'], ['dotfiles', 'paused'], ['old-idea', 'idea'], ['trailmap', 'active'], ['agentsbuzz', 'active'], ['latency-lab', 'active'], ['gitops-plane', 'active']]) await j(`/api/projects/${n}`, { status: st, plan: n === 'trailmap' ? [{ title: 'Rules', status: 'done' }, { title: 'Explainer', status: 'doing' }, { title: 'Demo', status: 'todo' }] : undefined }, 'PUT');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
// The server sends a strict Content-Security-Policy; anything the app does that it blocks fails this check.
const cspViolations = [];
p.on('console', (m) => /Content Security Policy|Refused to (apply|load|execute|connect|frame)/i.test(m.text()) && cspViolations.push(m.text()));
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/#/');
await p.waitForSelector('.post');
await sleep(500);

// markdown is rendered, not shown raw
assert.ok(await p.locator('.text strong:has-text("Rules compiler")').count(), 'bold in summary');
// posts are quiet: the agent's full message is not in the feed, it opens in a sheet from the summary
assert.equal(await p.locator('#view .body').count(), 0, 'no long messages inline');
await p.locator('.post .text.has-body', { hasText: 'Rules compiler' }).first().click();
await p.waitForSelector('.ps-sheet .body.md');
assert.equal(await p.locator('.ps-sheet .body.md strong').first().textContent(), 'rules compiler');
assert.ok(!(await p.locator('.ps-sheet .body').textContent()).includes('**'), 'no raw ** left');
assert.ok(await p.locator('.ps-sheet .body.md table').count(), 'table rendered');
assert.ok(await p.locator('.ps-sheet .body.md ul li').count() >= 3, 'list rendered');
assert.equal(await p.locator('.ps-sheet .body.md script, .ps-sheet .body.md img').count(), 0);
const codeWide = await p.evaluate(() => [...document.querySelectorAll('.code pre')].filter((e) => e.scrollWidth > e.clientWidth + 1).length);
assert.equal(codeWide, 0, 'code in the full message wraps');
await p.locator('.ps-close').click();
assert.equal(await p.locator('#postSheet:not([hidden])').count(), 0, 'the sheet closes');

// avatars: a two-letter monogram per project, the same everywhere, never shared by two projects
{
  const seen = await p.locator('.post').evaluateAll((els) => els.map((e) => [e.querySelector('.proj-link').textContent, e.querySelector('.avatar').textContent]));
  const byProject = new Map();
  for (const [proj, mono] of seen) {
    assert.match(mono, /^[A-Z0-9?]{1,2}$/, `${proj}: ${mono}`);
    assert.equal(byProject.get(proj) ?? mono, mono, `${proj} shows one monogram`);
    byProject.set(proj, mono);
  }
  const monos = [...byProject.values()];
  assert.equal(new Set(monos).size, monos.length, `no two projects share a monogram: ${monos.join(' ')}`);
  assert.equal(byProject.get('trailmap'), 'TR');
  assert.equal(byProject.get('gitops-plane'), 'GP');
}

// code wraps: no block is wider than its box, and the page never scrolls sideways
const wide = await p.evaluate(() => [...document.querySelectorAll('.code pre')].filter((e) => e.scrollWidth > e.clientWidth + 1).length);
assert.equal(wide, 0, 'code blocks wrap');
assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal scroll');

// a post shows only counts; each opens its content in a sheet, newest first
{
  const post = p.locator('.post', { hasText: 'Form validation fixed' });
  assert.equal(await post.locator('.msgs, .thread, .composer').count(), 0, 'nothing expands inside the post');
  // your two messages, neither picked up yet: a count in the waiting colour
  const repliesBtn = post.locator('.prow .ebtn[aria-label^="2 replies"]');
  assert.equal(await repliesBtn.getAttribute('aria-label'), '2 replies · 2 waiting');
  assert.match(await repliesBtn.getAttribute('class'), /\bamber\b/);
  await repliesBtn.tap();
  assert.deepEqual(await p.locator('.ps-sheet .msg-text').allTextContents(), ['second message', 'first message'], 'messages newest first');
  await p.locator('.ps-close').tap();
  await post.locator('.prow .ebtn[aria-label^="2 earlier"]').tap();
  const ups = await p.locator('.ps-sheet .reply-line').evaluateAll((els) => els.map((e) => e.lastChild.textContent));
  assert.deepEqual(ups, ['Older update two', 'Older update one'], 'updates newest first');
  await p.locator('.ps-close').tap();
  // the ⋯ menu has every action in one place
  await post.locator('.pmore').tap();
  const rows = await p.locator('.ps-sheet .ps-label').allTextContents();
  for (const want of ['Reply', 'Your replies', 'Earlier updates']) assert.ok(rows.includes(want), `${want} in the menu: ${rows.join(', ')}`);
  await p.locator('.ps-close').tap();
  // a delivered reply: a plain count, without the waiting colour
  const done = p.locator('.post', { hasText: 'Dock switcher works' }).locator('.prow .ebtn[aria-label^="1 reply"]');
  assert.equal(await done.getAttribute('aria-label'), '1 reply');
  assert.doesNotMatch(await done.getAttribute('class'), /\bamber\b/);
}

// the dock: opens, shows active projects first, switches the feed in place
await p.tap('#dockBtn');
await p.waitForSelector('.tray:not([hidden])');
assert.ok(!(await p.locator('#dockBtn').textContent()).includes('null'), 'no stray null on the dock button');
assert.ok(!(await p.locator('#tray').textContent()).includes('null'), 'no stray null in the tray');
const pills = await p.locator('.dk-pill .lbl').allTextContents();
assert.ok(pills.includes('trailmap') && pills.includes('All') && pills.includes('Plans'), pills.join());
assert.ok(!pills.includes('dotfiles'), 'quiet projects stay tucked away');
await p.tap('.dk-pill.more');
assert.ok((await p.locator('.dk-pill .lbl').allTextContents()).includes('dotfiles'), 'quiet projects can be revealed');
await p.tap('.dk-pill:has-text("trailmap")');
await sleep(500);
assert.equal(await p.evaluate(() => location.hash), '#/f/trailmap');
assert.equal(await p.locator('.post').evaluateAll((els) => els.every((e) => e.querySelector('.proj-link').textContent === 'trailmap')), true, 'feed narrowed to the project');
assert.equal(await p.locator('.tray:not([hidden])').count(), 1, 'the buzzer stays open after choosing, with its text window addressed to the project');
assert.equal(await p.locator('#dockSheet .dk-to b').textContent(), 'trailmap');
assert.ok(await p.locator('.scope-plan').count(), 'project link on the scope header');
// coming back to a project: where you left off, with the next action, right under the header
await p.keyboard.press('Escape'); // close the buzzer's tray, still open from picking the project
await p.waitForSelector('.leftoff');
assert.ok(await p.locator('.leftoff .lo-line').textContent(), 'a next action on one line');
assert.ok((await p.locator('.leftoff').boundingBox()).height < 60, 'folded: it takes one slim line');
await p.tap('.leftoff .lo-toggle');
assert.equal(await p.locator('.leftoff .lo-body').count(), 1, 'a tap unfolds the details');
await p.tap('.leftoff .lo-toggle');
assert.equal(await p.locator('.leftoff .lo-body').count(), 0, 'and folds them again');
await p.tap('#dockBtn');

// back to everything from the buzzer, and Escape closes it
await p.tap('.dk-pill.all');
await sleep(400);
assert.equal(await p.locator('.scope').count(), 0);
await p.keyboard.press('Escape');
assert.equal(await p.locator('.tray:not([hidden])').count(), 0);
// keyboard: move, act on a post, jump anywhere, all without the mouse
{
  const kb = p.keyboard;
  const selText = () => p.locator('.post.sel .text').textContent();
  const titles = await p.locator('#view .post .text').allTextContents();
  await kb.press('j');
  assert.equal(await p.locator('.post.sel').count(), 1, 'j selects a post');
  const first = await selText();
  await kb.press('j');
  assert.notEqual(await selText(), first, 'j moves to the next post');
  await kb.press('k');
  assert.equal(await selText(), first, 'k moves back');

  // walk to the thread with updates and messages, open it with Enter, reply with r and ⌘↵
  const target = titles.findIndex((t) => t.includes('Form validation fixed'));
  const at = titles.findIndex((t) => t === first);
  for (let i = at; i < target; i++) await kb.press('j');
  assert.match(await selText(), /Form validation fixed/);
  await kb.press('Enter');
  assert.equal(await p.locator('.ps-sheet .thread').count(), 1, 'Enter shows the updates, in the sheet');
  await kb.press('Enter');
  assert.equal(await p.locator('#postSheet:not([hidden])').count(), 0, 'Enter again closes it');
  await kb.press('o');
  assert.equal(await p.locator('.ps-sheet .thread').count(), 1, 'o does the same');
  await kb.press('Escape');
  assert.equal(await p.locator('#postSheet:not([hidden])').count(), 0, 'Escape closes the sheet');
  await kb.press('r');
  assert.equal(await p.evaluate(() => document.activeElement.tagName), 'TEXTAREA', 'r opens the Reply box and puts the cursor in it');
  await kb.type('sent from the keyboard');
  await kb.press('Control+Enter');
  await p.waitForFunction(() => document.getElementById('postSheet').hidden);
  const sentKb = (await (await fetch(BASE + '/api/replies?all=1')).json()).replies.some((r) => r.prompt === 'sent from the keyboard');
  assert.ok(sentKb, 'sending from the keyboard sends, and closes the Reply box');

  // ⌘K: type part of a name, Enter goes to that project's feed
  await kb.press('Control+k');
  assert.equal(await p.locator('dialog.kpal[open]').count(), 1, 'Ctrl/⌘K opens the palette');
  // screen readers can follow the active result; browser shortcuts like Ctrl+N stay the browser's
  const input = p.locator('.kp-input');
  assert.equal(await input.getAttribute('role'), 'combobox');
  assert.equal(await input.getAttribute('aria-controls'), await p.locator('.kp-list').getAttribute('id'));
  assert.equal(await input.getAttribute('aria-activedescendant'), await p.locator('.kp-item.on').getAttribute('id'));
  await kb.press('ArrowDown');
  assert.equal(await input.getAttribute('aria-activedescendant'), await p.locator('.kp-item.on').getAttribute('id'), 'follows the arrow keys');
  for (const key of ['n', 'p']) {
    const prevented = await input.evaluate((el, k) => !el.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true, cancelable: true })), key);
    assert.equal(prevented, false, `Ctrl+${key.toUpperCase()} is left to the browser`);
  }
  await kb.type('zzzzqq');
  assert.equal(await input.getAttribute('aria-activedescendant'), null, 'no active result when nothing matches');
  await input.fill('');
  await kb.type('laten');
  assert.equal(await p.locator('.kp-item.on .kp-title').textContent(), 'latency-lab');
  await kb.press('Enter');
  await p.waitForFunction(() => location.hash === '#/f/latency-lab');
  assert.equal(await p.locator('dialog.kpal[open]').count(), 0, 'the palette goes away');
  await p.waitForFunction(() => {
    const posts = [...document.querySelectorAll('#view .post .proj-link')];
    return posts.length && posts.every((e) => e.textContent === 'latency-lab');
  });

  // e marks the needs-you post handled
  await kb.press('j');
  assert.match(await selText(), /staging/);
  await kb.press('e');
  await p.waitForFunction(async () => {
    const r = await fetch('/api/events?project=latency-lab&needs=1').then((x) => x.json());
    return r.events.length === 0;
  });

  // two-key jumps, quiet, help, Esc
  await kb.press('g');
  await kb.press('p');
  await p.waitForFunction(() => location.hash === '#/projects');
  await kb.press('g');
  await kb.press('f');
  await p.waitForFunction(() => location.hash === '#/');
  const quiet = await p.locator('#quiet').getAttribute('aria-pressed');
  await kb.press('q');
  assert.notEqual(await p.locator('#quiet').getAttribute('aria-pressed'), quiet, 'q toggles quiet');
  await kb.press('q');
  await kb.press('Shift+?');
  assert.equal(await p.locator('dialog.khelp[open]').count(), 1, '? shows the shortcuts');
  assert.ok((await p.locator('dialog.khelp').textContent()).includes('Next post'));
  await kb.press('Escape');
  assert.equal(await p.locator('dialog.khelp[open]').count(), 0, 'Esc closes it');

  // a highlight never outlives its selection: select, leave the feed, come back, nothing looks selected
  await kb.press('j');
  assert.equal(await p.locator('.post.sel').count(), 1);
  await p.evaluate(() => (location.hash = '#/projects'));
  await p.waitForFunction(() => !document.querySelector('#view .post'));
  await p.evaluate(() => (location.hash = '#/'));
  await p.waitForFunction(() => document.querySelector('#view .post'));
  await sleep(200);
  assert.equal(await p.locator('.post.sel').count(), 0, 'no stale highlight after coming back');

  // Enter on a focused button presses that button; it does not act on the selected post
  await kb.press('j');
  const selKey = await p.locator('.post.sel').getAttribute('data-k');
  const other = p.locator('.post:not(.sel)', { has: p.locator('.prow .ebtn', { hasText: /^Reply$/ }) }).first();
  const otherProject = await other.locator('.proj-link').textContent();
  await other.locator('.prow .ebtn', { hasText: /^Reply$/ }).focus();
  await kb.press('Enter');
  await p.waitForSelector('.ps-sheet .composer');
  assert.match(await p.locator('.ps-sheet').getAttribute('aria-label'), new RegExp(`^${otherProject}: Reply$`), 'the focused post\'s Reply opened, not the selected one\'s');
  assert.ok(selKey, 'a post was selected');
  await kb.press('Escape'); // leave the (empty) Reply box: it closes
  await sleep(150);

  // e acts only on the update you can see: an older needs-you item hidden in the thread is left alone
  {
    const now2 = Date.now();
    const made = await j('/api/events', [
      { project: 'cookbook', harness: 'claude-code', agent: 'claude', session_id: 'kx', kind: 'blocked', summary: 'Which oven temperature?', ts: now2 - 20 * 60000 },
      { project: 'cookbook', harness: 'claude-code', agent: 'claude', session_id: 'kx', kind: 'done', summary: 'Plated the soup', ts: now2 - 19 * 60000 },
    ]);
    const oldNeed = made.ids[0];
    const post = p.locator('.post', { hasText: 'Plated the soup' });
    await post.waitFor();
    await kb.press('Escape'); // no selection: j picks the first post on screen
    // walk down to it (quiet posts are short: the whole feed may fit on screen, so scrolling cannot pick it)
    for (let i = 0; i < 40 && !/Plated the soup/.test((await p.locator('.post.sel .text').textContent().catch(() => '')) || ''); i++) await kb.press('j');
    assert.match(await selText(), /Plated the soup/);
    await kb.press('e');
    await sleep(400);
    const still = (await (await fetch(`${BASE}/api/events?session_id=kx`)).json()).events.find((x) => x.id === oldNeed);
    assert.equal(still.resolved, 0, 'the hidden older needs-you item was not marked handled');
    await fetch(`${BASE}/api/events/${oldNeed}/resolve`, { method: 'POST' }); // tidy up for the steps below
    await p.evaluate(() => scrollTo(0, 0));
  }

  // ⌘K never opens over the project editor, so a half-filled form is never replaced
  {
    await p.evaluate(() => (location.hash = '#/projects'));
    await p.locator('#add').click();
    await p.locator('#pdName').fill('half-typed');
    await kb.press('Control+k');
    await sleep(150);
    assert.equal(await p.locator('dialog.kpal[open]').count(), 0, 'no palette over the dialog');
    assert.equal(await p.locator('#pdName').inputValue(), 'half-typed', 'the form keeps what was typed');
    await p.locator('#pdCancel').click();
    await p.evaluate(() => (location.hash = '#/'));
    await p.waitForFunction(() => document.querySelector('#view .post'));
  }

  // keys typed into a text box stay text: j in the Reply box is a letter, not "next post"
  await kb.press('j');
  const sel = await selText();
  await kb.press('r');
  await kb.type('jk');
  assert.equal(await selText(), sel, 'typing does not move the selection');
  assert.equal(await p.locator('.ps-sheet textarea').inputValue(), 'jk');
  await kb.press('Escape');
  assert.equal(await p.evaluate(() => document.activeElement.tagName), 'BODY', 'Esc leaves the Reply box');
  assert.equal(await p.locator('#postSheet:not([hidden])').count(), 1, 'with text in it, the sheet stays, so nothing typed is lost');
  await kb.press('Escape');
  assert.equal(await p.locator('#postSheet:not([hidden])').count(), 0, 'a second Esc closes it');
}

// an agent waiting on you gets one-tap answers; a tap can be undone before anything is sent
{
  // its own waiting item: the keyboard checks above marked the seeded one handled
  await j('/api/events', [{ project: 'latency-lab', harness: 'claude-code', agent: 'claude', session_id: 'l2', kind: 'blocked', needs_you: true, summary: 'Need the next capture sample', ts: Date.now() }]);
  await p.evaluate(() => (location.hash = '#/'));
  await p.waitForFunction(() => [...document.querySelectorAll('#view .need')].some((e) => e.textContent.includes('next capture sample')));
  const need = p.locator('.need', { hasText: 'next capture sample' });
  const go = need.locator('.answers .ebtn', { hasText: 'Go' });
  assert.equal(await go.count(), 1, 'a waiting item with no choices offers 👍 Go');
  const before = (await (await fetch(BASE + '/api/replies?all=1')).json()).replies.length;
  await go.tap();
  await p.waitForFunction(() => !document.getElementById('toast').hidden);
  assert.match(await p.locator('#toast').textContent(), /Sending “Go ahead\.” to latency-lab/);
  await p.locator('#toast button', { hasText: 'Undo' }).tap();
  await sleep(3000); // longer than the send delay
  assert.equal((await (await fetch(BASE + '/api/replies?all=1')).json()).replies.length, before, 'Undo sends nothing');
  assert.equal(await need.count(), 1, 'and the agent still needs you');

  // in its project it is the turn card; handling it there leaves no stale Answer behind
  await p.evaluate(() => (location.hash = '#/f/latency-lab'));
  await p.waitForFunction(() => /next capture sample/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  assert.equal(await p.locator('.need', { hasText: 'next capture sample' }).count(), 0, 'not shown twice: the lane leaves it to the turn card');
  await p.locator('.turn button', { hasText: 'Handled' }).tap();
  await p.waitForFunction(() => !document.getElementById('handoff').hidden);
  if (await p.locator('#handoff .ho-stay').count()) await p.locator('#handoff .ho-stay').tap(); // stay to check this project
  await p.waitForFunction(() => !/next capture sample/.test(document.querySelector('.turn')?.textContent || ''), null, { timeout: 5000 });
  await p.waitForFunction(() => document.querySelector('.leftoff') && !/^Answer/.test(document.querySelector('.leftoff')?.textContent || ''), null, { timeout: 5000 });
  await j('/api/events', [{ project: 'latency-lab', harness: 'claude-code', agent: 'claude', session_id: 'l3', kind: 'blocked', needs_you: true, summary: 'Need the next capture sample', ts: Date.now() }]);
  await p.evaluate(() => (location.hash = '#/'));
  await p.waitForFunction(() => [...document.querySelectorAll('#view .need')].some((e) => e.textContent.includes('next capture sample')));

  // quick replies in a post's Reply box add to the text, and rows of buttons never spill over
  const replyPost = p.locator('.post', { hasText: 'next capture sample' }).first();
  await replyPost.locator('.prow .ebtn', { hasText: /^Reply$/ }).tap();
  await p.locator('.ps-sheet .quick .ebtn[aria-label="Run the tests"]').tap();
  assert.equal(await p.locator('.ps-sheet .composer textarea').inputValue(), 'Run the tests.');
  const spill = await p.evaluate(() => [...document.querySelectorAll('.quick, .answers')].filter((r) => r.scrollWidth > r.clientWidth + 1).length);
  assert.equal(spill, 0, 'every row of buttons fits its box');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no sideways scroll on the page');
  await p.locator('.ps-close').tap();
  assert.equal(await p.locator('.top-compose').count(), 0, 'no separate box on top of the feed: the buzzer has the text window');

  // the buzzer opens a text window: it answers the agent waiting on you, and while you type the
  // project pills pick who it goes to instead of opening the project
  await p.locator('#dockBtn').tap();
  const dockTa = p.locator('#dockSheet textarea');
  assert.equal(await dockTa.getAttribute('placeholder'), 'Answer latency-lab…');
  // picking a project with nothing typed shows its feed and keeps the text window up, addressed to it
  await p.locator('#tray .dk-pill[data-name="agentsbuzz"]').tap();
  await p.waitForFunction(() => location.hash === '#/f/agentsbuzz' && document.querySelector('#dockSheet .dk-to b')?.textContent === 'agentsbuzz', null, { timeout: 3000 }).catch(() => {});
  assert.equal(await p.locator('#tray:not([hidden])').count(), 1, 'the tray stays open after picking a project');
  assert.equal(await p.locator('#dockSheet .dk-to b').textContent(), 'agentsbuzz', 'the To follows the picked project');
  // and while writing: the text is kept, the cursor stays in the box
  await dockTa.tap();
  await p.keyboard.type('Use the staging capture from Monday');
  assert.equal(await dockTa.inputValue(), 'Use the staging capture from Monday', 'typing is not interrupted');
  await p.locator('#tray .dk-pill[data-name="trailmap"]').tap();
  await p.waitForFunction(() => location.hash === '#/f/trailmap' && document.querySelector('#dockSheet .dk-to b')?.textContent === 'trailmap', null, { timeout: 3000 }).catch(() => {});
  assert.match(await p.locator('#tray .dk-pill[data-name="trailmap"]').getAttribute('class'), /\btarget\b/);
  assert.equal(await dockTa.getAttribute('placeholder'), 'Message trailmap…');
  assert.equal(await dockTa.inputValue(), 'Use the staging capture from Monday', 'what you typed survives picking a project');
  assert.equal(await p.evaluate(() => document.activeElement?.dataset?.draft), 'dock', 'the cursor is back in the text box');
  assert.equal(await p.evaluate(() => { const t = document.getElementById('tray'); return t.scrollWidth > t.clientWidth + 1; }), false, 'the tray never spills over');
  // the text window is its own sheet, not one of the scrolling project pills
  assert.equal(await p.locator('#tray textarea').count(), 0, 'the project list holds only projects');
  const sheetTop = await p.locator('#dockSheet').evaluate((e) => e.getBoundingClientRect().top);
  await p.locator('#tray').evaluate((t) => t.scrollBy(0, -200));
  assert.equal(await p.locator('#dockSheet').evaluate((e) => e.getBoundingClientRect().top), sheetTop, 'scrolling the projects leaves the text window where it is');
  await dockTa.press('Enter');
  await p.waitForFunction(() => document.getElementById('tray').hidden);
  const sent = (await (await fetch(BASE + '/api/replies?all=1')).json()).replies.find((r) => r.prompt === 'Use the staging capture from Monday');
  assert.equal(sent?.project, 'trailmap', 'sent to the project picked from the buzzer');
}

// a post that arrives while you are on the page is unread until it has been on screen for a moment
{
  await p.evaluate(() => (location.hash = '#/'));
  await p.evaluate(() => scrollTo(0, 0));
  await j('/api/events', [{ project: 'trailmap', harness: 'claude-code', agent: 'claude', session_id: 'u1', kind: 'milestone', summary: 'Fresh unread milestone', ts: Date.now() + 5000 }]);
  const fresh = p.locator('.post', { hasText: 'Fresh unread milestone' });
  await fresh.waitFor();
  assert.match(await fresh.getAttribute('class'), /\bunread\b/, 'a new post starts unread');
  // the buzzer counts it in blue, beside the amber needs-you count
  const badge = Number(await p.locator('#dockBtn .dk-unread').textContent());
  assert.ok(badge >= 1, 'the buzzer shows unread posts');
  assert.match(await p.locator('#dockBtn').getAttribute('aria-label'), /\d+ unread/);
  await p.waitForFunction(() => /^\(\d+\) /.test(document.title), null, { timeout: 2000 }).catch(() => {});
  await p.waitForFunction(() => ![...document.querySelectorAll('.post')].find((e) => e.textContent.includes('Fresh unread milestone'))?.classList.contains('unread'), null, { timeout: 5000 });
  const after = await p.locator('#dockBtn .dk-unread').count() ? Number(await p.locator('#dockBtn .dk-unread').textContent()) : 0;
  assert.ok(after <= badge - 1, `reading it takes it off the buzzer (${badge} → ${after})`);
}

// your messages read like a messaging app: one tick when sent, two once the agent has it
{
  const post = p.locator('.post', { hasText: 'Form validation fixed' });
  await post.locator('.prow .ebtn[aria-label*="repl"]').tap();
  const states = await p.locator('.ps-sheet .msg-state').allTextContents();
  assert.ok(states.length && states.every((t) => /^✓ Sent · not read yet$|^✓✓ Read by the agent · /.test(t)), states.join(' | '));
  await p.locator('.ps-close').tap();
}

// working through the agents waiting on you: send, and the next one is already there
{
  // a clean slate: nothing else open, then three agents waiting (one asked, two finished a turn)
  for (const e of (await (await fetch(BASE + '/api/events?needs=1&limit=50')).json()).events) await fetch(`${BASE}/api/events/${e.id}/resolve`, { method: 'POST' });
  const t0 = Date.now();
  await j('/api/events', [
    { project: 'flow-a', harness: 'claude-code', agent: 'claude', session_id: 'fa', kind: 'blocked', needs_you: true, summary: 'Which port should the dev server use?', ts: t0 - 30 * min },
    { project: 'flow-b', harness: 'claude-code', agent: 'claude', session_id: 'fb', kind: 'done', summary: 'Login form is done', ts: t0 - 20 * min },
    { project: 'flow-c', harness: 'codex', agent: 'codex', session_id: 'fc', kind: 'done', summary: 'Cache layer is in', ts: t0 - 10 * min },
  ]);
  await p.evaluate(() => (location.hash = '#/'));
  await p.reload();
  // the feed offers one button to start, and the queue goes questions first
  const start = p.locator('.startbar');
  await start.waitFor();
  assert.match(await start.textContent(), /3 agents are waiting on you/);
  await start.tap();
  await p.waitForFunction(() => location.hash === '#/f/flow-a');
  await p.waitForFunction(() => /dev server/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  assert.match(await p.locator('.turn .tc-left').textContent(), /2 more after this/);

  // answer it: the item is handled, and after a short countdown the next project slides in
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('Use 5173');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => !document.getElementById('handoff').hidden);
  assert.match(await p.locator('#handoff .ho-said').textContent(), /Sent to flow-a/);
  assert.match(await p.locator('#handoff .ho-who').textContent(), /flow-b/);
  assert.equal(await p.locator('#handoff .ho-timer').count(), 1, 'it counts down');
  await p.waitForFunction(() => location.hash === '#/f/flow-b', null, { timeout: 4000 });
  await p.waitForFunction(() => /Login form/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  assert.equal(await p.locator('#handoff:not([hidden])').count(), 0, 'the card goes once you are there');
  const fa = (await (await fetch(BASE + '/api/events?session_id=fa')).json()).events[0];
  assert.equal(fa.resolved, 1, 'answering a question marks it handled');
  assert.equal(await p.locator('.turn .tc-dots i.done').count(), 1, 'the dots show one agent back at work');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no sideways scroll');

  // Stay keeps you where you are; n takes you on when you are ready
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('Add the reset link next');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /flow-c/.test(document.querySelector('#handoff .ho-who')?.textContent || ''));
  await p.locator('#handoff .ho-stay').tap();
  await sleep(2400);
  assert.equal(await p.evaluate(() => location.hash), '#/f/flow-b', 'Stay cancels the move');
  await p.evaluate(() => document.activeElement?.blur());
  await p.keyboard.press('n');
  await p.waitForFunction(() => location.hash === '#/f/flow-c');
  await p.waitForFunction(() => /Cache layer/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  assert.match(await p.locator('.turn button[type="submit"]').textContent(), /^Send$/, 'the last one just says Send');

  // the last one: an All clear that says how many agents you got moving
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('Ship it');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /All clear/.test(document.querySelector('#handoff .ho-clear')?.textContent || ''));
  assert.match(await p.locator('#handoff .ho-clear').textContent(), /3 agents back at work/);
  const prompts = (await (await fetch(BASE + '/api/replies?all=1')).json()).replies.map((r) => `${r.project}:${r.prompt}`);
  for (const want of ['flow-a:Use 5173', 'flow-b:Add the reset link next', 'flow-c:Ship it']) assert.ok(prompts.includes(want), want);
  assert.equal(await p.locator('.turn').count(), 0, 'nobody is waiting: no turn card');
}

// two agents waiting in one project: the page putting focus back in the answer box is not you typing,
// so the move still happens; actually typing there does stop it
{
  const t0 = Date.now();
  await j('/api/events', [
    { project: 'flow-d', harness: 'claude-code', agent: 'claude', session_id: 'fd1', kind: 'blocked', needs_you: true, summary: 'First question in d', ts: t0 - 30 * min },
    { project: 'flow-d', harness: 'claude-code', agent: 'claude', session_id: 'fd2', kind: 'blocked', needs_you: true, summary: 'Second question in d', ts: t0 - 29 * min },
    { project: 'flow-d', harness: 'claude-code', agent: 'claude', session_id: 'fd3', kind: 'blocked', needs_you: true, summary: 'Third question in d', ts: t0 - 28 * min },
    { project: 'flow-e', harness: 'claude-code', agent: 'claude', session_id: 'fe', kind: 'blocked', needs_you: true, summary: 'Question in e', ts: t0 - 20 * min },
  ]);
  await p.evaluate(() => (location.hash = '#/f/flow-d'));
  await p.reload();
  await p.waitForFunction(() => /First question/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('one');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /flow-e/.test(document.querySelector('#handoff .ho-who')?.textContent || ''));
  await p.waitForFunction(() => location.hash === '#/f/flow-e', null, { timeout: 4000 });

  await p.evaluate(() => (location.hash = '#/f/flow-d'));
  await p.waitForFunction(() => /Second question/.test(document.querySelector('.turn .tc-what')?.textContent || ''));
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('two');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /flow-e/.test(document.querySelector('#handoff .ho-who')?.textContent || ''));
  await p.locator('.turn textarea').tap();
  await p.keyboard.type('w');
  await sleep(2400);
  assert.equal(await p.evaluate(() => location.hash), '#/f/flow-d', 'typing holds the move');
}

// m brings up the buzzer's text window, ready to type; Esc on the empty box closes it again.
// #/message (the home-screen "Message" shortcut) does the same on launch.
{
  await p.evaluate(() => (location.hash = '#/'));
  await p.waitForSelector('#view .post');
  await p.keyboard.press('m');
  await p.waitForFunction(() => document.activeElement?.dataset?.draft === 'dock');
  assert.equal(await p.locator('#dockSheet:not([hidden])').count(), 1, 'm opens the text window');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#tray:not([hidden])').count(), 0, 'Esc on the empty box closes it');
  await p.evaluate(() => (location.hash = '#/message'));
  await p.waitForFunction(() => document.activeElement?.dataset?.draft === 'dock');
  assert.equal(await p.evaluate(() => location.hash), '#/', 'the shortcut link lands on the feed');
  await p.keyboard.press('Escape');
}

// worktrees: a project with agents in several worktrees shows one indicator per branch; a tap narrows the feed
{
  const t0 = Date.now();
  await j('/api/events', [
    { project: 'trailmap', harness: 'claude-code', agent: 'claude', session_id: 'wt1', worktree: 'wt-done', kind: 'done', summary: 'Worktree one finished', ts: t0 - 30 * 60000 },
    { project: 'trailmap', harness: 'claude-code', agent: 'claude', session_id: 'wt2', worktree: 'wt-waiting', kind: 'blocked', needs_you: true, summary: 'Worktree two asks something', ts: t0 - 60000 },
  ]);
  await p.evaluate(() => (location.hash = '#/f/trailmap'));
  await p.reload(); // the worktree list comes with the projects
  await p.waitForSelector('.scope .wt-row');
  const chips = await p.locator('.scope .wt-chip:not(.more)').evaluateAll((els) => els.map((e) => [e.querySelector('.wt-name').textContent, e.querySelector('.wt-dot').className]));
  assert.deepEqual(chips[0], ['wt-waiting', 'wt-dot s-needs'], 'the worktree waiting on you comes first, in amber');
  assert.ok(chips.some(([n, c]) => n === 'wt-done' && c === 'wt-dot s-done'));
  await p.locator('.wt-chip', { hasText: 'wt-done' }).tap();
  const texts = await p.locator('#view .post .text').allTextContents();
  assert.deepEqual(texts, ['DoneWorktree one finished'], 'tapping a worktree shows only its posts');
  await p.locator('.wt-chip', { hasText: 'wt-done' }).tap();
  assert.ok((await p.locator('#view .post').count()) > 1, 'tapping it again shows every worktree');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'the row never scrolls sideways');
  await p.tap('#dockBtn');
  assert.ok(await p.locator('#tray .dk-pill[data-name="trailmap"] .wt-dots .wt-dot').count() >= 2, 'the buzzer tray shows the same indicators');
  await p.keyboard.press('Escape');
}

assert.deepEqual(errs, []);
assert.deepEqual(cspViolations, [], 'the app must work under its Content-Security-Policy');
console.log('PASS');
await b.close();
server.kill();
