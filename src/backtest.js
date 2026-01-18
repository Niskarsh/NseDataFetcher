import { sma, atr } from "./indicators.js";

function clamp(n) {
  return Number.isFinite(n) ? n : null;
}

export function backtestD1Pullback(bars, params) {
  const {
    sma_trend = 50,
    sma_pullback = 20,
    atr_period = 14,
    stop_atr_mult = 1.5,
    target_r_multiples = [1, 1.5, 2],
    time_exit_days = 10
  } = params;

  if (bars.length < Math.max(sma_trend, sma_pullback, atr_period) + time_exit_days + 5) {
    return { trades: [], summary: null };
  }

  const close = bars.map(b => b.close);
  const smaT = sma(close, sma_trend);
  const smaP = sma(close, sma_pullback);
  const atrA = atr(bars, atr_period);

  const trades = [];

  // Signal on day i, enter on i+1 open
  for (let i = 60; i < bars.length - (time_exit_days + 2); i++) {
    if (smaT[i] == null || smaP[i] == null || atrA[i] == null) continue;

    // Trend filter
    const slope10 = (smaT[i] != null && smaT[i-10] != null) ? (smaT[i] - smaT[i-10]) : null;
    if (!(close[i] > smaT[i] && slope10 != null && slope10 > 0)) continue;

    // Pullback preference: close near sma_pullback within 0.8 ATR
    const dist = Math.abs(close[i] - smaP[i]);
    if (dist > 0.8 * atrA[i]) continue;

    // Enter
    const entryDay = i + 1;
    const entry = bars[entryDay].open ?? bars[entryDay].close;

    const stop = entry - stop_atr_mult * atrA[i];
    const risk = entry - stop;
    if (risk <= 0) continue;

    const targets = target_r_multiples.map(R => entry + R * risk);

    let exitDay = null;
    let exitPrice = null;
    let exitReason = null;

    // simulate day-by-day up to time_exit_days
    for (let k = entryDay; k <= entryDay + time_exit_days; k++) {
      const b = bars[k];

      // stop hit?
      if (b.low != null && b.low <= stop) {
        exitDay = k;
        exitPrice = stop;
        exitReason = "STOP";
        break;
      }

      // target hit? (use highest R as final target, but record first hit)
      // We'll exit at the first target hit (conservative-ish for win rate).
      for (let ti = 0; ti < targets.length; ti++) {
        if (b.high != null && b.high >= targets[ti]) {
          exitDay = k;
          exitPrice = targets[ti];
          exitReason = `T${ti+1}`;
          break;
        }
      }
      if (exitDay != null) break;
    }

    // time exit if nothing hit
    if (exitDay == null) {
      exitDay = entryDay + time_exit_days;
      exitPrice = bars[exitDay].close;
      exitReason = "TIME";
    }

    const pnl = exitPrice - entry;
    trades.push({
      entry_date: bars[entryDay].date,
      exit_date: bars[exitDay].date,
      entry,
      stop,
      exit: exitPrice,
      reason: exitReason,
      hold_days: exitDay - entryDay,
      pnl
    });

    // one trade at a time, so skip forward to exitDay
    i = exitDay;
  }

  return { trades, summary: summarizeTrades(trades) };
}

function summarizeTrades(trades) {
  if (!trades.length) {
    return { trades: 0, win_rate: 0, expectancy_per_trade: 0, max_drawdown: 0, avg_hold_days: 0 };
  }

  let wins = 0;
  let sum = 0;
  let equity = 0;
  let peak = 0;
  let maxDD = 0;
  let hold = 0;

  for (const t of trades) {
    sum += t.pnl;
    equity += t.pnl;
    if (t.pnl > 0) wins++;
    hold += t.hold_days;

    peak = Math.max(peak, equity);
    maxDD = Math.min(maxDD, equity - peak);
  }

  return {
    trades: trades.length,
    win_rate: wins / trades.length,
    expectancy_per_trade: sum / trades.length,
    max_drawdown: Math.abs(maxDD),
    avg_hold_days: hold / trades.length
  };
}
