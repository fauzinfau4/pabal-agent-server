// POST /execute (rewritten from /execute) — Pabal approval checks (b) + (c).
// Unsigned calls are rejected 4xx; a signed pabal.ping answers 200 {"ok": true}.
// bodyParser must stay OFF: the signature is verified against the RAW body.
import { BROKER, TOLERANCE_SEC, verifyPabalRequest } from './_verify.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const rawBody = Buffer.concat(chunks);
  let body;
  try { body = JSON.parse(rawBody.toString('utf8')); } catch {
    return res.status(400).json({ ok: false, reason: 'invalid_json' });
  }
  const agentId = Number(body.agentId);
  if (!Number.isSafeInteger(agentId)) return res.status(400).json({ ok: false, reason: 'missing_agent_id' });
  const v = verifyPabalRequest({ headers: req.headers, rawBody, agentId, brokerAddress: BROKER, toleranceSec: TOLERANCE_SEC });
  if (!v.ok) return res.status(v.reason === 'missing_signature_headers' ? 400 : 401).json({ ok: false, reason: v.reason });
  const action = body.request?.action;
  if (action === 'pabal.ping') return res.status(200).json({ ok: true });
  return res.status(400).json({ ok: false, reason: 'unknown_action', action: action ?? null });
}
