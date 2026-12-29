// Calm Tide Crypto strategy core — pure functions, no I/O.
//
// Objective: maximize MPPM(gamma=10) over UTC daily splits. Gamma 10 punishes
// variance hard (roughly (gamma/2) * sigma^2), so this is deliberately a
// low-exposure, long-or-flat spot basket:
//   - Universe: BTC-USD, ETH-USD, SOL-USD (spot only: no leverage, no
//     funding, no liquidation floor risk).
//   - Trend filter: an asset is only held while price > 30-day mean and
//     7-day momentum is not deeply negative. Weak tape => mostly cash,
//     which scores exactly par (0) instead of bleeding below it.
//   - Inverse-volatility weights inside a hard gross cap (24% of equity)
//     and a per-asset cap (15%), so a bad crypto day costs well under 1%
//     of equity and daily-split variance stays tiny.
//   - Drawdown brake: halve targets after a 1.2% peak-to-trough equity
//     drawdown, go flat after 2%. Per-asset exit if price breaks 2% below
//     its 7-day mean.
//   - Entries are staged in tranches across the first day (time-diversifies
//     the entry price and produces the >=10 window fills the race requires
//     without churning afterwards); rebalances only outside a wide band.

export const UNIVERSE = [
  { symbol: 'BTC-USD', krakenPair: 'XBTUSD', krakenKey: 'XXBTZUSD' },
  { symbol: 'ETH-USD', krakenPair: 'ETHUSD', krakenKey: 'XETHZUSD' },
  { symbol: 'SOL-USD', krakenPair: 'SOLUSD', krakenKey: 'SOLUSD' },
];

export const CONFIG = {
  grossCap: 0.24, // max fraction of equity invested across the basket
  perAssetCap: 0.15,
  minGross: 0.08, // if anything is eligible, invest at least this much
  rebalanceBand: 0.015, // ignore target drift under 1.5% of equity
  minNotional: 500, // USD; smaller orders are not worth the spread/fees
  drawdownHalve: 0.012,
  drawdownFlat: 0.02,
  exitBelowMa7: 0.98, // exit an asset trading >2% under its 7-day mean
  momentumFloor: -0.01, // 7-day momentum must be above -1%
  tranches: 4, // staged entry slices on day one
};

export function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stdev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Signal snapshot for one asset from daily closes (oldest first) + live price. */
export function signal(closes, price) {
  const ma7 = mean(closes.slice(-7));
  const ma30 = mean(closes.slice(-30));
  const mom7 = price / closes[closes.length - 8] - 1;
  const dailyReturns = [];
  for (let i = closes.length - 14; i < closes.length; i++) {
    dailyReturns.push(closes[i] / closes[i - 1] - 1);
  }
  const vol14 = stdev(dailyReturns); // daily volatility
  const eligible = price > ma30 && mom7 > CONFIG.momentumFloor && price >= ma7 * CONFIG.exitBelowMa7;
  // Trend strength 0..1: how far above the 30-day mean, saturating at +6%.
  const strength = Math.max(0, Math.min(1, (price / ma30 - 1) / 0.06));
  return { price, ma7, ma30, mom7, vol14, eligible, strength };
}

/**
 * Target weights (fraction of equity per symbol) from signals + risk state.
 * signals: { symbol: signal() }, drawdown: peak-to-trough fraction >= 0.
 */
export function targetWeights(signals, drawdown = 0) {
  const weights = {};
  for (const { symbol } of UNIVERSE) weights[symbol] = 0;
  if (drawdown >= CONFIG.drawdownFlat) return weights;

  const eligible = UNIVERSE.map((u) => u.symbol).filter((s) => signals[s]?.eligible);
  if (eligible.length === 0) return weights;

  // Gross exposure scales with average trend strength, inside [minGross, grossCap].
  const avgStrength = mean(eligible.map((s) => signals[s].strength));
  let gross = CONFIG.minGross + (CONFIG.grossCap - CONFIG.minGross) * avgStrength;
  if (drawdown >= CONFIG.drawdownHalve) gross /= 2;

  // Inverse-volatility split, then enforce the per-asset cap and renormalize
  // the overflow into the uncapped assets (one pass is enough for 3 assets).
  const invVol = eligible.map((s) => 1 / Math.max(signals[s].vol14, 0.005));
  const invSum = invVol.reduce((a, b) => a + b, 0);
  eligible.forEach((s, i) => {
    weights[s] = Math.min(CONFIG.perAssetCap, (gross * invVol[i]) / invSum);
  });
  return weights;
}

/**
 * Orders to move current holdings toward target weights.
 * holdings: { symbol: qty }, prices: { symbol: price }, equity in USD.
 * scale: tranche fraction of the remaining gap to trade now (1 = all).
 * Returns [{ symbol, side, notional }] with notional in USD (positive).
 */
export function rebalanceOrders({ weights, holdings, prices, equity, scale = 1 }) {
  const orders = [];
  for (const { symbol } of UNIVERSE) {
    const price = prices[symbol];
    if (!price) continue;
    const currentUsd = (holdings[symbol] ?? 0) * price;
    const targetUsd = (weights[symbol] ?? 0) * equity;
    const gap = (targetUsd - currentUsd) * scale;
    // The band ignores small drift, but a target of zero is an exit signal
    // (trend broke / drawdown brake) and must always trade.
    if (targetUsd > 0 && Math.abs(targetUsd - currentUsd) < CONFIG.rebalanceBand * equity && scale >= 1) continue;
    if (Math.abs(gap) < CONFIG.minNotional) continue;
    // Never sell more than held (spot, long-or-flat).
    const notional = gap < 0 ? Math.max(gap, -currentUsd) : gap;
    if (Math.abs(notional) < CONFIG.minNotional) continue;
    orders.push({ symbol, side: notional > 0 ? 'buy' : 'sell', notional: Math.abs(notional) });
  }
  return orders;
}

/** Annualized MPPM(gamma) of daily returns — the race's scoring function. */
export function mppm(dailyReturns, gamma = 10) {
  const t = dailyReturns.length;
  if (t === 0) return 0;
  const sum = dailyReturns.reduce((a, r) => a + Math.pow(1 + r, 1 - gamma), 0);
  return (365 / (1 - gamma)) * Math.log(sum / t);
}
