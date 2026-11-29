'use strict';

// Live data for the current season from the official Fantasy Premier League
// API (free, no key). Optionally, the league table comes from football-data.org
// (free key) so that points deductions are included.

const { emptyStats, computeRanks } = require('../stats');

const FPL = 'https://fantasy.premierleague.com/api';
const FD = 'https://api.football-data.org/v4';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const POSITIONS = { 1: 'Goalkeeper', 2: 'Defender', 3: 'Midfielder', 4: 'Attacker' };

// FPL uses short club names; show the full ones.
const FULL_NAMES = {
  'Man City': 'Manchester City',
  'Man Utd': 'Manchester United',
  Spurs: 'Tottenham Hotspur',
  "Nott'm Forest": 'Nottingham Forest',
  Newcastle: 'Newcastle United',
  Leeds: 'Leeds United',
  Wolves: 'Wolverhampton Wanderers',
  'West Ham': 'West Ham United',
  Sheffield: 'Sheffield United',
  'Sheffield Utd': 'Sheffield United',
  Leicester: 'Leicester City',
  Norwich: 'Norwich City',
  'West Brom': 'West Bromwich Albion',
};

// Stats in the player modal. FPL has no shots or passes, but has expected
// goals and the defensive stats it uses for scoring.
const STAT_DEFS = [
  { key: 'appearances', label: 'Appearances', rank: false },
  { key: 'starts', label: 'Starts', rank: true },
  { key: 'minutes', label: 'Minutes', rank: true },
  { key: 'goals', label: 'Goals', rank: true },
  { key: 'assists', label: 'Assists', rank: true },
  { key: 'xg', label: 'Expected goals (xG)', rank: true, decimals: 2 },
  { key: 'xa', label: 'Expected assists (xA)', rank: true, decimals: 2 },
  { key: 'cleanSheets', label: 'Clean sheets', rank: true },
  { key: 'saves', label: 'Saves', rank: true, gkOnly: true },
  { key: 'penaltiesSaved', label: 'Penalties saved', rank: true, gkOnly: true },
  { key: 'conceded', label: 'Goals conceded', rank: false },
  { key: 'tackles', label: 'Tackles', rank: true },
  { key: 'cbi', label: 'Clearances, blocks & interceptions', rank: true },
  { key: 'recoveries', label: 'Recoveries', rank: true },
  { key: 'defensiveContribution', label: 'Defensive contributions', rank: true },
  { key: 'bps', label: 'Bonus points system (BPS)', rank: true },
  { key: 'bonus', label: 'Bonus points', rank: true },
  { key: 'ict', label: 'ICT index', rank: true, decimals: 1 },
  { key: 'points', label: 'FPL points', rank: true },
  { key: 'yellow', label: 'Yellow cards', rank: false },
  { key: 'red', label: 'Red cards', rank: false },
];

// Columns of the match-by-match table. FPL has no match rating, so BPS (the
// score FPL gives every player's performance in each match) stands in for it.
const MATCH = {
  extra: [
    { key: 'xg', label: 'xG', outfield: true, decimals: 2 },
    { key: 'saves', label: 'Saves', gk: true },
    { key: 'points', label: 'FPL pts' },
  ],
  rating: { key: 'bps', label: 'BPS', decimals: 0, highlight: 30 },
  ratingNote: 'BPS is FPL’s bonus points system: a score for each player’s all-round performance in a match. Around 30 or more is a standout game.',
};

const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);

// The stats FPL reports, in our own names. Works for season totals,
// single matches and past seasons.
function mapStats(e) {
  return {
    starts: n(e.starts),
    minutes: n(e.minutes),
    goals: n(e.goals_scored),
    assists: n(e.assists),
    xg: Math.round(n(e.expected_goals) * 100) / 100,
    xa: Math.round(n(e.expected_assists) * 100) / 100,
    cleanSheets: n(e.clean_sheets),
    saves: n(e.saves),
    penaltiesSaved: n(e.penalties_saved),
    conceded: n(e.goals_conceded),
    tackles: n(e.tackles),
    cbi: n(e.clearances_blocks_interceptions),
    recoveries: n(e.recoveries),
    defensiveContribution: n(e.defensive_contribution),
    bps: n(e.bps),
    bonus: n(e.bonus),
    ict: n(e.ict_index),
    points: n(e.total_points),
    yellow: n(e.yellow_cards),
    red: n(e.red_cards),
  };
}

// "Saka" → "Bukayo Saka", "J.Timber" → "Jurriën Timber" (via known_name),
// mononyms like "Alisson" stay as they are.
function displayName(e) {
  if (e.known_name) return e.known_name;
  const last = String(e.web_name || '').replace(/^.{1,2}\./, '');
  if (!e.first_name || last === e.first_name || e.first_name.includes(last)) return e.web_name;
  return `${e.first_name} ${last}`;
}

function ageFrom(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(fc|afc)\b/g, '')
    .replace(/[^a-z]/g, '');

class FplProvider {
  constructor({ season, cache, footballDataKey }) {
    this.season = season;
    this.cache = cache;
    this.fdKey = footballDataKey || null;
    this.name = 'fpl';
    this.statDefs = STAT_DEFS;
    this.match = MATCH;
    this.squadCols = [
      { key: 'starts', label: 'Starts', title: 'Starts this season' },
      { key: 'goals', label: 'G', title: 'Goals' },
      { key: 'assists', label: 'A', title: 'Assists' },
      { key: 'ppg', label: 'Pts/g', title: 'Average FPL points per game', decimals: 1 },
    ];
    this.careerNote = 'Previous clubs aren’t available from the free data sources. Shown: the current club and past Premier League seasons.';
  }

  async get(url, headers = {}) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json', ...headers } });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(`${new URL(url).host} ${res.status}${body.message ? ': ' + body.message : ''}`);
    }
    return res.json();
  }

  cached(key, ttl, fn) {
    return this.cache.get(`fpl:${key}`, ttl, fn);
  }

  bootstrap() {
    return this.cached('bootstrap', 10 * MIN, () => this.get(`${FPL}/bootstrap-static/`));
  }

  async regions() {
    const list = await this.cached('regions', 30 * DAY, () => this.get(`${FPL}/regions/`));
    return new Map(list.map((r) => [r.id, r.name]));
  }

  rawFixtures() {
    return this.cached('fixtures', 5 * MIN, () => this.get(`${FPL}/fixtures/`));
  }

  summary(id) {
    return this.cached(`summary:${id}`, 15 * MIN, () => this.get(`${FPL}/element-summary/${id}/`));
  }

  async teamMap() {
    const b = await this.bootstrap();
    return new Map(
      b.teams.map((t) => [t.id, { id: t.id, name: FULL_NAMES[t.name] || t.name, short: t.short_name, logo: null }])
    );
  }

  // ---------- teams, fixtures, table ----------

  async getTeams() {
    const teams = await this.teamMap();
    return [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async getFixtures() {
    const [raw, teams] = await Promise.all([this.rawFixtures(), this.teamMap()]);
    return raw
      .map((f) => {
        const finished = f.finished || f.finished_provisional;
        return {
          id: f.id,
          date: f.kickoff_time,
          round: f.event,
          status: finished ? 'finished' : f.started ? 'live' : f.kickoff_time ? 'scheduled' : 'postponed',
          elapsed: f.started && !finished ? f.minutes : null,
          venue: null,
          home: teams.get(f.team_h),
          away: teams.get(f.team_a),
          homeGoals: f.team_h_score,
          awayGoals: f.team_a_score,
        };
      })
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  }

  // The table worked out from FPL results.
  async computedStandings() {
    const [fixtures, teams] = await Promise.all([this.getFixtures(), this.teamMap()]);
    const rows = new Map([...teams.values()].map((t) => [t.id, { team: t, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0, results: [] }]));
    for (const f of fixtures) {
      if (f.status !== 'finished' || f.homeGoals == null) continue;
      for (const [row, gf, ga] of [
        [rows.get(f.home.id), f.homeGoals, f.awayGoals],
        [rows.get(f.away.id), f.awayGoals, f.homeGoals],
      ]) {
        row.played++;
        row.gf += gf;
        row.ga += ga;
        const r = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
        row.results.push(r);
        if (r === 'W') { row.won++; row.points += 3; }
        else if (r === 'D') { row.drawn++; row.points += 1; }
        else row.lost++;
      }
    }
    const list = [...rows.values()].map(({ results, ...r }) => ({ ...r, gd: r.gf - r.ga, form: results.slice(-5) }));
    list.sort((x, y) => y.points - x.points || y.gd - x.gd || y.gf - x.gf || x.team.name.localeCompare(y.team.name));
    return list.map((r, i) => ({ rank: i + 1, ...r }));
  }

  // The official table from football-data.org, with clubs matched to FPL's.
  async officialStandings(computed) {
    const body = await this.cached('fd-standings', 10 * MIN, () =>
      this.get(`${FD}/competitions/PL/standings`, { 'X-Auth-Token': this.fdKey })
    );
    const table = (body.standings || []).find((s) => s.type === 'TOTAL')?.table || [];
    const ours = computed.map((r) => r.team);
    const alias = { NOT: 'NFO', NFO: 'NFO' };
    const match = (t) =>
      ours.find((o) => o.short === (alias[t.tla] || t.tla)) ||
      ours.find((o) => [t.name, t.shortName].some((x) => norm(x) === norm(o.name) || norm(x).startsWith(norm(o.name))));
    const rows = table.map((r) => {
      const team = match(r.team);
      if (!team) throw new Error(`Couldn’t match ${r.team.name} to an FPL club`);
      const mine = computed.find((c) => c.team.id === team.id);
      return {
        rank: r.position,
        team,
        played: r.playedGames,
        won: r.won,
        drawn: r.draw,
        lost: r.lost,
        gf: r.goalsFor,
        ga: r.goalsAgainst,
        gd: r.goalDifference,
        points: r.points,
        form: r.form ? r.form.split(',').filter(Boolean).slice(-5) : mine?.form || [],
      };
    });
    if (rows.length !== computed.length) throw new Error('football-data.org table is incomplete');
    return rows;
  }

  async getStandings() {
    const computed = await this.computedStandings();
    if (!this.fdKey) return computed;
    try {
      return await this.officialStandings(computed);
    } catch (err) {
      console.warn('football-data.org table unavailable, using FPL results:', err.message);
      return computed;
    }
  }

  // ---------- players ----------

  async getSquad(teamId) {
    const [b, regions] = await Promise.all([this.bootstrap(), this.regions().catch(() => new Map())]);
    return b.elements
      .filter((e) => e.team === Number(teamId) && POSITIONS[e.element_type] && e.status !== 'u')
      .map((e) => ({
        id: e.id,
        name: displayName(e),
        number: e.squad_number ?? null,
        position: POSITIONS[e.element_type],
        nationality: regions.get(e.region) || null,
        age: ageFrom(e.birth_date),
        photo: null,
        starts: n(e.starts),
        minutes: n(e.minutes),
        goals: n(e.goals_scored),
        assists: n(e.assists),
        ppg: n(e.points_per_game),
        fullName: e.known_name || `${e.first_name} ${e.second_name}`,
        dob: e.birth_date || null,
      }));
  }

  async getPlayer(playerId) {
    const id = Number(playerId);
    const [b, regions, teams, summary, raw] = await Promise.all([
      this.bootstrap(),
      this.regions().catch(() => new Map()),
      this.teamMap(),
      this.summary(id),
      this.rawFixtures(),
    ]);
    const finished = new Set(raw.filter((f) => f.finished || f.finished_provisional).map((f) => f.id));
    const e = b.elements.find((x) => x.id === id);
    if (!e) throw Object.assign(new Error('Player not found'), { status: 404 });

    const all = b.elements
      .filter((x) => POSITIONS[x.element_type])
      .map((x) => ({ id: x.id, position: POSITIONS[x.element_type], stats: mapStats(x) }));

    const stats = { ...emptyStats(), ...mapStats(e) };
    // FPL lists the current gameweek's match before it's played; leave it out.
    const history = (summary.history || []).filter((h) => finished.has(h.fixture));
    stats.appearances = history.filter((h) => h.minutes > 0).length;

    const matches = history
      .map((h) => {
        const gf = h.was_home ? h.team_h_score : h.team_a_score;
        const ga = h.was_home ? h.team_a_score : h.team_h_score;
        return {
          fixtureId: h.fixture,
          date: h.kickoff_time,
          round: h.round,
          opponent: teams.get(h.opponent_team)?.name || '?',
          home: h.was_home,
          score: gf == null ? '' : `${gf}–${ga}`,
          result: gf == null ? '' : gf > ga ? 'W' : gf < ga ? 'L' : 'D',
          played: h.minutes > 0,
          substitute: h.minutes > 0 && !h.starts,
          ...mapStats(h),
        };
      })
      .reverse();

    const team = teams.get(e.team);
    const joined = e.team_join_date ? new Date(e.team_join_date) : null;
    const career = team ? [{ team: team.name, from: joined ? joined.getUTCFullYear() : this.season, to: this.season, joined: e.team_join_date || null }] : [];
    const pastSeasons = (summary.history_past || [])
      .map((s) => ({ season: s.season_name, ...mapStats(s) }))
      .reverse();

    return {
      id,
      name: displayName(e),
      fullName: e.known_name || `${e.first_name} ${e.second_name}`,
      photo: null,
      age: ageFrom(e.birth_date),
      nationality: regions.get(e.region) || null,
      position: POSITIONS[e.element_type],
      number: e.squad_number ?? null,
      team,
      news: e.news || null,
      stats,
      ranks: computeRanks(id, all, STAT_DEFS),
      matches,
      career,
      pastSeasons,
    };
  }

  warm() {
    this.bootstrap().catch((err) => console.warn('FPL warm-up failed:', err.message));
  }
}

module.exports = FplProvider;
