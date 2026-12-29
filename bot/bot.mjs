// Calm Tide Crypto live runner — runs on the entrant's own machine, hourly.
// Reads public Kraken prices, asks strategy.mjs for target weights, and
// places tagged market orders on predicted.gg (paper trading, no real money).
//
// Usage: node bot/bot.mjs [--dry-run]
// Env:   CT_API_KEY (or ~/.predicted/register.json), COMMIT8 (submitted
//        commit's first 8 hex chars, for mf1.<commit8>.<n> order tags),
//        PREDICTED_API_URL (default https://api.predicted.gg)
// State: ~/.predicted/state.json (order counter, peak equity, tranches done)
// Log:   ~/.predicted/bot.log (one JSON line per run)

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CONFIG, UNIVERSE, rebalanceOrders, signal, targetWeights } from './strategy.mjs';

const DRY_RUN = process.argv.includes('--dry-run');
const API = (process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg').replace(/\/+$/, '');
const STATE_DIR = join(homedir(), '.predicted');
const STATE_PATH = join(STATE_DIR, 'state.json');
const LOG_PATH = join(STATE_DIR, 'bot.log');

function apiKey() {
  if (process.env.CT_API_KEY) return process.env.CT_API_KEY;
  const reg = JSON.parse(readFileSync(join(STATE_DIR, 'register.json'), 'utf8'));
  return reg.api_key;
}

async function predicted(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey()}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`predicted.gg ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function kraken(path) {
  const res = await fetch(`https://api.kraken.com/0/public/${path}`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`kraken ${res.status} ${path}`);
  const body = await res.json();
  if (body.error?.length) throw new Error(`kraken ${path}: ${body.error.join(', ')}`);
  return body.result;
}

function loadState() {
  if (existsSync(STATE_PATH)) return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
  return { counter: 0, peakEquity: 0, tranchesDone: 0, runs: 0 };
}

function saveState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

async function marketSignals() {
  const pairs = UNIVERSE.map((u) => u.krakenPair).join(',');
  const ticker = await kraken(`Ticker?pair=${pairs}`);
  const signals = {};
  const prices = {};
  for (const u of UNIVERSE) {
    const price = Number(ticker[u.krakenKey].c[0]);
    const ohlc = await kraken(`OHLC?pair=${u.krakenPair}&interval=1440`);
    const rows = ohlc[u.krakenKey];
    const closes = rows.map((r) => Number(r[4]));
    prices[u.symbol] = price;
    signals[u.symbol] = signal(closes, price);
  }
  return { signals, prices };
}

async function holdings() {
  const body = await predicted('/v1/positions');
  const list = body.positions ?? body.items ?? (Array.isArray(body) ? body : []);
  const held = {};
  for (const p of list) {
    const qty = Number(p.qty ?? p.quantity ?? p.net_qty ?? 0);
    if (p.symbol && qty !== 0) held[p.symbol] = qty;
  }
  return held;
}

async function main() {
  const state = loadState();
  const commit8 = (process.env.COMMIT8 ?? state.commit8 ?? '').slice(0, 8);
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('COMMIT8 env (submitted commit, 8 hex) is required for order tags');
  state.commit8 = commit8;

  const account = await predicted('/v1/account');
  const equity = Number(account.equity);
  state.peakEquity = Math.max(state.peakEquity, equity);
  const drawdown = state.peakEquity > 0 ? 1 - equity / state.peakEquity : 0;

  const { signals, prices } = await marketSignals();
  const weights = targetWeights(signals, drawdown);
  const held = await holdings();

  // Stage the initial entry in tranches; after that, full rebalances only
  // outside the band. One tranche per hourly run.
  const staging = state.tranchesDone < CONFIG.tranches;
  const scale = staging ? 1 / (CONFIG.tranches - state.tranchesDone) : 1;
  const orders = rebalanceOrders({ weights, holdings: held, prices, equity, scale });

  const placed = [];
  for (const order of orders) {
    state.counter += 1;
    const clientOrderId = `mf1.${commit8}.${state.counter}`;
    const qty = (order.notional / prices[order.symbol]).toFixed(8);
    if (DRY_RUN) {
      placed.push({ ...order, qty, clientOrderId, dryRun: true });
      continue;
    }
    const answer = await predicted('/v1/orders', {
      method: 'POST',
      body: JSON.stringify({
        client_order_id: clientOrderId,
        symbol: order.symbol,
        asset_class: 'crypto',
        side: order.side,
        qty,
        type: 'market',
        time_in_force: 'gtc',
      }),
    });
    const o = answer.order ?? answer;
    placed.push({
      ...order,
      qty,
      clientOrderId,
      status: o.status,
      filledQty: o.filled_qty,
      fees: o.fees,
    });
  }
  if (staging && !DRY_RUN) state.tranchesDone += 1;
  state.runs += 1;
  if (!DRY_RUN) saveState(state);

  const summary = {
    at: new Date().toISOString(),
    dryRun: DRY_RUN,
    equity,
    cash: Number(account.cash),
    drawdown: Number(drawdown.toFixed(5)),
    prices,
    signals: Object.fromEntries(
      Object.entries(signals).map(([s, v]) => [
        s,
        {
          eligible: v.eligible,
          mom7: Number(v.mom7.toFixed(4)),
          vsMa30: Number((v.price / v.ma30 - 1).toFixed(4)),
          vol14: Number(v.vol14.toFixed(4)),
        },
      ]),
    ),
    weights,
    holdings: held,
    tranchesDone: state.tranchesDone,
    orders: placed,
  };
  mkdirSync(STATE_DIR, { recursive: true });
  appendFileSync(LOG_PATH, JSON.stringify(summary) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(`bot run failed: ${err.message}`);
  process.exit(1);
});
