// Root router. Vercel's rewrites send EVERY path here, so /health and
// /execute work through this one function even if the sibling api files
// are not deployed as separate functions. Delegates to the real handlers.
// (Keeps the same behaviour as the container server.mjs.)
import healthHandler from './health.js';
import executeHandler from './execute.js';
import { BROKER } from './_verify.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let path = url.pathname;
  if (path.startsWith('/api/')) path = path.slice(4) || '/';
  if (path === '/health') return healthHandler(req, res);
  if (path === '/execute') return executeHandler(req, res);
  if (path === '/') {
    if (req.method !== 'GET') return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
    return res.status(200).json({ ok: true, service: 'pabal-agent-server', broker: BROKER, actions: [] });
  }
  return res.status(404).json({ ok: false, reason: 'not_found' });
}
