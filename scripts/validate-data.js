// node scripts/validate-data.js [dir]   Checks data/*.json. Exits 1 on any error.
const fs = require('fs'), path = require('path'), { validate } = require('./lib/validate.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data'));
const j = n => { const f = path.join(dir, n + '.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined; };
const r = validate({ stops: j('stops'), roads: j('roads'), trips: j('trips'), land: j('land'), meta: j('meta') });
console.log('data:', JSON.stringify(r.info));
r.warnings.forEach(w => console.log('  warning:', w)); r.errors.forEach(e => console.error('  ERROR:', e));
console.log(r.errors.length ? `FAILED with ${r.errors.length} error(s)` : 'OK'); process.exit(r.errors.length ? 1 : 0);
