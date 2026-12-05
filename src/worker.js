// Photobooth API on Cloudflare Workers. Stores each booth's two halves; the page itself is hosted on GitHub Pages.
// Paste this whole file into the Cloudflare dashboard (Workers > your worker > Edit code) and bind a KV namespace as BOOTHS.
// Each booth is one KV entry that expires after 7 days.
//
//   POST /api/booth          {half: <jpeg data URL>}  -> {id}         host creates a booth
//   GET  /api/booth/:id                               -> {host, guest} guest is null until filled
//   PUT  /api/booth/:id      {half: <jpeg data URL>}  -> {ok:true}    friend adds their half (once)
const MAX_BODY = 6 * 1024 * 1024;
const TTL = 7 * 24 * 3600;

const idOk = id => /^[a-z0-9]{10}$/.test(id);
const halfOk = h => typeof h === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(h);
// only these sites may use the API from a browser
const ORIGINS = [/^https:\/\/zbegum\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
function cors(req) {
  const o = req.headers.get('Origin') || '';
  return ORIGINS.some(r => r.test(o)) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : { Vary: 'Origin' };
}
const json = (code, obj) => new Response(JSON.stringify(obj), { status: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
function newId() {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map(x => a[x % a.length]).join('');
}
const frameOk = f => ['film', 'classic', 'black', 'cream'].includes(f);
const filterOk = f => ['vintage', 'hicon', 'silver', 'sepia', 'cyan', 'color'].includes(f);
const cleanCaption = c => typeof c === 'string' ? c.replace(/[\u0000-\u001f]/g, '').slice(0, 40) : '';
const posesOk = p => Array.isArray(p) && p.length === 4 && p.every(n => Number.isInteger(n) && n >= 0 && n < 64);
async function readHalf(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) throw Object.assign(new Error('too big'), { code: 413 });
  let body;
  try { body = JSON.parse(text); } catch { throw Object.assign(new Error('bad json'), { code: 400 }); }
  if (!halfOk(body.half)) throw Object.assign(new Error('bad image'), { code: 400 });
  return body;
}

async function api(req, env, id) {
  try {
    if (req.method === 'POST' && !id) {
      const { half, poses, frame, caption, filter } = await readHalf(req);
      const nid = newId();
      await env.BOOTHS.put(nid, JSON.stringify({ host: half, guest: null, poses: posesOk(poses) ? poses : null, frame: frameOk(frame) ? frame : null, filter: filterOk(filter) ? filter : null, caption: cleanCaption(caption), at: Date.now() }), { expirationTtl: TTL });
      return json(201, { id: nid });
    }
    if (!id || !idOk(id)) return json(404, { error: 'no such booth' });
    const raw = await env.BOOTHS.get(id);
    if (!raw) return json(404, { error: 'no such booth' });
    const booth = JSON.parse(raw);
    if (req.method === 'GET') return json(200, { host: booth.host, guest: booth.guest, poses: booth.poses || null, frame: booth.frame || null, filter: booth.filter || null, caption: booth.caption || '', at: booth.at || null });
    if (req.method === 'PUT') {
      if (booth.guest) return json(409, { error: 'this strip is already finished' });
      booth.guest = (await readHalf(req)).half; booth.done = Date.now();
      await env.BOOTHS.put(id, JSON.stringify(booth), { expirationTtl: TTL });
      return json(200, { ok: true });
    }
    return json(405, { error: 'method not allowed' });
  } catch (e) {
    return json(e.code || 500, { error: e.message });
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/api\/booth(?:\/([^/]+))?\/?$/);
    if (m) {
      const h = cors(req);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
      const res = await api(req, env, m[1]);
      for (const [k, v] of Object.entries(h)) res.headers.set(k, v);
      return res;
    }
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('Photobooth storage is running.', { status: 200 });
  },
};
