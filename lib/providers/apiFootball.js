'use strict';

// Live data from API-Football (https://www.api-football.com/).
// Every response is turned into the same shapes the sample data uses.

const { emptyStats, computeRanks } = require('../stats');

const BASE = 'https://v3.football.api-sports.io';
const LEAGUE = 39; // Premier League

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FINISHED = new Set(['FT', 'AET', 'PEN', 'AWD', 'WO']);
const LIVE = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'INT', 'LIVE', 'SUSP']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);

class ApiFootballProvider {
  constructor({ key, season, cache }) {
    this.key = key;
    this.season = season;
    this.cache = cache;
    this.queue = Promise.resolve();
    this.name = 'api-football';
  }

  // Requests go one at a time. If the per-minute allowance runs out we wait
  // for it to reset rather than failing.
  request(pathname, params = {}) {
    const run = async () => {
      const url = new URL(BASE + pathname);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch(url, { headers: { 'x-apisports-key': this.key } });
        if (res.status === 429) {
          await sleep(61 * 1000);
          continue;
        }
        if (!res.ok) throw new Error(`API-Football ${res.status} on ${pathname}`);
        const body = await res.json();
        const errors = body.errors && !Array.isArray(body.errors) ? body.errors : {};
        if (errors.rateLimit) {
          await sleep(61 * 1000);
          continue;
        }
        const msgs = Object.values(errors);
        if (msgs.length) throw new Error(`API-Football: ${msgs.join('; ')}`);
        // Per-minute allowance left. Wait for the next minute when it runs out.
        const header = res.headers.get('x-ratelimit-remaining');
        if (header != null && header !== '' && Number(header) <= 1) await sleep(61 * 1000);
        return body;
      }
      throw new Error(`API-Football rate limit on ${pathname}`);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  cached(key, ttl, fn) {
    return this.cache.get(`af:${this.season}:${key}`, ttl, fn);
  }

  // ---------- teams, standings, fixtures ----------

  async getTeams() {
    return this.cached('teams', 7 * DAY, async () => {
      const body = await this.request('/teams', { league: LEAGUE, season: this.season });
      return body.response
        .map(({ team }) => ({ id: team.id, name: team.name, short: team.code || team.name.slice(0, 3).toUpperCase(), logo: team.logo }))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  async getStandings() {
    return this.cached('standings', 10 * MIN, async () => {
      const body = await this.request('/standings', { league: LEAGUE, season: this.season });
      const rows = body.response[0]?.league?.standings?.[0] || [];
      return rows.map((r) => ({
        rank: r.rank,
        team: { id: r.team.id, name: r.team.name, logo: r.team.logo },
        played: r.all.played,
        won: r.all.win,
        drawn: r.all.draw,
        lost: r.all.lose,
        gf: r.all.goals.for,
        ga: r.all.goals.against,
        gd: r.goalsDiff,
        points: r.points,
        form: (r.form || '').split('').slice(-5),
      }));
    });
  }

  async getFixtures() {
    return this.cached('fixtures', 10 * MIN, async () => {
      const body = await this.request('/fixtures', { league: LEAGUE, season: this.season });
      return body.response
        .map((f) => {
          const s = f.fixture.status.short;
          return {
            id: f.fixture.id,
            date: f.fixture.date,
            round: Number(String(f.league.round).match(/(\d+)\s*$/)?.[1]) || null,
            status: FINISHED.has(s) ? 'finished' : LIVE.has(s) ? 'live' : s === 'PST' || s === 'CANC' ? 'postponed' : 'scheduled',
            elapsed: f.fixture.status.elapsed,
            venue: f.fixture.venue?.name || null,
            home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo },
            away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo },
            homeGoals: f.goals.home,
            awayGoals: f.goals.away,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  // ---------- players ----------

  // Sums a player's Premier League stats entries (a player who moved between
  // two PL clubs has one entry per club).
  static seasonStats(statistics) {
    const s = emptyStats();
    let ratingSum = 0;
    let ratingApps = 0;
    let position = null;
    let teamId = null;
    for (const st of statistics || []) {
      if (st.league?.id !== LEAGUE) continue;
      const apps = num(st.games.appearences);
      s.appearances += apps;
      s.starts = (s.starts || 0) + num(st.games.lineups);
      s.minutes += num(st.games.minutes);
      s.goals += num(st.goals.total);
      s.assists += num(st.goals.assists);
      s.conceded += num(st.goals.conceded);
      s.saves += num(st.goals.saves);
      s.shots += num(st.shots.total);
      s.shotsOn += num(st.shots.on);
      s.keyPasses += num(st.passes.key);
      s.passes += num(st.passes.total);
      s.tackles += num(st.tackles.total);
      s.interceptions += num(st.tackles.interceptions);
      s.duelsWon += num(st.duels.won);
      s.dribbles += num(st.dribbles.success);
      s.yellow += num(st.cards.yellow);
      s.red += num(st.cards.red);
      if (st.games.rating) {
        ratingSum += Number(st.games.rating) * apps;
        ratingApps += apps;
      }
      position = position || st.games.position;
      if (apps > 0 || !teamId) teamId = st.team?.id;
    }
    s.rating = ratingApps ? Math.round((ratingSum / ratingApps) * 100) / 100 : null;
    return { stats: s, position, teamId };
  }

  static normalisePlayer(entry) {
    const p = entry.player;
    const { stats, position, teamId } = ApiFootballProvider.seasonStats(entry.statistics);
    return {
      id: p.id,
      name: p.name,
      firstname: p.firstname,
      lastname: p.lastname,
      age: p.age,
      nationality: p.nationality,
      photo: p.photo,
      position,
      teamId,
      stats,
    };
  }

  // Every player who has a Premier League entry this season. It is paged
  // (20 a page), so it costs ~40 requests and is cached for 6 hours.
  async getLeaguePlayers() {
    return this.cached('league-players', 6 * HOUR, async () => {
      const out = [];
      let page = 1;
      let total = 1;
      do {
        const body = await this.request('/players', { league: LEAGUE, season: this.season, page });
        total = body.paging?.total || 1;
        for (const e of body.response) out.push(ApiFootballProvider.normalisePlayer(e));
        page++;
      } while (page <= total);
      return out;
    });
  }

  async getTeamPlayers(teamId) {
    return this.cached(`team-players:${teamId}`, 12 * HOUR, async () => {
      const out = [];
      let page = 1;
      let total = 1;
      do {
        const body = await this.request('/players', { team: teamId, season: this.season, page });
        total = body.paging?.total || 1;
        for (const e of body.response) out.push(ApiFootballProvider.normalisePlayer(e));
        page++;
      } while (page <= total);
      return out;
    });
  }

  async getSquad(teamId) {
    return this.cached(`squad:${teamId}`, 12 * HOUR, async () => {
      const [body, teamPlayers] = await Promise.all([
        this.request('/players/squads', { team: teamId }),
        this.getTeamPlayers(teamId).catch(() => []),
      ]);
      const extra = new Map(teamPlayers.map((p) => [p.id, p]));
      const squad = body.response[0]?.players || [];
      return squad.map((p) => ({
        id: p.id,
        name: p.name,
        number: p.number,
        position: p.position,
        age: p.age,
        photo: p.photo,
        nationality: extra.get(p.id)?.nationality || null,
        starts: extra.get(p.id)?.stats.starts || 0,
        minutes: extra.get(p.id)?.stats.minutes || 0,
        goals: extra.get(p.id)?.stats.goals || 0,
        assists: extra.get(p.id)?.stats.assists || 0,
        rating: extra.get(p.id)?.stats.rating ?? null,
      }));
    });
  }

  // Each player's line from one match. Matches that have finished never
  // change, so they are cached for good.
  async getFixturePlayers(fixtureId, finished) {
    return this.cache.get(`af:fixture-players:${fixtureId}`, finished ? Infinity : 5 * MIN, async () => {
      const body = await this.request('/fixtures/players', { fixture: fixtureId });
      const rows = {};
      for (const side of body.response) {
        for (const { player, statistics } of side.players) {
          const st = statistics[0] || {};
          rows[player.id] = {
            teamId: side.team.id,
            minutes: num(st.games?.minutes),
            substitute: !!st.games?.substitute,
            rating: st.games?.rating ? Number(st.games.rating) : null,
            goals: num(st.goals?.total),
            assists: num(st.goals?.assists),
            shots: num(st.shots?.total),
            keyPasses: num(st.passes?.key),
            tackles: num(st.tackles?.total),
            saves: num(st.goals?.saves),
            yellow: num(st.cards?.yellow),
            red: num(st.cards?.red),
          };
        }
      }
      return rows;
    });
  }

  async getCareer(playerId) {
    return this.cache.get(`af:career:${playerId}`, 7 * DAY, async () => {
      const body = await this.request('/players/teams', { player: playerId });
      return body.response
        .map(({ team, seasons }) => ({
          teamId: team.id,
          team: team.name,
          logo: team.logo,
          from: Math.min(...seasons),
          to: Math.max(...seasons),
        }))
        .sort((a, b) => b.to - a.to || b.from - a.from);
    });
  }

  async getPlayer(playerId, teamId) {
    const id = Number(playerId);
    const [league, fixtures, teams] = await Promise.all([this.getLeaguePlayers(), this.getFixtures(), this.getTeams()]);
    let me = league.find((p) => p.id === id);
    let squadEntry = null;
    if (teamId) {
      const squad = await this.getSquad(teamId).catch(() => []);
      squadEntry = squad.find((p) => p.id === id) || null;
    }
    if (!me) {
      me = { id, name: squadEntry?.name || 'Unknown', nationality: squadEntry?.nationality, age: squadEntry?.age, position: squadEntry?.position, stats: emptyStats() };
    }
    const tid = Number(teamId || me.teamId);
    const team = teams.find((t) => t.id === tid) || null;

    // Match log: every finished match this team has played.
    const played = fixtures.filter((f) => f.status === 'finished' && (f.home.id === tid || f.away.id === tid));
    const matches = [];
    for (const f of played) {
      const lines = await this.getFixturePlayers(f.id, true).catch(() => null);
      const line = lines && lines[id];
      const home = f.home.id === tid;
      const gf = home ? f.homeGoals : f.awayGoals;
      const ga = home ? f.awayGoals : f.homeGoals;
      matches.push({
        fixtureId: f.id,
        date: f.date,
        round: f.round,
        opponent: home ? f.away.name : f.home.name,
        home,
        score: `${gf}–${ga}`,
        result: gf > ga ? 'W' : gf < ga ? 'L' : 'D',
        played: !!(line && line.minutes > 0),
        ...(line || {}),
      });
    }

    // Current club first (the list can also include national teams).
    const career = (await this.getCareer(id).catch(() => [])).slice();
    const cur = career.findIndex((c) => c.teamId === tid);
    if (cur > 0) career.unshift(career.splice(cur, 1)[0]);

    return {
      id,
      name: me.name,
      fullName: [me.firstname, me.lastname].filter(Boolean).join(' ') || me.name,
      photo: me.photo || squadEntry?.photo || null,
      age: me.age ?? squadEntry?.age ?? null,
      nationality: me.nationality || squadEntry?.nationality || null,
      position: squadEntry?.position || me.position || null,
      number: squadEntry?.number ?? null,
      team,
      stats: me.stats,
      ranks: computeRanks(id, league),
      matches: matches.reverse(),
      career,
    };
  }

  // Start the slow league-wide download in the background so the first
  // player modal is quick.
  warm() {
    this.getLeaguePlayers().catch((err) => console.warn('warm-up failed:', err.message));
  }
}

module.exports = ApiFootballProvider;
