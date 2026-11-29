'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const Cache = require('./lib/cache');
const { STAT_DEFS, MATCH, SQUAD_COLS, currentSeason, seasonLabel } = require('./lib/stats');
const DemoProvider = require('./lib/providers/demo');
const ApiFootballProvider = require('./lib/providers/apiFootball');
const FplProvider = require('./lib/providers/fpl');
const { flagCode } = require('./lib/countries');
const ShirtNumbers = require('./lib/shirtNumbers');

// Load a .env file if there is one (KEY=value per line), without a dependency.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}

const PORT = Number(process.env.PORT) || 4400;
const PUBLIC = path.join(__dirname, 'public');
const cache = new Cache(path.join(__dirname, '.cache'));

// Data source: DATA_SOURCE=fpl (default) | api-football | demo
const SOURCE = (process.env.DATA_SOURCE || 'fpl').toLowerCase();
let provider;
if (SOURCE === 'demo') {
  provider = new DemoProvider({ season: Number(process.env.SEASON) || currentSeason() });
} else if (SOURCE === 'api-football') {
  if (!process.env.API_FOOTBALL_KEY) throw new Error('DATA_SOURCE=api-football needs API_FOOTBALL_KEY');
  provider = new ApiFootballProvider({ key: process.env.API_FOOTBALL_KEY, season: Number(process.env.SEASON) || currentSeason(), cache });
} else if (SOURCE === 'fpl') {
  // FPL always serves the current season, so SEASON doesn't apply.
  provider = new FplProvider({ season: currentSeason(), cache, footballDataKey: process.env.FOOTBALL_DATA_KEY });
} else {
  throw new Error(`Unknown DATA_SOURCE "${SOURCE}" (use fpl, api-football or demo)`);
}
const SOURCE_LABEL = {
  fpl: `Fantasy Premier League${process.env.FOOTBALL_DATA_KEY ? ' + football-data.org table' : ''}`,
  'api-football': 'API-Football',
  demo: 'sample data (made up)',
}[provider.name];

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const withFlag = (p) => ({ ...p, flag: flagCode(p.nationality) });

// Fills in shirt numbers the data source doesn't have (FPL has none).
const shirtNumbers = new ShirtNumbers({
  cache,
  file: path.join(__dirname, 'shirt-numbers.json'),
  useTheSportsDb: process.env.THESPORTSDB !== 'off',
  theSportsDbKey: process.env.THESPORTSDB_KEY || '123',
});

async function squadFor(teamId) {
  const [squad, teams] = await Promise.all([provider.getSquad(teamId), provider.getTeams()]);
  const team = teams.find((t) => String(t.id) === String(teamId));
  return (await shirtNumbers.apply(team?.name, squad)).map(withFlag);
}

async function playerFor(id, teamParam) {
  const p = await provider.getPlayer(id, teamParam);
  const teamId = p.team?.id ?? teamParam;
  if (p.number == null && teamId) {
    const squad = await squadFor(teamId).catch(() => []);
    const me = squad.find((x) => String(x.id) === String(id));
    if (me) p.number = me.number;
  }
  return withFlag(p);
}

const routes = [
  [
    /^\/api\/meta$/,
    () => ({
      provider: provider.name,
      source: SOURCE_LABEL,
      season: provider.season,
      seasonLabel: seasonLabel(provider.season),
      stats: provider.statDefs || STAT_DEFS,
      match: provider.match || MATCH,
      squadCols: provider.squadCols || SQUAD_COLS,
      careerNote: provider.careerNote || null,
    }),
  ],
  [/^\/api\/teams$/, () => provider.getTeams()],
  [/^\/api\/teams\/(\d+)\/squad$/, (m) => squadFor(m[1])],
  [/^\/api\/players\/(\d+)$/, (m, q) => playerFor(m[1], q.get('team'))],
  [/^\/api\/standings$/, () => provider.getStandings()],
  [/^\/api\/fixtures$/, () => provider.getFixtures()],
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    for (const [re, handler] of routes) {
      const m = url.pathname.match(re);
      if (!m) continue;
      try {
        return send(res, 200, await handler(m, url.searchParams));
      } catch (err) {
        console.error(url.pathname, err);
        return send(res, err.status || 502, { error: err.message });
      }
    }
    return send(res, 404, { error: 'Not found' });
  }

  const file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, data) => {
    if (err) {
      // Single-page app: unknown paths get the page itself.
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) => (e2 ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, html, MIME['.html'])));
    }
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
});

// If the port is taken, try the next one (up to 10 times).
let port = PORT;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && port < PORT + 10) {
    console.log(`Port ${port} is in use, trying ${port + 1}…`);
    server.listen(++port);
  } else {
    throw err;
  }
});
server.on('listening', () => {
  console.log(`Premier League companion on http://localhost:${server.address().port}`);
  console.log(`Season ${seasonLabel(provider.season)} · data: ${SOURCE_LABEL}`);
  provider.warm();
});
server.listen(port);
