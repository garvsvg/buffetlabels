// Translates dish names through Vercel AI Gateway. On Vercel, the request carries an OIDC token,
// so no API key is needed. AI_GATEWAY_API_KEY is used instead when it is set.
import { authorized } from './_lib.js';

const PROMPT =
  'You translate a canteen menu for buffet labels at an international campus in Kazakhstan. Dish names may be written in Russian, Kazakh or English.\n' +
  'Rules:\n- "name": a short, natural English dish name in Title Case, at most 40 characters. Use the usual English name where one exists (Борщ -> Borscht, Плов -> Plov, Пельмени -> Pelmeni, Гречка с грибами -> Buckwheat with Mushrooms, Бешбармақ -> Beshbarmak). Add nothing that is not in the original name.\n' +
  '- "other": translate each item to a short English ingredient name in sentence case, same order.\n' +
  '- "otherNonVeg": true if any "other" item is or contains meat, poultry, fish, seafood, gelatin or egg; otherwise false.\n' +
  '- "otherDairy": true if any "other" item is or contains milk, cream, butter, ghee, cheese, yogurt, kefir or another dairy product; otherwise false.\n' +
  '- "ru": the same dish name in natural Russian. "kk": the same dish name in natural Kazakh (Cyrillic). Keep them short, like a menu.\n' +
  'Return only JSON: {"dishes":[{"id":"...","name":"...","ru":"...","kk":"...","other":["..."],"otherNonVeg":false,"otherDairy":false}]}\n\nMenu:\n';

const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) return res.status(401).json({ error: 'pin' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const token = process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
  if (!token) return res.status(500).json({ error: 'sampling_disabled' });

  const list = Array.isArray(req.body && req.body.dishes) ? req.body.dishes.slice(0, 40) : [];
  const dishes = list
    .map((d) => ({ id: str(d && d.id, 64), name: str(d && d.name, 120), other: Array.isArray(d && d.other) ? d.other.slice(0, 20).map((o) => str(o, 60)) : [] }))
    .filter((d) => d.id && d.name);
  if (!dishes.length) return res.status(400).json({ error: 'invalid_request' });

  try {
    const r = await fetch((process.env.AI_GATEWAY_BASE_URL || 'https://ai-gateway.vercel.sh') + '/v1/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'anthropic/claude-haiku-5.5',
        max_tokens: 2000,
        messages: [{ role: 'user', content: PROMPT + JSON.stringify(dishes) }]
      })
    });
    if (r.status === 429) return res.status(429).json({ error: 'rate_limited' });
    if (!r.ok) { console.error('gateway', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ error: 'upstream_error' }); }
    const j = await r.json();
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return res.status(502).json({ error: 'invalid_json' });
    return res.status(200).json({ json: JSON.parse(m[0]) });
  } catch (e) {
    console.error('translate error', e);
    return res.status(502).json({ error: 'invalid_json' });
  }
}
