# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Xiobaisme/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Xiobaisme/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

TideRide — an early-ladder trend rider for the four xStocks (NVDAX, QQQX, SPYX and TSLAX) against USDC, entered in the [stocks-race-24h-20261202-0400](https://make.fun/bounty/stocks-race-24h-20261202-0400) bounty on make.fun.

## Run it

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>

## How it works

- **Entry (early ladder):** from bar 30, when flat and not done, buy 1 tranche ($40) a bar per asset until 6 tranches ($240). While holding, keep laddering 1 tranche a bar until the 6 are filled, so the average buy sits near the opening price instead of a single print. Buys respect the shared $1,000 cash and the 50% per-position cap.
- **Take-profit 1:** when the close reaches 150 bps above the quantity-weighted average buy price, sell half the position. After the half-sell the bot stops buying: the position is in harvest mode.
- **Take-profit 2:** when the close reaches 300 bps above the average buy price, sell the rest. The asset is done for the day.
- **Trailing stop:** the running peak since the first buy is tracked bar by bar; when the close falls 200 bps below it, sell the whole position. The asset is done for the day. The stop is wide on purpose — 200 bps is 20–100x the 1-minute noise, so ordinary wobble never triggers it; only a real reversal does.
- **No re-entry:** once an asset exits in full it never trades again that day. Re-entry was the leak in every earlier variant: after a stop exit the fade keeps sliding, the bot buys back in, and the next stop hands the gain straight back. One swing per asset bounds the worst day near −2% of capital plus fees.

## Why this shape

The dev window is a slow grind-up day with tiny 1-minute noise (QQQX/SPYX 1–2 bps, TSLAX 5 bps, NVDAX 9 bps) against a ~42 bps round trip. On that window every timing rule tested loses to costs: TideSwing's own dip-swing shape (25 bps dip / 95 bps take-profit, 240-bar tide gate) makes −$8.22, trend-following ladders −$2 to −$6, breakout entries −$1 to +$0.38, and the house momentum/EMA/ADX/RSI baselines lose $32–$65. Only buy-and-hold makes money (+$1.96) — and it makes just 4 trades, failing the 20-trade guardrail. TideRide keeps the buy-and-hold exposure and adds the two things buy-and-hold lacks: a take-profit that banks a rally before the fade, and a trailing stop that caps a bad day near −2% instead of riding a −3% fade to the close.

## Validation

- Dev (1,440 bars, grade-local): **+$7.93, 27 trades, maxDD 0.77%** (trades and drawdown guardrails pass; cost sensitivity at higher fees still +$6.00)
- Time-reversed dev (faithful simulator): +$3.87, 28 trades, maxDD 0.86%
- House buy-and-hold on dev: +$1.96, 4 trades (fails the trade floor)
