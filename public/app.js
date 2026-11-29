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
      const [squad, table] = await Promise.all([api(`/teams/${teamId}/squad`), api('/standings').catch(() => null)]);
      const row = table && table.find((r) => String(r.team.id) === String(teamId));
      pane.innerHTML = head() + (row ? teamSummaryHtml(row) : '') + squadHtml(squad, teamId);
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

function flagHtml(p) {
  if (!p.nationality) return '<span class="flag"></span>';
  if (!p.flag) return `<span class="flag none" title="${esc(p.nationality)}">${esc(p.nationality.slice(0, 3).toUpperCase())}</span>`;
  return `<img class="flag" src="/flags/${esc(p.flag)}.svg" alt="${esc(p.nationality)}" title="${esc(p.nationality)}" loading="lazy" width="20" height="14">`;
}

function teamSummaryHtml(r) {
  return `<div class="team-sum">
    <div class="ts-pos"><span class="big">${ordinal(r.rank)}</span><span class="muted">in the table</span></div>
    <div class="ts-rec">
      <span><b>${r.points}</b> pts</span>
      <span>${r.played} played</span>
      <span>${r.won}W ${r.drawn}D ${r.lost}L</span>
      <span>GD ${r.gd > 0 ? '+' + r.gd : r.gd}</span>
    </div>
    ${r.form && r.form.length ? `<span class="form" title="Last ${r.form.length} results, oldest first">${r.form.map((f) => `<i class="${f}">${f}</i>`).join('')}</span>` : ''}
  </div>`;
}

function squadHtml(squad, teamId) {
  if (!squad.length) return '<div class="loading">No squad listed for this club yet.</div>';
  const hasNums = squad.some((p) => p.number != null);
  const cols = META.squadCols || [];
  const groups = POS_ORDER.map((pos) => [pos, squad.filter((p) => p.position === pos)]);
  const other = squad.filter((p) => !POS_ORDER.includes(p.position));
  if (other.length) groups.push(['Other', other]);
  return groups
    .filter(([, list]) => list.length)
    .map(([pos, list]) => {
      // Most starts first; minutes then name break ties.
      list.sort((x, y) => (y.starts || 0) - (x.starts || 0) || (y.minutes || 0) - (x.minutes || 0) || x.name.localeCompare(y.name));
      return `<div class="group">
        <h3 class="cols"><span>${esc(POS_PLURAL[pos] || pos)} <span class="muted">${list.length}</span></span>${cols.map((c) => `<span class="c" title="${esc(c.title || c.label)}">${esc(c.label)}</span>`).join('')}</h3>
        <div class="players">${list
          .map(
            (p) => `<button class="player" data-id="${p.id}" data-team="${teamId}">
              ${flagHtml(p)}
              <span class="nm">${hasNums ? `<span class="no">${p.number ?? ''}</span>` : ''}${esc(p.name)}</span>
              ${cols.map((c) => `<span class="c">${p[c.key] == null ? '–' : fmtVal(p[c.key], c.decimals)}</span>`).join('')}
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

function fmtVal(v, decimals) {
  if (v == null || v === '') return '–';
  return decimals ? Number(v).toFixed(decimals) : Number(v).toLocaleString();
}

function playerHtml(p) {
  const isGK = p.position === 'Goalkeeper';
  const s = p.stats || {};
  const defs = META.stats.filter((d) => !d.gkOnly || isGK);
  const M = META.match;

  // Each ranked stat gets a tier from how the player compares with others in
  // his position; the list runs from his best area to his weakest.
  const posName = (POS_PLURAL[p.position] || 'players').toLowerCase();
  const tierOf = (pct) => (pct == null ? 'none' : pct >= 67 ? 'good' : pct >= 34 ? 'mid' : 'bad');
  const statRows = defs.map((d, i) => {
    const r = d.rank ? p.ranks?.[d.key] : null;
    const pct = r && r.rank ? r.posPct : null;
    return { d, i, r, pct, tier: tierOf(pct) };
  });
  statRows.sort((x, y) => (y.pct ?? -1) - (x.pct ?? -1) || x.i - y.i);
  const stats = statRows
    .map(({ d, r, pct, tier }) => {
      const shown = fmtVal(s[d.key], d.decimals ?? (d.key === 'rating' ? 2 : 0));
      let sub = '';
      if (r && r.rank) sub = `<b>${ordinal(r.rank)}</b> of ${r.of} in the league`;
      else if (d.rank && d.minApps && s.appearances) sub = `Needs ${d.minApps} apps to rank`;
      else if (d.rank && s.minutes > 0) sub = 'Not ranked';
      const tip = pct != null ? `Better than ${pct}% of ${posName}` : '';
      return `<div class="srow t-${tier}" ${tip ? `title="${esc(tip)}"` : ''}>
        <div class="sk">${esc(d.label)}${sub ? `<div class="sr">${sub}</div>` : ''}</div>
        <div class="sbar">${pct != null ? `<span style="width:${Math.max(pct, 3)}%"></span>` : ''}</div>
        <div class="sv">${shown}</div>
      </div>`;
    })
    .join('');

  const extra = M.extra.filter((c) => (c.gk ? isGK : c.outfield ? !isGK : true));
  const rows = (p.matches || [])
    .map((m) => {
      const dnp = !m.played;
      const rv = m[M.rating.key];
      const rating = rv != null ? `<b class="${rv >= M.rating.highlight ? 'hi' : ''}">${fmtVal(rv, M.rating.decimals)}</b>` : '–';
      return `<tr class="${dnp ? 'dnp' : ''}">
        <td class="l">${m.date ? fmtShort(m.date) : ''}</td>
        <td class="l">${m.result ? `<span class="res ${m.result}">${m.result}</span>` : ''}${m.home ? '' : '@ '}${esc(m.opponent)}</td>
        <td>${esc(m.score)}</td>
        <td>${dnp ? 'Did not play' : m.minutes + '′' + (m.substitute ? ' <span class="muted">sub</span>' : '')}</td>
        <td>${dnp ? '' : m.goals || 0}</td>
        <td>${dnp ? '' : m.assists || 0}</td>
        ${extra.map((c) => `<td class="hide-sm">${dnp ? '' : fmtVal(m[c.key] || 0, c.decimals)}</td>`).join('')}
        <td class="hide-sm">${dnp ? '' : (m.yellow ? '<i class="yc" title="Yellow card"></i>' : '') + (m.red ? '<i class="rc" title="Red card"></i>' : '')}</td>
        <td class="rating">${dnp ? '' : rating}</td>
      </tr>`;
    })
    .join('');

  const career = (p.career || [])
    .map((c, i) => {
      const current = i === 0 && c.to >= META.season;
      const since = c.joined ? new Date(c.joined).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : c.from;
      const yrs = current ? `${since} – now` : c.from === c.to ? `${c.from}` : `${c.from} – ${c.to}`;
      return `<li class="${i === 0 ? 'now' : ''}"><span>${esc(c.team)}${c.loan ? ' <span class="muted">(loan)</span>' : ''}</span><span class="yrs">${yrs}</span></li>`;
    })
    .join('');

  const past = (p.pastSeasons || [])
    .map(
      (x) => `<tr><td class="l">${esc(x.season)}</td><td>${x.minutes.toLocaleString()}</td><td>${x.goals}</td><td>${x.assists}</td>
        <td class="hide-sm">${isGK ? x.saves : x.cleanSheets}</td><td>${x.points}</td></tr>`
    )
    .join('');

  const facts = [
    esc(p.team?.name),
    esc(p.position),
    p.nationality ? `${flagHtml(p)} ${esc(p.nationality)}` : null,
    p.age != null ? `Age ${p.age}` : null,
  ].filter(Boolean);

  return `
    <div class="pm-head">
      ${p.number != null ? `<div class="pm-no">${p.number}</div>` : ''}
      ${p.photo ? `<img class="pm-photo" src="${esc(p.photo)}" alt="">` : ''}
      <div class="pm-title">
        <h2 id="pm-name">${esc(p.fullName || p.name)}</h2>
        <div class="pm-facts">${facts.map((f) => `<span>${f}</span>`).join('')}</div>
        ${p.news ? `<div class="pm-news">${esc(p.news)}</div>` : ''}
      </div>
      ${closeBtn()}
    </div>

    <div class="section">
      <h3>${esc(META.seasonLabel)} Premier League</h3>
      ${s.minutes > 0 ? '' : `<div class="muted" style="margin-bottom:8px">Hasn’t played in the league this season yet, so there’s nothing to rank.</div>`}
      <div class="legend-tiers" ${s.minutes > 0 ? '' : 'hidden'}>
        <span class="t-good"><i></i>Top third of ${esc(posName)}</span>
        <span class="t-mid"><i></i>Middle third</span>
        <span class="t-bad"><i></i>Bottom third</span>
      </div>
      <div class="statlist">${stats}</div>
      <div class="note">Colours and order compare ${esc(p.name)} with other ${esc(posName)}; the bar shows the share of them he’s ahead of. The rank under each stat is against every player in the league${isGK ? ' (goalkeeping stats: goalkeepers only)' : ''}. Tied players share a rank.</div>
    </div>

    <div class="section">
      <h3>Match by match</h3>
      ${rows ? `<div class="card scroll"><table class="matches">
        <thead><tr><th class="l">Date</th><th class="l">Opponent</th><th>Score</th><th>Min</th><th>G</th><th>A</th>
        ${extra.map((c) => `<th class="hide-sm">${esc(c.label)}</th>`).join('')}<th class="hide-sm">Cards</th><th>${esc(M.rating.label)}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        ${M.ratingNote ? `<div class="note">${esc(M.ratingNote)}</div>` : ''}` : '<div class="muted">No matches played yet.</div>'}
    </div>

    <div class="section">
      <h3>Career</h3>
      ${career ? `<ul class="career">${career}</ul>` : '<div class="muted">No career history available.</div>'}
      ${past ? `<div class="card scroll" style="margin-top:8px"><table>
        <thead><tr><th class="l">Previous PL seasons</th><th>Min</th><th>G</th><th>A</th><th class="hide-sm">${isGK ? 'Saves' : 'CS'}</th><th>FPL pts</th></tr></thead>
        <tbody>${past}</tbody></table></div>` : ''}
      ${META.careerNote ? `<div class="note">${esc(META.careerNote)}</div>` : ''}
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
      const d = f.date ? new Date(f.date).toDateString() : 'tbc';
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
          (ms) => `<div class="day"><h3>${ms[0].date ? fmtDay(ms[0].date) : 'Date to be confirmed'}</h3>${ms.map((f) => matchHtml(f, !!team)).join('')}</div>`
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
  } else if (f.status === 'postponed' || !f.date) {
    mid = `<span class="time">TBC</span>`;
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
    document.querySelector('.brand').title = 'Data: ' + META.source;
    if (META.provider === 'demo') $('#source-tag').title = 'Made-up players and results. Add an API-Football key for live data.';
  } catch (err) {
    return failed(err);
  }
  if (!location.hash) history.replaceState(null, '', '#/squads');
  route();
})();
