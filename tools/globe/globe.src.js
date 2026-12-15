import {geoOrthographic, geoPath, geoGraticule10, geoDistance} from 'd3-geo';
import {feature, mesh} from 'topojson-client';

const CITIES = [
  ['London',51.51,-0.13],['Paris',48.86,2.35],['Amsterdam',52.37,4.9],['Tokyo',35.68,139.69],['Shanghai',31.23,121.47],['Mumbai',19.08,72.88],['New York',40.71,-74.01],['Dubai',25.2,55.27],
  ['Los Angeles',34.05,-118.24],['Miami',25.76,-80.19],['Berlin',52.52,13.4],['Milan',45.46,9.19],['Madrid',40.42,-3.7],
  ['Doha',25.29,51.53],['Warsaw',52.23,21.01],['Rome',41.9,12.5],['Stockholm',59.33,18.07],['Lagos',6.52,3.38],
  ['Cairo',30.04,31.24],['Marrakech',31.63,-7.99],['Riyadh',24.71,46.68],['Johannesburg',-26.2,28.05],['Toronto',43.65,-79.38],
  ['Chicago',41.88,-87.63],['Atlanta',33.75,-84.39],['Las Vegas',36.17,-115.14],['San Francisco',37.77,-122.42],['Cape Town',-33.92,18.42],
  ['Barcelona',41.39,2.17],['Munich',48.14,11.58],['Zurich',47.38,8.54],['Brussels',50.85,4.35],['Vienna',48.21,16.37],['Prague',50.08,14.44],['Copenhagen',55.68,12.57],['Monaco',43.74,7.42],['Lisbon',38.72,-9.14],['Istanbul',41.01,28.98],['Athens',37.98,23.73],['Abu Dhabi',24.45,54.38],['Kuwait City',29.38,47.99],['Casablanca',33.57,-7.59],['Nairobi',-1.29,36.82],['Accra',5.6,-0.19],['Boston',42.36,-71.06],['Houston',29.76,-95.37],['Hong Kong',22.32,114.17],['Sydney',-33.87,151.21],['Singapore',1.35,103.82],['Seoul',37.57,126.98],['Bangkok',13.76,100.5],['Delhi',28.61,77.21],['Kuala Lumpur',3.14,101.69],['Beijing',39.9,116.4],['Taipei',25.03,121.57],['Manila',14.6,120.98],['Jakarta',-6.21,106.85],['Melbourne',-37.81,144.96],['Auckland',-36.85,174.76],['Mexico City',19.43,-99.13],['São Paulo',-23.55,-46.63],['Rio de Janeiro',-22.91,-43.17],['Buenos Aires',-34.6,-58.38],['Vancouver',49.28,-123.12],['Montreal',45.5,-73.57],['Honolulu',21.31,-157.86],['Osaka',34.69,135.5],['Chengdu',30.57,104.07],['Guangzhou',23.13,113.26],['Ho Chi Minh City',10.82,106.63],['Bangalore',12.97,77.59],['Bali',-8.65,115.22],['Islamabad',33.68,73.05]
];
const MUST = 6; // London, Paris, Amsterdam always show
const VV = new Path2D('M3.55,3.35L86.9,86.7L86.9,3.35M22.95,3.35L74,54.4L74,3.35M106.4,3.35L106.4,86.9L189.95,3.35M119.5,3.35L119.5,54.1L170.25,3.35');

const box = document.querySelector('.wglobe'), cv = document.getElementById('globe');
if (cv) {
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const proj = geoOrthographic().clipAngle(90).precision(0.4);
  const path = geoPath(proj, ctx), grat = geoGraticule10(), sphere = {type: 'Sphere'};
  let land = null, borders = null, coast = null;
  let W = 0, H = 0, dpr = 1, run = false, vx = 0, vy = 0, drag = null, lon0 = -5, lat0 = 40, zoom = 1, idleT = 0, pinch = null;
  const pts = new Map();
  const al = CITIES.map(() => 0);
  let shown = [], tap = -1, tapT = 0;

  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); };
  new ResizeObserver(size).observe(cv); size();

  const hit = (a, b) => !(a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3]);

  function draw(t) {
    const desk = W > 700, r = (desk ? W * .92 : W * 1.7) * zoom;
    proj.scale(r).translate([W / 2, H * .5]).rotate([-lon0, -lat0]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); path(sphere); ctx.fillStyle = '#060606'; ctx.fill();
    ctx.beginPath(); path(grat); ctx.strokeStyle = 'rgba(255,255,255,.022)'; ctx.lineWidth = 1; ctx.stroke();
    if (land) {
      ctx.beginPath(); path(land); ctx.fillStyle = '#111'; ctx.fill();
      ctx.beginPath(); path(borders); ctx.strokeStyle = 'rgba(255,255,255,.055)'; ctx.lineWidth = .6; ctx.stroke();
      ctx.beginPath(); path(coast); ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.lineWidth = .7; ctx.stroke();
    }
    // marks: each needs its own space
    const s = desk ? .09 : .075, mw = 190 * s, mh = 90 * s, gap = desk ? 10 : 6, fs = desk ? 10 : 8.5;
    ctx.font = '600 ' + fs + 'px F,sans-serif'; if ('letterSpacing' in ctx) ctx.letterSpacing = '1.4px';
    const marks = [], placed = [];
    CITIES.forEach((c, i) => {
      const ll = [c[2], c[1]];
      if (geoDistance(ll, [lon0, lat0]) > 1.45) return;
      const p = proj(ll); if (!p) return;
      const [X, Y] = p; if (X < 8 || X > W - 8 || Y < 8 || Y > H - 8) return;
      const mb = [X - mw / 2 - gap, Y - mh - gap, X + mw / 2 + gap, Y + gap];
      if (i && (i >= MUST || zoom < .9) && marks.some(m => hit(mb, m))) return;
      marks.push(mb);
      placed.push({i, X, Y, name: c[0].toUpperCase()});
    });
    // fade in/out
    const on = new Set(placed.map(p => p.i));
    al.forEach((a, i) => { al[i] = a + ((on.has(i) ? 1 : 0) - a) * .14; });
    shown = placed;
    const tapOn = tap >= 0 && t - tapT < 3500;
    placed.forEach(({i, X, Y, name}) => {
      const a = al[i]; if (a < .02) return;
      const sw = tapOn && i === tap ? Math.min(1, (t - tapT) / 200, (3500 - (t - tapT)) / 300) : 0;
      if (!i && sw < .5) { const q = (t / 2400) % 1; ctx.globalAlpha = a * (1 - q); ctx.strokeStyle = '#7EA2F2'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(X, Y - mh / 2, 6 + q * 16, 0, 7); ctx.stroke(); }
      if (sw < 1) { ctx.save(); ctx.globalAlpha = a * (1 - sw); ctx.translate(X - mw / 2, Y - mh); ctx.scale(s, s); ctx.lineWidth = 10; ctx.lineCap = ctx.lineJoin = 'round';
        ctx.strokeStyle = i ? '#fff' : '#7EA2F2'; ctx.stroke(VV); ctx.restore(); }
      if (sw > 0) { ctx.globalAlpha = a * sw; ctx.fillStyle = i ? '#fff' : '#7EA2F2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, X, Y - mh / 2); }
    });
    ctx.globalAlpha = 1;
  }

  let last = 0;
  function loop(t) {
    if (!run) return;
    const dt = last ? Math.min(50, t - last) : 16; last = t;
    if (!drag && !pinch) {
      vx *= .93; vy *= .93; lon0 += vx; lat0 += vy;
      if (!still && t - idleT > 2500) { lon0 += dt * .004; lat0 += (36 - lat0) * .004; } // drift east, towards Asia
    }
    lat0 = Math.max(-60, Math.min(70, lat0)); lon0 = ((lon0 + 540) % 360) - 180;
    draw(t); requestAnimationFrame(loop);
  }
  let loaded = false;
  new IntersectionObserver(es => {
    const v = es[0].isIntersecting;
    if (v && !loaded) {
      loaded = true;
      fetch('data/world.json').then(r => r.json()).then(topo => {
        const o = topo.objects.countries;
        land = feature(topo, o); borders = mesh(topo, o, (a, b) => a !== b); coast = mesh(topo, o, (a, b) => a === b);
      }).catch(() => {});
    }
    if (v && !run) { run = true; requestAnimationFrame(loop); } else if (!v) run = false;
  }).observe(cv);
  const near = e => { const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = -1, bd = 24 * 24;
    shown.forEach(p => { if (al[p.i] < .5) return; const d = (p.X - x) ** 2 + (p.Y - 6 - y) ** 2; if (d < bd) { bd = d; best = p.i; } }); return best; };
  const deg = () => 180 / Math.PI / ((W > 700 ? W * .92 : W * 1.7) * zoom); // degrees per pixel at the centre
  box.addEventListener('pointerdown', e => {
    box.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); idleT = performance.now();
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = {d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: zoom}; drag = null; return; }
    drag = {x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, m: false}; vx = vy = 0; box.style.cursor = 'grabbing';
  });
  box.addEventListener('pointermove', e => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; zoom = Math.max(.5, Math.min(2.6, pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)); idleT = performance.now(); return; }
    if (!drag) { box.style.cursor = near(e) >= 0 ? 'pointer' : 'grab'; return; }
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.m = true;
    const k = deg(), dx = (e.clientX - drag.lx) * k, dy = (e.clientY - drag.ly) * k;
    lon0 -= dx / Math.max(.3, Math.cos(lat0 * Math.PI / 180)); lat0 += dy; vx = -dx * .6; vy = dy * .6;
    drag.lx = e.clientX; drag.ly = e.clientY; idleT = performance.now();
  });
  const end = e => {
    pts.delete(e.pointerId);
    if (pinch) { if (pts.size < 2) pinch = null; drag = null; return; }
    if (drag && !drag.m) { const n = near(e); const now = performance.now(); if (n >= 0) { if (n === tap && now - tapT < 3500) tap = -1; else { tap = n; tapT = now; } } }
    drag = null; box.style.cursor = 'grab'; idleT = performance.now();
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', e => { pts.delete(e.pointerId); drag = null; pinch = null; });
  box.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom = Math.max(.5, Math.min(2.6, zoom * Math.exp(-e.deltaY * .01))); idleT = performance.now(); }, {passive: false});
  box.querySelectorAll('[data-z]').forEach(b => { b.addEventListener('pointerdown', e => e.stopPropagation()); b.addEventListener('click', () => { zoom = Math.max(.5, Math.min(2.6, zoom * (b.dataset.z === '+' ? 1.35 : 1 / 1.35))); idleT = performance.now(); }); });
}
