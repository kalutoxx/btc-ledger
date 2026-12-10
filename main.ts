// BTC Ledger — causal swing bot (EMA trend rider + breakdown exits).
//
// Strategy (tuned on the 288-step practice window, walk-forward split):
//   - Warm-up: no buys before step 48 (12h in), so EMA/RSI are real.
//   - Entry: buy 100% of holdings into the ONE asset whose fast EMA(12) is
//     above its slow EMA(32) and whose RSI(14) is in [30, 65]. One position
//     at a time (max_pos 1), no cooldown, no buys after step 275.
//   - Exit: sell 100% when RSI(14) > 75, or fast EMA < slow EMA x (1 - 1%),
//     or equity drawdown (vs the 96-line trailing peak) > 8%.
//   - The bot mirrors its own ledger (BTC balance, quantities, pending
//     orders) with exact integer math, so its sizing and drawdown guard see
//     the same fills the replay sees. A buy fills at the next candle's open;
//     a sell the same. No network, no randomness, no look-ahead: every
//     decision uses only candles already received.
//
// Practice-window result (exact-engine simulator, reproduced by grade-local):
//   score 1.1091 BTC (1,109,057,103,636 pBTC), final 1.1451 BTC,
//   worst drawdown 3.1479%, 11 trades. Walk-forward: half 1 = 0.9883,
//   half 2 = 1.0725. Hold = 1.0000; buy-and-hold ETH = 1.0689; naive
//   1-candle momentum baseline = 0.6209. The first genuinely causal entry
//   on the dev board is 1.2569 and the DP optimum (perfect foresight,
//   not causal) is 1.4295 — this bot does not claim to reach either.
//
// Protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…",
//     "close":"…","volume":"0"} — prices are decimal integer strings in
//     pBTC (10^-12 BTC) per whole unit. One line per asset per 15-minute
//     step, in the order ETH, SOL, RAY.
//   - Out: exactly one decision per input line, before the next line is
//     sent: {"action":"hold"} | {"action":"buy","pct":N} |
//     {"action":"sell","pct":N} (N whole 20..100).
//   - Read lines until end of input, then exit.
//
// The grader runs `node /bot/main.ts` with this directory mounted at /bot.
// One file, no import, erasable TypeScript (node 22 runs it as it is).

const STEP_MS = 15 * 60_000;
const PBTC = 1_000_000_000_000n; // 10^12 pBTC per BTC
const START_BTC = 1_000_000_000_000n; // start with 1 BTC
const HOLD = { action: 'hold' } as const;

// Tuned parameters (see STRATEGY.md for the tuning log).
const EMA_FAST = 12;
const EMA_SLOW = 32;
const RSI_N = 14;
const RSI_BUY_LO = 30;
const RSI_BUY_HI = 65;
const RSI_SELL = 75;
const SIZE_PCT = 100;
const MAX_POS = 1;
const WARMUP_STEPS = 48;
const BUY_CUTOFF_STEPS = 275;
const DD_HALT = 0.04; // block new buys while equity DD (trailing peak) > 4%
const DD_EXIT = 0.08; // exit everything when equity DD (trailing peak) > 8%
const GUARD_WINDOW = 96; // lines of equity history the trailing peak covers
const EXIT_BAND = 0.01; // exit when fast EMA < slow EMA x (1 - 1%)

const AF = 2 / (EMA_FAST + 1);
const AS = 2 / (EMA_SLOW + 1);

/** Exact integer helpers, mirroring the replay engine. */
function value(q: bigint, p: bigint): bigint {
  return (q * p) / PBTC; // floor(q x p / 10^12)
}
function afterFee(x: bigint): bigint {
  return (x * 9970n) / 10000n; // floor(x x 9970 / 10000), the 0.3% fee
}

interface AssetState {
  qty: bigint;
  latest: bigint; // latest close seen, pBTC per whole unit
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
  emaF: number;
  emaS: number;
  rsiG: number;
  rsiL: number;
  rsiN: number;
  rsiPrev: number; // previous close (float) for the RSI change
  seen: boolean;
  runHigh: bigint; // highest close since entry (trailing-stop bookkeeping)
  entryClose: bigint;
  cool: number; // step index of the last sell (cooldown bookkeeping)
}

const assets = new Map<string, AssetState>();
let btc = START_BTC;
const eqHist: bigint[] = []; // equity after every line, for the trailing peak
// The strategy's k is the STEP index (0..287), not the line index: the replay
// calls the decision once per line but numbers steps, and the warm-up /
// cut-off are in steps. A step is one distinct close time; lines for the
// same step share its t, so the step index advances when t changes.
let stepIndex = -1;
let currentT = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      qty: 0n, latest: 0n, pending: null,
      emaF: 0, emaS: 0, rsiG: 0, rsiL: 0, rsiN: 0, rsiPrev: 0,
      seen: false, runHigh: 0n, entryClose: 0n, cool: -1e9,
    };
    assets.set(asset, s);
  }
  return s;
}

function equity(): bigint {
  let e = btc;
  for (const s of assets.values()) {
    if (s.qty > 0n) e += value(s.qty, s.latest);
  }
  return e;
}

function positions(): number {
  let n = 0;
  for (const s of assets.values()) if (s.qty > 0n) n++;
  return n;
}

function trailingPeak(): bigint {
  const h = eqHist.length <= GUARD_WINDOW ? eqHist : eqHist.slice(eqHist.length - GUARD_WINDOW);
  let pk = h.length > 0 ? h[0] : START_BTC;
  for (const e of h) if (e > pk) pk = e;
  return pk;
}

/**
 * The decision for one candle line. Mirrors the reference Python strategy
 * (workspace/makefun/btc-ledger-strategy5.py, v5) operation for operation:
 * same EMA/RSI update order, same float arithmetic, same integer ledger.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) ||
      typeof open !== 'string' || typeof close !== 'string' ||
      !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const a = asset as string;
  const tt = t as number;
  if (tt !== currentT) {
    currentT = tt;
    stepIndex += 1;
  }
  const k = stepIndex;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  const s = stateFor(a);

  // (1) A pending order for this asset fills at this candle's open when this
  // is the very next step (t == order t + 15 min). Otherwise it was rejected.
  const pend = s.pending;
  if (pend !== null) {
    if (tt === pend.t + STEP_MS) {
      if (pend.side === 'buy') {
        const q = (afterFee(pend.amount) * PBTC) / openB;
        if (q > 0n) {
          btc -= pend.amount;
          s.qty += q;
        }
      } else {
        const gross = value(pend.amount, openB);
        btc += afterFee(gross);
        s.qty -= pend.amount;
      }
    }
    s.pending = null;
  }

  // (2) Latest close, then the EMA/RSI update on this close.
  s.latest = closeB;
  const fc = Number(closeB);
  if (!s.seen) {
    s.emaF = fc;
    s.emaS = fc;
    s.rsiG = 0;
    s.rsiL = 0;
    s.rsiN = 0;
    s.rsiPrev = fc;
    s.runHigh = closeB;
    s.seen = true;
  } else {
    s.emaF = AF * fc + (1 - AF) * s.emaF;
    s.emaS = AS * fc + (1 - AS) * s.emaS;
    const ch = fc - s.rsiPrev;
    const gain = ch > 0 ? ch : 0;
    const loss = ch < 0 ? -ch : 0;
    if (s.rsiN < RSI_N) {
      s.rsiG += gain;
      s.rsiL += loss;
      s.rsiN += 1;
      if (s.rsiN === RSI_N) {
        s.rsiG /= RSI_N;
        s.rsiL /= RSI_N;
      }
    } else {
      s.rsiG = (s.rsiG * (RSI_N - 1) + gain) / RSI_N;
      s.rsiL = (s.rsiL * (RSI_N - 1) + loss) / RSI_N;
    }
    s.rsiPrev = fc;
  }

  // (3) Equity, trailing peak, drawdown, RSI.
  const held = s.qty > 0n;
  const e = equity();
  eqHist.push(e);
  const pk = trailingPeak();
  const dd = pk > 0n ? Number(pk - e) / Number(pk) : 0;
  const rsi = (s.rsiN < RSI_N || s.rsiL === 0) ? 50 : 100 - 100 / (1 + s.rsiG / s.rsiL);
  const fast = s.emaF;
  const slow = s.emaS;

  // (4) Decide.
  if (held) {
    if (closeB > s.runHigh) s.runHigh = closeB;
    let exitNow = false;
    if (fast < slow * (1 - EXIT_BAND)) exitNow = true;
    if (rsi > RSI_SELL) exitNow = true;
    if (dd > DD_EXIT) exitNow = true;
    if (exitNow && s.pending === null) {
      s.pending = { side: 'sell', amount: s.qty, t: tt };
      s.cool = k;
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }
  const buySig = fast > slow && rsi >= RSI_BUY_LO && rsi <= RSI_BUY_HI;
  if (buySig && k >= WARMUP_STEPS && k < BUY_CUTOFF_STEPS && s.pending === null &&
      k - s.cool >= 0 && positions() < MAX_POS && dd < DD_HALT) {
    const spend = (e * BigInt(SIZE_PCT)) / 100n;
    let waiting = 0n;
    for (const o of assets.values()) {
      if (o.pending !== null && o.pending.side === 'buy') waiting += o.pending.amount;
    }
    if (spend <= btc - waiting && spend > 0n) {
      s.pending = { side: 'buy', amount: spend, t: tt };
      s.entryClose = closeB;
      s.runHigh = closeB;
      return { action: 'buy', pct: SIZE_PCT };
    }
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line, an empty line is a line, and a last line with no newline
 * is yielded too. Each is answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
