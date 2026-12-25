#!/usr/bin/env node
// Rebuilds data/stops.json, trips.json, roads.json and meta.json from a GTFS feed.
//
//   node scripts/update-gtfs.js                      download the latest feed and update data/
//   node scripts/update-gtfs.js --zip gtfs.zip       use a zip you already have
//   node scripts/update-gtfs.js --dir extracted/     use an unzipped feed
//   node scripts/update-gtfs.js --dry-run            check everything, write nothing
//   node scripts/update-gtfs.js --out other-dir      write somewhere else
//   node scripts/update-gtfs.js --force              write even if the safety checks fail
//
// Stop pairs with no map line yet get a real street path from a routing service (OSRM), instead of a straight line:
//   --no-route                 never contact a routing service (those pairs stay straight lines)
//   --router-url URL           OSRM server to use (or set OSRM_URL). Default: the public demo server, which is for light use
//   --max-routes N             look up at most N pairs per run, most-used first (default 1000; about 1 per second)
//   --reroute-straight         also replace old straight 2-point roads (100 m or longer) with real street paths
//   Pairs a router had nothing better for are remembered in data/route-checked.json, so they are not asked again.
//
// Exit codes: 0 = done (or nothing changed), 1 = the new data failed its safety checks.
const fs = require('fs'), os = require('os'), path = require('path');
const { Readable } = require('stream'), { pipeline } = require('stream/promises');
const csv = require('./lib/csv.js'), { unzip } = require('./lib/unzip.js'), { convert, secs } = require('./lib/convert.js'), { validate } = require('./lib/validate.js');
const { createOsrmRouter, RouterUnavailable, decode } = require('./lib/router.js');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || i + 1 >= process.argv.length ? true : process.argv[i + 1]); };
const URL_DEFAULT = 'https://raw.githubusercontent.com/croyla/mumbai-gtfs/main/gtfs_compat.zip';   // the merged, Title Case edition the app was built from
const out = path.resolve(arg('out', path.join(__dirname, '..', 'data'))), agency = arg('agency', 'BEST'), dry = !!arg('dry-run', false), force = !!arg('force', false);
const log = (...a) => console.log(...a);
const useRouter = !arg('no-route', false), routerUrl = String(arg('router-url', process.env.OSRM_URL || 'https://router.project-osrm.org')), maxRoutes = Math.max(0, +arg('max-routes', 1000) || 0), reroute = !!arg('reroute-straight', false);

async function fetchZip(url, to) {
  log('downloading', url); const r = await fetch(url); if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(to)); log(`  ${(fs.statSync(to).size / 1048576).toFixed(1)} MB`);
}
const readJson = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
const stable = o => JSON.stringify(o);

(async () => {
  let dir = arg('dir', null), tmp = null;
  if (!dir) {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'busradar-gtfs-')); dir = path.join(tmp, 'feed'); let zip = arg('zip', null);
    if (!zip) { zip = path.join(tmp, 'feed.zip'); await fetchZip(arg('url', URL_DEFAULT), zip); }
    log('unpacking'); await unzip(zip, dir, ['agency.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'stops.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt']);
  }
  const f = n => path.join(dir, n);
  for (const n of ['routes.txt', 'trips.txt', 'stop_times.txt', 'stops.txt', 'calendar.txt']) if (!fs.existsSync(f(n))) throw new Error(`the feed has no ${n}`);
  if (fs.existsSync(f('calendar_dates.txt')) && fs.statSync(f('calendar_dates.txt')).size > 100) log('note: calendar_dates.txt has exceptions (holidays). They are not applied, as the app says in its About box.');

  log('reading routes and trips for', agency);
  const routes = (await csv.all(f('routes.txt'))).filter(r => r.agency_id === agency); if (!routes.length) throw new Error(`no routes for agency "${agency}"`);
  const rid = new Set(routes.map(r => r.route_id)), trips = (await csv.all(f('trips.txt'))).filter(t => rid.has(t.route_id)), tid = new Set(trips.map(t => t.trip_id));
  log(`  ${routes.length} routes, ${trips.length} trips`);

  log('reading stop times (the big file)');
  const times = new Map(); let n = 0;
  for await (const r of csv.rows(f('stop_times.txt'))) { if (!tid.has(r.trip_id)) continue; let a = times.get(r.trip_id); if (!a) times.set(r.trip_id, a = []); a.push([+r.stop_sequence, secs(r.arrival_time || r.departure_time), secs(r.departure_time || r.arrival_time), r.stop_id]); n++; }
  log(`  ${n.toLocaleString('en-IN')} rows`);
  const stops = new Map(); for await (const s of csv.rows(f('stops.txt'))) stops.set(s.stop_id, { n: s.stop_name.trim(), la: +s.stop_lat, lo: +s.stop_lon });
  const calendar = await csv.all(f('calendar.txt'));

  const prev = (() => { const s = readJson(path.join(out, 'stops.json')), r = readJson(path.join(out, 'roads.json')), t = readJson(path.join(out, 'trips.json')); return s && r && t ? { stops: s, roads: r, trips: t } : null; })();
  log(prev ? 'reusing existing map lines where the stops are the same' : 'no existing data found: every road will be a straight line');
  const input = { routes, trips, calendar, stops, times };
  const checkedFile = path.join(out, 'route-checked.json'), checked = new Set(readJson(checkedFile) || []), checkedBefore = checked.size;
  let res = convert(input, prev, { reroute, checked });

  // Pairs with no map line (or only an old straight placeholder): ask a router for the street path.
  if (useRouter && maxRoutes && res.missing.size) {
    const todo = [...res.missing.entries()].sort((x, y) => y[1].weight - x[1].weight).slice(0, maxRoutes), lines = new Map();
    log(`\nlooking up street paths for ${todo.length} of ${res.missing.size} stop pairs (${routerUrl}, about ${Math.ceil(todo.length * 1.1 / 60)} min)`);
    log('  only the two stop coordinates of each pair are sent, nothing else');
    const router = createOsrmRouter({ baseUrl: routerUrl }); let failed = 0, noRoute = 0, straightOk = 0, down = 0, done = 0;
    for (const [key, m] of todo) {
      try {
        const r = await router.route(m.a, m.b); down = 0;
        if (!r.poly) { checked.add(key); noRoute++; }
        else if (decode(r.poly).length <= 2) { checked.add(key); straightOk++; }   // the street really is straight there
        else lines.set(key, r.poly);
      } catch (e) {
        if (!(e instanceof RouterUnavailable)) throw e;
        failed++; if (++down >= 3) { log('  routing service is not answering, stopping early:', e.message); break; }
      }
      if (++done % 50 === 0) log(`  ${done}/${todo.length}`);
    }
    log(`  got ${lines.size} street paths; ${straightOk} are genuinely straight, ${noRoute} had no usable route, ${failed} failed (will be retried next run)`);
    if (lines.size || checked.size !== checkedBefore) res = convert(input, prev, { reroute, checked, lines });
  } else if (res.missing.size) log(`\n${res.missing.size} stop pairs have no street path yet${useRouter ? '' : ' (routing is switched off)'}`);
  const s = res.stats;
  log(`\nconverted: ${s.patterns} route patterns, ${res.stops.length} stops, ${res.roads.length} roads, ${s.tripsUsed.toLocaleString('en-IN')} trips (${s.tripsDropped} dropped)`);
  log(`map lines for ${s.edges.toLocaleString('en-IN')} segments: ${s.exact} reused, ${s.reversed} reversed, ${s.nearby} matched nearby, ${s.routed} routed, ${s.straight} straight lines (${(100 * s.straight / s.edges).toFixed(1)}%)`);
  res.warnings.slice(0, 15).forEach(w => log('  warning:', w)); if (res.warnings.length > 15) log(`  ... and ${res.warnings.length - 15} more warnings`);

  const land = readJson(path.join(out, 'land.json'));
  const data = { stops: res.stops, roads: res.roads, trips: res.trips };
  const v = validate({ ...data, land, meta: res.meta }, prev);
  v.warnings.forEach(w => log('  check warning:', w));
  const problems = [...v.errors]; if (s.edges && s.straight / s.edges > .15) problems.push(`${(100 * s.straight / s.edges).toFixed(1)}% of road segments had no map line and became straight lines (limit 15%)`);
  if (problems.length && !force) { problems.forEach(e => console.error('  ERROR:', e)); console.error('\nThe new data failed its safety checks, so nothing was written. Use --force to write anyway.'); process.exit(1); }
  problems.forEach(e => console.error('  ERROR (ignored with --force):', e));

  const same = prev && stable(prev.stops) === stable(data.stops) && stable(prev.roads) === stable(data.roads) && stable(prev.trips) === stable(data.trips);
  const saveChecked = () => { if (!dry && checked.size !== checkedBefore) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(checkedFile, JSON.stringify([...checked].sort())); } };
  if (same) { saveChecked(); log('\nNo change: the timetable is identical to what is already in data/.'); return; }
  if (dry) { log('\n--dry-run: would update', out); return; }
  fs.mkdirSync(out, { recursive: true });
  const meta = { ...res.meta, source: arg('url', URL_DEFAULT), agency, generated: new Date().toISOString().slice(0, 10), geometry: { reused: s.exact, reversed: s.reversed, nearby: s.nearby, routed: s.routed, straight: s.straight } };
  for (const [k, val] of Object.entries({ ...data, meta })) fs.writeFileSync(path.join(out, k + '.json'), JSON.stringify(val));
  saveChecked();
  log('\nwrote', ['stops', 'roads', 'trips', 'meta'].map(k => k + '.json').join(', '), 'to', out, `\ntimetable valid ${meta.feedStart} to ${meta.feedEnd}`);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
})().catch(e => { console.error('update failed:', e.message); process.exit(1); });
