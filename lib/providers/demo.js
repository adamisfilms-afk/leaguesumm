'use strict';

// Sample data: a made-up but self-consistent season so the site works without
// an API key. The clubs are real; every player, stat and result is generated
// from a fixed seed. Matches whose kickoff has passed count as played, so the
// season moves forward with the real calendar.

const { emptyStats, computeRanks } = require('../stats');

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const between = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
function poisson(r, lambda) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}
function weighted(r, items, weightOf) {
  const total = items.reduce((s, x) => s + weightOf(x), 0);
  let t = r() * total;
  for (const x of items) {
    t -= weightOf(x);
    if (t <= 0) return x;
  }
  return items[items.length - 1];
}
function gauss(r) {
  return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
}

const TEAMS = [
  ['Arsenal', 'ARS', 0.88], ['Aston Villa', 'AVL', 0.72], ['Bournemouth', 'BOU', 0.6],
  ['Brentford', 'BRE', 0.58], ['Brighton', 'BHA', 0.64], ['Burnley', 'BUR', 0.42],
  ['Chelsea', 'CHE', 0.8], ['Crystal Palace', 'CRY', 0.6], ['Everton', 'EVE', 0.52],
  ['Fulham', 'FUL', 0.56], ['Leeds United', 'LEE', 0.46], ['Liverpool', 'LIV', 0.86],
  ['Manchester City', 'MCI', 0.87], ['Manchester United', 'MUN', 0.68], ['Newcastle United', 'NEW', 0.74],
  ['Nottingham Forest', 'NFO', 0.6], ['Sunderland', 'SUN', 0.45], ['Tottenham Hotspur', 'TOT', 0.69],
  ['West Ham United', 'WHU', 0.55], ['Wolverhampton Wanderers', 'WOL', 0.47],
];

const NAMES = {
  England: [['Jack', 'Harry', 'James', 'Oliver', 'Callum', 'Tom', 'Jordan', 'Ben', 'Reece', 'Josh', 'Lewis', 'Ollie'], ['Walker', 'Hughes', 'Bennett', 'Carter', 'Fletcher', 'Turner', 'Marsh', 'Holloway', 'Pritchard', 'Ashworth', 'Kendall', 'Whitaker']],
  France: [['Théo', 'Lucas', 'Hugo', 'Mathis', 'Kylian', 'Antoine', 'Yanis'], ['Moreau', 'Lefèvre', 'Girard', 'Bonnet', 'Lambert', 'Fontaine', 'Rousseau']],
  Spain: [['Pablo', 'Álvaro', 'Sergio', 'Diego', 'Iker', 'Marcos'], ['Herrera', 'Navarro', 'Ortega', 'Castillo', 'Molina', 'Romero']],
  Brazil: [['Gabriel', 'Lucas', 'Matheus', 'Vinícius', 'Rafael', 'João'], ['Silva', 'Souza', 'Costa', 'Ferreira', 'Almeida', 'Ribeiro']],
  Portugal: [['Rúben', 'Diogo', 'Tiago', 'Gonçalo', 'André'], ['Pereira', 'Carvalho', 'Mendes', 'Lopes', 'Nunes']],
  Netherlands: [['Daan', 'Sem', 'Jurriën', 'Bram', 'Luuk'], ['de Vries', 'van Dijkman', 'Bakker', 'Visser', 'Smit']],
  Germany: [['Leon', 'Jonas', 'Florian', 'Niklas', 'Felix'], ['Becker', 'Hoffmann', 'Schäfer', 'Wagner', 'Krüger']],
  Argentina: [['Enzo', 'Thiago', 'Facundo', 'Nicolás', 'Lautaro'], ['Fernández', 'Acosta', 'Medina', 'Sosa', 'Gutiérrez']],
  Belgium: [['Arthur', 'Lucas', 'Maxime', 'Wout'], ['Claes', 'Peeters', 'Janssens', 'Maes']],
  Norway: [['Martin', 'Sander', 'Erling', 'Kristian'], ['Haugen', 'Berg', 'Larsen', 'Solberg']],
  Scotland: [['Ross', 'Callum', 'Fraser', 'Kieran'], ['McLeod', 'Campbell', 'Robertson', 'Fraser']],
  'Republic of Ireland': [['Conor', 'Seán', 'Evan', 'Cian'], ['Doherty', 'Byrne', 'Kelly', 'Brennan']],
  Wales: [['Rhys', 'Dylan', 'Owain'], ['Evans', 'Morgan', 'Price']],
  Nigeria: [['Chidi', 'Samuel', 'Victor', 'Emeka'], ['Okafor', 'Adeyemi', 'Eze', 'Nwosu']],
  Ghana: [['Kwame', 'Kofi', 'Mohammed'], ['Mensah', 'Boateng', 'Asante']],
  Senegal: [['Moussa', 'Ismaïla', 'Cheikh'], ['Diallo', 'Ndiaye', 'Sarr']],
  'Ivory Coast': [['Yves', 'Serge', 'Wilfried'], ['Koné', 'Bamba', 'Touré']],
  Japan: [['Takumi', 'Kaoru', 'Daichi'], ['Tanaka', 'Endo', 'Mitoma-Sato']],
  'South Korea': [['Min-jae', 'Hee-chan'], ['Park', 'Lee']],
  USA: [['Tyler', 'Christian', 'Brenden'], ['Adams', 'Robinson', 'Reyna-Cole']],
  Denmark: [['Rasmus', 'Mikkel', 'Emil'], ['Nielsen', 'Jensen', 'Kristensen']],
  Sweden: [['Viktor', 'Alexander', 'Dejan'], ['Lindqvist', 'Isaksson', 'Holm']],
  Italy: [['Federico', 'Lorenzo', 'Matteo'], ['Ricci', 'Bianchi', 'Conti']],
  Croatia: [['Luka', 'Josip', 'Mateo'], ['Kovač', 'Perić', 'Marić']],
  Uruguay: [['Darwin', 'Federico', 'Rodrigo'], ['Pereyra', 'Suárez-Díaz', 'Godín']],
  Colombia: [['Luis', 'Jhon', 'Davinson'], ['Díaz-Mora', 'Arias', 'Ospina']],
  Switzerland: [['Granit', 'Manuel'], ['Frei', 'Huber']],
  Morocco: [['Achraf', 'Youssef', 'Hakim'], ['El Amrani', 'Benali', 'Ziani']],
};
// Rough nationality mix of a Premier League squad.
const NATION_WEIGHTS = {
  England: 30, France: 6, Spain: 5, Brazil: 6, Portugal: 5, Netherlands: 4, Germany: 3, Argentina: 4,
  Belgium: 3, Norway: 2, Scotland: 3, 'Republic of Ireland': 2, Wales: 2, Nigeria: 3, Ghana: 2,
  Senegal: 2, 'Ivory Coast': 2, Japan: 2, 'South Korea': 1, USA: 2, Denmark: 2, Sweden: 2,
  Italy: 2, Croatia: 1, Uruguay: 1, Colombia: 2, Switzerland: 1, Morocco: 2,
};
const NATIONS = Object.keys(NATION_WEIGHTS);

const OTHER_CLUBS = {
  England: ['Norwich City', 'Watford', 'Middlesbrough', 'Coventry City', 'Stoke City', 'Swansea City', 'Hull City', 'Millwall', 'Bristol City', 'Preston North End', 'Sheffield United', 'Leicester City', 'Southampton', 'Ipswich Town', 'West Brom'],
  Europe: ['Ajax', 'PSV', 'Feyenoord', 'Benfica', 'Porto', 'Sporting CP', 'Lille', 'Lyon', 'Marseille', 'Monaco', 'Rennes', 'Bayer Leverkusen', 'Eintracht Frankfurt', 'Freiburg', 'RB Leipzig', 'Real Sociedad', 'Villarreal', 'Real Betis', 'Sevilla', 'Atalanta', 'Roma', 'Fiorentina', 'Club Brugge', 'Anderlecht', 'Celtic', 'Rangers', 'Red Bull Salzburg', 'Bodø/Glimt', 'FC Copenhagen'],
  'South America': ['Flamengo', 'Palmeiras', 'São Paulo', 'River Plate', 'Boca Juniors', 'Estudiantes', 'Peñarol', 'Atlético Nacional'],
};

const POSITIONS = [
  ['Goalkeeper', 3],
  ['Defender', 8],
  ['Midfielder', 8],
  ['Attacker', 6],
];

const SEASON_START = Date.UTC(2026, 7, 22); // Sat 22 Aug 2026
const BREAKS_AFTER = new Set([3, 7, 11, 28]); // international breaks
const KICKOFFS = [
  [0, 11, 30], [0, 14, 0], [0, 14, 0], [0, 14, 0], [0, 14, 0], [0, 16, 30],
  [1, 13, 0], [1, 13, 0], [1, 15, 30], [2, 19, 0],
]; // [days after Saturday, hour UTC, minute]

class DemoProvider {
  constructor({ season }) {
    this.season = season;
    this.name = 'demo';
    this.build();
  }

  build() {
    const r = rng(20262027);
    this.teams = TEAMS.map(([name, short, strength], i) => ({ id: i + 1, name, short, strength }));
    this.players = [];
    let pid = 1000;
    const usedNames = new Set();
    for (const team of this.teams) {
      const numbers = new Set();
      for (const [position, count] of POSITIONS) {
        for (let k = 0; k < count; k++) {
          const nationality = weighted(r, NATIONS, (n) => NATION_WEIGHTS[n]);
          const [firsts, lasts] = NAMES[nationality];
          let name;
          let tries = 0;
          do name = `${pick(r, firsts)} ${pick(r, lasts)}`;
          while (usedNames.has(name) && ++tries < 30);
          if (usedNames.has(name)) name = `${pick(r, firsts)} ${pick(r, NAMES.England[1])}-${pick(r, lasts)}`;
          usedNames.add(name);
          let number;
          if (position === 'Goalkeeper') number = [1, 13, 31][k];
          else {
            const prefs = { Defender: [2, 3, 4, 5, 6, 12, 15, 16, 22, 24, 26, 33], Midfielder: [6, 8, 10, 14, 16, 17, 18, 20, 21, 23, 25, 28], Attacker: [7, 9, 10, 11, 19, 27, 29, 30, 32] }[position];
            const free = prefs.filter((n) => !numbers.has(n));
            number = free.length && r() < 0.85 ? pick(r, free) : between(r, 34, 72);
            while (numbers.has(number)) number++;
          }
          numbers.add(number);
          // First-choice players are better; depth players are rotated in.
          const quality = Math.min(1, Math.max(0.2, team.strength * 0.6 + 0.4 - k * 0.06 + gauss(r) * 0.08));
          const age = k > count - 2 && r() < 0.6 ? between(r, 18, 21) : between(r, 20, 34);
          this.players.push({ id: pid++, teamId: team.id, name, number, position, nationality, age, quality, depth: k, career: null });
        }
      }
    }
    for (const p of this.players) p.career = this.makeCareer(p, rng(p.id * 7919));
    this.fixtures = this.makeFixtures(r);
    this.matchLines = new Map(); // fixtureId -> { playerId: line }
    for (const f of this.fixtures) this.simulate(f);
  }

  makeCareer(p, r) {
    const team = this.teams.find((t) => t.id === p.teamId);
    const joined = this.season - Math.min(p.age - 17, between(r, 0, 5));
    const career = [{ team: team.name, from: joined, to: this.season }];
    let year = joined;
    const debut = this.season - (p.age - 18);
    const region = p.nationality === 'England' || p.nationality === 'Wales' || p.nationality === 'Scotland' || p.nationality === 'Republic of Ireland'
      ? 'England'
      : ['Brazil', 'Argentina', 'Uruguay', 'Colombia'].includes(p.nationality) ? 'South America' : 'Europe';
    while (year > debut + 1) {
      const len = between(r, 1, 4);
      const from = Math.max(debut, year - len);
      const pool = region === 'England' || r() < 0.3 ? OTHER_CLUBS.England : r() < 0.6 ? OTHER_CLUBS.Europe : OTHER_CLUBS[region] || OTHER_CLUBS.Europe;
      let club = pick(r, pool);
      if (club === career[career.length - 1].team) club = pick(r, OTHER_CLUBS.Europe);
      career.push({ team: club, from, to: year - 1 >= from ? year - 1 : from, loan: r() < 0.15 });
      year = from;
    }
    return career;
  }

  makeFixtures(r) {
    // Round-robin schedule (circle method), then the reverse fixtures.
    const ids = this.teams.map((t) => t.id);
    const order = ids.slice().sort(() => r() - 0.5);
    const n = order.length;
    const first = [];
    for (let round = 0; round < n - 1; round++) {
      const pairs = [];
      for (let i = 0; i < n / 2; i++) {
        const a = order[i];
        const b = order[n - 1 - i];
        pairs.push(round % 2 === 0 ? [a, b] : [b, a]);
      }
      first.push(pairs);
      order.splice(1, 0, order.pop());
    }
    const rounds = first.concat(first.map((pairs) => pairs.map(([a, b]) => [b, a])));
    const fixtures = [];
    let week = 0;
    let fid = 1;
    rounds.forEach((pairs, i) => {
      const saturday = SEASON_START + week * 7 * 86400000;
      pairs.forEach(([h, a], j) => {
        const [d, hh, mm] = KICKOFFS[j % KICKOFFS.length];
        const date = new Date(saturday + d * 86400000 + (hh * 60 + mm) * 60000);
        fixtures.push({ id: fid++, round: i + 1, date: date.toISOString(), homeId: h, awayId: a });
      });
      week += BREAKS_AFTER.has(i + 1) ? 2 : 1;
    });
    return fixtures;
  }

  pickXI(teamId, r) {
    const squad = this.players.filter((p) => p.teamId === teamId);
    const choose = (pos, n) => {
      const pool = squad.filter((p) => p.position === pos).map((p) => ({ p, score: p.quality + r() * 0.35 - (r() < 0.07 ? 1 : 0) }));
      pool.sort((a, b) => b.score - a.score);
      return { starters: pool.slice(0, n).map((x) => x.p), bench: pool.slice(n).map((x) => x.p) };
    };
    const gk = choose('Goalkeeper', 1);
    const df = choose('Defender', 4);
    const mf = choose('Midfielder', 3);
    const fw = choose('Attacker', 3);
    const starters = [...gk.starters, ...df.starters, ...mf.starters, ...fw.starters];
    const bench = [...df.bench, ...mf.bench, ...fw.bench].sort((a, b) => b.quality - a.quality).slice(0, 7);
    const minutes = new Map(starters.map((p) => [p.id, 90]));
    const subs = between(r, 3, 5);
    const outfield = starters.slice(1);
    minutes.subsOn = new Set();
    for (let i = 0; i < subs && bench.length; i++) {
      const on = bench.splice(Math.floor(r() * Math.min(4, bench.length)), 1)[0];
      const off = weighted(r, outfield.filter((p) => minutes.get(p.id) === 90), (p) => (p.position === 'Attacker' ? 3 : p.position === 'Midfielder' ? 2 : 1));
      if (!off) break;
      const minute = between(r, 55, 88);
      minutes.set(off.id, minute);
      minutes.set(on.id, 90 - minute);
      minutes.subsOn.add(on.id);
    }
    return minutes;
  }

  simulate(f) {
    const r = rng(f.id * 104729 + 17);
    const home = this.teams.find((t) => t.id === f.homeId);
    const away = this.teams.find((t) => t.id === f.awayId);
    const lambda = (a, b, bonus) => Math.min(3.3, Math.max(0.25, 1.35 + (a.strength - b.strength) * 1.9 + bonus));
    const hg = poisson(r, lambda(home, away, 0.22));
    const ag = poisson(r, lambda(away, home, -0.1));
    f.homeGoals = hg;
    f.awayGoals = ag;
    const lines = {};
    const sides = [
      { team: home, gf: hg, ga: ag, minutes: this.pickXI(home.id, r) },
      { team: away, gf: ag, ga: hg, minutes: this.pickXI(away.id, r) },
    ];
    for (const side of sides) {
      const ids = [...side.minutes.keys()];
      const ps = ids.map((id) => this.players.find((p) => p.id === id));
      for (const p of ps) {
        const min = side.minutes.get(p.id);
        const k = min / 90;
        const pos = p.position;
        const q = p.quality;
        lines[p.id] = {
          teamId: side.team.id,
          minutes: min,
          substitute: side.minutes.subsOn.has(p.id),
          goals: 0,
          assists: 0,
          shots: poisson(r, k * q * { Goalkeeper: 0, Defender: 0.5, Midfielder: 1.2, Attacker: 2.4 }[pos]),
          shotsOn: 0,
          keyPasses: poisson(r, k * q * { Goalkeeper: 0.05, Defender: 0.5, Midfielder: 1.6, Attacker: 1.2 }[pos]),
          passes: Math.round(k * (q * 0.6 + 0.6) * { Goalkeeper: 28, Defender: 52, Midfielder: 55, Attacker: 24 }[pos] + gauss(r) * 6 * k),
          tackles: poisson(r, k * { Goalkeeper: 0, Defender: 2.1, Midfielder: 2.0, Attacker: 0.7 }[pos]),
          interceptions: poisson(r, k * { Goalkeeper: 0.2, Defender: 1.4, Midfielder: 1.0, Attacker: 0.3 }[pos]),
          duelsWon: poisson(r, k * (q + 0.4) * { Goalkeeper: 0.6, Defender: 4.5, Midfielder: 4.2, Attacker: 3.8 }[pos]),
          dribbles: poisson(r, k * q * { Goalkeeper: 0, Defender: 0.3, Midfielder: 0.9, Attacker: 1.6 }[pos]),
          saves: 0,
          conceded: 0,
          yellow: r() < k * { Goalkeeper: 0.03, Defender: 0.15, Midfielder: 0.16, Attacker: 0.09 }[pos] ? 1 : 0,
          red: r() < k * 0.006 ? 1 : 0,
          rating: null,
        };
        if (lines[p.id].passes < 0) lines[p.id].passes = 0;
      }
      const outfield = ps.filter((p) => p.position !== 'Goalkeeper');
      for (let g = 0; g < side.gf; g++) {
        const scorer = weighted(r, outfield, (p) => p.quality * (side.minutes.get(p.id) / 90) * { Defender: 0.55, Midfielder: 2.2, Attacker: 5.5 }[p.position]);
        lines[scorer.id].goals++;
        if (r() < 0.76) {
          const others = outfield.filter((p) => p.id !== scorer.id);
          const assister = weighted(r, others, (p) => p.quality * (side.minutes.get(p.id) / 90) * { Defender: 1.4, Midfielder: 3.8, Attacker: 2.6 }[p.position]);
          lines[assister.id].assists++;
        }
      }
      for (const p of ps) {
        const l = lines[p.id];
        l.shots = Math.max(l.shots, l.goals);
        l.shotsOn = Math.min(l.shots, l.goals + poisson(r, Math.max(0, l.shots - l.goals) * 0.35));
      }
      side.shotsOn = ps.reduce((s, p) => s + lines[p.id].shotsOn, 0);
    }
    // Goalkeeper saves come from the other side's shots on target.
    sides.forEach((side, i) => {
      const opp = sides[1 - i];
      for (const [id, min] of side.minutes) {
        const p = this.players.find((x) => x.id === id);
        if (p.position !== 'Goalkeeper') continue;
        lines[id].conceded = side.ga;
        lines[id].saves = Math.max(0, Math.round((opp.shotsOn - side.ga) * (min / 90)));
      }
    });
    // Match ratings on a 10-point scale.
    for (const side of sides) {
      const result = side.gf > side.ga ? 0.3 : side.gf < side.ga ? -0.35 : 0;
      for (const [id, min] of side.minutes) {
        if (min < 10) continue;
        const p = this.players.find((x) => x.id === id);
        const l = lines[id];
        let rt = 6.35 + p.quality * 0.5 + result + l.goals * 0.95 + l.assists * 0.65 + l.keyPasses * 0.1 + l.tackles * 0.06 + l.interceptions * 0.05 + l.dribbles * 0.07 - l.yellow * 0.2 - l.red * 1.2;
        if (p.position === 'Goalkeeper') rt += l.saves * 0.18 - side.ga * 0.22 + (side.ga === 0 ? 0.45 : 0);
        if (p.position === 'Defender') rt += side.ga === 0 ? 0.4 : -side.ga * 0.12;
        rt += gauss(r) * 0.3;
        if (min < 30) rt = 6.4 + (rt - 6.4) * 0.6;
        l.rating = Math.round(Math.min(10, Math.max(4.8, rt)) * 10) / 10;
      }
    }
    this.matchLines.set(f.id, lines);
  }

  // ---------- public API (same shapes as the API-Football provider) ----------

  isPlayed(f, now = Date.now()) {
    return Date.parse(f.date) + 115 * 60000 < now;
  }

  teamRef(id) {
    const t = this.teams.find((x) => x.id === id);
    return { id: t.id, name: t.name, short: t.short, logo: null };
  }

  async getTeams() {
    return this.teams.map((t) => this.teamRef(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getFixtures() {
    const now = Date.now();
    return this.fixtures.map((f) => {
      const played = this.isPlayed(f, now);
      const live = !played && Date.parse(f.date) < now;
      return {
        id: f.id,
        date: f.date,
        round: f.round,
        status: played ? 'finished' : live ? 'live' : 'scheduled',
        elapsed: live ? Math.min(90, Math.floor((now - Date.parse(f.date)) / 60000)) : null,
        venue: null,
        home: this.teamRef(f.homeId),
        away: this.teamRef(f.awayId),
        homeGoals: played ? f.homeGoals : null,
        awayGoals: played ? f.awayGoals : null,
      };
    });
  }

  async getStandings() {
    const table = new Map(this.teams.map((t) => [t.id, { team: this.teamRef(t.id), played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0, results: [] }]));
    const played = this.fixtures.filter((f) => this.isPlayed(f));
    for (const f of played) {
      const h = table.get(f.homeId);
      const a = table.get(f.awayId);
      for (const [row, gf, ga] of [[h, f.homeGoals, f.awayGoals], [a, f.awayGoals, f.homeGoals]]) {
        row.played++;
        row.gf += gf;
        row.ga += ga;
        const res = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
        row.results.push(res);
        if (res === 'W') { row.won++; row.points += 3; }
        else if (res === 'D') { row.drawn++; row.points += 1; }
        else row.lost++;
      }
    }
    const rows = [...table.values()].map((row) => ({ ...row, gd: row.gf - row.ga, form: row.results.slice(-5) }));
    rows.sort((x, y) => y.points - x.points || y.gd - x.gd || y.gf - x.gf || x.team.name.localeCompare(y.team.name));
    return rows.map(({ results, ...row }, i) => ({ rank: i + 1, ...row }));
  }

  async getSquad(teamId) {
    const played = this.fixtures.filter((f) => this.isPlayed(f));
    return this.players
      .filter((p) => p.teamId === Number(teamId))
      .map(({ id, name, number, position, nationality, age }) => {
        let starts = 0;
        let minutes = 0;
        let goals = 0;
        let assists = 0;
        let rSum = 0;
        let rN = 0;
        for (const f of played) {
          const l = this.matchLines.get(f.id)[id];
          if (!l) continue;
          minutes += l.minutes;
          goals += l.goals;
          assists += l.assists;
          if (l.rating != null) { rSum += l.rating; rN++; }
          if (!l.substitute) starts++;
        }
        const rating = rN ? rSum / rN : null;
        return { id, name, number, position, nationality, age, photo: null, starts, minutes, goals, assists, rating };
      });
  }

  seasonStats(playerId, played) {
    const s = emptyStats();
    let ratingSum = 0;
    let rated = 0;
    for (const f of played) {
      const l = this.matchLines.get(f.id)[playerId];
      if (!l) continue;
      s.appearances++;
      for (const key of ['minutes', 'goals', 'assists', 'shots', 'shotsOn', 'keyPasses', 'passes', 'tackles', 'interceptions', 'duelsWon', 'dribbles', 'saves', 'conceded', 'yellow', 'red']) s[key] += l[key];
      if (l.rating != null) {
        ratingSum += l.rating;
        rated++;
      }
    }
    s.rating = rated ? Math.round((ratingSum / rated) * 100) / 100 : null;
    return s;
  }

  async getPlayer(playerId) {
    const id = Number(playerId);
    const p = this.players.find((x) => x.id === id);
    if (!p) throw Object.assign(new Error('Player not found'), { status: 404 });
    const played = this.fixtures.filter((f) => this.isPlayed(f));
    const all = this.players.map((x) => ({ id: x.id, position: x.position, stats: this.seasonStats(x.id, played) }));
    const matches = played
      .filter((f) => f.homeId === p.teamId || f.awayId === p.teamId)
      .map((f) => {
        const home = f.homeId === p.teamId;
        const gf = home ? f.homeGoals : f.awayGoals;
        const ga = home ? f.awayGoals : f.homeGoals;
        const line = this.matchLines.get(f.id)[id];
        return {
          fixtureId: f.id,
          date: f.date,
          round: f.round,
          opponent: this.teamRef(home ? f.awayId : f.homeId).name,
          home,
          score: `${gf}–${ga}`,
          result: gf > ga ? 'W' : gf < ga ? 'L' : 'D',
          played: !!line,
          ...(line || {}),
        };
      })
      .reverse();
    return {
      id,
      name: p.name,
      fullName: p.name,
      photo: null,
      age: p.age,
      nationality: p.nationality,
      position: p.position,
      number: p.number,
      team: this.teamRef(p.teamId),
      stats: all.find((x) => x.id === id).stats,
      ranks: computeRanks(id, all),
      matches,
      career: p.career,
    };
  }

  warm() {}
}

module.exports = DemoProvider;
