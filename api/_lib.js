// Shared helpers. Files that start with "_" are not deployed as functions.

// Every request must carry the PIN set in the APP_PIN environment variable.
export function authorized(req) {
  const pin = process.env.APP_PIN;
  if (!pin) return false;
  const sent = String(req.headers['x-app-pin'] || '');
  if (sent.length !== pin.length) return false;
  let diff = 0;
  for (let i = 0; i < pin.length; i++) diff |= sent.charCodeAt(i) ^ pin.charCodeAt(i);
  return diff === 0;
}
