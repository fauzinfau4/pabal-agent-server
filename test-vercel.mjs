// Test the Vercel functions (api/*.js) with mock req/res — same 7 checks as
// test-server.mjs, against the exact code that will deploy to Vercel.
// Run: node test-vercel.mjs
// NOTE: set the broker env BEFORE importing the handlers — api/_verify.js
// reads it once at import time (same as Vercel, where env is set before load).
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';

const broker = ethers.Wallet.createRandom();
const other = ethers.Wallet.createRandom();
process.env.PABAL_BROKER_ADDRESS = broker.address;
const { default: healthHandler } = await import('./api/health.js');
const { default: executeHandler } = await import('./api/execute.js');
const { default: routerHandler } = await import('./api/index.js');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

function mockRes() {
  const r = { statusCode: 0, body: null, status(c) { r.statusCode = c; return r; }, json(o) { r.body = o; return r; } };
  return r;
}
async function mockReq({ method, headers = {}, body = null, url = '/' }) {
  const raw = body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const req = { method, headers, url, [Symbol.asyncIterator]: async function* () { if (raw) yield raw; } };
  return req;
}
async function signPing(wallet, body, ts = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(body);
  const hash = createHash('sha256').update(raw).digest('hex');
  const payload = `${wallet.address.toLowerCase()}\n${ts}\n${Number(body.agentId)}\n${hash}`;
  const sig = await wallet.signMessage(payload);
  return { raw, headers: { 'content-type': 'application/json', 'x-pabal-key-id': wallet.address.toLowerCase(), 'x-pabal-timestamp': String(ts), 'x-pabal-signature': sig } };
}
async function runExecute({ method = 'POST', headers = {}, body = null }) {
  const req = await mockReq({ method, headers, body, url: '/execute' });
  const res = mockRes();
  await executeHandler(req, res);
  return res;
}
async function runRouter({ method = 'GET', headers = {}, body = null, url = '/' }) {
  const req = await mockReq({ method, headers, body, url });
  const res = mockRes();
  await routerHandler(req, res);
  return res;
}

const pingBody = { agentId: 9999, user: '0x0000000000000000000000000000000000000001', request: { action: 'pabal.ping', params: {} }, context: { strategy: null, position: null, executions: 0, lastExecutionAt: null } };

// 1. GET /health -> 200 + broker
{
  const res = mockRes();
  await healthHandler({ method: 'GET', headers: {} }, res);
  check('GET /health -> 200 + broker field', res.statusCode === 200 && res.body?.ok === true && res.body?.broker === broker.address.toLowerCase(), `status=${res.statusCode}`);
}
// 2. unsigned POST /execute -> 4xx
{
  const res = await runExecute({ body: pingBody });
  check('unsigned POST /execute -> 4xx', res.statusCode >= 400 && res.statusCode < 500, `status=${res.statusCode}`);
}
// 3. signed pabal.ping -> 200 {"ok": true}
{
  const s = await signPing(broker, pingBody);
  const res = await runExecute({ headers: s.headers, body: s.raw });
  check('signed pabal.ping -> 200 {ok:true}', res.statusCode === 200 && res.body?.ok === true, `status=${res.statusCode}`);
}
// 4. signed by a different wallet (not broker) -> 4xx
{
  const s = await signPing(other, pingBody);
  const res = await runExecute({ headers: s.headers, body: s.raw });
  check('signed by non-broker -> 4xx', res.statusCode >= 400 && res.statusCode < 500, `status=${res.statusCode}`);
}
// 5. stale timestamp (10 min old) -> 4xx
{
  const s = await signPing(broker, pingBody, Math.floor(Date.now() / 1000) - 600);
  const res = await runExecute({ headers: s.headers, body: s.raw });
  check('stale timestamp -> 4xx', res.statusCode >= 400 && res.statusCode < 500, `status=${res.statusCode}`);
}
// 6. tampered body (signed A, sent B) -> 4xx
{
  const s = await signPing(broker, pingBody);
  const tampered = { ...pingBody, request: { action: 'pabal.ping', params: { x: 1 } } };
  const res = await runExecute({ headers: s.headers, body: JSON.stringify(tampered) });
  check('tampered body -> 4xx', res.statusCode >= 400 && res.statusCode < 500, `status=${res.statusCode}`);
}
// 7. signed unknown action -> 4xx
{
  const unkBody = { ...pingBody, request: { action: 'vault.claim', params: {} } };
  const s = await signPing(broker, unkBody);
  const res = await runExecute({ headers: s.headers, body: s.raw });
  check('signed unknown action -> 4xx', res.statusCode >= 400 && res.statusCode < 500, `status=${res.statusCode}`);
}
// 8. No vercel.json rewrites: the root server.mjs IS the Vercel entrypoint
// and handles /health, /execute, / directly. Rewrites to /api/* broke it
// (they diverted /health and /execute to paths the server does not serve).
// The build REQUIRES the root entrypoint — without it Vercel fails with
// "No entrypoint found" and builds 0 functions (seen 29 Nov 2026).
{
  const fs = await import('node:fs');
  check('no vercel.json (server.mjs handles all routes)', !fs.existsSync('./vercel.json'), 'vercel.json must be absent');
  check('root server.mjs exists (Vercel entrypoint)', fs.existsSync('./server.mjs'), 'server.mjs must exist at repo root');
}
// 9-13. router (api/index.js) — the single function Vercel demonstrably serves
{
  const r = await runRouter({ url: '/health' });
  check('router GET /health -> 200', r.statusCode === 200 && r.body?.ok === true, `status=${r.statusCode}`);
}
{
  const r = await runRouter({ url: '/api/health' });
  check('router GET /api/health -> 200', r.statusCode === 200 && r.body?.ok === true, `status=${r.statusCode}`);
}
{
  const r = await runRouter({ url: '/' });
  check('router GET / -> 200 info', r.statusCode === 200 && r.body?.service === 'pabal-agent-server', `status=${r.statusCode}`);
}
{
  const r = await runRouter({ method: 'POST', url: '/execute', body: pingBody });
  check('router unsigned POST /execute -> 4xx', r.statusCode >= 400 && r.statusCode < 500, `status=${r.statusCode}`);
}
{
  const s = await signPing(broker, pingBody);
  const r = await runRouter({ method: 'POST', url: '/execute', headers: s.headers, body: s.raw });
  check('router signed pabal.ping -> 200 {ok:true}', r.statusCode === 200 && r.body?.ok === true, `status=${r.statusCode}`);
}
{
  const r = await runRouter({ url: '/nope' });
  check('router GET /nope -> 404', r.statusCode === 404, `status=${r.statusCode}`);
}

const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `\nALL ${results.length} CHECKS PASSED` : `\n${failed}/${results.length} CHECKS FAILED`);
process.exit(failed === 0 ? 0 : 1);
