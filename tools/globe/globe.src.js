import {geoOrthographic, geoPath, geoGraticule10, geoDistance} from 'd3-geo';
import {feature, mesh} from 'topojson-client';

const CITIES = [
  ['London',51.51,-0.13],['Paris',48.86,2.35],['Amsterdam',52.37,4.9],['New York',40.71,-74.01],['Dubai',25.2,55.27],
  ['Los Angeles',34.05,-118.24],['Miami',25.76,-80.19],['Berlin',52.52,13.4],['Milan',45.46,9.19],['Madrid',40.42,-3.7],
  ['Doha',25.29,51.53],['Warsaw',52.23,21.01],['Rome',41.9,12.5],['Stockholm',59.33,18.07],['Lagos',6.52,3.38],
  ['Cairo',30.04,31.24],['Marrakech',31.63,-7.99],['Riyadh',24.71,46.68],['Johannesburg',-26.2,28.05],['Toronto',43.65,-79.38],
  ['Chicago',41.88,-87.63],['Atlanta',33.75,-84.39],['Las Vegas',36.17,-115.14],['San Francisco',37.77,-122.42],['Cape Town',-33.92,18.42],
  ['Barcelona',41.39,2.17],['Munich',48.14,11.58],['Zurich',47.38,8.54],['Hong Kong',22.32,114.17],['Sydney',-33.87,151.21]
];
const MUST = 3; // London, Paris, Amsterdam always show
const VV = new Path2D('M3.55,3.35L86.9,86.7L86.9,3.35M22.95,3.35L74,54.4L74,3.35M106.4,3.35L106.4,86.9L189.95,3.35M119.5,3.35L119.5,54.1L170.25,3.35');

const box = document.querySelector('.wglobe'), cv = document.getElementById('globe');
if (cv) {
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const proj = geoOrthographic().clipAngle(90).precision(0.4);
  const path = geoPath(proj, ctx), grat = geoGraticule10(), sphere = {type: 'Sphere'};
  let land = null, borders = null, coast = null;
  let W = 0, H = 0, dpr = 1, run = false, off = 0, vel = 0, drag = null, lon0 = 0;
  const lat0 = 44;
  const al = CITIES.map(() => 0);

  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); };
  new ResizeObserver(size).observe(cv); size();

  const hit = (a, b) => !(a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3]);

  function draw(t) {
    const desk = W > 700, r = desk ? W * .92 : W * 1.7;
    proj.scale(r).translate([W / 2, H * .5]).rotate([-lon0, -lat0]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); path(sphere); ctx.fillStyle = '#0b0b0b'; ctx.fill();
    ctx.beginPath(); path(grat); ctx.strokeStyle = 'rgba(255,255,255,.035)'; ctx.lineWidth = 1; ctx.stroke();
    if (land) {
      ctx.beginPath(); path(land); ctx.fillStyle = '#1b1b1b'; ctx.fill();
      ctx.beginPath(); path(borders); ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.lineWidth = .7; ctx.stroke();
      ctx.beginPath(); path(coast); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = .8; ctx.stroke();
    }
    // marks: each needs its own space
    const s = desk ? .09 : .075, mw = 190 * s, mh = 90 * s, gap = desk ? 10 : 6, fs = desk ? 10 : 8.5;
    ctx.font = '500 ' + fs + 'px F,sans-serif'; if ('letterSpacing' in ctx) ctx.letterSpacing = '1.4px';
    const marks = [], labels = [], placed = [];
    CITIES.forEach((c, i) => {
      const ll = [c[2], c[1]];
      if (geoDistance(ll, [lon0, lat0]) > 1.45) return;
      const p = proj(ll); if (!p) return;
      const [X, Y] = p; if (X < 8 || X > W - 8 || Y < 8 || Y > H - 8) return;
      const mb = [X - mw / 2 - gap, Y - mh - gap, X + mw / 2 + gap, Y + gap];
      if (i >= MUST && (marks.some(m => hit(mb, m)) || labels.some(l => hit(mb, l)))) return;
      const name = c[0].toUpperCase(), w = ctx.measureText(name).width, h = fs + 2;
      const opts = [
        [X - w / 2, Y + 5, 'center', X],             // below
        [X + mw / 2 + 6, Y - mh / 2 - h / 2, 'left', X + mw / 2 + 6],   // right
        [X - mw / 2 - 6 - w, Y - mh / 2 - h / 2, 'right', X - mw / 2 - 6], // left
        [X - w / 2, Y - mh - 6 - h, 'center', X]        // above
      ];
      let lab = null;
      for (const o of opts) {
        const lb = [o[0] - 4, o[1] - 2, o[0] + w + 4, o[1] + h + 2];
        if (lb[0] < 2 || lb[2] > W - 2 || lb[1] < 2 || lb[3] > H - 2) continue;
        if (labels.some(l => hit(lb, l)) || marks.some(m => hit(lb, m))) continue;
        lab = [o, lb]; break;
      }
      if (!lab && i >= MUST) return;
      marks.push(mb); if (lab) labels.push(lab[1]);
      placed.push({i, X, Y, lab, name});
    });
    // fade in/out
    const on = new Set(placed.map(p => p.i));
    al.forEach((a, i) => { al[i] = a + ((on.has(i) ? 1 : 0) - a) * .14; });
    placed.forEach(({i, X, Y, lab, name}) => {
      const a = al[i]; if (a < .02) return;
      if (!i) { const q = (t / 2400) % 1; ctx.globalAlpha = a * (1 - q); ctx.strokeStyle = '#7EA2F2'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(X, Y - mh / 2, 6 + q * 16, 0, 7); ctx.stroke(); }
      ctx.save(); ctx.globalAlpha = a; ctx.translate(X - mw / 2, Y - mh); ctx.scale(s, s); ctx.lineWidth = 10; ctx.lineCap = ctx.lineJoin = 'round';
      ctx.strokeStyle = i ? '#fff' : '#7EA2F2'; ctx.stroke(VV); ctx.restore();
      if (lab) { const [o] = lab; ctx.globalAlpha = a; ctx.fillStyle = i ? '#9a9a9a' : '#7EA2F2'; ctx.textAlign = o[2]; ctx.textBaseline = 'top'; ctx.fillText(name, o[3], o[1]); }
    });
    ctx.globalAlpha = 1;
  }

  let last = 0;
  function loop(t) {
    if (!run) return;
    last = t;
    if (!drag) { vel *= .94; off += vel; off *= .996; }
    lon0 = (still ? -2 : -14 + 46 * Math.sin(t / 10000)) + off;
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
  box.addEventListener('pointerdown', e => { drag = {x: e.clientX, o: off}; vel = 0; box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => { if (!drag) return; const no = drag.o - (e.clientX - drag.x) * (W > 700 ? .06 : .12); vel = (no - off) * .5; off = no; });
  const end = () => { drag = null; };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
}
