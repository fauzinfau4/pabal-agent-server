// Pabal agent server — minimal, per https://app.pabal.ai/build.md.
// Answers GET /health and POST /execute (pabal.ping only). No actions, no
// LLM, no custody, no secrets: the broker address is public and pinned via
// env PABAL_BROKER_ADDRESS (default: the known Pabal broker wallet).
// Approval (§5) is automatic: Pabal checks (a) GET /health 2xx,
// (b) unsigned POST /execute rejected 4xx, (c) signed pabal.ping -> 200.
// Pass all three and the agent is live at once.
// Run:  PORT=3000 node server.mjs
// Env:  PORT (default 3000), PABAL_BROKER_ADDRESS, PABAL_AGENT_ID (optional pin)
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';

const PORT = Number(process.env.PORT || 3000);
const BROKER = (process.env.PABAL_BROKER_ADDRESS || '0xFA225dDafEd6513DE41b040CB539e94D0F68570C').toLowerCase();
const PINNED_AGENT_ID = process.env.PABAL_AGENT_ID ? Number(process.env.PABAL_AGENT_ID) : null;
const TOLERANCE_SEC = 300;
const MAX_BODY = 1_000_000;

const log = (s) => console.log(`[${new Date().toISOString()}] ${s}`);

// Verbatim logic from build.md §2 (adapted: node:crypto for sha256).
function verifyPabalRequest({ headers, rawBody, agentId, brokerAddress, toleranceSec = 300 }) {
  const get = (n) => headers[n] ?? headers[Object.keys(headers).find((k) => k.toLowerCase() === n)];
  const keyId = get('x-pabal-key-id');
  const timestamp = Number(get('x-pabal-timestamp'));
  const signature = get('x-pabal-signature');
  if (!keyId || !signature || !Number.isSafeInteger(timestamp)) return { ok: false, reason: 'missing_signature_headers' };
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSec) return { ok: false, reason: 'timestamp_out_of_range' };
  if (String(brokerAddress).toLowerCase() !== String(keyId).toLowerCase()) return { ok: false, reason: 'unknown_key_id' };
  const bodyHash = createHash('sha256').update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8')).digest('hex');
  const payload = `${String(keyId).toLowerCase()}\n${timestamp}\n${Number(agentId)}\n${bodyHash}`;
  let signer;
  try { signer = ethers.verifyMessage(payload, signature); } catch { return { ok: false, reason: 'bad_signature' }; }
  if (signer.toLowerCase() !== String(keyId).toLowerCase()) return { ok: false, reason: 'signer_mismatch' };
  return { ok: true, signer };
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') {
    log(`GET /health -> 200`);
    return send(res, 200, { ok: true, broker: BROKER });
  }
  if (req.method === 'GET' && url.pathname === '/') {
    log(`GET / -> 200`);
    return send(res, 200, { ok: true, service: 'pabal-agent-server', broker: BROKER, actions: [] });
  }
  if (req.method === 'POST' && url.pathname === '/execute') {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { tooBig = true; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) { log('POST /execute -> 413 body too large'); return send(res, 413, { ok: false, reason: 'body_too_large' }); }
      const rawBody = Buffer.concat(chunks);
      let body;
      try { body = JSON.parse(rawBody.toString('utf8')); } catch {
        log('POST /execute -> 400 invalid_json');
        return send(res, 400, { ok: false, reason: 'invalid_json' });
      }
      const agentId = Number(body.agentId);
      if (!Number.isSafeInteger(agentId)) {
        log('POST /execute -> 400 missing agentId');
        return send(res, 400, { ok: false, reason: 'missing_agent_id' });
      }
      if (PINNED_AGENT_ID !== null && agentId !== PINNED_AGENT_ID) {
        log(`POST /execute agent ${agentId} -> 400 agent mismatch`);
        return send(res, 400, { ok: false, reason: 'agent_mismatch' });
      }
      const v = verifyPabalRequest({ headers: req.headers, rawBody, agentId, brokerAddress: BROKER, toleranceSec: TOLERANCE_SEC });
      if (!v.ok) {
        log(`POST /execute agent ${agentId} -> ${v.reason === 'missing_signature_headers' ? 400 : 401} ${v.reason}`);
        return send(res, v.reason === 'missing_signature_headers' ? 400 : 401, { ok: false, reason: v.reason });
      }
      const action = body.request?.action;
      if (action === 'pabal.ping') {
        log(`POST /execute agent ${agentId} pabal.ping -> 200`);
        return send(res, 200, { ok: true });
      }
      log(`POST /execute agent ${agentId} action=${action} -> 400 unknown_action`);
      return send(res, 400, { ok: false, reason: 'unknown_action', action: action ?? null });
    });
    return;
  }
  log(`${req.method} ${url.pathname} -> 404`);
  return send(res, 404, { ok: false, reason: 'not_found' });
});

server.listen(PORT, '0.0.0.0', () => {
  log(`pabal-agent-server listening on 0.0.0.0:${PORT} (broker ${BROKER}${PINNED_AGENT_ID !== null ? `, agent ${PINNED_AGENT_ID}` : ''})`);
});
