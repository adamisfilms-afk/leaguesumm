'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const Cache = require('./lib/cache');
const { STAT_DEFS, currentSeason, seasonLabel } = require('./lib/stats');
const DemoProvider = require('./lib/providers/demo');
const ApiFootballProvider = require('./lib/providers/apiFootball');

// Load a .env file if there is one (KEY=value per line), without a dependency.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}

const PORT = Number(process.env.PORT) || 4400;
const SEASON = Number(process.env.SEASON) || currentSeason();
const KEY = process.env.API_FOOTBALL_KEY;
const PUBLIC = path.join(__dirname, 'public');

const provider = KEY
  ? new ApiFootballProvider({ key: KEY, season: SEASON, cache: new Cache(path.join(__dirname, '.cache')) })
  : new DemoProvider({ season: SEASON });

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const routes = [
  [/^\/api\/meta$/, () => ({ provider: provider.name, season: SEASON, seasonLabel: seasonLabel(SEASON), stats: STAT_DEFS })],
  [/^\/api\/teams$/, () => provider.getTeams()],
  [/^\/api\/teams\/(\d+)\/squad$/, (m) => provider.getSquad(m[1])],
  [/^\/api\/players\/(\d+)$/, (m, q) => provider.getPlayer(m[1], q.get('team'))],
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
  console.log(`Season ${seasonLabel(SEASON)} · data: ${KEY ? 'API-Football (live)' : 'sample data (set API_FOOTBALL_KEY for live data)'}`);
  provider.warm();
});
server.listen(port);
