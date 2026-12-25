# BusRadar Mumbai

A Flightradar-style map of Mumbai's BEST buses. Positions come from the **timetable**, not GPS (the app says so). It is a static site: no server, no database. Each phone downloads about 0.8 MB and works out where the buses are itself.

## Commands

| | |
|---|---|
| `npm test` | Unit tests: timetable maths, GTFS converter, data checks (about 1 second) |
| `npm run validate` | Safety-check the files in `data/` |
| `npm run build` | Build `dist/` (hashed filenames, service worker, headers) |
| `npm run preview` | Build and serve `dist/` at http://localhost:8765 with the production headers |
| `npm run test:e2e` | Browser tests on a phone and a desktop viewport, including offline mode |
| `npm run update` | Download the latest timetable and rebuild `data/` (add `--dry-run` to only check) |
| `npm run budget` | Fail if the built site is heavier than agreed (run after build; CI does this) |
| `npm run vitals` | Speed report from real visitors (see Speed analytics) |
| `npm run deploy` | Build and publish to Cloudflare Pages (run `npx wrangler login` once first) |

Needs Node 22 or newer. To work on the app without building, serve the folder (`python -m http.server`) and open `index.html`; the service worker only exists in built copies.

## How the pieces fit

```
index.html  app.js  core.js      the app. core.js is the pure maths (tested on its own)
data/*.json                      stops, roads, trips, land, meta  (rebuilt by scripts/update-gtfs.js)
scripts/build.js                 dist/ for Cloudflare: hashed files, inlined fonts, sw.js, _headers
scripts/update-gtfs.js           GTFS feed  ->  data/   (uses lib/convert.js, lib/validate.js)
test/*.test.js                   unit tests          test/e2e/*.spec.js   browser tests
.github/workflows                ci.yml (every push)  update-timetable.yml (every Monday)
```

## The timetable updater

`scripts/update-gtfs.js` downloads `gtfs_compat.zip` from [croyla/mumbai-gtfs](https://github.com/croyla/mumbai-gtfs), keeps the BEST agency, and writes `data/`:

- **One pattern per route and stop sequence**, with running times and weekday start times.
- **Map lines are reused.** The feed has no shapes, so the road lines in `data/roads.json` are kept and matched to each pair of stops (exact match, then reversed, then a road starting and ending within 60 m). A stop pair with no known line is looked up with a routing service (next section). If that is switched off or fails, it becomes a straight line, which is counted in the report.
- **It refuses bad data.** If the new data fails `lib/validate.js`, or more than 15% of segments would be straight lines, or routes/stops drop by more than 20%, nothing is written and it exits with an error. `--force` overrides.
- It was checked against the November 2026 feed: all 750 patterns, 5,032 stops, running times, start times and road lines match the original data exactly.

**Holidays are not applied** (`calendar_dates.txt` is ignored), as the About box says.

### Street paths for new stops

When a stop pair has no map line, the updater asks an OSRM routing service for the street path between the two stops and stores it in `data/roads.json`, so buses follow roads instead of cutting across buildings.

| Option | What it does |
|---|---|
| `--no-route` | never contact a routing service; those pairs stay straight |
| `--router-url URL` (or `OSRM_URL`) | which OSRM server to use. Default is the public demo server |
| `--max-routes N` | look up at most N pairs per run, most-used first (default 1000, about 1 per second) |
| `--reroute-straight` | also replace the old straight placeholder roads (2 points, 100 m or longer) |

- **What is sent:** only the two stop coordinates of each pair, with a generic User-Agent. No app name, no user data.
- **What is trusted:** a path is used only if both stops are within 150 m of a road and the path is no more than 3x the straight distance (or 1 km longer). Otherwise the pair stays straight. The ends are pinned to the real stops.
- **What is remembered:** pairs where the router had nothing better (no route, or the street really is straight) go in `data/route-checked.json` and are not asked again. Delete that file to retry them. If the service is down, nothing is remembered and the next run tries again.
- **Checked against real data:** on 25 roads that already had real geometry, OSRM's path was a median 3 m away with lengths within 1%. After replacing 40 well-used roads with straight lines, the updater restored all 40 with a median deviation of 3.3 m (worst 229 m, where OSRM chose a different street).
- **Be kind to the public server.** It is meant for light use. For the one-off job of replacing all old straight lines (about 1,800 pairs, 35 minutes) either run `--reroute-straight` in a few batches, or point `--router-url` at your own OSRM instance with the Mumbai extract. The weekly workflow only asks about pairs that are genuinely new, so it makes few requests.
- **One-way streets:** each direction of a stop pair is routed on its own, so a bus is not sent against traffic.

## Automation (GitHub Actions)

These need this folder to be the root of its own GitHub repository (`.github/` must be at the top).

- **ci.yml** runs on every push and pull request: unit tests, data check, build, browser tests.
- **update-timetable.yml** runs every Monday 08:00 IST and can be started by hand. If the feed changed, it opens a pull request with the numbers. Merging deploys. If the feed is bad, the run fails and GitHub emails you. It also fails when less than 14 days of timetable are left.
- One repository setting is needed: *Settings > Actions > General > Workflow permissions > Allow GitHub Actions to create and approve pull requests*.
- Pull requests opened by `GITHUB_TOKEN` do not start CI themselves. The update job runs the tests and the build before it opens the pull request, so this is covered.

## Error tracking

When something breaks for a visitor, the browser sends a small report to this site's own `/api/report` (not to a third party, so ad blockers do not remove it and the security policy needs no exceptions).

```
browser: report.js  ->  POST /api/report  ->  functions/api/report.js  ->  1 log line per report   (always)
(errors, rejected promises,    (Pages Function: checks,                 ->  Sentry                   (if SENTRY_DSN is set)
 blocked scripts, load failures)  trims, refuses junk)
```

- **What is reported:** the error and its stack, app version, browser, screen size, online/offline, whether the service worker and home-screen install are in use. **Never** the location, search text, the `#route` part of the address, or the visitor's IP (the function does not read or keep it).
- **Noise is filtered** in the browser: ResizeObserver warnings, browser extensions, scripts from other sites, "Script error." with no detail, offline load failures.
- **A bug cannot flood you:** each distinct error is sent once per page load, at most 8 kinds and 25 reports per page load, 60 per browser session.
- **Reading reports (free, no setup):** Cloudflare dashboard > Workers & Pages > busradar > Functions > Real-time logs. Each report is one JSON line starting `{"busradar_error":`.
- **Sentry (optional, better grouping and alerts):** create a Sentry project (platform: Browser JavaScript), copy its DSN, then `npx wrangler pages secret put SENTRY_DSN --project-name busradar` and paste it. Redeploy. Reports are tagged with the release (`busradar@<build version>`). The scripts are not minified, so stack traces are readable without source maps.
- **Stop abuse:** in the Cloudflare dashboard add one rate-limiting rule for `/api/report` (for example 20 requests per minute per IP). The function already refuses other sites, bad JSON and bodies over 8 KB.
- In a development copy (no build), reports are only printed to the browser console. Test it for real with `npm run preview`; the preview server runs the same function and prints each report it receives.

## Speed analytics (Web Vitals)

`vitals.js` measures every visit and sends one anonymous report to `/api/vitals` when the visitor leaves or switches away (`functions/api/vitals.js`).

| Measured | Meaning | Good |
|---|---|---|
| LCP | main content on screen | 2.5 s or less |
| FCP | first thing drawn | 1.8 s or less |
| TTFB | server response | 0.8 s or less |
| INP | slowest reaction to a tap | 200 ms or less |
| CLS | layout jumping | 0.1 or less |
| Buses shown | time until buses first appear on the map | (ours) |
| Data download | timetable download | (ours) |
| Map fps, slow frames, frame p95 | smoothness of the first 8 seconds of the map | (ours) |

*Map fps* counts the browser's animation frames, not map redraws. The map redraws only when something on it moves or changes (about once a second on the city view at 1×), so a calm map reads close to 60 fps; slow frames and frame p95 still show the frames where drawing took too long.

**Privacy:** no cookies, IDs, location, search text or address fragment. Nothing is sent if the browser has Do Not Track or Global Privacy Control on. The report says only: app version, connection type, phone or desktop, memory and CPU count, screen width, and the numbers above.

**Sampling:** for a very large audience set `VITALS_SAMPLE=0.2 npm run build` (20% of visits measure). The report scales numbers back up automatically.

**Where the numbers go**
1. *Always, free:* one log line per visit, starting `{"busradar_vitals":`, in Cloudflare Real-time logs.
2. *Recommended, for real analysis:* Cloudflare **Analytics Engine** keeps them and lets you query with SQL. One-time setup in the Cloudflare dashboard: Workers & Pages > busradar > Settings > Bindings > Add > Analytics Engine; variable name `VITALS`, dataset `busradar_vitals`; redeploy. Then create an API token with *Account Analytics: Read* and run:

```
set CF_ACCOUNT_ID=...   set CF_API_TOKEN=...       (PowerShell: $env:CF_ACCOUNT_ID="..." )
npm run vitals -- --days 7                          all visits, last 7 days
npm run vitals -- --days 7 --by memory              phones with little memory vs the rest
npm run vitals -- --by release                      did the last release make it slower?
```

   `--by` accepts `release`, `device`, `connection`, `memory`, `cache`, `mode`. Without an account you can analyse saved logs: `npm run vitals -- --logs saved.log`.

Read it at **p75**: the speed that 3 in 4 visits beat. The verdict compares p75 with Google's thresholds. Watch "Map fps" and "Slow frames" for low-memory phones: that is where this app is most likely to struggle.

**Performance budget:** `npm run budget` fails if the first screen, scripts, data, fonts or total download grow past the limits in `scripts/check-budget.js`. Mumbai's data plans and phones make size matter. The Devanagari fonts are cut down to digits only (`scripts/subset-fonts.py`) because the app only shows Marathi digits: 484 KB of fonts became 100 KB.

## Deploying

Cloudflare Pages, either `npm run deploy` or connect the repo (build command `npm run build`, output folder `dist`). `_headers` sets caching and a strict Content-Security-Policy.
