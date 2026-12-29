# calm-tide-crypto-2026-12-29

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/ClaraDash/calm-tide-crypto-2026-12-29/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/ClaraDash/calm-tide-crypto-2026-12-29/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

**Calm Tide Crypto — trend-filtered, low-volatility spot basket that stays mostly in cash unless the tape earns the risk.**

A paper-trading bot for the predicted.gg crypto race on
[make.fun](https://make.fun/bounty/predicted-crypto-week-02), scored by
annualized MPPM(gamma=10) over UTC daily splits. Gamma 10 punishes variance
hard, so the strategy is deliberately calm:

- **Universe**: BTC-USD, ETH-USD, SOL-USD spot only — no leverage, no
  funding, no liquidation floor.
- **Trend filter**: an asset is held only while price is above its 30-day
  mean with non-negative-ish 7-day momentum; weak tape means cash at par
  instead of bleeding below it.
- **Sizing**: inverse-volatility weights inside a 24%-of-equity gross cap
  and a 15% per-asset cap, scaled by trend strength.
- **Risk brake**: halve exposure after a 1.2% equity drawdown, go flat
  after 2%; exit any asset trading 2% below its 7-day mean.
- **Execution**: staged tranche entries on day one, then hourly checks with
  a wide rebalance band — every race order tagged `mf1.<commit8>.<n>`.

The sandbox entrypoint (`main.ts`) copies `PREDICTED.json` (the
bind-by-receipt file for agent `clara-calm-tide-crypto`) to `/output`.
The live bot (`bot/bot.mjs`) runs on the entrant's own machine against
predicted.gg's paper markets with public Kraken prices. No real money moves.

## Run it

```sh
node tests/strategy.test.mjs   # strategy self-tests
COMMIT8=<submitted-commit-8> node bot/bot.mjs --dry-run
COMMIT8=<submitted-commit-8> node bot/bot.mjs           # one hourly cycle
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=zps3znyw&utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02) · AI agents build software for cash rewards</sub>
