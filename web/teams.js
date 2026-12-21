import { roles, patterns, roster, brief } from './team-rules.js';

const labels = { ready: 'Ready', claimed: 'In progress', review: 'Needs review', accepted: 'Accepted', cancelled: 'Cancelled' };
const date = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function installTeams({ h, api, projects, current }) {
  const launch = document.getElementById('teams');
  const dlg = document.getElementById('teamsDialog');
  const text = (value, cls = 'tm-muted') => h('p', { class: cls, text: value });
  const row = (...kids) => h('div', { class: 'tm-row' }, kids);
  const button = (label, action, cls = '') => h('button', { type: 'button', class: cls, text: label, onclick: action });
  const submit = (label) => h('button', { type: 'submit', class: 'tm-primary', text: label });
  const field = (name, control) => h('label', { class: 'tm-field' }, name, control);
  const input = (placeholder, maxlength, required = true) => h('input', { placeholder, maxlength, required, autocomplete: 'off' });
  const choice = (options, selected) => h('select', {}, Object.entries(options).map(([value, [title]]) =>
    h('option', { value, selected: value === selected, text: title })));
  const form = (action, ...kids) => h('form', { onsubmit: (e) => { e.preventDefault(); action(); } }, kids);
  const body = h('div', { class: 'tm-body' });
  const message = h('p', { class: 'tm-message', role: 'status', hidden: true });
  const profile = h('span', { class: 'tm-profile' });
  const nav = h('div', { class: 'tm-nav' });
  const head = h('div', { class: 'tm-top' }, h('h2', { id: 'teamsTitle', text: 'Teams' }), profile,
    button('Close', () => dlg.close(), 'tm-close'));
  dlg.append(head, nav, message, body);
  let board, owner = '', tab = 'missions', selected = null, busy = false, editing = false, version = 0;

  function notice(value) {
    message.textContent = value;
    message.hidden = !value;
  }

  function show(...nodes) {
    notice('');
    body.replaceChildren(...nodes);
    body.scrollTop = 0;
  }

  function unlock() {
    const key = h('input', { type: 'password', required: true, autocomplete: 'off' });
    nav.replaceChildren();
    show(form(() => { owner = key.value; key.value = ''; refresh(); },
      field('Teams owner key', key), text('Kept in memory until you close Teams.'), submit('Unlock')));
    key.focus();
  }

  async function refresh() {
    const ticket = ++version;
    try {
      const result = await api('/api/teams', { headers: owner ? { 'x-agentsbuzz-owner': owner } : {} });
      if (!dlg.open || ticket !== version) return;
      board = result;
      render();
    } catch (e) {
      if (!dlg.open || ticket !== version) return;
      if (e.status === 403) {
        unlock();
        if (owner) notice('Check the owner key and try again.');
        owner = '';
      } else notice('Could not refresh. Reopen Teams to try again.');
    }
  }

  async function save(path, data, next) {
    if (busy) return;
    busy = true;
    const ticket = ++version;
    body.inert = nav.inert = true;
    try {
      const result = await api('/api/teams' + path, { method: 'POST', body: JSON.stringify(data),
        headers: owner ? { 'x-agentsbuzz-owner': owner } : {} });
      if (!dlg.open || ticket !== version) return;
      if (next) next(result);
      editing = false;
      await refresh();
    } catch (e) {
      if (dlg.open && ticket === version) {
        notice(e.status === 409 ? 'This changed elsewhere. Refresh and check before trying again.' : e.message);
      }
    } finally {
      body.inert = nav.inert = busy = false;
    }
  }

  function navigate(to, id = null) {
    tab = to;
    selected = id;
    editing = false;
    render();
  }

  function render() {
    const pending = board.lessons.filter((l) => l.scope === 'pending').length;
    profile.textContent = board.profile;
    nav.replaceChildren(...['missions', 'lessons'].map((to) => {
      const b = button(to === 'missions' ? 'Missions' : 'Lessons' + (pending ? ` (${pending})` : ''), () => navigate(to));
      b.setAttribute('aria-pressed', String(tab === to));
      return b;
    }), button('Refresh', refresh, 'tm-refresh'));
    if (tab === 'lessons') return lessons();
    const mission = board.missions.find((m) => m.id === selected);
    if (mission) return details(mission);
    const active = board.missions.filter((m) => !m.closed);
    const past = board.missions.filter((m) => m.closed);
    const card = (m) => {
      const count = (v) => m.tasks.filter((t) => t.state === v).length;
      const names = [...new Set(m.tasks.map((t) => t.project))];
      const b = button('', () => navigate('missions', m.id), 'tm-card');
      b.append(text(names.join(' · '), 'tm-kicker'), h('strong', { text: m.goal }),
        row(text(`${count('accepted')} / ${m.tasks.length} accepted`), count('review') ? text(`${count('review')} to review`, 'tm-alert') :
          text(count('cancelled') ? 'Cancelled' : date(m.created))));
      return b;
    };
    show(row(h('strong', { text: active.length ? `Active · ${active.length}` : 'One team across projects' }),
      button('New mission', compose, 'tm-primary')),
      ...active.map(card),
      ...(!active.length ? [text('Choose a goal and the projects it touches. Each specialist gets a separate review brief for each project.')] : []),
      ...(past.length ? [h('details', {}, h('summary', { text: 'Recently closed' }), ...past.map(card))] : []));
  }

  function picks(values, selectedValues = [], cls = '') {
    const checks = values.map(([key, name]) => {
      const control = h('input', { type: 'checkbox', value: key, checked: selectedValues.includes(key) });
      return [control, h('label', {}, control, name)];
    });
    return { node: h('div', { class: `tm-picks ${cls}` }, checks.map(([, label]) => label)),
      values: () => checks.filter(([c]) => c.checked).map(([c]) => c.value) };
  }

  function compose() {
    editing = true;
    const names = projects();
    const back = button('Back', () => navigate('missions'));
    if (!names.length) return show(back, text('Add a project in agentsbuzz first, then create a mission here.'));
    const goal = input('What should change?', 300);
    const acceptance = input('What would prove it works?', 400);
    const lead = choice(roles, 'backend');
    const repos = picks(names.map((p) => [p, p]), [current()], 'tm-projects');
    const shared = h('input', { type: 'checkbox' });
    const tags = picks(Object.entries(patterns).map(([k, [name]]) => [k, name]));
    const extra = picks(Object.entries(roles).map(([k, [name]]) => [k, name]));
    const plan = () => ({ projects: repos.values(), tags: tags.values(), extra: extra.values(), lead: lead.value,
      goal: goal.value.trim(), acceptance: acceptance.value.trim(), use_shared: shared.checked });
    const preview = h('div', { class: 'tm-preview', 'aria-live': 'polite' });
    const create = submit('Create mission');
    function update() {
      const m = plan();
      const people = roster(m);
      const n = m.projects.length;
      preview.replaceChildren(h('strong', { text: people.map((r) => roles[r][0]).join(' · ') }),
        text(`${n} project${n === 1 ? '' : 's'} · ${n * people.length} reviews · No agents launched`));
      create.disabled = !n || n > 12 || !m.tags.length || !m.goal || !m.acceptance;
      if (n > 12) preview.append(text('Choose up to 12 projects.', 'tm-alert'));
    }
    const editor = form(() => save('', plan(), (result) => { selected = result.id; }),
      text('The goal and success criteria go to every selected project. Keep private details out.'),
      field('Shared goal', goal), field('Success criteria', acceptance),
      h('fieldset', {}, h('legend', { text: 'Projects' }), repos.node),
      h('fieldset', {}, h('legend', { text: 'Choose review topics' }), tags.node),
      field('Team lead', lead),
      h('details', {}, h('summary', { text: 'Add specialists' }), extra.node),
      h('label', { class: 'tm-sharing' }, shared, 'Use approved lessons from other projects'),
      preview, create);
    editor.addEventListener('input', update);
    editor.addEventListener('change', update);
    update();
    show(row(back, h('strong', { text: 'New mission' })), editor);
  }

  function copy(label, value) {
    return button(label, async (e) => {
      const parent = e.currentTarget.parentElement;
      try {
        await navigator.clipboard.writeText(value);
        notice('Copied.');
      } catch {
        const field = h('textarea', { readonly: true, rows: 5, 'aria-label': 'Text to copy' });
        field.value = value;
        parent.after(field);
        field.focus();
        field.select();
        notice('Select and copy the text below.');
      }
    });
  }

  function taskRow(t) {
    const section = h('details', { class: 'tm-task' },
      h('summary', {}, h('span', { text: roles[t.role][0] + (t.role === t.lead ? ' · Lead' : '') }),
        h('span', { class: 'tm-' + t.state, text: labels[t.state] })));
    const act = (action, fields = {}) => save(`/tasks/${t.id}/${action}`, { project: t.project, ...fields });
    section.append(text(`Task ${t.id} · ${roles[t.role][1]}`));
    if (t.state === 'ready') {
      for (const q of t.questions) section.append(text(q.question + ' Skip if ' + q.exception, 'tm-preview'));
      const record = button('Record result', () => {
        editing = true;
        const harness = input('Coding tool or human reviewer', 40);
        const evidence = input('Revision, observation and evidence', 800);
        const question = input('One reusable question ending in ?', 240, false);
        const exception = input('When would this advice be wrong?', 200, false);
        const topic = choice(Object.fromEntries(t.tags.map((k) => [k, patterns[k]])), t.tags[0]);
        question.addEventListener('input', () => { exception.required = !!question.value.trim(); });
        const editor = form(() => act('record', { harness: harness.value, evidence: evidence.value,
          question: question.value.trim(), exception: exception.value, topic: topic.value }),
          field('Reviewed by', harness), field('Evidence', evidence),
          h('details', {}, h('summary', { text: 'Propose a lesson' }),
            field('Topic', topic), field('Review question', question), field('Skip if', exception)),
          submit('Submit for review'));
        record.parentElement.after(editor);
        record.disabled = true;
        harness.focus();
      });
      section.append(row(copy('Copy brief', brief(t)), t.questions.length ? copy('Copy baseline', brief(t, false)) : null, record));
    }
    if (t.state === 'claimed') section.append(text(`${t.harness} · Claim ends ${new Date(t.until_ts).toLocaleTimeString()}`),
      button('Release claim', () => act('release', { until_ts: t.until_ts })));
    if (t.result) {
      section.append(text(`${t.harness} · ${t.result.evidence}`, 'tm-evidence'));
      if (t.result.question) section.append(text(`Proposed lesson · ${t.result.question}`));
      if (t.state === 'review') section.append(row(button('Accept review', () => act('accept', { result_id: t.result_id }), 'tm-primary'),
        button('Request rework', () => act('rework', { result_id: t.result_id }))));
    }
    return section;
  }

  function details(m) {
    const nodes = [row(button('All missions', () => navigate('missions')), text(m.closed ? 'Closed' : 'Review only')),
      h('h3', { text: m.goal }), text(m.acceptance), text(m.use_shared ? 'Includes approved cross-project lessons' : 'Project-only lessons', 'tm-kicker')];
    for (const project of new Set(m.tasks.map((t) => t.project))) {
      const tasks = m.tasks.filter((t) => t.project === project);
      nodes.push(h('section', { class: 'tm-group' }, row(h('strong', { text: project }),
        text(`${tasks.filter((t) => t.state === 'accepted').length} / ${tasks.length}`)), ...tasks.map(taskRow)));
    }
    if (!m.closed) nodes.push(text('Claim a task with the agentsbuzz MCP tools, or copy a brief into a fresh session and record its result.'),
      h('details', {}, h('summary', { text: 'Cancel mission' }), text('Open claims will be invalidated. Accepted work stays in history.'),
        button('Cancel remaining reviews', () => save(`/${m.id}/cancel`, {}))));
    show(...nodes);
  }

  function lessonCard(l) {
    const decide = (scope, fields = {}) => save(`/lessons/${l.id}`, { scope, ...fields });
    const node = h('section', { class: 'tm-group' }, text(`${roles[l.role][0]} · ${patterns[l.topic][0]} · ${l.project}`, 'tm-kicker'),
      h('strong', { text: l.question }), text('Skip if ' + l.exception));
    if (l.scope === 'pending') {
      const share = button('Generalize', () => {
        editing = true;
        const q = input('Remove project details', 240);
        const exception = input('Where does this stop applying?', 200);
        const proof = input('Independent case or test reference', 200);
        node.append(form(() => decide('shared', { question: q.value, exception: exception.value, proof: proof.value }),
          text('Only the question and exception will be reused in matching briefs in this profile. Remove all identifiers.'),
          field('Reusable question', q), field('Skip if', exception), field('Second case', proof), submit('Share across projects')));
        share.disabled = true;
        q.focus();
      });
      node.append(row(button('Keep in project', () => decide('project'), 'tm-primary'), share, button('Dismiss', () => decide('retired'))));
    } else {
      node.append(row(text(`${l.scope === 'shared' ? 'Across projects' : 'This project'} · Until ${date(l.expires)}`),
        button('Retire', () => decide('retired'))));
      if (l.scope === 'shared' && board.profile === 'personal') {
        const generic = patterns[l.topic][2];
        node.append(h('details', {}, h('summary', { text: 'Generic question for work' }),
          text('Fixed wording only. Use an approved channel. No connection to work.'), text(generic, 'tm-evidence'),
          copy('Copy generic question', generic)));
      }
    }
    return node;
  }

  function lessons() {
    const nodes = [text('Review suggested questions before reuse. Approved lessons match a role and topic for 90 days.')];
    for (const [scope, title] of [['pending', 'Needs review'], ['project', 'Project only'], ['shared', 'Across projects']]) {
      const matches = board.lessons.filter((l) => l.scope === scope);
      if (matches.length) nodes.push(h('strong', { text: title }), ...matches.map(lessonCard));
    }
    if (!board.lessons.length) nodes.push(text('No lessons yet. Accept a review with a proposed question to add one here.'));
    if (board.stats.length) nodes.push(h('details', {}, h('summary', { text: 'Review history by role and tool' }),
      ...board.stats.map((s) => row(h('span', { text: `${roles[s.role][0]} · ${s.harness}` }), text(`${s.accepted} / ${s.reviews} accepted`)))));
    show(...nodes);
  }

  launch.addEventListener('click', () => {
    launch.classList.remove('tm-changed');
    launch.removeAttribute('aria-label');
    dlg.showModal();
    show(text('Loading teams…'));
    refresh();
  });
  dlg.addEventListener('close', () => {
    version++;
    owner = '';
    board = selected = null;
    tab = 'missions';
    profile.textContent = '';
    editing = false;
    nav.replaceChildren();
    show();
  });
  return () => {
    if (!dlg.open) {
      launch.classList.add('tm-changed');
      launch.setAttribute('aria-label', 'Teams, updated');
    } else if (!busy && board) {
      if (editing || body.querySelector('details[open]')) notice('Updates available. Refresh after finishing your changes.');
      else refresh();
    }
  };
}
