// Calm Tide Crypto — sandbox entrypoint (Node 22, standard library only).
// The live bot runs outside the sandbox (bot/bot.mjs) against predicted.gg.
// This entrypoint only copies the bind-by-receipt file PREDICTED.json from the
// repository root (/bot) to /output/PREDICTED.json, byte for byte, so the
// grader can verify the agent binding. No network, no secrets, deterministic.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const source = join(BOT_DIR, 'PREDICTED.json');

// Fail loudly on a malformed bind file instead of copying garbage downstream.
const parsed = JSON.parse(readFileSync(source, 'utf8')) as {
  handle?: string;
  order?: { client_order_id?: string };
  receipt?: { signature?: string };
};
if (!parsed.handle || !parsed.order?.client_order_id?.startsWith('mf1:') || !parsed.receipt?.signature) {
  console.error('PREDICTED.json is missing handle, mf1: bind nonce, or receipt signature');
  process.exit(1);
}

mkdirSync(OUTPUT_DIR, { recursive: true });
copyFileSync(source, join(OUTPUT_DIR, 'PREDICTED.json'));
console.log(`Calm Tide Crypto: bound agent ${parsed.handle}, PREDICTED.json copied to /output`);
