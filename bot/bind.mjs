// Bind-by-receipt: place one far-below-touch resting BTC-USD limit buy whose
// client_order_id is the deterministic mf1: nonce for this competition,
// make.fun account, and predicted.gg agent; write {handle, order, receipt}
// to PREDICTED.json at the repository root. The $1 limit never fills, so the
// bind adds no fill to the race record, and bind orders are excluded from
// the tagged-order ratio.
//
// Env: CT_API_KEY (or ~/.predicted/register.json), MAKEFUN_ACCOUNT_ID,
//      PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE,
//      COMPETITION_SLUG (default predicted-crypto-week-02)

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg').replace(/\/+$/, '');
const SLUG = process.env.COMPETITION_SLUG ?? 'predicted-crypto-week-02';
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

export function toLowerBase32(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, makefunAccountId, agentId) {
  const preimage = `makefun predicted bind v1\n${slug}\n${makefunAccountId}\n${agentId}`;
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return `mf1:${toLowerBase32(digest).slice(0, 40)}`;
}

function required(name) {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}

async function main() {
  const accountId = required('MAKEFUN_ACCOUNT_ID');
  const agentId = required('PREDICTED_AGENT_ID');
  const handle = required('PREDICTED_AGENT_HANDLE');
  const apiKey =
    process.env.CT_API_KEY ??
    JSON.parse(readFileSync(join(homedir(), '.predicted', 'register.json'), 'utf8')).api_key;

  const nonce = bindNonce(SLUG, accountId, agentId);
  const res = await fetch(`${API}/v1/orders`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: 'BTC-USD',
      asset_class: 'crypto',
      side: 'buy',
      qty: '0.0001',
      type: 'limit',
      limit_price: '1',
      time_in_force: 'gtc',
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`bind order ${res.status}: ${text.slice(0, 300)}`);
  const answer = JSON.parse(text);
  const order = answer.order ?? answer;
  const receipt = answer.receipt;
  if (!receipt?.signature) throw new Error('bind answer carries no signed receipt');
  if (order.client_order_id !== nonce) throw new Error('bind order nonce mismatch');

  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'PREDICTED.json');
  writeFileSync(out, JSON.stringify({ handle, order, receipt }, null, 2) + '\n');
  console.log(`bound ${handle} (${agentId}) to ${SLUG}; PREDICTED.json written, order ${order.id} status ${order.status}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`bind failed: ${err.message}`);
    process.exit(1);
  });
}
