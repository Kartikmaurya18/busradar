#!/usr/bin/env node
// Speed report for real visitors.
//
//   node scripts/vitals-report.js --logs saved.log             from Cloudflare logs you saved (lines containing {"busradar_vitals":...})
//   node scripts/vitals-report.js --days 7                      from Cloudflare Analytics Engine (needs CF_ACCOUNT_ID and CF_API_TOKEN)
//   add  --by release|device|connection|memory|cache|mode       to split the numbers
//   add  --json                                                 for machine-readable output
//
// "good / needs / poor" follow Google's thresholds. The verdict is judged at p75: the speed that 3 in 4 visits beat.
const fs = require('fs'), V = require('./lib/vitals.js');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
(async () => {
  const logs = arg('logs'), by = arg('by', 'none'), days = +arg('days', 7);
  let records;
  if (logs) records = V.fromLogs(fs.readFileSync(logs, 'utf8'));
  else {
    const account = process.env.CF_ACCOUNT_ID, token = process.env.CF_API_TOKEN;
    if (!account || !token) { console.error('Set CF_ACCOUNT_ID and CF_API_TOKEN (a token with "Account Analytics: Read"), or use --logs <file>.'); process.exit(2); }
    records = await V.queryAnalyticsEngine({ account, token, days });
  }
  if (!records.length) { console.error('No measurements found.'); process.exit(1); }
  const groups = V.summarize(records, by);
  console.log(process.argv.includes('--json') ? JSON.stringify(groups, null, 2) : V.format(groups));
})().catch(e => { console.error('failed:', e.message); process.exit(1); });
