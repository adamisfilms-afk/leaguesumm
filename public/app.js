'use strict';

const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const modal = $('#player-modal');
const modalBody = $('#player-body');

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const store = {
  get(k, d) {
    try { const v = localStorage.getItem('pl:' + k); return v == null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem('pl:' + k, JSON.stringify(v)); } catch {}
  },
};

const memo = new Map();
async function api(path, { fresh = false } = {}) {
  if (!fresh && memo.has(path)) return memo.get(path);
  const p = fetch('/api' + path).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  });
  memo.set(path, p);
  p.catch(() => memo.delete(path));
  return p;
}

const POS_ORDER = ['Goalkeeper', 'Defender', 'Midfielder', 'Attacker'];
const POS_PLURAL = { Goalkeeper: 'Goalkeepers', Defender: 'Defenders', Midfielder: 'Midfielders', Attacker: 'Forwards' };
const POS_SHORT = { Goalkeeper: 'GK', Defender: 'DEF', Midfielder: 'MID', Attacker: 'FWD' };

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const fmtDay = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

let META = null;

// ---------------- routing ----------------

const views = { squads: renderSquads, table: renderTable, fixtures: renderFixtures };

function route() {
  const [, tab = 'squads', arg] = location.hash.split('/');
  const name = views[tab] ? tab : 'squads';
  document.querySelectorAll('.tabs a').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.tab === name)));
  views[name](arg);
}
window.addEventListener('hashchange', route);

function loading(msg = 'Loading…') {
  view.innerHTML = `<div class="loading">${esc(msg)}</div>`;
}
function failed(err) {
  view.innerHTML = `<div class="error">Couldn’t load this page.<br><span class="muted">${esc(err.message)}</span></div>`;
}

// ---------------- squads ----------------

async function renderSquads(arg) {
  loading();
  let teams;
  try {
    teams = await api('/teams');
  } catch (err) {
    return failed(err);
  }
  if (arg && teams.some((t) => String(t.id) === arg)) store.set('teamA', Number(arg));
  let a = store.get('teamA', null);
  let b = store.get('teamB', null);
  if (!teams.some((t) => t.id === a)) a = teams[0].id;
  if (!teams.some((t) => t.id === b)) b = null;

  view.innerHTML = `<div class="squads ${b ? '' : 'single'}" id="squads">
    <section class="pane" data-slot="A"></section>
    ${b ? '<section class="pane" data-slot="B"></section>' : '<section class="pane" data-slot="B" hidden></section>'}
  </div>`;

  const options = (selected, allowNone) =>
    (allowNone ? `<option value="">Compare with…</option>` : '') +
    teams.map((t) => `<option value="${t.id}" ${t.id === selected ? 'selected' : ''}>${esc(t.name)}</option>`).join('');

  const paneA = $('[data-slot="A"]');
  const paneB = $('[data-slot="B"]');

  // Pane A always shows a team. Its header also offers "compare" when B is empty.
  function headA() {
    return `<div class="pane-head">
      <select aria-label="Team" data-role="a">${options(a)}</select>
      ${b ? '' : `<select aria-label="Compare with another team" data-role="b" style="max-width:200px;font-weight:400">${options(null, true)}</select>`}
    </div>`;
  }
  function headB() {
    return `<div class="pane-head">
      <select aria-label="Second team" data-role="b2">${options(b, true).replace('Compare with…', '— None —')}</select>
    </div>`;
  }

  async function fill(pane, teamId, head) {
    pane.innerHTML = head() + '<div class="loading">Loading squad…</div>';
    try {
      const squad = await api(`/teams/${teamId}/squad`);
      pane.innerHTML = head() + squadHtml(squad, teamId);
    } catch (err) {
      pane.innerHTML = head() + `<div class="error">${esc(err.message)}</div>`;
    }
  }

  function refresh() {
    store.set('teamA', a);
    store.set('teamB', b);
    $('#squads').classList.toggle('single', !b);
    paneB.hidden = !b;
    fill(paneA, a, headA);
    if (b) fill(paneB, b, headB);
  }

  view.onchange = (e) => {
    const role = e.target.dataset.role;
    if (!role) return;
    const v = e.target.value ? Number(e.target.value) : null;
    if (role === 'a') a = v;
    else b = v;
    refresh();
  };
  view.onclick = (e) => {
    const btn = e.target.closest('.player');
    if (btn) openPlayer(btn.dataset.id, btn.dataset.team);
  };
  refresh();
}

function squadHtml(squad, teamId) {
  if (!squad.length) return '<div class="loading">No squad listed for this club yet.</div>';
  const groups = POS_ORDER.map((pos) => [pos, squad.filter((p) => p.position === pos)]);
  const other = squad.filter((p) => !POS_ORDER.includes(p.position));
  if (other.length) groups.push(['Other', other]);
  return groups
    .filter(([, list]) => list.length)
    .map(([pos, list]) => {
      list.sort((x, y) => (x.number ?? 999) - (y.number ?? 999) || x.name.localeCompare(y.name));
      return `<div class="group"><h3>${esc(POS_PLURAL[pos] || pos)} <span class="muted">${list.length}</span></h3>
        <div class="players">${list
          .map(
            (p) => `<button class="player" data-id="${p.id}" data-team="${teamId}">
              <span class="no">${p.number ?? '–'}</span>
              <span><div class="nm">${esc(p.name)}</div>
              <div class="sub">${esc(p.position || '')}${p.nationality ? ' · ' + esc(p.nationality) : ''}</div></span>
            </button>`
          )
          .join('')}</div></div>`;
    })
    .join('');
}

// ---------------- player modal ----------------

async function openPlayer(id, teamId) {
  modalBody.innerHTML = `<div class="pm-head"><div class="pm-title"><h2 id="pm-name">Loading…</h2></div>${closeBtn()}</div><div class="loading">Fetching season stats</div>`;
  if (!modal.open) modal.showModal();
  try {
    const p = await api(`/players/${id}?team=${teamId || ''}`);
    modalBody.innerHTML = playerHtml(p);
  } catch (err) {
    modalBody.innerHTML = `<div class="pm-head"><div class="pm-title"><h2 id="pm-name">Couldn’t load player</h2><div class="muted">${esc(err.message)}</div></div>${closeBtn()}</div>`;
  }
}
const closeBtn = () => `<button class="close" aria-label="Close" data-close>×</button>`;

modal.addEventListener('click', (e) => {
  if (e.target === modal || e.target.closest('[data-close]')) modal.close();
});

function playerHtml(p) {
  const isGK = p.position === 'Goalkeeper';
  const s = p.stats || {};
  const defs = META.stats.filter((d) => !d.gkOnly || isGK);

  const stats = defs
    .map((d) => {
      const v = s[d.key];
      const shown = v == null ? '–' : d.key === 'rating' ? Number(v).toFixed(2) : v.toLocaleString();
      let rank = '';
      if (d.rank) {
        const r = p.ranks?.[d.key];
        if (r && r.rank) {
          const pct = r.of > 1 ? Math.round((1 - (r.rank - 1) / (r.of - 1)) * 100) : 100;
          rank = `<div class="r"><b>${ordinal(r.rank)}</b> of ${r.of}</div><div class="bar"><span style="width:${pct}%"></span></div>`;
        } else {
          rank = `<div class="r">${d.minApps && s.appearances ? `Needs ${d.minApps} apps to rank` : 'Not ranked'}</div><div class="bar"></div>`;
        }
      }
      return `<div class="stat"><div class="k">${esc(d.label)}</div><div class="v">${shown}</div>${rank}</div>`;
    })
    .join('');

  const rows = (p.matches || [])
    .map((m) => {
      const dnp = !m.played;
      const rating = m.rating != null ? `<b class="${m.rating >= 7.5 ? 'hi' : ''}">${m.rating.toFixed(1)}</b>` : '–';
      return `<tr class="${dnp ? 'dnp' : ''}">
        <td class="l">${fmtShort(m.date)}</td>
        <td class="l"><span class="res ${m.result}">${m.result}</span>${m.home ? '' : '@ '}${esc(m.opponent)}</td>
        <td>${esc(m.score)}</td>
        <td>${dnp ? 'Did not play' : m.minutes + '′' + (m.substitute ? ' <span class="muted">sub</span>' : '')}</td>
        <td>${dnp ? '' : m.goals || 0}</td>
        <td>${dnp ? '' : m.assists || 0}</td>
        <td class="hide-sm">${dnp ? '' : isGK ? m.saves || 0 : m.shots || 0}</td>
        <td class="hide-sm">${dnp ? '' : (m.yellow ? '<i class="yc" title="Yellow card"></i>' : '') + (m.red ? '<i class="rc" title="Red card"></i>' : '')}</td>
        <td class="rating">${dnp ? '' : rating}</td>
      </tr>`;
    })
    .join('');

  const career = (p.career || [])
    .map((c, i) => {
      const current = i === 0 && c.to >= META.season;
      const yrs = current ? `${c.from} – now` : c.from === c.to ? `${c.from}` : `${c.from} – ${c.to}`;
      return `<li class="${i === 0 ? 'now' : ''}"><span>${esc(c.team)}${c.loan ? ' <span class="muted">(loan)</span>' : ''}</span><span class="yrs">${yrs}</span></li>`;
    })
    .join('');

  const facts = [
    p.team?.name,
    p.position,
    p.nationality,
    p.age != null ? `Age ${p.age}` : null,
  ].filter(Boolean);

  return `
    <div class="pm-head">
      ${p.number != null ? `<div class="pm-no">${p.number}</div>` : ''}
      ${p.photo ? `<img class="pm-photo" src="${esc(p.photo)}" alt="">` : ''}
      <div class="pm-title">
        <h2 id="pm-name">${esc(p.fullName || p.name)}</h2>
        <div class="pm-facts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>
      </div>
      ${closeBtn()}
    </div>

    <div class="section">
      <h3>${esc(META.seasonLabel)} Premier League</h3>
      <div class="statgrid">${stats}</div>
      <div class="note">Ranks are against every player who has played in the league this season${isGK ? ' (saves: goalkeepers only)' : ''}. Tied players share a rank.</div>
    </div>

    <div class="section">
      <h3>Match by match</h3>
      ${rows ? `<div class="card scroll"><table class="matches">
        <thead><tr><th class="l">Date</th><th class="l">Opponent</th><th>Score</th><th>Min</th><th>G</th><th>A</th><th class="hide-sm">${isGK ? 'Saves' : 'Shots'}</th><th class="hide-sm">Cards</th><th>Rating</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<div class="muted">No matches played yet.</div>'}
    </div>

    <div class="section">
      <h3>Career</h3>
      ${career ? `<ul class="career">${career}</ul>` : '<div class="muted">No career history available.</div>'}
    </div>`;
}

// ---------------- table ----------------

async function renderTable() {
  loading();
  let rows;
  try {
    rows = await api('/standings', { fresh: true });
  } catch (err) {
    return failed(err);
  }
  const n = rows.length;
  view.innerHTML = `<div class="card scroll"><table class="standings">
    <thead><tr>
      <th>#</th><th class="l">Club</th><th>P</th><th>W</th><th>D</th><th>L</th>
      <th class="hide-sm">GF</th><th class="hide-sm">GA</th><th>GD</th><th>Pts</th><th class="l hide-sm">Form</th>
    </tr></thead>
    <tbody>${rows
      .map(
        (r) => `<tr class="${r.rank <= 4 ? 'zone-top' : r.rank > n - 3 ? 'zone-bottom' : ''}">
        <td>${r.rank}</td>
        <td class="l club"><button data-team="${r.team.id}" title="View squad">${esc(r.team.name)}</button></td>
        <td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td>
        <td class="hide-sm">${r.gf}</td><td class="hide-sm">${r.ga}</td>
        <td>${r.gd > 0 ? '+' + r.gd : r.gd}</td>
        <td class="pts">${r.points}</td>
        <td class="l hide-sm"><span class="form">${(r.form || []).map((f) => `<i class="${f}">${f}</i>`).join('')}</span></td>
      </tr>`
      )
      .join('')}</tbody></table></div>
    <div class="legend"><span>Champions League places</span><span class="b">Relegation</span></div>`;
  view.onclick = (e) => {
    const b = e.target.closest('[data-team]');
    if (b) location.hash = `#/squads/${b.dataset.team}`;
  };
  view.onchange = null;
}

// ---------------- fixtures ----------------

async function renderFixtures() {
  loading();
  let fixtures, teams;
  try {
    [fixtures, teams] = await Promise.all([api('/fixtures', { fresh: true }), api('/teams')]);
  } catch (err) {
    return failed(err);
  }
  const rounds = [...new Set(fixtures.map((f) => f.round).filter(Boolean))].sort((x, y) => x - y);
  const upcoming = fixtures.find((f) => f.status !== 'finished' && f.status !== 'postponed');
  let round = store.get('round', null);
  if (!rounds.includes(round)) round = upcoming?.round || rounds[rounds.length - 1];
  let team = store.get('fxTeam', '');

  function draw() {
    const list = team
      ? fixtures.filter((f) => String(f.home.id) === String(team) || String(f.away.id) === String(team))
      : fixtures.filter((f) => f.round === round);
    const days = new Map();
    for (const f of list) {
      const d = new Date(f.date).toDateString();
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(f);
    }
    const i = rounds.indexOf(round);
    view.innerHTML = `<div class="fixtures">
      <div class="fx-bar">
        <div class="stepper" ${team ? 'style="visibility:hidden"' : ''}>
          <button data-step="-1" aria-label="Previous matchweek" ${i <= 0 ? 'disabled' : ''}>‹</button>
          <span class="label">Matchweek ${round}</span>
          <button data-step="1" aria-label="Next matchweek" ${i >= rounds.length - 1 ? 'disabled' : ''}>›</button>
        </div>
        <select aria-label="Filter by club" data-role="team">
          <option value="">All clubs</option>
          ${teams.map((t) => `<option value="${t.id}" ${String(t.id) === String(team) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select>
      </div>
      ${[...days.values()]
        .map(
          (ms) => `<div class="day"><h3>${fmtDay(ms[0].date)}</h3>${ms.map((f) => matchHtml(f, !!team)).join('')}</div>`
        )
        .join('') || '<div class="loading">No fixtures.</div>'}</div>`;
  }

  view.onclick = (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    round = rounds[rounds.indexOf(round) + Number(b.dataset.step)];
    store.set('round', round);
    draw();
  };
  view.onchange = (e) => {
    if (e.target.dataset.role !== 'team') return;
    team = e.target.value;
    store.set('fxTeam', team);
    draw();
  };
  draw();
}

function matchHtml(f, showRound) {
  const done = f.status === 'finished';
  const live = f.status === 'live';
  const hasScore = f.homeGoals != null && f.awayGoals != null;
  const hw = done && f.homeGoals > f.awayGoals;
  const aw = done && f.awayGoals > f.homeGoals;
  let mid;
  if (hasScore && (done || live)) {
    mid = `<span class="score">${f.homeGoals} – ${f.awayGoals}</span><span class="state">${live ? (f.elapsed ? f.elapsed + '′' : 'Live') : 'FT'}</span>`;
  } else if (f.status === 'postponed') {
    mid = `<span class="time">P–P</span><span class="state">Postponed</span>`;
  } else {
    mid = `<span class="time">${fmtTime(f.date)}</span>`;
  }
  if (showRound && f.round) mid += `<span class="rd">MW ${f.round}</span>`;
  return `<div class="match">
    <span class="team home ${hw ? 'win' : ''}">${esc(f.home.name)}</span>
    <span class="mid">${mid}</span>
    <span class="team away ${aw ? 'win' : ''}">${esc(f.away.name)}</span>
  </div>`;
}

// ---------------- boot ----------------

(async function boot() {
  try {
    META = await api('/meta');
    $('#season').textContent = META.seasonLabel;
    $('#source-tag').hidden = META.provider !== 'demo';
    if (META.provider === 'demo') $('#source-tag').title = 'Made-up players and results. Add an API-Football key for live data.';
  } catch (err) {
    return failed(err);
  }
  if (!location.hash) history.replaceState(null, '', '#/squads');
  route();
})();
