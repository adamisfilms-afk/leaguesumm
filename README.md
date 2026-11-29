# Premier League companion

A minimal site for learning and following the Premier League.

- **Squads**: pick one club, or two side by side. Each player shows shirt number, name, position and nationality. Click a player to see:
  - their season stats, each ranked against every other player in the league
  - a match-by-match table with minutes, goals, assists and a rating for every game
  - the clubs they have played for
- **Table**: the current league table with recent form. Click a club to open its squad.
- **Fixtures**: one matchweek at a time, or every fixture for one club.

The design is grey and close to monochrome. It follows your system's light or dark mode.

## Run it

Needs Node 18 or newer. There are no dependencies to install.

```bash
npm start
```

Then open http://localhost:4400. If that port is busy the server moves to the next free one (4401, 4402, …) and prints the address it used. To choose a port yourself, set `PORT`, e.g. `PORT=8123 npm start`.

## Data

The site has two data sources:

| Mode | When | What you get |
| --- | --- | --- |
| **Sample data** | no API key set | Real club names with **made-up** players, results and stats, labelled "Sample data" in the header. The season follows the real calendar: matches whose kickoff has passed count as played. |
| **Live data** | `API_FOOTBALL_KEY` set | Real squads, stats, ratings, fixtures and career history from [API-Football](https://www.api-football.com/). |

To use live data, get a key from API-Football, then either export it or put it in a `.env` file next to `server.js`:

```
API_FOOTBALL_KEY=your-key-here
# optional: the season's start year, e.g. 2026 for 2026/27 (defaults to the current season)
SEASON=2026
```

The key stays on the server and is never sent to the browser.

### API usage

Responses are cached in memory and in `.cache/` so you don't use up your quota:

| Data | Cached for |
| --- | --- |
| Table, fixtures | 10 minutes |
| Squads | 12 hours |
| Every league player's season stats (used for the rankings, ~40 requests) | 6 hours |
| Player stats from a finished match | for good |
| Career history | 7 days |

The first time a player modal opens for a club, it fetches that club's finished matches one request each. After that the whole squad loads from the cache. The league-wide stats used for rankings start downloading when the server starts.

API-Football's free plan has a small daily allowance and may not cover the current season. A paid plan works best for live data. If the per-minute limit is hit, the server waits for it to reset rather than failing.

## Layout

```
server.js                    static files + JSON API (/api/...)
lib/stats.js                 stat list, league ranking, season helpers
lib/cache.js                 memory + disk cache
lib/providers/demo.js        generated sample season
lib/providers/apiFootball.js live data from API-Football
public/                      the front end (plain HTML, CSS, JS)
```
