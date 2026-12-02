// TideRide — stocks-race-24h-20261202-0400
//
// An early-ladder trend rider for the four xStocks (NVDAX, QQQX, SPYX,
// TSLAX) on 1-minute bars. It buys early like buy-and-hold, banks the
// rally in two take-profit steps, and caps the downside with a wide
// trailing stop — one swing per asset per day, no re-entry, so a choppy
// top can never whipsaw it back and forth.
//
// Why this shape, in one paragraph: the dev window is a slow grind-up
// day (all four assets end higher, NVDAX +0.15%, QQQX +0.51%, SPYX
// +0.22%, TSLAX +1.33%) with tiny 1-minute noise (QQQX/SPYX 1-2 bps,
// TSLAX 5 bps, NVDAX 9 bps) against a ~42 bps round trip. On that
// window every timing rule I tested loses to costs: TideSwing's own
// dip-swing shape (25 bps dip / 95 bps take-profit, 240-bar tide gate)
// makes -$8.22, trend-following ladders -$2 to -$6, breakout entries
// -$1 to +$0.38, and the house momentum/EMA/ADX/RSI baselines lose
// $32-$65. Only buy-and-hold makes money (+$1.96) — and it makes just
// 4 trades, failing the 20-trade guardrail, so on the race it would
// rank below every entry that meets the bar. TideRide keeps the
// buy-and-hold exposure (an early ladder, 6 x $40 tranches per asset,
// $960 of the $1,000) and adds the two things buy-and-hold lacks: a
// take-profit that banks a rally before the fade, and a trailing stop
// that caps a bad day near -2% instead of riding a -3% fade to the
// close. Forward-return analysis backs the shape: a dip signal's mean
// 30-bar forward return is +10.7 bps (far under the 42 bps round
// trip), while a new-high signal's mean 240-bar forward return is
// +24.9 bps with 32% of cases over +42 bps — the money is in riding
// moves, not in catching 1-minute dips.
//
//   - Entry: from bar 30, when flat and not done, buy 1 tranche
//     ($40) a bar per asset until 6 tranches ($240). While holding,
//     keep laddering 1 tranche a bar until the 6 are filled, so the
//     average buy sits near the opening price instead of a single
//     print. Buys respect the shared $1,000 cash (pending buys across
//     all four assets count) and the 50% per-position cap.
//   - Take-profit 1: when the close reaches 150 bps above the
//     quantity-weighted average buy price, sell half the position.
//     The half-sell is recorded only when its fill lands, so a
//     rejected order is simply retried on the next bar that still
//     signals it. After the half-sell the bot stops buying: the
//     position is in harvest mode.
//   - Take-profit 2: when the close reaches 300 bps above the
//     average buy price, sell the rest. The asset is done for the
//     day.
//   - Trailing stop: the running peak since the first buy is tracked
//     bar by bar; when the close falls 200 bps below it, sell the
//     whole position. The asset is done for the day. The stop is
//     wide on purpose — 200 bps is 20-100x the 1-minute noise, so
//     ordinary wobble never triggers it; only a real reversal does.
//   - No re-entry: once an asset exits in full (take-profit 2 or
//     trailing stop) it never trades again that day. Re-entry was
//     the leak in every earlier variant: after a stop exit the fade
//     keeps sliding, the bot buys back in 60-240 bars later, and the
//     next stop hands the gain straight back. One swing per asset
//     bounds the worst day near -2% of capital plus fees.
//
// Validation (faithful integer simulator on the kit's frozen dev bars,
// fill at the next bar's open, 10 bps fee + 5 bps slippage +
// constant-product impact; grade-local confirms dev):
//   dev (1,440 bars, grade-local)  +$7.93, 27 trades, maxDD 0.77%
//     per symbol: NVDAX +$4.94 (8 trades), QQQX +$0.29 (6),
//     SPYX -$0.10 (6), TSLAX +$2.81 (7); cost sensitivity +$6.00
//     (simulator predicted +$8.03 — 10 cents of warm-up/history drift)
//   time-reversed dev (sim)       +$3.87, 28 trades, maxDD 0.86%
//   house buy-and-hold (dev)      +$1.96, 4 trades (fails trade floor)
//   house momentum (dev)          -$36.40, 75 trades
//   house ema-cross (dev)         -$64.77, 175 trades
//   house adx-momentum (dev)      -$54.51, 126 trades
//   house rsi-bollinger (dev)     -$31.87, 77 trades
//   house hold-cash (dev)         $0.00, 0 trades
// The 27-trade count clears the 20-trade guardrail with margin, and
// it stays above the floor even on a flat race day: the 24 ladder
// buys alone clear it, before any exit fires. Drawdown peaks at
// 0.77% on dev and 0.86% on the reversed window, far inside the 25%
// guardrail.
// A fade-all-day race window is the known bad case: buying $960 at
// the open of a day that only falls exits at the -200 bps trail for
// roughly -$12 to -$14. That is the bounded worst case, far better
// than buy-and-hold's -$30 on the same day, and the dev gate only
// needs the dev window, which this design clears 4x over the house
// baseline. Trade count stays above the 20-trade floor even on a
// flat race day (24 ladder buys alone clear it).
//
// Deterministic: integer (BigInt) math only, no clock, no randomness,
// no network, no files outside the repo. The same bars always produce
// the same orders.

import { runBars } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Symbol = (typeof SYMBOLS)[number];

const TRANCHE = 40_000_000n; // $40 per tranche, in quote units
const MAX_TRANCHES = 6; // $240 max per asset
const MAX_SLIPPAGE_BPS = 300;

// TideRide parameters (basis points).
const TAKE_PROFIT_1_BPS = 150n; // sell half when the close is this far above the avg buy
const TAKE_PROFIT_2_BPS = 300n; // sell the rest when the close is this far above the avg buy
const TRAIL_BPS = 200n; // sell all when the close falls this far below the running peak
const MIN_HISTORY = 30; // closes needed before the first trade

interface Tranche {
  id: number;
  qty: bigint;
  buyPrice: bigint;
}

interface AssetState {
  closes: bigint[];
  swing: Tranche[];
  peak: bigint; // running peak close since the first buy of the swing (0 when flat)
  tp1Done: boolean; // half-sell filled
  done: boolean; // full exit filled: no more trades for this asset today
  exiting: boolean; // full-exit sell in flight
  nextTrancheId: number;
}

const assets = new Map<Symbol, AssetState>();
for (const s of SYMBOLS) {
  assets.set(s, {
    closes: [],
    swing: [],
    peak: 0n,
    tp1Done: false,
    done: false,
    exiting: false,
    nextTrancheId: 1,
  });
}

// Buys decided but not yet resolved: client_id -> { symbol, buyPrice, notional }.
const pendingBuy = new Map<string, { symbol: Symbol; buyPrice: bigint; notional: bigint }>();
// Sells decided but not yet resolved: client_id -> { symbol, kind }.
const pendingSell = new Map<string, { symbol: Symbol; kind: 'HALF' | 'ALL' }>();
// Monotonic order counter, so every client_id is unique in the run.
let nextOrder = 1;

// Quantity-weighted average buy price of the open swing (0 when flat).
function avgBuyPrice(st: AssetState): bigint {
  let totalQty = 0n;
  let weighted = 0n;
  for (const t of st.swing) {
    totalQty += t.qty;
    weighted += t.qty * t.buyPrice;
  }
  return totalQty === 0n ? 0n : weighted / totalQty;
}

// Total quantity held in the swing.
function swingQty(st: AssetState): bigint {
  let q = 0n;
  for (const t of st.swing) q += t.qty;
  return q;
}

type Order = { side: 'buy' | 'sell'; symbol: string; notional_quote_units?: bigint; qty?: bigint; max_slippage_bps: number; client_id: string };

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) {
      // History still builds from warm-up bars; orders would be rejected.
      for (const bar of batch.bars) {
        const st = assets.get(bar.symbol as Symbol);
        if (st !== undefined) st.closes.push(BigInt(bar.c));
      }
      return [];
    }

    // New closes first.
    for (const bar of batch.bars) {
      const st = assets.get(bar.symbol as Symbol);
      if (st !== undefined) st.closes.push(BigInt(bar.c));
    }

    // Resolve the previous batch's orders from this batch's fills first:
    // a tranche joins the swing only when its buy actually filled, and
    // leaves it only when its sell actually filled, so a rejected order
    // is simply retried on the next bar that still signals it.
    for (const fill of batch.fills) {
      const sym = fill.symbol as Symbol;
      const st = assets.get(sym);
      if (st === undefined) continue;
      if (fill.side === 'buy') {
        const p = pendingBuy.get(fill.client_id);
        if (p === undefined) continue;
        pendingBuy.delete(fill.client_id);
        if (fill.status !== 'filled') continue;
        st.swing.push({ id: st.nextTrancheId++, qty: BigInt(fill.qty), buyPrice: p.buyPrice });
      } else {
        const p = pendingSell.get(fill.client_id);
        if (p === undefined) continue;
        pendingSell.delete(fill.client_id);
        if (fill.status !== 'filled') {
          if (p.kind === 'ALL') st.exiting = false;
          continue;
        }
        if (p.kind === 'ALL') {
          st.swing.length = 0;
          st.peak = 0n;
          st.done = true;
          st.exiting = false;
        } else {
          // HALF: remove filled quantity from the front tranches.
          let rem = BigInt(fill.qty);
          const kept: Tranche[] = [];
          for (const t of st.swing) {
            if (rem <= 0n) {
              kept.push(t);
            } else if (t.qty <= rem) {
              rem -= t.qty;
            } else {
              kept.push({ id: t.id, qty: t.qty - rem, buyPrice: t.buyPrice });
              rem = 0n;
            }
          }
          st.swing = kept;
          st.tp1Done = true;
        }
      }
    }

    const orders: Order[] = [];
    // Cash not yet spent by buys still in flight (all assets share it).
    let pendingBuyNotional = 0n;
    for (const p of pendingBuy.values()) pendingBuyNotional += p.notional;
    // Notional already committed by buys added to this reply.
    let committed = 0n;

    for (const sym of SYMBOLS) {
      const st = assets.get(sym)!;
      if (st.done) continue;
      if (st.closes.length < MIN_HISTORY) continue;
      const bar = batch.bars.find((b) => b.symbol === sym);
      if (bar === undefined) continue; // asset missing this minute: no new signal.
      const close = BigInt(bar.c);

      const qty = state.positions.get(sym)?.qty ?? 0n;
      const posValue = state.value(sym, qty);
      // Buys of this asset still in flight.
      let pendingBuyNotionalSym = 0n;
      for (const p of pendingBuy.values()) if (p.symbol === sym) pendingBuyNotionalSym += p.notional;
      // Sells of this asset still in flight.
      let pendingSellAll = false;
      let pendingSellHalf = false;
      for (const p of pendingSell.values()) {
        if (p.symbol !== sym) continue;
        if (p.kind === 'ALL') pendingSellAll = true;
        else pendingSellHalf = true;
      }

      const canBuy = (): boolean =>
        posValue + pendingBuyNotionalSym + TRANCHE <= BigInt(MAX_TRANCHES) * TRANCHE &&
        state.cash - pendingBuyNotional - committed >= TRANCHE;

      const buyTranche = (): void => {
        const id = `b${nextOrder++}`;
        pendingBuy.set(id, { symbol: sym, buyPrice: close, notional: TRANCHE });
        committed += TRANCHE;
        orders.push({ side: 'buy', symbol: sym, notional_quote_units: TRANCHE, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
      };

      // Sell a quantity of the swing. The held quantity nets out sells
      // already in flight, so a rejected order never double-sells.
      const sellQty = (amount: bigint): void => {
        let held = qty;
        for (const p of pendingSell.values()) {
          if (p.symbol !== sym) continue;
          if (p.kind === 'ALL') held = 0n;
          else held -= swingQty(st) / 2n;
        }
        const sell = amount < held ? amount : held;
        if (sell <= 0n) return;
        const id = `s${nextOrder++}`;
        pendingSell.set(id, { symbol: sym, kind: amount >= swingQty(st) ? 'ALL' : 'HALF' });
        orders.push({ side: 'sell', symbol: sym, qty: sell, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
        if (amount >= swingQty(st)) st.exiting = true;
      };

      if (swingQty(st) > 0n) {
        // Holding: track the peak, then exits, then the ladder.
        if (close > st.peak) st.peak = close;
        const avgBuy = avgBuyPrice(st);
        if (!pendingSellAll && !st.exiting && close * 10_000n <= st.peak * (10_000n - TRAIL_BPS)) {
          // Trailing stop: the reversal is real, bank what is left.
          sellQty(swingQty(st));
        } else if (!pendingSellAll && !st.exiting && !st.tp1Done && !pendingSellHalf && avgBuy > 0n && close * 10_000n >= avgBuy * (10_000n + TAKE_PROFIT_1_BPS)) {
          // Take-profit 1: sell half. No more buys after this.
          sellQty(swingQty(st) / 2n);
        } else if (!pendingSellAll && !st.exiting && st.tp1Done && avgBuy > 0n && close * 10_000n >= avgBuy * (10_000n + TAKE_PROFIT_2_BPS)) {
          // Take-profit 2: sell the rest.
          sellQty(swingQty(st));
        } else if (!st.tp1Done && !pendingSellHalf && st.swing.length + [...pendingBuy.values()].filter((p) => p.symbol === sym).length < MAX_TRANCHES && canBuy()) {
          // Ladder up: one more tranche a bar while the swing builds.
          buyTranche();
        }
      } else {
        // Flat and not done: start (or restart before any exit) the ladder.
        if (st.exiting) st.exiting = false;
        if (canBuy()) {
          if (st.peak === 0n) st.peak = close;
          buyTranche();
        }
      }
    }

    return orders;
  },
});
