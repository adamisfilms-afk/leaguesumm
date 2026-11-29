'use strict';

// Fills in missing shirt numbers.
// 1. TheSportsDB: a number is used only when its player matches ours by
//    date of birth, or by exact full name at the same club.
// 2. shirt-numbers.json in the project folder: hand-made corrections, which
//    always win. It is read on every request, so edits show up straight away.

const fs = require('fs');

const TSDB = 'https://www.thesportsdb.com/api/v1/json/';
const DAY = 24 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function similar(a, b) {
  const x = a.split(' ');
  const y = b.split(' ');
  if (x.length < 2 || y.length < 2 || x[x.length - 1] !== y[y.length - 1]) return false;
  const [f, g] = [x[0], y[0]];
  return f.length >= 3 && g.length >= 3 && (f.startsWith(g) || g.startsWith(f));
}

// Club names TheSportsDB's search doesn't find from the names we show.
const TSDB_SEARCH = {
  'Brighton': 'Brighton and Hove Albion',
  'Leeds United': 'Leeds',
  'Tottenham Hotspur': 'Tottenham',
  'Wolverhampton Wanderers': 'Wolves',
  'Manchester United': 'Manchester United',
  'Nottingham Forest': "Nottingham Forest",
};

class ShirtNumbers {
  // The free key ("123") only returns the first 10 players of each club
  // (alphabetically); a paid key returns the whole squad.
  constructor({ cache, file, useTheSportsDb = true, theSportsDbKey = '123' }) {
    this.cache = cache;
    this.key = theSportsDbKey;
    this.file = file;
    this.useTsdb = useTheSportsDb;
    this.queue = Promise.resolve();
  }

  // ---------- shirt-numbers.json ----------

  overrides(teamName) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`shirt-numbers.json: ${err.message}`);
      return new Map();
    }
    const club = Object.entries(data).find(([k]) => !k.startsWith('_') && norm(k) === norm(teamName));
    return new Map(Object.entries(club ? club[1] : {}).map(([name, num]) => [norm(name), Number(num)]));
  }

  // ---------- TheSportsDB ----------

  // The free key is rate-limited hard, so requests go one at a time with a
  // pause between them, and a 429 waits as long as the server asks.
  request(path) {
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch(TSDB + this.key + path, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after')) || 60;
          await sleep((wait + 1) * 1000);
          continue;
        }
        if (!res.ok) throw new Error(`TheSportsDB ${res.status}`);
        const body = await res.json();
        await sleep(2500);
        return body;
      }
      throw new Error('TheSportsDB rate limit');
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async tsdbTeamId(teamName) {
    return this.cache.get(`tsdb:team:${teamName}`, 30 * DAY, async () => {
      const q = encodeURIComponent(TSDB_SEARCH[teamName] || teamName);
      const body = await this.request(`/searchteams.php?t=${q}`);
      const teams = (body.teams || []).filter((t) => t.strSport === 'Soccer');
      const pick =
        teams.find((t) => t.strLeague === 'English Premier League' && t.strGender !== 'Female') ||
        teams.find((t) => /^(English|England)/.test(t.strCountry || t.strLeague || '') && t.strGender !== 'Female');
      if (!pick) throw new Error(`TheSportsDB has no club called ${teamName}`);
      return pick.idTeam;
    });
  }

  async tsdbPlayers(teamName) {
    return this.cache.get(`tsdb:players:${this.key === '123' ? 'free' : 'paid'}:${teamName}`, DAY, async () => {
      const id = await this.tsdbTeamId(teamName);
      const body = await this.request(`/lookup_all_players.php?id=${id}`);
      return (body.player || [])
        .filter((p) => p.strNumber && /^\d+$/.test(String(p.strNumber).trim()))
        .map((p) => ({ name: p.strPlayer, dob: p.dateBorn || null, number: Number(p.strNumber) }));
    });
  }

  // ---------- combine ----------

  // Returns the squad with `number` filled in wherever we can.
  async apply(teamName, squad) {
    const missing = squad.some((p) => p.number == null);
    let tsdb = [];
    if (missing && this.useTsdb && teamName) {
      tsdb = await this.tsdbPlayers(teamName).catch((err) => {
        console.warn(`Shirt numbers from TheSportsDB unavailable for ${teamName}: ${err.message}`);
        return [];
      });
    }
    const manual = this.overrides(teamName);
    const taken = new Set();
    const out = squad.map((p) => {
      const names = [p.name, p.fullName].filter(Boolean).map(norm);
      const fixed = names.map((n) => manual.get(n)).find((n) => Number.isFinite(n));
      if (fixed != null) return { ...p, number: fixed, numberSource: 'manual' };
      if (p.number != null) return { ...p, numberSource: 'data' };
      const byDob = p.dob ? tsdb.filter((t) => t.dob === p.dob) : [];
      let hit = byDob.length === 1 ? byDob[0] : byDob.find((t) => names.includes(norm(t.name)));
      // Same club and exact same name is enough (TheSportsDB's birth dates
      // are sometimes wrong).
      if (!hit) hit = tsdb.find((t) => names.includes(norm(t.name)));
      // "Ben White" vs "Benjamin White": same surname, one first name a
      // shortening of the other.
      if (!hit) hit = tsdb.find((t) => names.some((n) => similar(n, norm(t.name))));
      return hit ? { ...p, number: hit.number, numberSource: 'tsdb' } : p;
    });
    // Two players can't wear the same number; if a stale entry clashes, drop
    // the TheSportsDB one rather than show a wrong number.
    for (const p of out) if (p.numberSource !== 'tsdb' && p.number != null) taken.add(p.number);
    for (const p of out) {
      if (p.numberSource !== 'tsdb') continue;
      if (taken.has(p.number)) p.number = null;
      else taken.add(p.number);
    }
    return out.map(({ numberSource, ...p }) => p);
  }
}

module.exports = ShirtNumbers;
