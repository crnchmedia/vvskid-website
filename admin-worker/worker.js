// VVS Kid dashboard – Cloudflare Worker
// Handles sign-in for vvskid.com/admin and saves edits to the website repo.
//
// Secrets to add in Cloudflare (Settings → Variables and Secrets):
//   ADMIN_USERS    {"owner@gmail.com":"their-password","adam@crnchmedia.com":"your-password"}
//   SESSION_SECRET any long random string
//   GITHUB_TOKEN   fine-grained token, only repo crnchmedia/vvskid-website, Contents: Read and write
//   TURNSTILE_SECRET  secret key of the Turnstile widget for vvskid.com (human check on sign-in)
// Optional plain variables:
//   REPO           default crnchmedia/vvskid-website
//   BRANCH         default main
//   ALLOWED_ORIGINS default https://vvskid.com,https://www.vvskid.com

const enc = new TextEncoder();
const SESSION_DAYS = 14;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const b64url = (buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(s))));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}

function users(env) {
  try {
    const u = JSON.parse(env.ADMIN_USERS || '{}');
    return Object.fromEntries(Object.entries(u).map(([k, v]) => [k.trim().toLowerCase(), String(v)]));
  } catch {
    return {};
  }
}

async function makeToken(env, email) {
  const payload = b64url(enc.encode(JSON.stringify({ e: email, x: Date.now() + SESSION_DAYS * 864e5 })));
  return payload + '.' + (await hmac(env.SESSION_SECRET, payload));
}
async function checkToken(env, req) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [payload, sig] = t.split('.');
  if (!payload || !sig) return null;
  const good = await hmac(env.SESSION_SECRET, payload);
  if (!same(enc.encode(good), enc.encode(sig))) return null;
  try {
    const p = JSON.parse(fromB64url(payload));
    if (p.x < Date.now()) return null;
    if (!(p.e in users(env))) return null; // removed users are signed out
    return p.e;
  } catch {
    return null;
  }
}

function gh(env) {
  const repo = env.REPO || 'crnchmedia/vvskid-website';
  const base = `https://api.github.com/repos/${repo}`;
  return async (path, opts = {}) => {
    const r = await fetch(base + path, {
      ...opts,
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'vvskid-dashboard',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${j.message || 'error'}`);
    return j;
  };
}

const decodeB64Utf8 = (b64) => {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

// ---- WhatsApp number: stored encrypted in content/private.json, never shown in the site's files ----
async function waKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(env.SESSION_SECRET + '|wa'));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function sealWa(env, num) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await waKey(env), enc.encode(num)));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
  let s = ''; for (const b of all) s += String.fromCharCode(b);
  return btoa(s);
}
async function openWa(env, sealed) {
  try {
    const bin = atob(sealed); const all = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) all[i] = bin.charCodeAt(i);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await waKey(env), all.slice(12));
    return new TextDecoder().decode(pt);
  } catch { return ''; }
}
async function readWa(env) {
  const g = gh(env);
  try {
    const f = await g(`/contents/content/private.json?ref=${env.BRANCH || 'main'}`);
    const j = JSON.parse(decodeB64Utf8(f.content));
    return j.wa ? await openWa(env, j.wa) : '';
  } catch { return ''; }
}
let waCache = { n: '', at: 0 };
const waIntl = (n) => { let d = String(n || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '44' + d.slice(1); return d; };

async function waReveal(req, env) {
  const { human } = await req.json().catch(() => ({}));
  if (!env.TURNSTILE_SECRET || !(await humanCheck(env, req, human))) return { status: 400, body: { error: 'Please complete the check and try again.' } };
  if (!waCache.n || Date.now() - waCache.at > 300000) waCache = { n: waIntl(await readWa(env)), at: Date.now() };
  if (waCache.n.length < 10) return { status: 503, body: { error: 'WhatsApp is not available right now. Please try again shortly.' } };
  return { body: { n: waCache.n } };
}

// ---- content clean-up so a bad save can never break the site ----
const str = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const mediaPath = (v) => {
  const s = str(v, 200).replace(/^\/+/, '');
  return /^(img|vid)\/[A-Za-z0-9._-]+\.(jpe?g|png|webp|mp4)$/i.test(s) && !s.includes('..') ? s : '';
};
const CATS = ['watches', 'chains', 'rings', 'bracelets', 'eyewear', 'custom'];
const STYLES = ['iced', 'twotone', 'gold', 'classic'];
const THUMB_KEYS = ['watches', 'chains', 'rings', 'bracelets', 'eyewear', 'custom', 'service', 'svc-custom', 'svc-service'];

function cleanHome(h) {
  if (!h || typeof h !== 'object') throw new Error('Homepage content missing');
  const banner = (Array.isArray(h.banner) ? h.banner : []).map((b) => ({ text: str(b && b.text, 120) })).filter((b) => b.text).slice(0, 10);
  const slides = (Array.isArray(h.slides) ? h.slides : [])
    .map((s) => {
      const o = { caption: str(s && s.caption, 160), image: mediaPath(s && s.image) };
      const v = mediaPath(s && s.video);
      if (v && v.endsWith('.mp4')) o.video = v;
      const f = Number(s && s.focus);
      o.focus = Number.isFinite(f) ? Math.max(0, Math.min(100, Math.round(f))) : 50;
      return o;
    })
    .filter((s) => s.image)
    .slice(0, 20);
  if (!slides.length) throw new Error('Keep at least one hero slide');
  const thumbs = {};
  for (const k of THUMB_KEYS) {
    const t = h.thumbs && h.thumbs[k];
    const img = mediaPath(t && t.image);
    if (!img || img.endsWith('.mp4')) continue;
    const f = Number(t.focus);
    thumbs[k] = { image: img, focus: Number.isFinite(f) ? Math.max(0, Math.min(100, Math.round(f))) : 50 };
  }
  const hours = (Array.isArray(h.hours) ? h.hours : [])
    .map((x) => ({ days: str(x && x.days, 40), time: str(x && x.time, 40) }))
    .filter((x) => x.days && x.time)
    .slice(0, 10);
  const i = h.info && typeof h.info === 'object' ? h.info : {};
  const handle = (v) => str(v, 120).replace(/^https?:\/\/[^/]+\/(add\/)?@?/i, '').replace(/^@/, '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  const info = {
    whatsapp: str(i.whatsapp, 30).replace(/[^0-9+ ]/g, ''),
    email: /^[^\s@<>"]+@[^\s@<>"]+\.[A-Za-z]{2,}$/.test(str(i.email, 120)) ? str(i.email, 120) : '',
    instagram: handle(i.instagram), snapchat: handle(i.snapchat), tiktok: handle(i.tiktok), x: handle(i.x),
  };
  if (info.whatsapp.replace(/\D/g, '').length < 10) throw new Error('Please enter a full WhatsApp number, e.g. 07123 456789');
  return { banner, slides, thumbs, hours, info };
}

function cleanProducts(list) {
  if (!Array.isArray(list)) throw new Error('Products missing');
  const seen = new Set();
  return list.slice(0, 500).map((p, i) => {
    const o = {};
    let id = str(p && p.id, 40).replace(/[^A-Za-z0-9-]/g, '') || 'p' + (i + 1);
    while (seen.has(id)) id += 'x';
    seen.add(id);
    o.id = id;
    o.name = str(p.name, 140);
    o.category = CATS.includes(p.category) ? p.category : 'custom';
    if (o.category === 'watches' && STYLES.includes(p.style)) o.style = p.style;
    o.tag = str(p.tag, 30);
    o.newin = p.newin === true;
    o.description = str(p.description, 1500);
    o.images = (Array.isArray(p.images) ? p.images : []).map(mediaPath).filter((x) => x && !x.endsWith('.mp4')).slice(0, 12);
    o.options = (Array.isArray(p.options) ? p.options : [])
      .map((x) => ({ label: str(x && x.label, 40), choices: (Array.isArray(x && x.choices) ? x.choices : []).map((c) => str(c, 60)).filter(Boolean).slice(0, 20) }))
      .filter((x) => x.label && x.choices.length)
      .slice(0, 8);
    o.specs = (Array.isArray(p.specs) ? p.specs : [])
      .map((x) => ({ label: str(x && x.label, 40), value: str(x && x.value, 120) }))
      .filter((x) => x.label)
      .slice(0, 12);
    if (!o.name) throw new Error(`Product ${i + 1} needs a name`);
    if (!o.images.length) throw new Error(`"${o.name}" needs at least one photo`);
    return o;
  });
}

// ---- handlers ----
async function humanCheck(env, req, token) {
  if (!env.TURNSTILE_SECRET) return true; // human check not switched on
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', String(token));
  const ip = req.headers.get('CF-Connecting-IP');
  if (ip) body.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const j = await r.json().catch(() => ({}));
  return j.success === true;
}

async function login(req, env) {
  const { email, password, human } = await req.json().catch(() => ({}));
  if (!(await humanCheck(env, req, human))) return { status: 400, body: { error: 'Please complete the "verify you are human" check and try again.' } };
  const e = String(email || '').trim().toLowerCase();
  const u = users(env);
  const ok = e in u && same(await digest(password || ''), await digest(u[e]));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1200));
    return { status: 401, body: { error: 'Wrong email or password' } };
  }
  return { body: { token: await makeToken(env, e), email: e } };
}

async function load(env) {
  const g = gh(env);
  const branch = env.BRANCH || 'main';
  const [home, products, ref] = await Promise.all([
    g(`/contents/content/home.json?ref=${branch}`),
    g(`/contents/content/products.json?ref=${branch}`),
    g(`/git/ref/heads/${branch}`),
  ]);
  const homeJ = JSON.parse(decodeB64Utf8(home.content));
  homeJ.info = { ...(homeJ.info || {}), whatsapp: (await readWa(env)) || (homeJ.info && homeJ.info.whatsapp) || '' };
  delete homeJ.info.phone;
  return {
    body: {
      home: homeJ,
      products: JSON.parse(decodeB64Utf8(products.content)),
      version: ref.object.sha,
    },
  };
}

async function save(req, env, email) {
  const data = await req.json().catch(() => null);
  if (!data) return { status: 400, body: { error: 'Nothing to save' } };
  const files = [];
  if (data.home) {
    const ch = cleanHome(data.home);
    const wa = ch.info.whatsapp; delete ch.info.whatsapp;
    files.push({ path: 'content/home.json', text: JSON.stringify(ch, null, 2) + '\n' });
    files.push({ path: 'content/private.json', text: JSON.stringify({ note: 'Encrypted. Only the dashboard worker can read this.', wa: await sealWa(env, wa) }, null, 2) + '\n' });
    waCache = { n: waIntl(wa), at: Date.now() };
  }
  if (data.products) files.push({ path: 'content/products.json', text: JSON.stringify(cleanProducts(data.products), null, 2) + '\n' });
  const uploads = (Array.isArray(data.uploads) ? data.uploads : []).slice(0, 40).map((u) => {
    const path = mediaPath(u && u.path);
    if (!path || typeof u.base64 !== 'string') throw new Error('Bad upload');
    if (u.base64.length * 0.75 > MAX_UPLOAD_BYTES) throw new Error(`${path.split('/').pop()} is over 25MB`);
    return { path, base64: u.base64 };
  });
  if (!files.length && !uploads.length) return { status: 400, body: { error: 'Nothing to save' } };

  const g = gh(env);
  const branch = env.BRANCH || 'main';
  const ref = await g(`/git/ref/heads/${branch}`);
  const head = ref.object.sha;
  if (data.version && data.version !== head) {
    // someone else published in the meantime: only block if they touched the same content files
    const cmp = await g(`/compare/${data.version}...${head}`);
    const touched = new Set((cmp.files || []).map((f) => f.filename));
    if (files.some((f) => f.path !== 'content/private.json' && touched.has(f.path)))
      return { status: 409, body: { error: 'The site was updated somewhere else since you opened the dashboard. Reload to get the latest, then make your change again.' } };
  }
  const commit = await g(`/git/commits/${head}`);
  const tree = [];
  for (const u of uploads) {
    const b = await g('/git/blobs', { method: 'POST', body: JSON.stringify({ content: u.base64, encoding: 'base64' }) });
    tree.push({ path: u.path, mode: '100644', type: 'blob', sha: b.sha });
  }
  for (const f of files) {
    const b = await g('/git/blobs', { method: 'POST', body: JSON.stringify({ content: f.text, encoding: 'utf-8' }) });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: b.sha });
  }
  const t = await g('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree }) });
  if (t.sha === commit.tree.sha) return { body: { ok: true, version: head, unchanged: true } };
  const now = new Date().toISOString();
  const c = await g('/git/commits', {
    method: 'POST',
    body: JSON.stringify({
      message: `Dashboard update by ${email}`,
      tree: t.sha,
      parents: [head],
      author: { name: 'VVS Kid dashboard', email: 'dashboard@vvskid.com', date: now },
    }),
  });
  await g(`/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
  return { body: { ok: true, version: c.sha } };
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || 'https://vvskid.com,https://www.vvskid.com').split(',').map((s) => s.trim());
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const reply = (r) =>
      new Response(JSON.stringify(r.body), { status: r.status || 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

    if (!env.SESSION_SECRET || !env.GITHUB_TOKEN) return reply({ status: 500, body: { error: 'Dashboard is not set up yet' } });
    if (origin && !allowed.includes(origin)) return reply({ status: 403, body: { error: 'Not allowed' } });

    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    try {
      if (path === '/login' && req.method === 'POST') return reply(await login(req, env));
      if (path === '/wa' && req.method === 'POST') return reply(await waReveal(req, env));
      const email = await checkToken(env, req);
      if (!email) return reply({ status: 401, body: { error: 'Please sign in again' } });
      if (path === '/content' && req.method === 'GET') return reply(await load(env));
      if (path === '/save' && req.method === 'POST') return reply(await save(req, env, email));
      return reply({ status: 404, body: { error: 'Not found' } });
    } catch (e) {
      const msg = String(e.message || e);
      return reply({ status: msg.startsWith('GitHub') ? 502 : 400, body: { error: msg.startsWith('GitHub') ? 'Could not reach the website files. Try again in a minute.' : msg } });
    }
  },
};
