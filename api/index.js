// GET / (rewritten from /) — small info page for humans checking the deploy.
import { BROKER } from './_verify.js';

export default function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
  return res.status(200).json({ ok: true, service: 'pabal-agent-server', broker: BROKER, actions: [] });
}
