{
const $ = i => document.getElementById(i), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), byNum = new Intl.Collator('en', { numeric: true }).compare;
const { KX, KY, IST, line, service, after, starts, each, hm } = BusCore, still = matchMedia('(prefers-reduced-motion:reduce)').matches;
const PLACES = [['CSMT',18.94049,72.83579],['Dadar',19.01923,72.84285],['Andheri',19.1197,72.84642],['Borivali',19.22907,72.85736],['Thane',19.18648,72.97577],['Kurla',19.06528,72.87938],['Bandra',19.05498,72.84022],['Vashi',19.06329,72.99876],['Churchgate',18.93548,72.82717],['Mulund',19.17214,72.9567],['Ghatkopar',19.08569,72.90837],['Goregaon',19.16487,72.84955],['Mira Road',19.2817,72.85607],['Mumbai Central',18.96959,72.81932],['Chembur',19.06263,72.90114],['Vikhroli',19.11148,72.92802],['Malad',19.18672,72.84859],['Santacruz',19.08152,72.84176],['Wadala',19.01614,72.85891],['Bhayandar',19.31019,72.8527],['Mankhurd',19.04821,72.93171],['Bhandup',19.14276,72.93765],['Dahisar',19.24936,72.85963],['Lower Parel',18.99568,72.83028],['Sion',19.04652,72.86328],['Byculla',18.97662,72.83279],['Airoli',19.15852,72.9994],['Nerul',19.03358,73.01816],['Mahim',19.04066,72.8466],['Vile Parle',19.09991,72.844],['Jogeshwari',19.13611,72.84894],['Govandi',19.05537,72.91507],['Sewri',18.99878,72.85442],['Ghansoli',19.11631,73.00702]];
const isAC = r => r.startsWith('A-'), deva = s => s.replace(/\d/g, d => '०१२३४५६७८९'[d]), slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pad = n => String(n).padStart(2, '0');
const pc = r => `no${isAC(r) ? ' ac' : ''}${r.length > 8 ? ' xs' : r.length > 6 ? ' s' : ''}`, badge = r => `<span class="${pc(r)}">${esc(r)}</span>`;   // plates are a fixed 68 px: long numbers get a smaller size
const ic = (n, s = 24) => `<svg class="ic" width="${s}" height="${s}" aria-hidden="true"><use href="#i-${n}"/></svg>`;   // an icon from the sprite in index.html
const plural = (n, w) => `${n.toLocaleString('en-IN')} ${w}${n === 1 ? '' : /[sx]$/.test(w) ? 'es' : 's'}`;

let stops, roads, pats, land, groups = [], groupOf, routes = new Map();
/* Clock. All times are India time, as milliseconds shifted so UTC getters read IST. */
const real = () => Date.now() + IST;
let sim = real(), speed = 1, paused = false, live = true, last = performance.now();

/* Timetable maths lives in core.js (tested on its own). */
const spot = (p, el) => BusCore.spot(p, el, roads);
/* The one source of bus positions. A GTFS-Realtime feed would return the same records: id, pattern, position, heading. */
const vehicles = (t, ps = pats) => { const o = []; for (const p of ps) each(p, t, (st, day, el) => { const v = spot(p, el); v.p = p; v.st = st; v.day = day; v.el = el; v.id = `${p.i}.${st}.${day}`; o.push(v); }); return o; };

/* View */
const base = $('base'), topc = $('top'), B = base.getContext('2d'), T = topc.getContext('2d'), map = $('map');
let W = 0, H = 0, dpr = 1, cx = 0, cy = 0, z = .015, drawn = null, dirty = true, need = true, hold = false, sel = null, filter = '', follow = false, buses = [], C = {}, seaP, cityP, roadP = [];   // hold: a control was tapped, paint it before the map
const HOME = [72.905 * KX, -19.105 * KY, 19e3, 47.5e3];
const SIDE = matchMedia('(min-width:820px), (orientation:landscape) and (max-height:500px) and (min-width:560px)'), COMPACT = matchMedia('(orientation:landscape) and (min-width:560px) and (max-height:479.98px)'), PH = () => !SIDE.matches, TB = () => PH() || COMPACT.matches, root = document.documentElement, box = $('sheetbox');
let snap = 0, me = null, peekPx = 172, tpo = false, sT = 0, sB = 0, hdB = 56, shR = 392, barT = 0, panned = false, lastFit = null, layK = '';   // safe-area insets, header bottom, panel right edge, time bar top: measured in size()   // tpo: the phone time panel is open
const snapPx = k => PH() ? [peekPx, Math.round(Math.max(H * .5, Math.min(320, H - 220))), H - 64 - sT - sB][k] : 0;   // peek is measured per view (peek())
const setSheet = k => { if (k === 2 && tpo) history.state?.tp ? history.back() : setTp(false); snap = k; document.body.dataset.snap = k; ctl(); box.dataset.h = ['peek', 'half', 'full'][k]; const px = snapPx(k), g = $('grab'); if (PH()) { root.style.setProperty('--sh', px + 'px'); box.style.height = ''; } else root.style.removeProperty('--sh'); g.setAttribute('aria-expanded', k > 0); g.setAttribute('aria-label', ['Expand details', 'Expand details to full screen', 'Collapse details'][k]); };
/* Map controls by free map height (spec 3.4): fit + zoom + locate, zoom + locate, locate, or none. Arithmetic only, never a layout read. */
const ctl = () => { const m = PH(), f = m ? H - snapPx(snap) - sT - sB - (tpo ? 136 : 0) - 80 : COMPACT.matches ? H - 36 - (tpo ? 136 : 0) : H - 116; let c = m && snap === 2 ? '' : f >= 380 ? 'fzl' : f >= 260 ? 'zl' : f >= 56 ? 'l' : ''; if (m && snap === 1) c = c.replace('f', ''); document.body.dataset.ctl = c; };
const ins = () => PH() ? { l: 0, t: hdB + 8, b: snapPx(snap) + sB + (tpo ? 136 : 0) + 12 } : { l: shR + 12, t: 12, b: COMPACT.matches ? 12 + (tpo ? 140 : 0) : H - barT + 16 };   // arithmetic on cached measures: no layout read inside a tap
const user = k => { const [vx, vy] = vc(), x = cx + (vx - W / 2) / z, y = cy + (vy - H / 2) / z; setSheet(k); setTimeout(() => sel?.type === 'route' && !panned ? fit(...lastFit) : centerOn(x, y), still ? 0 : 260); };
/* After a layout flip (side panel on or off, rotation): frame the selection again */
const reframe = () => { if (!sel) return home(); if (sel.type === 'route') return fit(...lastFit); const p = sel.type === 'stop' ? sel.g : buses.find(v => v.id === sel.id); if (p) centerOn(p.x, p.y); };
const vc = () => { const i = ins(); return [(i.l + W) / 2, (i.t + H - i.b) / 2]; };   // centre of the part of the map not covered by controls
const centerOn = (x, y) => { const [vx, vy] = vc(); cx = x - (vx - W / 2) / z; cy = y - (vy - H / 2) / z; dirty = need = true; };
const reveal = (x, y) => { const i = ins(), sx = (x - cx) * z + W / 2, sy = (y - cy) * z + H / 2; if (sx < i.l + 20 || sx > W - 20 || sy < i.t || sy > H - i.b) centerOn(x, y); };
const home = () => { const i = ins(); z = Math.max(.006, Math.min(Math.max(80, W - i.l) / HOME[2] / 1.05, Math.max(80, H - i.t - i.b) / HOME[3])); centerOn(HOME[0], HOME[1]); };
const X = x => (x - cx) * z + W / 2, Y = y => (y - cy) * z + H / 2;
const colours = () => { const e = document.createElement('i'); e.style.forcedColorAdjust = 'none'; document.body.append(e); for (const k of ['bus', 'ac', 'sel', 'bg', 'ink', 'dim', 'land', 'city', 'sea', 'road', 'road2', 'label', 'casing', 'halo', 'tt', 'bar', 'on-plate']) { e.style.color = `var(--${k})`; C[k.replace(/-(.)/, (_, c) => c.toUpperCase())] = getComputedStyle(e).color; } e.remove(); dirty = need = true; };   // forced colours leave the map's palette alone
const trace = (P, r) => { P.moveTo(r.x[0], r.y[0]); for (let i = 1; i < r.x.length; i++) P.lineTo(r.x[i], r.y[i]); };
const PAD = .25;
const drawBase = () => {
  const w = W * (1 + 2 * PAD), h = H * (1 + 2 * PAD); drawn = { cx, cy, z, t: performance.now() }; dirty = false;
  B.setTransform(1, 0, 0, 1, 0, 0); B.fillStyle = C.land; B.fillRect(0, 0, base.width, base.height);
  const k = z * dpr; B.setTransform(k, 0, 0, k, w / 2 * dpr - cx * k, h / 2 * dpr - cy * k); B.lineJoin = B.lineCap = 'round';
  B.fillStyle = C.city; B.fill(cityP, 'evenodd'); B.fillStyle = C.sea; B.fill(seaP, 'evenodd');
  const g = Math.max(.7, Math.min(3, Math.sqrt(z / .03)));
  roadP.forEach((p, i) => { B.strokeStyle = i > 1 ? C.road2 : C.road; B.lineWidth = [.7, 1.1, 1.6, 2.6][i] * g / z; B.stroke(p); });
};
const placeBase = () => { const f = z / drawn.z; base.style.transform = `translate(${W / 2 - (cx - drawn.cx) * z - W * (.5 + PAD) * f}px,${H / 2 - (cy - drawn.cy) * z - H * (.5 + PAD) * f}px) scale(${f})`; };
let street = false; const wide = {}; const tw = s => wide[s + T.font] ??= T.measureText(s).width;
const shown = v => (!filter || sel?.type === 'route' || sel?.type === 'bus' || (filter === 'a') === isAC(v.p.r)) && (!sel || sel.type !== 'route' || v.p.r === sel.r) && (!sel || sel.type !== 'stop' || sel.g.at.some(a => a[0] === v.p));
const drawTop = () => {   // nothing on the map pulses: it is redrawn only when something moves or changes
  T.setTransform(dpr, 0, 0, dpr, 0, 0); T.clearRect(0, 0, W, H); T.lineJoin = T.lineCap = 'round'; T.textBaseline = 'middle';
  const sp = sel && (sel.type === 'route' ? sel.ps : sel.type === 'bus' ? [sel.p] : null);
  if (sp) { T.save(); T.translate(W / 2 - cx * z, H / 2 - cy * z); T.scale(z, z); const P = new Path2D(), O = new Path2D(); if (sel.type === 'route') { routes.get(sel.r).forEach(p => p.e.forEach(e => trace(O, roads[e]))); T.strokeStyle = C.casing; T.lineWidth = 2.5 / z; T.stroke(O); } sp.forEach(p => p.e.forEach(e => trace(P, roads[e]))); T.strokeStyle = C.casing; T.lineWidth = 8 / z; T.stroke(P); T.strokeStyle = C.sel; T.lineWidth = 5 / z; T.stroke(P); T.restore(); }
  const boxes = [], free = (x, y, w, h) => { for (const b of boxes) if (Math.abs(b[0] - x) < b[2] + w && Math.abs(b[1] - y) < b[3] + h) return false; boxes.push([x, y, w, h]); return true; };
  const stopset = sp ? new Set(sp.flatMap(p => p.s)) : z > .12 ? stops.keys() : [], names = [];
  T.lineWidth = 2; for (const i of stopset) { const s = stops[i], x = X(s.x), y = Y(s.y); if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue; T.beginPath(); T.arc(x, y, sp ? Math.min(5, 2.5 + z * 20) : 4, 0, 7); T.fillStyle = C.bg; T.strokeStyle = C.ink; T.fill(); T.stroke(); if (z > (sp ? .045 : .3)) names.push([s, x, y]); }
  if (sel?.type === 'stop') for (const i of sel.g.ids) { T.beginPath(); T.arc(X(stops[i].x), Y(stops[i].y), 9, 0, 7); T.fillStyle = C.sel; T.fill(); T.strokeStyle = C.ink; T.lineWidth = 3; T.stroke(); }
  const L = Math.min(24, Math.max(sel?.type === 'route' ? 13 : 0, 4.6 + z * 115)); if (L >= 10 !== street) document.body.classList.toggle('zoom-street', street = L >= 10);   // the filter's legend glyphs follow the marker shapes
  const w = L * .46, lab = z > .055 || (sel && sel.type !== 'bus' && z > .02), tags = [];
  for (const v of buses) {
    const x = X(v.x), y = Y(v.y); if (x < -30 || y < -30 || x > W + 30 || y > H + 30) continue;
    const me = sel?.type === 'bus' && sel.id === v.id, ok = me || shown(v); if (!ok && (sel?.type === 'route' || filter && sel?.type !== 'bus')) continue;
    T.globalAlpha = me || !sel || (sel.type !== 'bus' && ok) ? 1 : .3; const l = me ? Math.max(L, 18) : L, b = me ? l * .5 : w;
    const co = Math.cos(v.a) * dpr, si = Math.sin(v.a) * dpr; T.setTransform(co, si, -si, co, x * dpr, y * dpr); if (me) { T.fillStyle = C.sel; T.strokeStyle = C.casing; T.lineWidth = 2; T.beginPath(); T.arc(0, 0, l, 0, 7); T.fill(); T.stroke(); }
    T.fillStyle = isAC(v.p.r) ? C.ac : C.bus; T.beginPath(); T.roundRect(-l / 2, -b / 2, l, b, b * .28); T.fill(); T.strokeStyle = C.halo; T.lineWidth = L > 11 ? 1.4 : .8; T.stroke();
    if (l > 10) { T.fillStyle = C.bg; T.fillRect(l / 2 - l * .2, -b / 2 + b * .16, l * .1, b * .68); }
    if (me || (lab && ok && sel?.type !== 'bus')) tags.push([me ? 0 : 1, v, x, y, me]);
  }
  T.setTransform(dpr, 0, 0, dpr, 0, 0); T.globalAlpha = 1; T.textAlign = 'center'; T.lineWidth = 4; T.strokeStyle = C.land; T.fillStyle = C.label;
  const areas = []; if (!sp || z < .03) { T.font = `800 ${W < 600 ? 13 : 15}px Mukta,sans-serif`; const gap = z < .02 ? 19 : 14; for (const [n, la, lo] of PLACES) { const x = X(lo * KX), y = Y(-la * KY), m = tw(n) / 2 + 6; if (x < 0 || y < 0 || x > W || y > H || areas.some(b => Math.abs(b[0] - x) < b[2] + m && Math.abs(b[1] - y) < 2 * gap)) continue; areas.push([x, y, m]); boxes.push([x, y, m, 10]); T.strokeText(n, x, y); T.fillText(n, x, y); } }
  T.font = '800 13px Mukta,sans-serif'; tags.sort((a, b) => a[0] - b[0]); T.lineWidth = 1.5; T.strokeStyle = C.halo;
  for (const [, v, x, y, me] of tags) { const m = tw(v.p.r) / 2 + 5, ty = y - (me ? 34 : L * .5 + 13); if (!free(x, ty, m + 1, 10) && !me) continue; T.fillStyle = isAC(v.p.r) ? C.ac : C.bus; T.beginPath(); T.roundRect(x - m, ty - 9, 2 * m, 18, 2); T.fill(); T.stroke(); T.fillStyle = C.onPlate; T.fillText(v.p.r, x, ty + 1); }
  T.font = '700 13px Mukta,sans-serif'; T.textAlign = 'left'; T.lineWidth = 4; T.strokeStyle = C.land; T.fillStyle = C.label;
  const seen = new Set(); for (const [s, x, y] of names) { if (seen.has(s.n)) continue; const n = s.n.length > 30 ? s.n.slice(0, 28) + '…' : s.n, m = tw(n) / 2; if (!free(x + 10 + m, y, m, 9)) continue; seen.add(s.n); T.strokeText(n, x + 10, y); T.fillText(n, x + 10, y); }
  if (me) { T.beginPath(); T.arc(X(me.x), Y(me.y), 7, 0, 7); T.fillStyle = C.ink; T.strokeStyle = C.bg; T.lineWidth = 3; T.fill(); T.stroke(); }   // you are here, drawn last so no label covers it: ink, never blue (blue means AC)
};

/* Panel. Updated in place: nodes are reused and only changed text and attributes are written, so focus, a text selection, the row
   being pressed and a screen reader's place survive each refresh. A node is replaced only when its tag or its data-go differs. */
let panelKey = '', panelAt = 0, lastH = '', ord = null, panelDue = false, pressAt = 0, touchedAt = -1e4, scrolled = false;
const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || a.dataset.go === b.dataset.go);
const morph = (a, b) => { const A = [...a.childNodes], N = [...b.childNodes]; N.forEach((n, i) => { const o = A[i]; if (!o) a.append(n); else if (!same(o, n)) o.replaceWith(n); else if (n.nodeType === 3) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; } else if (n.nodeType === 1) { for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value); for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name); morph(o, n); } }); A.slice(N.length).forEach(o => o.remove()); };
const put = h => { if (h === lastH) return; lastH = h; const p = $('panel'), f = document.activeElement?.dataset?.go, t = document.createElement('template'); t.innerHTML = h; morph(p, t.content); if (f && document.activeElement === document.body) p.querySelector(`[data-go="${CSS.escape(f)}"]`)?.focus({ preventScroll: true }); };   // focus fell with a replaced node: put it on the same target
const nowHm = () => hm(Math.floor(service(sim).s / 60) * 60);   // "now", rounded down to the minute: the clock, the home caption and the slider agree
/* View header: back, title, close, then the view's answer */
const vh = (m, a = '') => `<div class="pk"><div class="vh"><button class="ib" data-go="back" aria-label="Back">${ic('back')}</button><div class="mid">${m}</div><button class="ib" data-go="home" aria-label="Close, back to the whole city">${ic('close')}</button></div>${a}</div>`;
const big = r => `<span class="${pc(r)} big">${esc(r)}<small lang="mr" aria-hidden="true">${deva(r.replace(/^A-/, ''))}</small></span>`;
const mins = s => s < 45 ? 'due' : `${Math.round(s / 60)} min`;
const ends = r => { const p = routes.get(r)[0]; return `${stops[p.s[0]].n} to ${stops[p.s.at(-1)].n}`; };
const home_ = () => {
  const n = new Map(), k = { a: 0, n: 0 }; let c = 0; for (const v of buses) { const a = isAC(v.p.r); k[a ? 'a' : 'n']++; if (!filter || (filter === 'a') === a) { c++; n.set(v.p.r, (n.get(v.p.r) || 0) + 1); } }
  const fb = (f, l, g) => `<button data-go="f:${f || 'all'}" aria-pressed="${filter === f}"><span class="lab">${g}${l}</span><span class="n">${(f ? k[f] : k.a + k.n).toLocaleString('en-IN')}</span></button>`;
  const t = performance.now();   // the order holds while a row has focus, and at 10× and 60× it is re-sorted at most every 5 s; counts update in place
  if (!ord || ord.f !== filter || !$('panel').contains(document.activeElement) && (speed === 1 || t - ord.t > 5e3)) ord = { f: filter, t, l: [...n].sort((a, b) => b[1] - a[1] || byNum(a[0], b[0])).slice(0, 14).map(a => a[0]) };
  const at = past ? 'at ' + nowHm() : 'now';
  put(`<div class="pk"><div class="htop"><div class="count" tabindex="-1"><b class="big">${c.toLocaleString('en-IN')}</b><strong>${filter === 'a' ? 'AC buses' : filter ? 'Non-AC buses' : 'Buses'} scheduled<br>on the road ${at}</strong></div></div><div class="seg fseg" role="group" aria-label="Show buses">${fb('', 'All', '')}${fb('n', 'Non-AC', '<i class="lg"></i>')}${fb('a', 'AC', '<i class="lg a"></i>')}</div></div><h3 class="sec">Most buses scheduled ${at}</h3>${ord.l.map(r => `<button class="row" data-go="r:${esc(r)}">${badge(r)}<span>${esc(ends(r))}</span><em>${plural(n.get(r) || 0, 'bus')}</em></button>`).join('') || '<p class="dim">No buses are scheduled now. The first trips start around 4 in the morning.</p>'}<p class="foot"><span class="wm">BusRadar</span> Mumbai · an independent demo, not made by BEST. <button class="lnk sm" data-go="about">About this map</button></p>`);
};
const headway = (p, s, w) => { const a = starts(p, w), i = after(a, s - 1800), j = after(a, s + 1800); return j - i > 1 ? Math.round(60 / (j - i)) : 0; };
const routeV = () => {
  const { s, w } = service(sim), p = sel.ps[0], l = routes.get(sel.r), a = starts(p, w), on = buses.filter(v => v.p.r === sel.r), mine = on.filter(v => v.p === p), hw = headway(p, s, w), loop = p.loop;
  const at = {}; mine.forEach(v => (at[v.k] ??= []).push(v));
  put(`${vh(`${big(sel.r)}<div><h2 class="clamp2" tabindex="-1">${loop ? 'Circular via ' + esc(stops[p.s[p.s.length >> 1]].n) : 'To ' + esc(stops[p.s.at(-1)].n)}</h2><span class="sub clamp1">from ${esc(stops[p.s[0]].n)} · ${p.s.length} stops</span></div>`, `${l.length > 1 ? `<div class="bar">${l.slice(0, 4).map((q, i) => `<button class="btn" data-go="r:${esc(sel.r)}:${i}" aria-pressed="${q === p}">To ${esc(stops[q.s.at(-1)].n)}</button>`).join('')}</div>` : ''}
<div class="facts"><div><b>${on.length}</b><span>${on.length === 1 ? 'bus' : 'buses'} out now</span></div><div><b>${hw ? hw + ' min' : '–'}</b><span>between buses</span></div><div><b>${a.length ? hm(a[0]) + '–' + hm(a.at(-1)) : 'None'}</b><span>${a.length ? 'first and last' : 'trips today'}</span></div></div>`)}
<h3 class="sr">Stops and next bus</h3><ol class="stops" style="--c:${isAC(sel.r) ? 'var(--ac)' : 'var(--bus)'}">${p.s.map((i, k) => `<li><button data-go="s:${groupOf[i]}"><span>${esc(stops[i].n)}</span></button>${at[k] ? '<i title="Bus here"></i>' : ''}</li>`).join('')}</ol>`);
};
const busV = () => {
  const p = sel.p, v = buses.find(b => b.id === sel.id), t0 = sel.st, now = (sim - sel.day * 864e5) / 1000, el = now - t0, nx = v ? v.k + 1 : p.s.length;
  put(`${vh(`${big(p.r)}<div><h2 tabindex="-1">To ${esc(stops[p.s.at(-1)].n)}</h2><span class="sub">Trip ${hm(t0)}–${hm(t0 + p.D)}</span></div>`, `<p class="dim nx">${v ? `Next: <b style="color:var(--ink)">${esc(stops[p.s[nx]].n)}</b>, ${past ? 'at ' + hm(t0 + p.c[nx]) : mins(p.c[nx] - el)}` : el < 0 ? `Starts at ${hm(t0)}` : `This trip ended at ${hm(t0 + p.D)}`}. Timetable position.</p><div class="bar"><button class="btn" data-go="follow" aria-pressed="${follow}">Follow</button><button class="btn" data-go="r:${esc(p.r)}:${routes.get(p.r).indexOf(p)}">Whole route</button>${v?.k && !sel.all ? `<button class="btn" data-go="all">Show ${plural(v.k, 'earlier stop')}</button>` : ''}</div>`)}
<h3 class="sr">Stops on this trip</h3><ol class="stops" style="--c:${isAC(p.r) ? 'var(--ac)' : 'var(--bus)'}">${p.s.map((i, k) => v && k < v.k && !sel.all ? '' : `<li class="${k < nx && v ? 'gone' : k === nx ? 'next' : ''}"><button data-go="s:${groupOf[i]}"><span>${esc(stops[i].n)}</span><em>${v && k >= nx && !past ? mins(p.c[k] - el) + ' · ' : ''}${hm(t0 + p.c[k])}</em></button>${v && k === v.k ? '<i title="Bus here"></i>' : ''}</li>`).join('')}</ol>`);
};
/* Stop view (spec 6.4): departures in the next 90 min, one group per route ordered by its soonest bus, at most two directions each.
   Second bays, trips that end here and repeats of one trip are skipped. The order holds while the panel is in use and at 10× and 60× changes at most every 5 s. */
let sord = null;
const dest = p => p.loop ? 'circular via ' + stops[p.s[p.s.length >> 1]].n : 'to ' + stops[p.s.at(-1)].n;
const stopV = () => {
  const g = sel.g, { d, s } = service(sim), o = [], seen = new Set(), cls = r => !filter || (filter === 'a') === isAC(r), t = performance.now(); let nx = 0;   // nx: the first bus at any distance, for the empty state
  for (const [p, k] of g.at) if (p.kp[k] && k < p.fin && cls(p.r)) for (const q of [-1, 0, 1]) { const sec = s - q * 86400 - p.c[k], a = starts(p, (d + q + 3) % 7); let i = after(a, sec); if (i < a.length && !(nx && nx[0] <= a[i] - sec)) nx = [a[i] - sec, p.r]; for (; a[i] - sec < 5400; i++) { const id = `${p.i}.${a[i]}.${d + q}`; if (!seen.has(id)) seen.add(id), o.push([a[i] - sec, p, id]); } }
  o.sort((a, b) => a[0] - b[0]); const G = new Map();
  for (const e of o) { const r = G.get(e[1].r) || G.set(e[1].r, new Map()).get(e[1].r), to = dest(e[1]); if (r.has(to)) r.get(to).push(e); else if (r.size < 2) r.set(to, [e]); }
  if (!sord || sord.g !== g || sord.f !== filter || speed === 1 || t - sord.t > 5e3) sord = { g, f: filter, t, l: [...G.keys()] };
  const order = [...sord.l.filter(r => G.has(r)), ...[...G.keys()].filter(r => !sord.l.includes(r))], rs = [...new Set(g.at.map(a => a[0].r))].sort(byNum), w = m => BusCore.when(m, s + m, past);
  const sub = `Near ${g.shared ? `<b>${esc(g.area)}</b>` : esc(g.area)} · ${filter ? `<button class="chip" data-go="f:all">${filter === 'a' ? 'AC' : 'Non-AC'} only${ic('close', 16)}</button>` : plural(rs.length, 'route') + ' stop here'}`;
  const strip = order.slice(0, 3).map(r => { const [m] = G.get(r).values().next().value[0]; return `<span class="it"><span class="no${isAC(r) ? ' ac' : ''} mini">${esc(r)}</span><strong>${w(m).main}</strong></span>`; }).join('');
  const rows = order.map(r => `<div class="rg">${badge(r)}<div class="dl">${[...G.get(r)].map(([to, l]) => { const [m, p, id] = l[0], x = w(m); return `<button class="dr" data-go="b:${id}@${g.slug}" aria-label="${esc(`${r} ${to}, ${x.main}${x.sub ? ', ' + x.sub : ''}`)}"><span class="t"><span class="to">${esc(to.split(' Or ')[0])}</span><span class="h">${l.length > 1 ? 'then ' + l.slice(1, 3).map(e => hm(s + e[0])).join(', ') : 'last one in the next 90 min'}</span></span><span class="w"><b>${x.main}</b>${x.sub ? `<small>${x.sub}</small>` : ''}</span></button>`; }).join('')}</div></div>`).join('');
  const empty = `<div class="empty">${ic('bus')}<p><b>No buses due here in the next 90 min</b> By timetable.${nx ? ` The first bus ${Math.floor((s + nx[0]) / 86400) > Math.floor(s / 86400) ? 'tomorrow' : 'today'} is ${esc(nx[1])} at ${hm(s + nx[0])}.` : ''}</p></div>`, rest = rs.filter(r => !G.has(r) && cls(r));
  put(`${vh(`<div><h2 class="l clamp1" tabindex="-1">${esc(g.n)}</h2><span class="sub clamp1">${sub}</span></div>`, strip ? `<p class="strip"><span>Next</span>${strip}</p>` : '')}<h3 class="sec">Next buses · by timetable<i>at ${nowHm()}</i></h3>${rows || empty}${rest.length ? `<p class="foot">Also stops here, nothing in the next 90 min: ${rest.map(r => `<button class="lnk sm" data-go="r:${esc(r)}">${esc(r)}</button>`).join(', ')}</p>` : ''}`);
};
/* Peek = band + the view's header and its answer, 172 px to 40 % of the screen; measured after layout, once per view (spec 3.3).
   Until D7 rebuilds the route and bus answers, their direction buttons, button row and facts do not count. */
const peek = () => { const was = box.dataset.h; box.dataset.h = 'peek'; const p = $('panel').querySelector('.pk'), a = p ? p.offsetHeight - [...p.querySelectorAll('.pk>.bar,.pk>.facts')].reduce((t, e) => t + e.offsetHeight, 0) : 0, h = Math.round(Math.max(172, Math.min($('band').offsetHeight + a, H * .4))); box.dataset.h = was; if (h !== peekPx) { peekPx = h; if (!snap) setSheet(0); } };
/* The panel holds still while it is in use: a pointer is down in it, it was touched or scrolled in the last 1.5 s, or text in it is selected */
const engaged = () => { const n = performance.now(), s = getSelection(); return pressAt && n - pressAt < 1e4 || n - touchedAt < 1500 || !!s?.rangeCount && !s.isCollapsed && s.containsNode($('panel'), true); };
// panel(true): render now. panel(1): now, unless the panel is in use. panel(): the same, at most once a second (0.4 s at 10× and 60×).
const panel = f => { const n = performance.now(); if (!seaP) return; if (f !== true && (engaged() || !f && n - panelAt < (speed > 1 ? 400 : 1000) - 20)) return; panelAt = n; panelDue = false; const key = (sel ? sel.type + (sel.id || sel.r || sel.g?.n) : '') + past; if (key !== panelKey) { panelKey = key; requestAnimationFrame(peek); if (scrolled) { scrolled = false; $('panel').scrollTop = 0; } } sel ? sel.type === 'route' ? routeV() : sel.type === 'bus' ? busV() : stopV() : home_(); };

/* Choosing things */
const fit = (xs, ys) => { lastFit = [xs, ys]; panned = false; const i = ins(), a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys); z = Math.max(.006, Math.min(Math.max(80, W - i.l - 70) / Math.max(b - a, 600), Math.max(80, H - i.t - i.b - 50) / Math.max(d - c, 600), .22)); centerOn((a + b) / 2, (c + d) / 2); };
/* Bus positions for the current time. The route view needs only that route's patterns: nothing else is drawn or counted there. */
const fleet = () => { if (!seaP) return; buses = vehicles(sim, sel?.type === 'route' ? routes.get(sel.r) : pats); busesAt = performance.now(); stale = false; };
/* History: state {d: entries above home, m: opened from the map}. Links: #route-203[.to-<end>][.at-hhmm], #stop-<name> */
const hhmm = st => pad(st / 3600 % 24 | 0) + pad(st % 3600 / 60 | 0);
const dslug = (r, k) => { const l = routes.get(r), t = slug(stops[l[k].s.at(-1)].n), n = l.slice(0, k).filter(q => slug(stops[q.s.at(-1)].n) === t).length; return n ? `${t}-${n + 1}` : t; };
const hashOf = () => { if (!sel) return ''; if (sel.type === 'stop') return 'stop-' + sel.g.slug; const b = sel.type === 'bus', p = b ? sel.p : sel.ps[0], k = routes.get(p.r).indexOf(p); return `route-${slug(p.r)}${k || b ? '.to-' + dslug(p.r, k) : ''}${b ? '.at-' + hhmm(sel.st) : ''}${b && sel.you != null ? '.stop-' + groups[groupOf[sel.p.s[sel.you]]].slug : ''}`; };
const D = () => history.state?.d || 0; let lastUrl = '', curD = 0;
const nav = how => {   // push, replace, map, or '' (in history already)
  const h = hashOf(), u = h ? '#' + h : location.pathname + location.search, m = how === 'map', p = sel?.p || sel?.ps?.[0], t = !sel ? 'Whole city' : p ? `${p.r} ${dest(p)}` : sel.g.n + ' stop';
  try { if (how) { const d = D(); if ((how === 'push' || m && !history.state?.m) && location.hash.slice(1) !== h) history.pushState({ d: d + 1, m }, '', u); else history.replaceState({ d, m }, '', u); } } catch { }
  lastUrl = location.href; curD = D(); document.title = sel ? t + ' · BusRadar' : 'BusRadar Mumbai'; $('panel').setAttribute('aria-label', t);
};
const back = () => D() ? history.back() : go('home', false, 'replace');
const close = () => D() ? history.go(-D()) : go('home', false, 'replace');
// s: home, r:<route>[:<dir>], s:<group>, b:<bus>, or back, follow, all
const go = (s, move = true, how = 'push', focus = true) => { clearTimeout(tapT);
  if (!seaP) return; if (s === 'back') return back(); if (s === 'home' && how === 'push') return close();
  if (s === 'now') return toNow(); if (s === 'about') return $('about').showModal();
  if (s[0] === 'f' && s[1] === ':') { filter = s === 'f:all' ? '' : s[2]; need = hold = true; ord = null; fleet(); panel(true); bars(); return; }   // no history, sheet or camera change
  if (s === 'time') { if (!tpo) { try { history.pushState({ d: D() + 1, tp: 1 }, ''); curD = D(); } catch { } if (snap > 1) setSheet(1); setTp(true); if ($('tbtn').matches(':focus-visible')) $('time').focus(); } else if (history.state?.tp) history.back(); else setTp(false); return; }   // the time panel is a history entry: Back closes it
  if (s === 'all') sel.all = true, follow = followWas; if (s === 'follow' && (follow = !followWas) && z < .09) z = .12; if (s === 'all' || s === 'follow') { need = hold = true; return panel(true); }
  const [k, v, dir] = s.split(':'), turn = k === 'r' && sel?.type === 'route' && sel.r === v; if (turn && how === 'push' && !history.state?.tp) how = 'replace';
  follow = false; need = hold = true; ord = null; $('hits').replaceChildren(); if (k !== 'home' && how) setTp(false);   // opening a view closes the time panel; Back to its entry opens it again
  if (k === 'home') { setSheet(0); sel = null; if (move) home(); }
  else { if (!turn) { setSheet(1); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(8); }
    if (k === 'r') { const p = routes.get(v)[+dir || 0], q = p.s.map(i => stops[i]); sel = { type: 'route', r: v, ps: [p] }; fit(q.map(a => a.x), q.map(a => a.y)); }
    if (k === 's') { const g = groups[v]; sel = { type: 'stop', g }; if (!move) reveal(g.x, g.y); z = Math.max(z, .14); centerOn(g.x, g.y); }
    if (k === 'b') { const [id, at] = v.split('@'), [p, st, day] = id.split('.').map(Number), you = at ? pats[p].s.findIndex(i => groups[groupOf[i]].slug === at) : -1; sel = { type: 'bus', id, p: pats[p], st, day, you: you < 0 ? null : you }; const b = vehicles(sim, [pats[p]]).find(b => b.id === id); if (b) { if (move) z = Math.max(z, .06); move ? centerOn(b.x, b.y) : reveal(b.x, b.y); } } }
  nav(how); fleet(); panel(true);   // counts come from this moment, not from the last frame
  const a = document.activeElement; if (focus && how !== 'map' && (how === 'push' || a === document.body || $('panel').contains(a))) $('panel').querySelector('[tabindex="-1"]')?.focus({ preventScroll: true });   // focus follows navigation, not map picks
};
/* A link: [view, toast?], or nothing if unknown */
const parse = h => {
  try { h = decodeURIComponent(h.slice(1)).toLowerCase(); } catch { return; } if (!h) return ['home'];
  const g = groups.find(g => 'stop-' + g.slug === h); if (g) return ['s:' + g.i];
  const [, a, to, at, you] = h.match(/^route-([^.]+)(?:\.to-([^.]+))?(?:\.at-(\d{4}))?(?:\.stop-([^.]+))?$/) || [], r = [...routes.keys()].find(r => slug(r) === a); if (!r) return;
  const l = routes.get(r), k = Math.max(0, l.findIndex((q, i) => dslug(r, i) === to)), p = l[k], rv = `r:${r}:${k}`; if (!at) return [rv];
  const m = at.slice(0, 2) * 3600 + at.slice(2) * 60, { d, s, w } = service(sim);
  for (const q of m < 14400 ? [0, 1] : [0]) { const x = starts(p, (w + q) % 7).find(a => Math.floor(a / 60) === m / 60); if (x !== undefined && s - q * 86400 - x < p.D) return [`b:${p.i}.${x}.${d + q}${you ? '@' + you : ''}`]; }   // 00:00-03:59 trips are listed on the next day; a few start on odd seconds
  return [rv, 'That bus is not running today.'];
};
const route = init => {   // popstate and hashchange
  try { if (!history.state) history.replaceState({ d: location.hash ? curD + 1 : 0 }, ''); } catch { }   // a typed link is a new entry
  setTp(!!history.state?.tp); if (location.href === lastUrl) { curD = D(); return; } lastUrl = location.href;
  const t = parse(location.hash); if (!t) { toast('That route or stop is not in this timetable.'); return go('home', false, 'replace', !init); }
  if (t[1]) toast(t[1]); go(t[0], t[0] !== 'home', t[1] ? 'replace' : '', !init);
};
let followWas = false;
document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) { followWas = follow; const hit = b.closest('#hits'); go(b.dataset.go); if (hit) $('q').value = ''; } else if (!e.target.closest('.find')) $('hits').replaceChildren(); });
const search = () => {
  const q = $('q').value.trim().toLowerCase(); if (!q) return $('hits').replaceChildren(); const k = q.replace(/[^a-z0-9]/g, ''), words = q.split(/\s+/);
  const rs = [...routes.keys()].map(r => { const n = r.toLowerCase().replace(/[^a-z0-9]/g, ''), m = n.replace(/^a/, ''); return [r, n === k || m === k ? 0 : n.startsWith(k) || m.startsWith(k) ? 1 : 9]; }).filter(a => k && a[1] < 9).sort((a, b) => a[1] - b[1] || byNum(a[0], b[0])).slice(0, 8);
  const ss = groups.map((g, i) => [g, i, g.low.startsWith(q) ? 0 : 1]).filter(([g]) => words.every(w => (' ' + g.low).includes(' ' + w))).sort((a, b) => a[2] - b[2] || b[0].at.length - a[0].at.length).slice(0, 12);
  $('hits').innerHTML = rs.map(([r]) => `<button class="row" data-go="r:${esc(r)}">${badge(r)}<span>${esc(ends(r))}</span></button>`).join('') + ss.map(([g, i]) => `<button class="row" data-go="s:${i}"><span class="stp">${ic('stop', 15)}STOP</span><span>${esc(g.n)}</span><em class="dim">${plural(new Set(g.at.map(a => a[0].r)).size, 'route')}</em></button>`).join('') || '<p class="dim" style="padding:14px 16px">No route or stop matches. Try a number such as 203, or a stop such as Sion.</p>';
};
$('q').addEventListener('input', search); $('q').addEventListener('focus', search);
$('q').addEventListener('keydown', e => { const l = [...$('hits').querySelectorAll('button')]; if (e.key === 'Enter' && l[0]) l[0].click(); if (e.key === 'ArrowDown' && l[0]) { e.preventDefault(); l[0].focus(); } if (e.key === 'Escape' && $('q').value) { $('q').value = ''; search(); e.stopPropagation(); } });
$('hits').addEventListener('keydown', e => { const n = e.key === 'ArrowDown' ? 'nextElementSibling' : e.key === 'ArrowUp' ? 'previousElementSibling' : 0; if (n) { e.preventDefault(); (document.activeElement[n] || $('q')).focus(); } });
$('info').onclick = () => $('about').showModal(); $('close').onclick = () => $('about').close();
/* Bottom sheet: drag the handle, or tap it to step through peek, half and full */
/* Bottom sheet (phones). A vertical drag anywhere on it moves it once past 6 px (pointer capture only then, so taps reach buttons); at full the
   list scrolls, and a downward drag from its top moves the sheet. A mouse drags only on the band. Drag frames write the sheet height and the
   control offsets directly; --sh is set once, at the end. The grip is a button: tap, click, Enter or Space step peek, half, full. */
{ const g = $('grab'), P = $('panel'), C = document.querySelector('.ctl'), Y = $('day'); let d = null, raf = 0, dragged = false, ty = 0;
  const paint = () => { raf = 0; if (d?.on) { box.style.height = d.cur + sB + 'px'; C.style.bottom = d.cur + sB + 12 + 'px'; Y.style.bottom = d.cur + sB + 8 + 'px'; } };
  box.addEventListener('pointerdown', e => { dragged = false; d = SIDE.matches || e.button || e.pointerType === 'mouse' && e.target !== g ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, h: snapPx(snap), py: e.clientY, pt: e.timeStamp, v: 0, band: !!e.target.closest('.band') }; });
  box.addEventListener('pointermove', e => { if (e.pointerId !== d?.id) return; const dy = d.y - e.clientY;
    if (!d.on) { if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(e.clientX - d.x)) return; if (snap === 2 && !d.band && (dy > 0 || P.scrollTop > 0)) return d = null; d.on = dragged = true; box.setPointerCapture(e.pointerId); document.body.classList.add('dragging'); }
    d.cur = Math.min(snapPx(2), Math.max(snapPx(0), d.h + dy)); d.v = (d.py - e.clientY) / Math.max(1, e.timeStamp - d.pt); d.py = e.clientY; d.pt = e.timeStamp; raf ||= requestAnimationFrame(paint); });
  const end = e => { if (e.pointerId !== d?.id) return; const k = d; d = null; if (!k.on) return; document.body.classList.remove('dragging'); box.style.height = C.style.bottom = Y.style.bottom = ''; if (e.type === 'pointercancel') return setSheet(snap);
    const goal = k.cur + k.v * 160; let b = 0; for (let i = 1; i < 3; i++) if (Math.abs(snapPx(i) - goal) < Math.abs(snapPx(b) - goal)) b = i; user(b); };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  P.addEventListener('touchstart', e => ty = e.touches[0].clientY, { passive: true });
  P.addEventListener('touchmove', e => { if (snap === 2 && PH() && P.scrollTop <= 0 && e.touches[0].clientY > ty && e.cancelable) e.preventDefault(); }, { passive: false });   // at the top of the full list, down moves the sheet
  g.addEventListener('click', e => { if (dragged) return; user((snap + 1) % 3); if (!e.detail) say(['Details collapsed', 'Details at half height', 'Details full screen'][snap]); });
  g.addEventListener('keydown', e => { const k = { ArrowUp: Math.min(2, snap + 1), ArrowDown: Math.max(0, snap - 1) }[e.key]; if (k != null) { user(k); e.preventDefault(); } });
  P.addEventListener('click', e => { if (PH() && snap === 0 && !e.target.closest('[data-go]')) user(1); });
  const flip = () => { if (!TB() && history.state?.tp) history.back(); setTp(tpo); setSheet(snap); uiK = ''; ui(); dirty = need = true; }; SIDE.addEventListener('change', flip); COMPACT.addEventListener('change', flip);
}
/* One polite live region (#say) for everything spoken; the toast is visual only and mirrored there */
const say = m => { const s = $('say'); s.textContent = ''; setTimeout(() => s.textContent = m, 60); };
let toastT = 0; const toast = (m, quiet) => { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2500); if (!quiet) say(m); };
$('loc').onclick = () => {
  if (!navigator.geolocation) return toast('Location is not available on this device');
  toast('Finding you…');
  navigator.geolocation.getCurrentPosition(p => {
    const x = p.coords.longitude * KX, y = -p.coords.latitude * KY; let bi = -1, bd = Infinity;
    groups.forEach((g, i) => { const d = Math.hypot(g.x - x, g.y - y); if (d < bd) { bd = d; bi = i; } });
    if (bd > 6000) return toast('You are outside the Mumbai bus area');
    me = { x, y }; followWas = follow; go('s:' + bi, true, 'push', [$('loc'), document.body].includes(document.activeElement)); fit([x, groups[bi].x], [y, groups[bi].y]);
    toast('Nearest stop: ' + groups[bi].n + ', ' + (bd < 100 ? 'right here' : Math.round(bd / 10) * 10 + ' m away'));
  }, () => toast('Could not get your location. Check the permission.'), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
};

/* Time. past: the map shows another time than now (paused, faster, or a minute or more away). The band, the frame, the time
   controls and the panel's wording follow it. ui() writes only when the state changes; clock() writes per minute and per pixel. */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], TM = $('band').querySelector('.tm');
let past = false, held = false, said = false, uiK = '', tick = '', tlMin = -1, tlDrag = false, tlW = 0, tlH = 0, phX = -2, nowX = -2;   // tlW, tlH: the timeline's size, kept by a ResizeObserver
const day = () => { const { s, w } = service(sim); return DAYS[(w + (s >= 86400 ? 1 : 0)) % 7]; };
const ui = () => {
  const p = paused || speed !== 1 || held || Math.abs(sim - real()) >= 6e4, ph = TB() && p; if (!p) { live = true; said = false; }   // back within a minute of now: track the real clock exactly
  const k = [p, paused, speed, tpo, ph].join(); if (k === uiK) return; uiK = k; tick = '';
  if (p !== past) { past = p; need = panelDue = true; if (!p) say('Back to now, ' + nowHm()); }
  document.body.classList.toggle('past', p); $('band').classList.toggle('past', p);
  $('play').classList.toggle('paused', paused); $('play').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  for (const b of $('spd').children) b.setAttribute('aria-pressed', b.textContent === speed + '×');
  $('bnow').hidden = $('now').hidden = !p; $('band').querySelector('.nt2 b').textContent = paused ? 'Paused · not now' : `Playing${speed > 1 ? ' ' + speed + '×' : ''} · not now`;
  const b = $('tbtn'); b.setAttribute('aria-expanded', tpo);   // phones, not now: the band's one time display moves into the time button
  b.innerHTML = ph ? ic('travel', 20) + ic(tpo ? 'chevdown' : 'chevup', 16) : ic(tpo ? 'chevdown' : 'travel', 18) + (tpo ? '<span class="l1">Hide time</span><span class="l2">Hide</span>' : '<span class="l1">Change time</span><span class="l2">Time</span>');
  if (ph) b.firstChild.after(TM); else { $('band').querySelector('.nt').before(TM); b.setAttribute('aria-label', tpo ? 'Hide time' : 'Change time'); }
};
const setTp = o => { o = !!o && TB(); if (tpo === o) return; tpo = o; document.body.classList.toggle('tpo', o); ctl(); uiK = ''; ui(); if (!o && $('day').contains(document.activeElement) && TB()) $('tbtn').focus(); };
const toNow = () => { const was = past, f = [$('now'), $('bnow')].includes(document.activeElement); live = true; held = paused = false; speed = 1; sim = real(); ord = null; minute = Math.floor(sim / 6e4); ui(); need = hold = true; fleet(); panel(true); clock(); if (f) $(TB() ? 'tbtn' : 'play').focus(); if (was) toast('Back to now, ' + nowHm(), 1); };
$('now').onclick = toNow;
$('play').onclick = () => { paused = !paused; live = false; ui(); need = hold = true; };
$('spd').onclick = e => { const b = e.target.closest('button'); if (!b) return; speed = parseInt(b.textContent); paused = false; if (speed > 1) live = false; ui(); need = hold = true; };
// Dragging the slider only moves the clock: the next frame recomputes the buses once, and the panel follows at most every 300 ms, and on release.
$('time').oninput = e => { const { d } = service(sim); sim = d * 864e5 + e.target.value * 6e4; live = false; held = Math.floor(sim / 6e4) !== Math.floor(real() / 6e4); ui(); need = stale = panelDue = true; ord = null; minute = Math.floor(sim / 6e4); tlMin = +e.target.value; e.target.setAttribute('aria-valuetext', nowHm()); };   // the spoken value follows the finger, even while paused
$('time').onchange = () => { need = true; fleet(); panel(true); };
/* Scrubbing. The range input serves keys and screen readers; pointers use the whole timeline, mapped like the hour labels.
   A mouse jumps and drags at once; a finger or pen scrubs only after a sideways move of 10 px, so taps and vertical swipes change nothing. */
{ const tl = $('tl'), tin = $('time'); let s0 = null;
  const set = e => { const r = tl.getBoundingClientRect(), v = Math.min(1679, Math.round(240 + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1440)); if (+tin.value !== v) { tin.value = v; tin.dispatchEvent(new Event('input')); } };
  tl.addEventListener('pointerdown', e => { if (s0) return end(); s0 = { id: e.pointerId, x: e.clientX, y: e.clientY, on: e.pointerType === 'mouse' }; if (s0.on) { e.preventDefault(); tl.setPointerCapture(e.pointerId); tlDrag = true; tin.focus({ preventScroll: true }); set(e); } });
  tl.addEventListener('pointermove', e => { if (e.pointerId !== s0?.id) return; if (!s0.on) { const dx = Math.abs(e.clientX - s0.x); if (dx <= 10 || dx <= Math.abs(e.clientY - s0.y)) return; s0.on = tlDrag = true; tl.setPointerCapture(e.pointerId); } set(e); });
  const end = e => { if (e && e.pointerId !== s0?.id) return; const on = s0?.on; s0 = null; tlDrag = false; if (on) tin.dispatchEvent(new Event('change')); };
  tl.addEventListener('pointerup', end); tl.addEventListener('pointercancel', end);
  tin.addEventListener('keydown', e => { const k = { PageUp: 60, PageDown: -60 }[e.key]; if (k) { e.preventDefault(); tin.value = Math.max(240, Math.min(1679, +tin.value + k)); tin.dispatchEvent(new Event('input')); tin.dispatchEvent(new Event('change')); } }); }
/* Timeline histogram: one pass over the trips once per service day (core.js), computed when the page is idle after the first frame */
let hist = null, histD = NaN, histJob = 0;
const idle = f => window.requestIdleCallback ? requestIdleCallback(f, { timeout: 1000 }) : setTimeout(f, 30);
const bars = () => {
  const { d } = service(sim);
  if (d !== histD) { if (readyMarked && !histJob) histJob = idle(() => { histJob = 0; const d = service(sim).d; hist = BusCore.histogram(pats, d, isAC); histD = d; bars(); }); return; }
  const h = tlH, v = hist[filter], mx = Math.max(...v, 1), bw = tlW / v.length;
  $('tl').firstElementChild.innerHTML = v.map((n, i) => `<rect x="${(i * bw).toFixed(1)}" y="${(h - n / mx * h).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${(n / mx * h).toFixed(1)}" fill="${C.bar}"/>`).join('');
  $('tl').querySelector('.hrs').innerHTML = (tlW > 420 ? [6, 9, 12, 15, 18, 21, 24] : tlW > 220 ? [6, 12, 18, 24] : [6, 14, 22]).map(q => `<span style="left:${(q - 4) / 24 * 100}%">${pad(q % 24)}:00</span>`).join('');
  phX = nowX = -2; need = true;   // the play head and the NOW marker are placed again in the next frame
};
const phx = s => Math.round(Math.min(1, Math.max(0, (s / 60 - 240) / 1440)) * tlW);   // timeline x of a service-day second, in whole pixels
// Writes only what changed: the time each minute, the slider each minute (never under the user's finger), the play head and NOW marker per pixel.
const clock = () => {
  const { d, s } = service(sim), t = nowHm(), m = Math.floor(s / 60), x = phx(s), r = service(real()); ui();
  if (t + d !== tick) { tick = t + d; TM.textContent = t; if (TB() && past) $('tbtn').setAttribute('aria-label', `Time controls. Showing ${t} ${day()}, not now`); }
  if (past && !said && !tlDrag) { said = true; say(`Showing ${t} ${day()}, not now`); }   // once per entry into the state, not per scrub step
  if (m !== tlMin && !tlDrag) { tlMin = m; $('time').value = m; $('time').setAttribute('aria-valuetext', t); }
  if (x !== phX) { phX = x; $('ph').style.transform = `translateX(${x}px)`; }
  const n = past && r.d === d ? phx(r.s) : -1; if (n !== nowX) { nowX = n; $('nowt').hidden = n < 0; $('nowt').classList.toggle('r', n > tlW - 52); $('nowt').style.transform = `translateX(${n}px)`; }
  if (d !== histD) bars();
};
{ const P = $('panel'), t = () => touchedAt = performance.now();
  P.addEventListener('pointerdown', () => pressAt = performance.now()); P.addEventListener('touchstart', t, { passive: true });
  P.addEventListener('scroll', () => { scrolled = P.scrollTop > 0; if (scrolled) t(); }, { passive: true });
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { pressAt = 0; }, true);   // the click follows in the same task, so no refresh can come between
  new ResizeObserver(() => { const g = $('tl').firstElementChild; tlW = g.clientWidth; tlH = g.clientHeight; bars(); }).observe($('tl')); }

/* Moving the map */
const zoomAt = (f, x = W / 2, y = H / 2) => { panned = true; const n = Math.max(.006, Math.min(1.2, z * f)); cx += (x - W / 2) * (1 / z - 1 / n); cy += (y - H / 2) * (1 / z - 1 / n); z = n; dirty = need = true; };
const ptr = new Map(); let moved = 0, pinch = 0;
const at = e => { const r = topc.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
let tapT = 0, lastTap = null, hitsAt = false, lastPT = '', told = false;
topc.addEventListener('pointerdown', e => { topc.setPointerCapture(e.pointerId); ptr.set(e.pointerId, at(e)); if (ptr.size === 1) { moved = 0; hitsAt = !!$('hits').firstChild; lastPT = e.pointerType; } else moved = 99; pinch = 0; });
addEventListener('pointerdown', () => clearTimeout(tapT), true);
topc.addEventListener('pointermove', e => {
  const o = ptr.get(e.pointerId), n = at(e); if (!o) { if (e.pointerType === 'mouse') topc.style.cursor = pick(...n, 12) ? 'pointer' : ''; return; }
  ptr.set(e.pointerId, n); const l = [...ptr.values()];
  if (l.length === 1) { moved += Math.hypot(n[0] - o[0], n[1] - o[1]); if (moved > 5) { cx -= (n[0] - o[0]) / z; cy -= (n[1] - o[1]) / z; dirty = need = panned = true; if (follow) { follow = false; panel(true); } } }
  else { moved = 99; const D = Math.hypot(l[0][0] - l[1][0], l[0][1] - l[1][1]), mx = (l[0][0] + l[1][0]) / 2, my = (l[0][1] + l[1][1]) / 2; if (pinch) { cx -= (mx - pinch[1]) / z; cy -= (my - pinch[2]) / z; zoomAt(D / pinch[0], mx, my); } pinch = [D, mx, my]; }
});
const pick = (x, y, r) => {
  let b = null, m = r; for (const v of buses) { if (!shown(v) && !(sel?.type === 'bus')) continue; const d = Math.hypot(X(v.x) - x, Y(v.y) - y); if (d < m) { m = d; b = 'b:' + v.id; } } if (b) return b;
  const ids = sel?.type === 'route' ? sel.ps.flatMap(p => p.s) : sel?.type === 'bus' ? sel.p.s : z > .12 ? stops.keys() : []; for (const i of ids) { const d = Math.hypot(X(stops[i].x) - x, Y(stops[i].y) - y); if (d < m) { m = d; b = 's:' + groupOf[i]; } } return b;
};
/* Empty-map taps: a mouse does nothing; a finger lowers the sheet, then closes after 300 ms unless a second tap zooms */
const up = e => {
  const p = ptr.get(e.pointerId); ptr.delete(e.pointerId); pinch = 0; if (!p || moved > 5 || e.type === 'pointercancel') return;
  if (hitsAt) { $('hits').replaceChildren(); $('q').blur(); return; }
  const h = pick(...p, e.pointerType === 'mouse' ? 13 : 24); clearTimeout(tapT); if (h) return go(h, false, 'map'); if (e.pointerType === 'mouse') return;
  const t = e.timeStamp; if (lastTap && t - lastTap[0] < 300 && Math.hypot(p[0] - lastTap[1], p[1] - lastTap[2]) < 30) { lastTap = null; return zoomAt(2, ...p); }
  lastTap = [t, ...p]; if (sel) { if (PH() && snap) user(0); else tapT = setTimeout(close, 300); }
};
topc.addEventListener('pointerup', up); topc.addEventListener('pointercancel', up);
topc.addEventListener('dblclick', e => { if (lastPT === 'mouse') zoomAt(e.shiftKey ? .5 : 2, ...at(e)); });
topc.addEventListener('focus', () => { if (!told && topc.matches(':focus-visible')) { told = true; toast('Arrow keys move the map, + and − zoom, Esc closes'); } });
topc.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016)), ...at(e)); }, { passive: false });
topc.addEventListener('keydown', e => { const k = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key]; if (k) { cx += k[0] / z; cy += k[1] / z; dirty = need = true; e.preventDefault(); } });
/* Keys: / search, Esc back, + - zoom, N now */
document.addEventListener('keydown', e => {
  const t = e.target, k = e.key; if (e.ctrlKey || e.metaKey || e.altKey || $('about').open) return;
  if (k === 'Escape') { if (t.closest?.('#hits')) { $('q').focus(); $('hits').replaceChildren(); } else if ((t !== $('q') || !t.value) && (sel || tpo)) back(); else return; return e.preventDefault(); }
  if (t.closest?.('input,textarea,select')) return;
  if (k === '/') { e.preventDefault(); $('q').focus(); } else if (k === '+' || k === '=') zoomAt(1.5); else if (k === '-' || k === '−') zoomAt(1 / 1.5); else if (k === 'n' || k === 'N') toNow();
});
$('zi').onclick = () => zoomAt(1.6); $('zo').onclick = () => zoomAt(1 / 1.6); $('zh').onclick = () => { follow = false; home(); };

const measure = () => { const s = getComputedStyle($('sa')), q = $('q').closest('header'); sT = parseFloat(s.paddingTop) || 0; sB = parseFloat(s.paddingBottom) || 0; hdB = q.getBoundingClientRect().bottom; if (SIDE.matches) { root.style.setProperty('--hd2', q.offsetHeight + 'px'); shR = box.getBoundingClientRect().right; barT = $('day').getBoundingClientRect().top; } };
const size = () => { const w = map.clientWidth, h = map.clientHeight; if (!w || !h) return; const first = !W, lay = [SIDE.matches, COMPACT.matches, w > h].join(), [vx, vy] = first ? [] : vc(), x = cx + (vx - W / 2) / z, y = cy + (vy - H / 2) / z; W = w; H = h; measure(); setSheet(snap); requestAnimationFrame(peek); dpr = Math.min(devicePixelRatio || 1, 2); topc.width = W * dpr; topc.height = H * dpr; topc.style.width = W + 'px'; topc.style.height = H + 'px'; const f = 1 + 2 * PAD; base.width = W * f * dpr; base.height = H * f * dpr; base.style.width = W * f + 'px'; base.style.height = H * f + 'px'; dirty = need = true; if (first) home(); else if (lay !== layK) reframe(); else centerOn(x, y); layK = lay; if (seaP) { drawBase(); placeBase(); bars(); } };   // seaP is built last: until then there is nothing to draw
/* Render on demand. The map redraws when something changed (need), during a pan or pinch, while the base layer is out of date,
   and when the clock has moved far enough for the fastest bus (15 m/s) to shift about half a pixel: every 16 ms to 1 s
   while it runs (1 s under reduced motion), never while paused. Bus positions are recomputed only then, or after a time jump;
   a pan or zoom re-projects the last ones, and during a pan or pinch they are recomputed once the fastest bus would have moved 2 px. The panel refreshes after
   positions are recomputed (in the next frame, so that one frame never does both and a tap waits less), and on the minute. */
let busesAt = 0, stale = false, minute = -1, readyMarked = false, owe = -1;   // owe: the panel refresh left for the next frame
const frame = n => {
  requestAnimationFrame(frame);
  const dt = Math.min(n - last, 1000); last = n; if (live) sim = real(); else if (!paused) sim += dt * speed;
  if (hold) { hold = false; return; }   // the frame after a tap shows the control's new state (and the panel) at once; the map follows next frame
  if (owe >= 0) { const f = owe; owe = -1; panel(f); }
  const m = Math.floor(sim / 6e4), gest = ptr.size && moved > 5, iv = paused ? Infinity : still ? 1000 : Math.min(1000, Math.max(16, (gest ? 2000 : 500) / (15 * speed * z))),
    fresh = stale || n - busesAt >= iv - 4, flip = m !== minute, due = panelDue && n - panelAt >= 300,
    draw = fresh || flip || need || dirty || gest;
  if (!draw && !due) return;
  if (fresh) { fleet(); busesAt = n; }   // counted from the frame's start, so a 16 ms interval means every frame
  if (draw) {
    if (follow && sel?.type === 'bus') { const v = buses.find(b => b.id === sel.id); if (v) { const [vx, vy] = vc(); if (Math.hypot(X(v.x) - vx, Y(v.y) - vy) > .3) centerOn(v.x, v.y); } else follow = false; }
    if (dirty && (!drawn || n - drawn.t > 110)) drawBase(); if (drawn) placeBase();
    drawTop(); clock(); need = false;
    if (!readyMarked) { readyMarked = true; performance.mark('br:ready'); bars(); }   // the first time buses are drawn; the histogram follows when idle
  }
  if (fresh || flip || due) { const f = flip || due ? 1 : 0; if (draw && !flip) owe = f; else panel(f); } minute = m;   // on the minute both change together
};

/* Load */
const BUILD = (() => { try { return JSON.parse($('build')?.textContent || 'null'); } catch { return null; } })();   // set by scripts/build.js, absent in dev
const SIZE = BUILD?.size || 1157605; let got = 0, loadFailed = false;
const load = async f => { const r = await fetch(BUILD?.data[f] || `data/${f}.json`); if (!r.ok) throw Error(f); const rd = r.body.getReader(), out = []; for (;;) { const { done, value } = await rd.read(); if (done) break; out.push(value); got += value.length; if (!loadFailed && $('load')) $('load').textContent = `${Math.min(99, Math.round(got / SIZE * 100))}%`; } return JSON.parse(await new Blob(out).text()); };
/* Say which dates the timetable covers, and warn once it has run out */
const validity = () => fetch(BUILD?.data.meta || 'data/meta.json').then(r => r.json()).then(m => {
  const ymd = s => new Date(s.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') + 'T00:00:00+05:30'), f = d => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const end = ymd(m.feedEnd), over = end.getTime() + 864e5 < Date.now();
  $('valid').textContent = over ? `This timetable ended on ${f(end)}, so times may be out of date.` : `Timetable valid ${f(ymd(m.feedStart))} to ${f(end)}.`;
  if (over) toast('This timetable has expired. Times may be out of date.');
}).catch(() => { });
const start = async was => {
  performance.mark('br:data-start');   // read by vitals.js
  try { [stops, roads, pats, land] = await Promise.all(['stops', 'roads', 'trips', 'land'].map(load)); performance.mark('br:data-end'); } catch (err) { loadFailed = true; const off = !navigator.onLine; if (!off) window.BusReport?.capture(err, { phase: 'load' }); $('load').textContent = off ? 'You are offline' : 'Could not load'; $('load').nextElementSibling.textContent = off ? 'Open the app once with a connection and the timetable is saved on this phone. After that it works offline.' : 'The route data did not arrive.'; const b = document.createElement('button'); b.className = 'btn pri'; b.textContent = 'Try again'; b.style.margin = '14px 16px'; b.onclick = () => location.reload(); $('load').parentElement.after(b); return; }
  await Promise.race([Promise.all(['800 13px Mukta', '700 13px Mukta'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 1500))]).catch(() => { });
  roads = roads.map(line); stops = stops.map(([n, la, lo]) => ({ n, x: lo * KX, y: -la * KY }));
  const use = new Float64Array(roads.length);
  pats = pats.map((p, i) => { const q = BusCore.buildPattern(p, i); p.e.forEach(e => use[e] += q.n); (routes.get(q.r) || routes.set(q.r, []).get(q.r)).push(q); return q; });
  routes.forEach(l => l.sort((a, b) => b.n - a.n));
  groupOf = new Int32Array(stops.length); const by = new Map(), slugs = {};
  stops.forEach((s, i) => { const k = s.n.toLowerCase(), l = by.get(k) || by.set(k, []).get(k); let g = l.find(g => Math.hypot(g.x - s.x, g.y - s.y) < 500); if (!g) { const b = slug(s.n), c = slugs[b] = (slugs[b] || 0) + 1; g = { n: s.n, low: k.replace(/[^a-z0-9]+/g, ' '), x: s.x, y: s.y, ids: [], at: [], slug: c > 1 ? `${b}-${c}` : b, i: groups.length }; l.push(g); groups.push(g); } g.ids.push(i); groupOf[i] = g.i; });
  pats.forEach(p => { Object.assign(p, BusCore.runs(p, groupOf)); p.s.forEach((i, k) => groups[groupOf[i]].at.push([p, k])); });
  const PL = PLACES.map(([n, la, lo]) => [n, lo * KX, -la * KY]); for (const g of groups) { let b = Infinity; for (const [n, x, y] of PL) { const e = (x - g.x) ** 2 + (y - g.y) ** 2; if (e < b) { b = e; g.area = n; } } g.shared = by.get(g.n.toLowerCase()).length > 1; }   // "Near Sewri"; bold when another stop has the same name
  const cut = [...use].sort((a, b) => a - b), lim = [.45, .75, .93].map(f => cut[Math.floor(f * cut.length)]); roadP = [0, 1, 2, 3].map(() => new Path2D()); roads.forEach((r, i) => trace(roadP[lim.filter(l => use[i] > l).length], r));
  seaP = new Path2D(); cityP = new Path2D(); land.forEach(([k, ...rs]) => rs.forEach(r => { const P = k === 'sea' ? seaP : cityP; trace(P, line(r)); P.closePath(); }));
  colours(); size(); if (was?.z) { ({ cx, cy, z } = was); if (!was.live) { sim = was.sim; live = false; speed = was.speed; paused = was.paused; } } ui(); fleet();
  try { if (!history.state) { const h = location.hash; history.replaceState({ d: 0 }, '', location.pathname + location.search); if (h && parse(h)) history.pushState({ d: 1 }, '', h); else if (h) toast('That route or stop is not in this timetable.'); } } catch { }   // home goes under a deep link
  route(true); requestAnimationFrame(frame);
  validity();
};
new ResizeObserver(size).observe(map);
const themes = () => { if (seaP) { colours(); bars(); } }; new MutationObserver(themes).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); for (const q of ['(prefers-color-scheme:dark)', '(forced-colors:active)']) matchMedia(q).addEventListener('change', themes);
/* Pressed state in the frame of the touch: browsers apply :active to a touch late or not at all. A class write only, no layout read. */
{ let pr = null; const off = () => { pr?.classList.remove('prs'); pr = null; };
  document.addEventListener('pointerdown', e => { off(); if (e.pointerType !== 'mouse') (pr = e.target.closest?.('button'))?.classList.add('prs'); }, true);
  for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, off, true); }
for (const t of ['popstate', 'hashchange']) addEventListener(t, () => seaP && route());
window.claude?.hot?.snapshot?.(() => ({ cx, cy, z, sim, speed, live, paused }));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});

/* Offline support: the service worker only exists in a built copy (BUILD is set), never in dev */
if (BUILD && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('A new version is ready. Reload to update.'); });
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(err => window.BusReport?.capture(err, { phase: 'service-worker' })));
}
addEventListener('offline', () => toast('You are offline. Showing the saved timetable.'));
addEventListener('online', () => toast('Back online.'));
}
