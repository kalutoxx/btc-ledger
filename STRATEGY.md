# BTC Ledger — Strategy (v2)

## What it is

A causal swing bot for the BTC Ledger bounty (`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`).
It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on
15-minute candles. Score = final BTC x (1 - worst drawdown), so drawdown is
the killer: a strategy that makes +10% but suffers an 8% drawdown scores
1.10 x 0.92 = 1.012, while one that makes +5% with a 2% drawdown scores
1.05 x 0.98 = 1.029.

## v2 change: 50% scale-out at +2%

v1 (shipped) was a pure trend rider: score 1.1091, final 1.1451, worst DD
3.15%, 11 trades, walk-forward halves 0.9883 / 1.0725. Its half-1 weakness
was entirely the drawdown multiplier, not a loss (half-1 final 1.0204, DD
3.15% → 0.9883). v2 keeps every v1 entry/exit rule unchanged and adds one
rule: while holding, once per position, when close >= entry close x 1.02,
sell half the position (pct = round(50 x position value / equity), clamped
20..100; 50 in the single-position case). The remaining half exits on the
unchanged rules. The per-asset `scaled` flag is set on the scale-out and
cleared when the position fully exits. Banking half at +2% locks in gains
before the pullbacks that create the drawdown.

| | Score | Final | Worst DD | Trades | Half 1 | Half 2 | Worst half |
|---|---|---|---|---|---|---|---|
| v1 (shipped) | 1.1091 | 1.1451 | 3.15% | 11 | 0.9883 | 1.0725 | 0.9883 |
| **v2 (scale-out)** | **1.1005** | **1.1247** | **2.15%** | **17** | **0.9977** | **1.0547** | **0.9977** |

Worst-half +0.0094, full −0.0086: a robustness improvement, not a return
breakthrough. The +2% level is a plateau, not a knife-edge — fractions
33–60% at +2% all give worst-half 0.9969–0.9977 (research plan
`btc-ledger-v2-plan.md`, 6 rounds, ~76 configs, 11 strategy families; nothing
tested beat v1's full-window 1.1091, and the 1.2569 causal bar was not reached
— see the honest assessment below).

## The method

A trend rider, not a replay. It holds one position at a time, in the single
asset whose trend is up, and it only exits on a confirmed breakdown — it does
not sell every pullback and rebuy higher, which is what loses money here.

- **Warm-up:** no buys before step 48 (12h in), so the EMA and RSI are computed
  from real data, not from their initial values.
- **Entry:** buy 100% of holdings into the ONE asset whose fast EMA(12) is
  above its slow EMA(32) and whose RSI(14) is in [30, 65]. One position at a
  time, no cooldown, no buys after step 275 (the last ~3h are hold-only).
- **Scale-out (v2):** while holding, once per position, sell half when
  close >= entry close x 1.02 (pct = round(50 x position value / equity),
  clamped 20..100). The remaining half exits on the rules below.
- **Exit:** sell 100% when RSI(14) > 75 (overbought), or fast EMA < slow EMA
  x (1 - 1%) (trend broken), or equity drawdown vs the 96-line trailing peak
  > 8% (regime reversal insurance).
- **Ledger mirror:** the bot mirrors its own ledger (BTC balance, quantities,
  pending orders) with exact integer math, so its sizing and its drawdown
  guard see the same fills the replay sees. A buy fills at the next candle's
  open; a sell the same. No network, no randomness, no look-ahead: every
  decision uses only candles already received.

## Why this shape (evidence)

The practice window (Dec 1-4, 288 steps) is an alt uptrend *in BTC terms*:
ETH +9.5%, SOL +7.1%, RAY +9.9% vs BTC, because BTC fell 11.3% in USD while
the alts fell only 2.5-5%. The winning move is to be long and stay long.

Tested and rejected on the exact-engine simulator (all scores are the practice
window, full 288 steps):

| Design | Score | Final | Worst DD | Trades |
|---|---|---|---|---|
| Hold (stay in BTC) | 1.0000 | 1.0000 | 0.00% | 0 |
| Naive 1-candle momentum (kit baseline) | 0.6209 | 0.7880 | 21.20% | 440 |
| EMA crossover, sell on cross-down | 0.9185 | 0.9763 | 5.92% | 50 |
| Percent-band breakout swing | 0.97-1.00 | ~1.00 | 2.2-2.7% | 22-100 |
| RSI mean-reversion (buy <30, sell >65) | 1.0014 | 1.0068 | 0.54% | 6 |
| Buy-and-hold ETH | 1.0689 | 1.0886 | 1.81% | 1 |
| **This bot (trend rider, final params)** | **1.1091** | **1.1451** | **3.15%** | **11** |

The EMA-crossover and breakout designs lose because they sell every pullback
and rebuy higher, churning the 0.3% fee per trade (0.6% per round trip) on
swings that average only 2.6-3.0%. The mean-reversion design barely trades
(RSI < 30 is rare in an uptrend). The trend rider wins by holding through the
pullbacks and rotating only when an asset is genuinely overbought.

## Tuning (walk-forward)

Parameters were tuned on the first half of the practice window and checked on
the second half, selecting by worst-half score (robustness, not peak fit):

| Config | Full | Half 1 (steps 0-143) | Half 2 (steps 144-287) |
|---|---|---|---|
| Final (warmup 48, EMA 12/32, size 100, maxpos 1, cooldown 0, RSI sell 75, band 1%, DD exit 8%) | **1.1091** | 0.9883 | 1.0725 |
| Same, warmup 0 (buy from step 1) | 1.0916 | 0.9783 | 1.0864 |
| Same, warmup 24 | 1.0837 | 0.9684 | 1.0784 |
| Same, size 50, maxpos 1 | 1.0350 | 0.9891 | 1.0277 |
| Same, size 50, maxpos 2 | 1.0289 | 0.9730 | 1.0315 |
| Same, tight DD exit 2% | 0.7777 | 0.8586 | 0.8409 |
| Same, RSI sell 65 | 0.9984 | 0.9626 | 1.0107 |
| Same, RSI sell 85 | 1.0682 | 0.9783 | 1.0632 |

The tight drawdown exit (2%) is catastrophic: it fires on normal pullbacks,
forces a cascade of exits and re-entries, and the score collapses to 0.78.
The 8% exit is insurance against a regime reversal on the final window, not
a trading signal — it never fires on the practice window.

## Validation

- The exact-engine local simulator (`btc_ledger_sim.py`, a line-for-line
  replica of the kit's `ledger.ts` with BigInt math) was validated byte-exact
  against `grade-local` on the hold baseline (score exactly 1,000,000,000,000
  pBTC, 0 trades) and the momentum baseline (score 620,892,344,722, final
  787,967,223,127, DD 212,032 ppm, 440 trades, identical action-log hash).
- The TypeScript `main.ts` was diffed against the reference Python strategy
  over all 864 practice lines: **0 differing decisions**.
- `grade-local --driver process` on this `main.ts` reproduces the simulator
  exactly: score 1,100,519,145,216 pBTC, final 1,124,698,483,559 pBTC,
  drawdown 21,498 ppm, 17 trades (6 buys, 6 scale-out sells, 5 full sells;
  the last RAY position is closed by the engine at the end). The only
  grade-local mismatch is the Node version (this machine runs v24.22.1, the
  server grader runs v26.13.1), which moves `result_sha256`, not the score.
- Two runs give identical decisions on every line (deterministic, no
  randomness, no wall-clock, no network).

## Practice-window trades (steps, v2)

| Step | Asset | Action |
|---|---|---|
| 48 | RAY | buy 100% |
| 75 | RAY | sell 50% (scale-out, +2%) |
| 125 | RAY | sell 100% (RSI > 75) |
| 127 | ETH | buy 100% |
| 230 | ETH | sell 50% (scale-out, +2%) |
| 231 | ETH | sell 100% (RSI > 75) |
| 232 | ETH | buy 100% |
| 241 | ETH | sell 50% (scale-out, +2%) |
| 242 | ETH | sell 100% (RSI > 75) |
| 244 | SOL | buy 100% |
| 248 | SOL | sell 50% (scale-out, +2%) |
| 250 | SOL | sell 100% (RSI > 75) |
| 253 | SOL | buy 100% |
| 261 | SOL | sell 50% (scale-out, +2%) |
| 263 | SOL | sell 100% (RSI > 75) |
| 264 | RAY | buy 100% (held to the end) |
| 276 | RAY | sell 50% (scale-out, +2%) |

## Honest assessment

- Practice score 1.1005 beats hold (1.0000) and buy-and-hold ETH (1.0689),
  and it is a genuinely causal strategy (no look-ahead, no replay). It gives
  up 0.0086 of v1's full-window score to cut the worst drawdown from 3.15%
  to 2.15% and lift the worst walk-forward half from 0.9883 to 0.9977.
- It does **not** reach the first genuinely causal entry on the dev board
  (rank 100, 1.2569 BTC, 121 trades) or the DP optimum (1.4295, perfect
  foresight, not causal). The swing-trading edge that entry captures was not
  reproducible causally here without whipsaw: every breakout / fast-crossover
  variant tested scored 0.85-1.00, and ~76 configs across 11 strategy
  families (research plan `btc-ledger-v2-plan.md`) found nothing that beats
  v1's full-window 1.1091. The bar's internals are not observable from the
  leaderboard, so how it reaches 1.2569 cannot be verified — and its
  practice-window number may itself regress on the unseen final window.
- Walk-forward is honest but not flattering: half 1 scores 0.9977 (below
  hold) and half 2 scores 1.0547. The strategy is regime-sensitive: it wins
  when the alts trend up vs BTC and roughly holds its own when they chop.
  On the unseen final window (Dec 11-14), a downtrend for alts would leave
  it mostly flat (the trend filter blocks buys) with the 8% drawdown exit as
  the backstop, so the downside is bounded near 0.92-1.00 rather than the
  0.62 of the naive momentum baseline.
- The final window is unseen data. Nothing here is a claim about the final
  score; the practice numbers above are the only ones verified.
