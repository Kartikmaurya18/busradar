// Turns raw speed measurements into answers. Used by scripts/vitals-report.js and the tests.
const BLOBS = ['release', 'nav', 'conn', 'device', 'sw', 'cache', 'mode'];                                                              // same order as functions/api/vitals.js
const DOUBLES = ['lcp', 'fcp', 'ttfb', 'cls', 'inp', 'ready', 'data', 'fps', 'jank', 'fp95', 'mem', 'cpu', 'dpr', 'vw', 'sample'];
const DATASET = 'busradar_vitals';

// Google's thresholds: at or under the first number is "good", over the second is "poor".
const LIMITS = { lcp: [2500, 4000], fcp: [1800, 3000], ttfb: [800, 1800], inp: [200, 500], cls: [0.1, 0.25] };
const rate = (metric, v) => { const l = LIMITS[metric]; return !l ? null : v <= l[0] ? 'good' : v <= l[1] ? 'needs' : 'poor'; };
const METRICS = [
  ['lcp', 'LCP', 'ms', 'when the main content is on screen'], ['fcp', 'FCP', 'ms', 'first thing drawn'], ['ttfb', 'TTFB', 'ms', 'server response'],
  ['inp', 'INP', 'ms', 'slowest reaction to a tap'], ['cls', 'CLS', '', 'layout jumping (lower is better)'],
  ['ready', 'Buses shown', 'ms', 'until buses first appear on the map'], ['data', 'Data download', 'ms', 'timetable download'],
  ['fps', 'Map fps', 'fps', 'animation smoothness (higher is better)'], ['jank', 'Slow frames', '%', 'frames over 50 ms'], ['fp95', 'Frame p95', 'ms', '95th percentile frame time'],
];

/** Weighted nearest-rank percentile. pairs = [[value, weight], ...] */
function percentile(pairs, p) {
  if (!pairs.length) return null;
  const s = [...pairs].sort((a, b) => a[0] - b[0]), total = s.reduce((a, x) => a + x[1], 0); let run = 0;
  for (const [v, w] of s) { run += w; if (run >= p * total - 1e-9) return v; }
  return s.at(-1)[0];
}

const memBucket = m => m < 0 ? 'memory unknown' : m <= 2 ? 'low memory (2 GB or less)' : m <= 4 ? 'mid memory (4 GB)' : 'high memory (8 GB+)';
const GROUPS = { none: () => 'All visits', release: r => 'release ' + r.release, device: r => r.device, connection: r => r.conn || 'connection unknown', memory: r => memBucket(r.mem), cache: r => r.cache === 'cache' ? 'repeat visit (from cache)' : 'network load', mode: r => r.mode === 'app' ? 'installed app' : 'browser tab' };

function summarize(records, by = 'none') {
  const key = GROUPS[by]; if (!key) throw new Error(`unknown grouping "${by}". Use one of: ${Object.keys(GROUPS).join(', ')}`);
  const groups = new Map();
  for (const r of records) { const k = key(r); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  return [...groups.entries()].map(([name, rs]) => {
    const out = { name, views: Math.round(rs.reduce((a, r) => a + r.w, 0)), samples: rs.length, metrics: {} };
    for (const [m] of METRICS) {
      const pairs = rs.filter(r => r[m] >= 0).map(r => [r[m], r.w]); if (!pairs.length) continue;
      const total = pairs.reduce((a, x) => a + x[1], 0), share = k => LIMITS[m] ? Math.round(1000 * pairs.filter(x => rate(m, x[0]) === k).reduce((a, x) => a + x[1], 0) / total) / 10 : null;
      const p75 = percentile(pairs, .75);
      out.metrics[m] = { n: pairs.length, p50: percentile(pairs, .5), p75, p95: percentile(pairs, .95), good: share('good'), needs: share('needs'), poor: share('poor'), verdict: rate(m, p75) };
    }
    return out;
  }).sort((a, b) => b.views - a.views);
}

/** Lines of Cloudflare logs (or anything containing them) -> records. Weight = 1 / sample rate, so sampled data still counts correctly. */
function fromLogs(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const i = line.indexOf('{"busradar_vitals":'); if (i < 0) continue;
    let end = line.lastIndexOf('}}'); if (end < i) continue;
    try { const v = JSON.parse(line.slice(i, end + 2)).busradar_vitals; out.push({ ...v, w: 1 / (v.sample || 1) }); } catch { }
  }
  return out;
}

const sql = days => `SELECT ${[...BLOBS.map((_, i) => 'blob' + (i + 1)), ...DOUBLES.map((_, i) => 'double' + (i + 1)), '_sample_interval'].join(', ')} FROM ${DATASET} WHERE timestamp > NOW() - INTERVAL '${Math.max(1, Math.min(90, Math.trunc(days)))}' DAY LIMIT 100000 FORMAT JSON`;
/** Analytics Engine rows -> records. Weight = Cloudflare's own sampling interval x our sampling (1 / sample rate). */
const fromRows = rows => rows.map(r => { const o = {}; BLOBS.forEach((k, i) => o[k] = r['blob' + (i + 1)]); DOUBLES.forEach((k, i) => o[k] = r['double' + (i + 1)]); o.w = (+r._sample_interval || 1) / (o.sample || 1); return o; });

async function queryAnalyticsEngine({ account, token, days = 7, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: sql(days) });
  if (!res.ok) throw new Error(`Cloudflare answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return fromRows((await res.json()).data || []);
}

const fmt = (m, v) => v == null ? '-' : m === 'cls' ? v.toFixed(3) : m === 'fps' ? v.toFixed(1) : m === 'jank' ? v.toFixed(1) + '%' : Math.round(v).toLocaleString('en-IN');
function format(groups) {
  const out = [];
  for (const g of groups) {
    out.push(`\n${g.name}: ${g.views.toLocaleString('en-IN')} visits${g.samples !== g.views ? ` (from ${g.samples.toLocaleString('en-IN')} measured)` : ''}`);
    out.push('  ' + 'metric'.padEnd(15) + 'p50'.padStart(9) + 'p75'.padStart(9) + 'p95'.padStart(9) + '   good  needs   poor   verdict (p75)');
    for (const [m, label, unit] of METRICS) { const x = g.metrics[m]; if (!x) continue;
      out.push('  ' + (label + (unit && !['fps', '%'].includes(unit) ? ' (' + unit + ')' : '')).padEnd(15) + fmt(m, x.p50).padStart(9) + fmt(m, x.p75).padStart(9) + fmt(m, x.p95).padStart(9) + (x.good == null ? ''.padEnd(24) + '' : `  ${x.good.toFixed(0).padStart(3)}%  ${x.needs.toFixed(0).padStart(4)}%  ${x.poor.toFixed(0).padStart(4)}%   ${x.verdict}`)); }
  }
  return out.join('\n');
}
module.exports = { BLOBS, DOUBLES, DATASET, LIMITS, METRICS, rate, percentile, summarize, fromLogs, fromRows, sql, queryAnalyticsEngine, format, GROUPS };
