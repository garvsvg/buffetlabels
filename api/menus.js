// Menus are stored in a private Vercel Blob store, one JSON file per menu: menus/<id>.json
import { list, get, put, del, BlobPreconditionFailedError } from '@vercel/blob';
import { authorized } from './_lib.js';

const PREFIX = 'menus/';
const MAX_BYTES = 200000;
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
// Nested objects merge; arrays and plain values replace (same rules the page expects).
function merge(a, b) {
  for (const k of Object.keys(b)) {
    if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k];
  }
  return a;
}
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
      const blobs = [];
      let cursor;
      do {
        const page = await list({ prefix: PREFIX, cursor, limit: 1000 });
        blobs.push(...page.blobs);
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      const menus = (await Promise.all(blobs.map(async (b) => {
        try {
          const m = await readMenu(b.pathname);
          return m ? { id: b.pathname.slice(PREFIX.length).replace(/\.json$/, ''), data: m.data } : null;
        } catch (e) { return null; }
      }))).filter(Boolean);
      return res.status(200).json({ menus });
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
      try { await del(pathname); } catch (e) { /* already gone */ }
    } else {
      return res.status(400).json({ error: 'invalid_argument' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('menus error', e);
    return res.status(500).json({ error: 'unavailable' });
  }
}
