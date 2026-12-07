// Menus are stored in a private Vercel Blob store, one JSON file per menu: menus/<id>.json
// A deleted menu moves to trash/<id>.json ({ deletedAt, data }) and can be restored for 30 days.
import { list, get, put, del, BlobPreconditionFailedError } from '@vercel/blob';
import { authorized } from './_lib.js';

const PREFIX = 'menus/';
const TRASH = 'trash/';
const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // deleted menus are kept for 30 days
const MAX_BYTES = 200000;
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
// Nested objects merge; arrays and plain values replace (same rules the page expects).
function merge(a, b) {
  for (const k of Object.keys(b)) {
    if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k];
  }
  return a;
}
async function listAll(prefix) {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}
const idOf = (b, prefix) => b.pathname.slice(prefix.length).replace(/\.json$/, '');
async function readMenu(pathname) {
  const r = await get(pathname, { access: 'private' });
  if (!r || r.statusCode !== 200) return null;
  const text = await new Response(r.stream).text();
  return { data: JSON.parse(text), etag: r.blob.etag };
}
const write = (pathname, data, extra = {}) =>
  put(pathname, JSON.stringify(data), {
    access: 'private', allowOverwrite: true, addRandomSuffix: false,
    contentType: 'application/json', cacheControlMaxAge: 60, ...extra
  });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) return res.status(401).json({ error: 'pin' });
  try {
    if (req.method === 'GET') {
      const [blobs, trashed] = await Promise.all([listAll(PREFIX), listAll(TRASH)]);
      const menus = (await Promise.all(blobs.map(async (b) => {
        try {
          const m = await readMenu(b.pathname);
          return m ? { id: idOf(b, PREFIX), data: m.data } : null;
        } catch (e) { return null; }
      }))).filter(Boolean);
      // Recently deleted: anything older than 30 days is removed for good here.
      const now = Date.now();
      const old = trashed.filter((b) => now - new Date(b.uploadedAt).getTime() > KEEP_MS);
      if (old.length) { try { await del(old.map((b) => b.pathname)); } catch (e) { console.error('trash purge', e); } }
      const trash = (await Promise.all(trashed.filter((b) => !old.includes(b)).map(async (b) => {
        try {
          const m = await readMenu(b.pathname);
          return m && isObj(m.data.data) ? { id: idOf(b, TRASH), deletedAt: m.data.deletedAt || b.uploadedAt, data: m.data.data } : null;
        } catch (e) { return null; }
      }))).filter(Boolean);
      return res.status(200).json({ menus, trash });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

    const { op, id, data, patch } = req.body || {};
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return res.status(400).json({ error: 'invalid_argument' });
    const pathname = PREFIX + id + '.json';

    if (op === 'set') {
      const body = isObj(data) ? data : {};
      if (JSON.stringify(body).length > MAX_BYTES) return res.status(413).json({ error: 'quota_exceeded' });
      await write(pathname, body);
    } else if (op === 'update') {
      // Read, merge, write only if nobody changed the file in between; retry on a clash.
      for (let attempt = 0; ; attempt++) {
        const cur = await readMenu(pathname);
        if (!cur) return res.status(404).json({ error: 'not_found' });
        const next = merge(cur.data, isObj(patch) ? patch : {});
        if (JSON.stringify(next).length > MAX_BYTES) return res.status(413).json({ error: 'quota_exceeded' });
        try { await write(pathname, next, { ifMatch: cur.etag }); break; }
        catch (e) {
          if (e instanceof BlobPreconditionFailedError && attempt < 4) continue;
          throw e;
        }
      }
    } else if (op === 'delete') {
      // Keep a copy in the trash first, so the menu can be restored for 30 days.
      const cur = await readMenu(pathname); // null if already gone; any other error stops the delete
      if (cur) await write(TRASH + id + '.json', { deletedAt: new Date().toISOString(), data: cur.data });
      try { await del(pathname); } catch (e) { /* already gone */ }
    } else if (op === 'restore') {
      const tpath = TRASH + id + '.json';
      const gone = await readMenu(tpath);
      if (!gone || !isObj(gone.data.data)) return res.status(404).json({ error: 'not_found' });
      const live = await readMenu(pathname);
      if (live) return res.status(409).json({ error: 'exists' });
      await write(pathname, gone.data.data);
      try { await del(tpath); } catch (e) { /* restored either way */ }
    } else {
      return res.status(400).json({ error: 'invalid_argument' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('menus error', e);
    return res.status(500).json({ error: 'unavailable' });
  }
}
