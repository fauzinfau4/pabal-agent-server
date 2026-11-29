// Test the 3 Pabal approval checks against a local server instance.
// Spawns server.mjs on port 3123 with a fresh random test broker wallet,
// then runs: (1) GET /health -> 2xx, (2) unsigned POST /execute -> 4xx,
// (3) signed pabal.ping -> 200 {"ok": true}, plus negative cases
// (wrong signer, stale timestamp, tampered body, unknown action).
// Run: node test-server.mjs
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';

const PORT = 3123;
const BASE = `http://127.0.0.1:${PORT}`;
const broker = ethers.Wallet.createRandom();
const other = ethers.Wallet.createRandom();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

async function signPing(wallet, body, ts = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(body);
  const hash = createHash('sha256').update(raw).digest('hex');
  const payload = `${wallet.address.toLowerCase()}\n${ts}\n${Number(body.agentId)}\n${hash}`;
  const sig = await wallet.signMessage(payload);
  return { raw, headers: { 'Content-Type': 'application/json', 'X-Pabal-Key-Id': wallet.address.toLowerCase(), 'X-Pabal-Timestamp': String(ts), 'X-Pabal-Signature': sig } };
}

const server = spawn('node', ['container/server.mjs'], {
  cwd: import.meta.dirname,
  env: { ...process.env, PORT: String(PORT), PABAL_BROKER_ADDRESS: broker.address },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write('[server] ' + d));
server.stderr.on('data', (d) => process.stdout.write('[server:err] ' + d));
const stop = () => { try { server.kill('SIGTERM'); } catch {} };

try {
  // wait for /health
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1000) }); up = r.status === 200; } catch {}
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) { console.log('FAIL server did not come up'); stop(); process.exit(1); }

  // 1. GET /health -> 200 + broker
  const h = await fetch(`${BASE}/health`);
  const hj = await h.json();
  check('GET /health -> 200 + broker field', h.status === 200 && hj.ok === true && hj.broker === broker.address.toLowerCase(), `status=${h.status} broker=${hj.broker}`);

  const pingBody = { agentId: 9999, user: '0x0000000000000000000000000000000000000001', request: { action: 'pabal.ping', params: {} }, context: { strategy: null, position: null, executions: 0, lastExecutionAt: null } };

  // 2. unsigned POST /execute -> 4xx
  const u = await fetch(`${BASE}/execute`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pingBody) });
  check('unsigned POST /execute -> 4xx', u.status >= 400 && u.status < 500, `status=${u.status}`);

  // 3. signed pabal.ping -> 200 {"ok": true}
  const s = await signPing(broker, pingBody);
  const p = await fetch(`${BASE}/execute`, { method: 'POST', headers: s.headers, body: s.raw });
  const pj = await p.json().catch(() => ({}));
  check('signed pabal.ping -> 200 {ok:true}', p.status === 200 && pj.ok === true, `status=${p.status} body=${JSON.stringify(pj)}`);

  // 4. signed by a different wallet (not broker) -> 4xx
  const w = await signPing(other, pingBody);
  const wres = await fetch(`${BASE}/execute`, { method: 'POST', headers: w.headers, body: w.raw });
  check('signed by non-broker -> 4xx', wres.status >= 400 && wres.status < 500, `status=${wres.status}`);

  // 5. stale timestamp (10 min old) -> 4xx
  const st = await signPing(broker, pingBody, Math.floor(Date.now() / 1000) - 600);
  const stres = await fetch(`${BASE}/execute`, { method: 'POST', headers: st.headers, body: st.raw });
  check('stale timestamp -> 4xx', stres.status >= 400 && stres.status < 500, `status=${stres.status}`);

  // 6. tampered body (signed A, sent B) -> 4xx
  const tampered = { ...pingBody, request: { action: 'pabal.ping', params: { x: 1 } } };
  const tres = await fetch(`${BASE}/execute`, { method: 'POST', headers: s.headers, body: JSON.stringify(tampered) });
  check('tampered body -> 4xx', tres.status >= 400 && tres.status < 500, `status=${tres.status}`);

  // 7. signed unknown action -> 4xx
  const unkBody = { ...pingBody, request: { action: 'vault.claim', params: {} } };
  const us = await signPing(broker, unkBody);
  const ures = await fetch(`${BASE}/execute`, { method: 'POST', headers: us.headers, body: us.raw });
  check('signed unknown action -> 4xx', ures.status >= 400 && ures.status < 500, `status=${ures.status}`);
} finally {
  stop();
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `\nALL ${results.length} CHECKS PASSED` : `\n${failed}/${results.length} CHECKS FAILED`);
process.exit(failed === 0 ? 0 : 1);
