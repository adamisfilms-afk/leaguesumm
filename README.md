# Premier League companion

A minimal site for learning and following the Premier League.

- **Squads**: pick one club, or two side by side. Each club shows its table position and record (points, played, W/D/L, goal difference, last five results). Players are listed by position, most starts first, with a flag for their nationality and their starts, goals, assists and average FPL points per game. Click a player to see:
  - their season stats as a list, best area first. Each stat is coloured green, orange or red by whether the player is in the top, middle or bottom third of players in his position, and shows his rank in the whole league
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

Choose the source with `DATA_SOURCE` in a `.env` file next to `server.js`:

| `DATA_SOURCE` | Key needed | What you get |
| --- | --- | --- |
| `fpl` (default) | none | **The current season**, from the official Fantasy Premier League API. |
| `api-football` | `API_FOOTBALL_KEY` | [API-Football](https://www.api-football.com/): shirt numbers, shots, passes, 0–10 match ratings and full career history. The free plan only covers past seasons (set `SEASON=2024`, for example). |
| `demo` | none | Real club names with **made-up** players and results, labelled "Sample data". |

### FPL (default)

Covers squads, positions, nationality, age and this season's stats, including expected goals and defensive stats. Every stat is ranked against the whole league. It also has the match-by-match log, past Premier League seasons, fixtures and the table, which is worked out from results.

FPL has no shots, passes, previous clubs or 0–10 match ratings, and no shirt numbers (see below). The match log uses **BPS** (FPL's bonus points system, which scores each player's whole performance in a match) as the rating.

**Optional: official table.** The table worked out from results is wrong only when a club has a points deduction. For the official one, get a free key at https://www.football-data.org/client/register and add it to `.env`:

```
FOOTBALL_DATA_KEY=your-key-here
```

If that request ever fails, the site falls back to the table worked out from results.

FPL data is cached for 5–15 minutes, so stats update shortly after each match.

### Shirt numbers

FPL doesn't provide shirt numbers, so the site fills them in from two places:

1. **[TheSportsDB](https://www.thesportsdb.com/)**, a crowd-edited sports database. Each club's numbers are fetched once a day. A number is used only when TheSportsDB's player matches the FPL player by date of birth or by name at the same club. It's dropped if it clashes with a teammate's number.
   - **Free key (the default):** returns only the first 10 players of each club alphabetically, so expect roughly a third of each squad to have numbers.
   - **Paid key:** returns full squads. To use one, add `THESPORTSDB_KEY=your-key` to `.env`.
2. **`shirt-numbers.json`** in the project folder, for anything missing or wrong. Numbers here always win, and edits show up on the next page load without a restart:

   ```json
   {
     "Arsenal": { "Bukayo Saka": 7, "Declan Rice": 41 },
     "Liverpool": { "Virgil": 4 }
   }
   ```

   Use the club and player names exactly as the site shows them.

TheSportsDB rate-limits quickly, so the first visit to each club can take a few seconds longer. After that the numbers are cached for a day. To turn it off and use only your file, set `THESPORTSDB=off` in `.env`.

Other free sources were checked and don't work: football-data.org's free plan has no shirt numbers, Wikidata records very few, and the Premier League website's data feed only accepts requests from its own site.

### API-Football

```
DATA_SOURCE=api-football
API_FOOTBALL_KEY=your-key-here
SEASON=2024
```

Responses are cached in `.cache/`. Table and fixtures are cached for 10 minutes, squads for 12 hours, and league-wide stats for 6 hours (about 40 requests). Finished match stats are kept for good. The first player you open from a club fetches that club's finished matches, one request each.

All keys stay on the server and are never sent to the browser.

## Layout

```
server.js                    static files + JSON API (/api/...)
lib/stats.js                 stat list, league ranking, season helpers
lib/cache.js                 memory + disk cache
lib/providers/demo.js        generated sample season
lib/providers/fpl.js         live data from FPL (+ football-data.org table)
lib/providers/apiFootball.js live data from API-Football
public/                      the front end (plain HTML, CSS, JS)
public/flags/                flag images from flag-icons (MIT licence)
lib/countries.js             country name → flag code
lib/shirtNumbers.js          shirt numbers from TheSportsDB + shirt-numbers.json
```
