'use strict';

// Stats shown in the player modal, in display order.
// `rank: true` means the player is ranked against every other player in the league.
const STAT_DEFS = [
  { key: 'appearances', label: 'Appearances', rank: true },
  { key: 'minutes', label: 'Minutes', rank: true },
  { key: 'goals', label: 'Goals', rank: true },
  { key: 'assists', label: 'Assists', rank: true },
  { key: 'shots', label: 'Shots', rank: true },
  { key: 'shotsOn', label: 'Shots on target', rank: true },
  { key: 'keyPasses', label: 'Key passes', rank: true },
  { key: 'passes', label: 'Passes', rank: true },
  { key: 'tackles', label: 'Tackles', rank: true },
  { key: 'interceptions', label: 'Interceptions', rank: true },
  { key: 'duelsWon', label: 'Duels won', rank: true },
  { key: 'dribbles', label: 'Dribbles', rank: true },
  { key: 'saves', label: 'Saves', rank: true, gkOnly: true },
  { key: 'conceded', label: 'Goals conceded', rank: false, gkOnly: true },
  { key: 'yellow', label: 'Yellow cards', rank: false },
  { key: 'red', label: 'Red cards', rank: false },
  { key: 'rating', label: 'Average rating', rank: true, minApps: 3 },
];

function emptyStats() {
  const s = {};
  for (const d of STAT_DEFS) s[d.key] = 0;
  s.rating = null;
  return s;
}

// Ranks one player against the whole league for every ranked stat.
// Uses competition ranking: tied players share the same rank.
// Only players who have played count, and the rating rank needs a few
// appearances so one good cameo doesn't top the list.
function computeRanks(playerId, allPlayers, defs = STAT_DEFS) {
  const ranks = {};
  for (const def of defs) {
    if (!def.rank) continue;
    const pool = allPlayers.filter(
      (p) =>
        p.stats &&
        p.stats.minutes > 0 &&
        (!def.minApps || p.stats.appearances >= def.minApps) &&
        (!def.gkOnly || p.position === 'Goalkeeper') &&
        p.stats[def.key] != null
    );
    const me = pool.find((p) => String(p.id) === String(playerId));
    if (!me) {
      ranks[def.key] = { rank: null, of: pool.length };
      continue;
    }
    const mine = me.stats[def.key];
    const better = pool.filter((p) => p.stats[def.key] > mine).length;
    // How the player compares with others in his position (0–100). Ties
    // count half, so a defender on 0 goals like most defenders lands mid-low
    // rather than at the top or bottom.
    const peers = pool.filter((p) => p.position === me.position);
    ranks[def.key] = { rank: better + 1, of: pool.length, posPct: percentile(mine, peers, def.key), posOf: peers.length };
  }
  return ranks;
}

function percentile(value, pool, key) {
  if (pool.length < 2) return null;
  let below = 0;
  let equal = 0;
  for (const p of pool) {
    const v = p.stats[key];
    if (v < value) below++;
    else if (v === value) equal++;
  }
  return Math.round(((below + (equal - 1) / 2) / (pool.length - 1)) * 100);
}

// API-Football names a season by the year it starts (2026 = 2026/27).
function currentSeason(now = new Date()) {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? y : y - 1;
}

function seasonLabel(season) {
  return `${season}/${String((season + 1) % 100).padStart(2, '0')}`;
}

// Match-by-match table columns for providers that have shots and ratings.
const MATCH = {
  extra: [
    { key: 'shots', label: 'Shots', outfield: true },
    { key: 'saves', label: 'Saves', gk: true },
  ],
  rating: { key: 'rating', label: 'Rating', decimals: 1, highlight: 7.5 },
  ratingNote: null,
};

// Columns in the squad list for providers with match ratings.
const SQUAD_COLS = [
  { key: 'starts', label: 'Starts', title: 'Starts this season' },
  { key: 'goals', label: 'G', title: 'Goals' },
  { key: 'assists', label: 'A', title: 'Assists' },
  { key: 'rating', label: 'Rtg', title: 'Average match rating', decimals: 1 },
];

module.exports = { STAT_DEFS, MATCH, SQUAD_COLS, emptyStats, computeRanks, currentSeason, seasonLabel };
