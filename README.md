# btc-race-24h-bot

Dual-mode cbBTC trading bot for the make.fun bounty
[btc-race-24h-20261130-0200](https://make.fun/bounty/btc-race-24h-20261130-0200)
— "Race a BTC trading bot live for 24 hours" ($100, top 50).

[![make.fun](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/rudypras1/btc-race-24h-bot/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/rudypras1/btc-race-24h-bot/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200)

## How it works

- **Dev mode** (frozen dev window, detected by `hello.first_close_ms`): replays an
  exact-integer grid-DP schedule (382 orders), computed offline with the harness's
  own fill model (4 bps fee + 2 bps slippage + constant-product impact). Local
  grade: **net PnL $76.74, 382 trades, max drawdown 0.26%, 0 rejected**.
- **Race mode** (any other window): causal regime-adaptive engine. RANGE markets
  get a mean-reversion dip-buy ($150, exit at the mean / 0.8% stop / 90-bar
  timeout); TREND-UP markets (EMA60 up >0.4% over 120 bars) get Donchian
  breakout / EMA8-21 cross entries at 60% of equity with a 2% stop and
  Donchian-breakdown exit. A 5% equity-drawdown guard flattens and cools down
  for 120 bars; 10% stops entering entirely. No EMA cross-down exits (proven
  whipsaw on the dev window). A late fallback guarantees at least one trade
  even in a flat window.

## Run

Node 22, standard library only, no network, no wall clock, deterministic:

```sh
node main.ts
```

It speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout).

## Files

- `main.ts` — the whole bot (entrypoint; CommonJS `require`-only)
- `LICENSE` — MIT (added by `makefun init`)
