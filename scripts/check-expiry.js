// node scripts/check-expiry.js [days]   Fails if the timetable in data/meta.json ends within that many days (default 14).
const fs = require('fs'), path = require('path');
const days = +(process.argv[2] || 14), m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'meta.json'), 'utf8'));
const end = new Date(m.feedEnd.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') + 'T23:59:59+05:30'), left = Math.floor((end - Date.now()) / 864e5);
console.log(`timetable runs ${m.feedStart} to ${m.feedEnd} (${left} days left)`);
if (left < days) { console.error(left < 0 ? `The timetable EXPIRED ${-left} day(s) ago.` : `The timetable ends in ${left} day(s). Publish a new one soon.`); process.exit(1); }
