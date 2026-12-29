// Strategy self-tests: node tests/strategy.test.mjs
import assert from 'node:assert/strict';
import { CONFIG, mppm, rebalanceOrders, signal, targetWeights } from '../bot/strategy.mjs';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// Flat market: no trend, nothing eligible, stay in cash (par).
check('flat market stays in cash', () => {
  const closes = Array(40).fill(100);
  const s = signal(closes, 100);
  assert.equal(s.eligible, false);
  const w = targetWeights({ 'BTC-USD': s, 'ETH-USD': s, 'SOL-USD': s });
  assert.deepEqual(Object.values(w), [0, 0, 0]);
});

// Steady uptrend: eligible, gross inside caps.
check('uptrend invests within caps', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 * Math.pow(1.004, i));
  const price = closes[closes.length - 1] * 1.004;
  const s = signal(closes, price);
  assert.equal(s.eligible, true);
  const w = targetWeights({ 'BTC-USD': s, 'ETH-USD': s, 'SOL-USD': s });
  const gross = Object.values(w).reduce((a, b) => a + b, 0);
  assert.ok(gross <= CONFIG.grossCap + 1e-9, `gross ${gross}`);
  assert.ok(gross >= CONFIG.minGross, `gross ${gross}`);
  for (const v of Object.values(w)) assert.ok(v <= CONFIG.perAssetCap + 1e-9);
});

// Downtrend: below 30-day mean, not eligible even after a bounce day.
check('downtrend is not bought', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 * Math.pow(0.996, i));
  const s = signal(closes, closes[closes.length - 1] * 1.01);
  assert.equal(s.eligible, false);
});

// Drawdown brake: halve at 1.2%, flat at 2%.
check('drawdown brake halves then flattens', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 * Math.pow(1.004, i));
  const s = signal(closes, closes[closes.length - 1] * 1.004);
  const sig = { 'BTC-USD': s, 'ETH-USD': s, 'SOL-USD': s };
  const gross = (w) => Object.values(w).reduce((a, b) => a + b, 0);
  const full = gross(targetWeights(sig, 0));
  const halved = gross(targetWeights(sig, 0.015));
  assert.ok(Math.abs(halved - full / 2) < 0.02, `${halved} vs ${full / 2}`);
  assert.equal(gross(targetWeights(sig, 0.025)), 0);
});

// Rebalance: buys toward target, respects band and min notional, never
// sells more than held.
check('rebalance orders respect band, minimums, holdings', () => {
  const orders = rebalanceOrders({
    weights: { 'BTC-USD': 0.12, 'ETH-USD': 0.08, 'SOL-USD': 0 },
    holdings: { 'BTC-USD': 0.1, 'SOL-USD': 10 },
    prices: { 'BTC-USD': 50000, 'ETH-USD': 2000, 'SOL-USD': 60 },
    equity: 100000,
  });
  const btc = orders.find((o) => o.symbol === 'BTC-USD');
  assert.equal(btc.side, 'buy');
  assert.ok(Math.abs(btc.notional - 7000) < 1);
  const sol = orders.find((o) => o.symbol === 'SOL-USD');
  assert.equal(sol.side, 'sell');
  assert.ok(sol.notional <= 600);
  // Inside the band: no order.
  const none = rebalanceOrders({
    weights: { 'BTC-USD': 0.05 },
    holdings: { 'BTC-USD': 0.1 },
    prices: { 'BTC-USD': 50000 },
    equity: 100000,
  });
  assert.equal(none.length, 0);
});

// MPPM: flat week scores exactly par; steady gains beat volatile ones with
// the same mean (the gamma=10 variance penalty the strategy is built around).
check('mppm par and variance penalty', () => {
  assert.ok(Math.abs(mppm([0, 0, 0, 0, 0, 0, 0, 0])) < 1e-9);
  const steady = mppm(Array(8).fill(0.001));
  const volatile = mppm([0.021, -0.019, 0.021, -0.019, 0.021, -0.019, 0.021, -0.019]);
  assert.ok(steady > 0);
  assert.ok(volatile < steady, `${volatile} !< ${steady}`);
});

console.log(`\n${passed}/6 strategy tests passed`);
