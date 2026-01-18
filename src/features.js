import pLimit from "p-limit";
import { store, resetHistory } from "./store.js";
import { fetchBhavcopyForDate, fetchLatestBhavcopy } from "./nse/bhavcopy.js";
import { sma, atr, rollingMax } from "./indicators.js";

function dateFromIso(iso) {
  const [y,m,d] = iso.split("-").map(Number);
  return new Date(y, m-1, d);
}

function isoFromDate(d) {
  return d.toISOString().slice(0,10);
}

// Build recent history by pulling bhavcopy zips day-by-day backward.
// For speed, we fetch sequentially (NSE archives are fast), but we can parallelize a bit.
export async function ensureHistoryBuilt({ asof, lookbackTradingDays = 200, maxCalendarLookback = 320, concurrency = 3 }) {
  // If already built for same asof and enough depth, skip
  if (store.lastHistoryBuild === asof && store.histDates.length >= lookbackTradingDays) return;

  resetHistory();

  // We backtrack from asof (or latest available bhavcopy if asof missing)
  let baseAsof = asof;
  if (!baseAsof) {
    const latest = await fetchLatestBhavcopy(20);
    baseAsof = latest.asof;
    store.asof = latest.asof;
    store.latestBhav = new Map(latest.rows.map(r => [r.symbol, r]));
  }

  const startDate = dateFromIso(baseAsof);
  const limit = pLimit(concurrency);

  const datesToTry = [];
  for (let i = 0; i < maxCalendarLookback; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() - i);
    datesToTry.push(d);
  }

  // Fetch bhavcopies until we collect lookbackTradingDays successful trading days
  const collected = [];
  for (const d of datesToTry) {
    if (collected.length >= lookbackTradingDays) break;

    try {
      const bc = await fetchBhavcopyForDate(d);
      collected.push(bc);
    } catch (_) {
      // non-trading day or missing file
    }
  }

  // Oldest -> newest
  collected.sort((a,b) => a.asof.localeCompare(b.asof));

  // Build histBySymbol
  for (const day of collected) {
    store.histDates.push(day.asof);
    for (const r of day.rows) {
      if (!store.equityList.has(r.symbol)) continue; // keep EQ universe only
      if (!store.histBySymbol.has(r.symbol)) store.histBySymbol.set(r.symbol, []);
      store.histBySymbol.get(r.symbol).push({
        date: day.asof,
        open: r.open ?? r.close,
        high: r.high ?? r.close,
        low:  r.low  ?? r.close,
        close: r.close,
        volume: r.volume ?? 0,
        value_traded: r.value_traded ?? 0
      });
    }
  }

  store.lastHistoryBuild = baseAsof;
}

export function computeFeaturesForSymbols(symbols) {
  const rows = [];

  // Liquidity rank based on latestBhav value_traded among universe
  const liquidityArr = [];
  for (const [sym, r] of store.latestBhav.entries()) {
    if (!store.equityList.has(sym)) continue;
    liquidityArr.push({ sym, v: r.value_traded ?? 0 });
  }
  liquidityArr.sort((a,b)=>b.v-a.v);
  const rankMap = new Map();
  liquidityArr.forEach((x, i) => rankMap.set(x.sym, 1 - i / Math.max(1, liquidityArr.length-1)));

  for (const symbol of symbols) {
    const bars = store.histBySymbol.get(symbol);
    if (!bars || bars.length < 60) continue;

    const close = bars.map(b => b.close);
    const sma20 = sma(close, 20);
    const sma50 = sma(close, 50);
    const atr14 = atr(bars, 14);
    const hh20  = rollingMax(close, 20);

    const i = bars.length - 1;

    const sma50_slope10 = (sma50[i] != null && sma50[i-10] != null) ? (sma50[i] - sma50[i-10]) : null;

    rows.push({
      symbol,
      close: close[i],
      sma20: sma20[i],
      sma50: sma50[i],
      sma50_slope10,
      atr14: atr14[i],
      ret_5d: i >= 5 ? ((close[i] / close[i-5] - 1) * 100) : null,
      value_traded_rank: rankMap.get(symbol) ?? null,
      breakout_20d_high: hh20[i] // for breakout trigger if you want D2 later
    });
  }

  return rows;
}
