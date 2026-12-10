[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kalutoxx/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kalutoxx/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — Causal Swing Bot

Entry for the make.fun bounty
`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4` (BTC Ledger, $50 pot).
Start with 1 BTC, trade ETH / SOL / RAY against BTC on 15-minute candles.
Score = final BTC x (1 - worst drawdown).

## Files

- `main.ts` — the bot. Node 22, one file, no dependencies, no network.
  Reads one JSON candle per line on stdin, writes exactly one decision
  (`{"action":"hold"}` / `{"action":"buy","pct":100}` /
  `{"action":"sell","pct":100}` — or `pct:50` for the v2 scale-out)
  per line on stdout.
- `STRATEGY.md` — the method, the tuning log, the validation, and the honest
  assessment (including what it does not reach).

## Method in one paragraph

A trend rider: after a 48-step warm-up, buy 100% into the one asset whose
fast EMA(12) is above its slow EMA(32) with RSI(14) in [30, 65]; hold one
position at a time; bank half the position once it is up 2% from entry, and
sell the rest only on a confirmed breakdown — RSI(14) > 75, fast
EMA < slow EMA x 0.99, or an 8% equity drawdown vs the trailing peak. It
mirrors its own ledger with exact integer math, so its sizing and drawdown
guard see the same fills the replay sees. No look-ahead, no replay of the
optimum, no randomness.

## Practice-window result (verified by the kit's grade-local)

| | Score | Final | Worst DD | Trades |
|---|---|---|---|---|
| This bot (v2) | **1.1005 BTC** | 1.1247 BTC | 2.15% | 17 |
| v1 (no scale-out) | 1.1091 BTC | 1.1451 BTC | 3.15% | 11 |
| Hold | 1.0000 | 1.0000 | 0.00% | 0 |
| Buy-and-hold ETH | 1.0689 | 1.0886 | 1.81% | 1 |
| Naive momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |

Walk-forward: half 1 = 0.9977, half 2 = 1.0547 (worst half 0.9977, up from
v1's 0.9883). The final window (Dec 11-14) is unseen; nothing here claims
a final score.

## Run it locally

```sh
node main.ts < candles.ndjson
```

`candles.ndjson` is one BTC-quoted candle per line, in the kit's wire format:
`{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`.
