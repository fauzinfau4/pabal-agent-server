// Shared Pabal request verification (build.md §2), used by api/execute.js.
// No secrets: the broker address is public and pinned via env.
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';

export const BROKER =
  (process.env.PABAL_BROKER_ADDRESS || '0xFA225dDafEd6513DE41b040CB539e94D0F68570C').toLowerCase();
export const TOLERANCE_SEC = 300;

export function verifyPabalRequest({ headers, rawBody, agentId, brokerAddress, toleranceSec = 300 }) {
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
