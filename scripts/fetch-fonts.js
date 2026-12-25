// Downloads Mukta (latin + devanagari) from Google Fonts into src/fonts so the app serves its own fonts.
// Run once: node scripts/fetch-fonts.js && python scripts/subset-fonts.py   (the second step shrinks the Devanagari files to digits only)
const fs = require('fs'), path = require('path');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const out = path.join(__dirname, '..', 'fonts'); fs.mkdirSync(out, { recursive: true });
(async () => {
  const css = await (await fetch('https://fonts.googleapis.com/css2?family=Mukta:wght@500;700;800&display=swap', { headers: { 'User-Agent': UA } })).text();
  let res = '';
  for (const m of css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]+\})/g)) {
    const [, subset, face] = m; if (subset !== 'latin' && subset !== 'devanagari') continue;
    const url = face.match(/url\((https:[^)]+)\)/)[1], weight = face.match(/font-weight: (\d+)/)[1], range = subset === 'devanagari' ? 'U+0964-0965,U+0966-096F,U+200C-200D,U+25CC' : face.match(/unicode-range: ([^;]+)/)[1];   // the app only draws Devanagari digits: see scripts/subset-fonts.py
    const name = `mukta-${weight}-${subset}.woff2`; fs.writeFileSync(path.join(out, name), Buffer.from(await (await fetch(url)).arrayBuffer()));
    res += `@font-face{font-family:Mukta;font-style:normal;font-weight:${weight};font-display:swap;src:url(fonts/${name}) format('woff2');unicode-range:${range}}\n`;
  }
  fs.writeFileSync(path.join(out, 'fonts.css'), res); console.log(res.split('\n').length - 1, 'faces written');
})();
