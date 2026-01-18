import express from "express";
import cors from "cors";

import { store } from "./store.js";
import { fetchEquityList } from "./nse/equityList.js";
import { fetchLatestBhavcopy } from "./nse/bhavcopy.js";

import { ensureHistoryBuilt, computeFeaturesForSymbols } from "./features.js";
import { backtestD1Pullback } from "./backtest.js";

import { jobs, createJob, setJobRunning, setJobDone, setJobError } from "./jobs.js";

import AdmZip from "adm-zip";
import { getArrayBuffer } from "./nse/http.js";
import { bhavcopyUrlNew } from "./nse/urls.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "5mb" }));

const VERSION = "1.0.0";

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    version: VERSION,
    uptime_sec: process.uptime(),
    now_iso: new Date().toISOString(),
    asof: store.asof,
    equityList: store.equityList.size,
    latestBhav: store.latestBhav.size,
    histSymbols: store.histBySymbol.size,
    histDays: store.histDates.length
  });
});

/**
 * POST /refresh
 * - downloads EQUITY_L.csv (universe master) and latest bhavcopy
 */
app.post("/refresh", async (req, res) => {
  try {
    store.equityList = await fetchEquityList(); // :contentReference[oaicite:6]{index=6}

    const latest = await fetchLatestBhavcopy(25); // bhavcopy patterns from NSE readme :contentReference[oaicite:7]{index=7}
    store.asof = latest.asof;
    store.latestBhav = new Map(latest.rows.map(r => [r.symbol, r]));

    res.json({
      ok: true,
      refreshed: true,
      asof: store.asof,
      equity_symbols: store.equityList.size,
      bhav_symbols: store.latestBhav.size,
      source: latest.url
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

/**
 * GET /universe?min_price=250&max_price=320&limit=500
 * Returns eligible symbols from latest bhavcopy + liquidity proxy.
 */
app.get("/universe", async (req, res) => {
  const min = Number(req.query.min_price ?? 250);
  const max = Number(req.query.max_price ?? 320);
  const limit = Number(req.query.limit ?? 500);

  if (!store.asof || !store.latestBhav.size) {
    return res.status(400).json({ ok: false, error: "Call /refresh first." });
  }

  const rows = [];
  for (const [symbol, r] of store.latestBhav.entries()) {
    if (!store.equityList.has(symbol)) continue;
    const close = r.close;
    if (close < min || close > max) continue;
    rows.push({
      symbol,
      close: r.close,
      volume: r.volume ?? 0,
      value_traded: r.value_traded ?? 0
    });
  }

  rows.sort((a, b) => (b.value_traded ?? 0) - (a.value_traded ?? 0));
  const out = rows.slice(0, limit);

  res.json({ ok: true, asof: store.asof, count: out.length, rows: out });
});

/**
 * POST /features
 * Body: { asof, symbols, lookbackTradingDays? }
 * Builds bhavcopy-history for recent trading days and returns features.
 */
app.post("/features", async (req, res) => {
  try {
    const { asof, symbols, lookbackTradingDays = 200 } = req.body || {};
    if (!asof || !Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({ ok: false, error: "Missing asof or symbols[]" });
    }
    if (!store.equityList.size || !store.latestBhav.size) {
      return res.status(400).json({ ok: false, error: "Call /refresh first." });
    }

    await ensureHistoryBuilt({ asof, lookbackTradingDays });

    const rows = computeFeaturesForSymbols(symbols);
    res.json({ ok: true, asof, rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

/**
 * POST /backtest
 * Body: { tradepack, slippage_bps_per_side? }
 * Fast path. For heavier runs use /backtest/jobs.
 */
app.post("/backtest", async (req, res) => {
  try {
    const { tradepack, slippage_bps_per_side = 10 } = req.body || {};
    if (!tradepack?.candidates?.length) {
      return res.status(400).json({ ok: false, error: "Missing tradepack.candidates" });
    }

    // Ensure we have history deep enough (default 200 trading days)
    const asof = tradepack.asof;
    await ensureHistoryBuilt({ asof, lookbackTradingDays: 250 });

    const qty = tradepack.constraints?.qty ?? 50;
    const strategy_id = tradepack.strategy?.strategy_id ?? "D1_PULLBACK";
    const params = tradepack.strategy?.params ?? {};
    const symbols = tradepack.candidates.map(c => c.symbol);

    const results = [];
    for (const sym of symbols) {
      const bars = store.histBySymbol.get(sym);
      if (!bars || bars.length < 120) {
        results.push({ symbol: sym, error: "insufficient_history" });
        continue;
      }

      // backtest
      const bt = backtestD1Pullback(bars, params);

      // apply slippage in bps per side on PnL approximation (simple)
      // slippage per trade ≈ entry* bps + exit* bps; here approximate by close * 2
      const avgPrice = bars[bars.length - 1].close;
      const slipPerShare = (slippage_bps_per_side / 10000) * avgPrice * 2;

      const trades = bt.trades.map(t => ({
        ...t,
        pnl_qty: (t.pnl - slipPerShare) * qty
      }));

      const sumPnlQty = trades.reduce((a, t) => a + t.pnl_qty, 0);
      const winRate = trades.length ? trades.filter(t => t.pnl_qty > 0).length / trades.length : 0;
      const avgHold = trades.length ? trades.reduce((a,t)=>a+t.hold_days,0)/trades.length : 0;

      results.push({
        symbol: sym,
        trades: trades.length,
        win_rate: winRate,
        expectancy_per_trade: trades.length ? sumPnlQty / trades.length : 0,
        total_pnl: sumPnlQty,
        avg_hold_days: avgHold
      });
    }

    const backtestpack = {
      backtestpack_version: "1.0",
      tradepack_version: tradepack.tradepack_version ?? "1.0",
      tested_symbols: symbols,
      period: { start: store.histDates[0], end: store.histDates[store.histDates.length - 1] },
      assumptions: { slippage_bps_per_side, qty },
      results,
      verdict: {
        keep_symbols: results.filter(r => r.total_pnl > 0).map(r => r.symbol),
        avoid_symbols: results.filter(r => !(r.total_pnl > 0)).map(r => r.symbol),
        notes: [strategy_id === "D1_PULLBACK" ? "D1 backtest completed" : "Strategy not recognized, treated as D1"]
      }
    };

    res.json({ ok: true, backtestpack });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

/**
 * POST /backtest/jobs
 * Starts an async job. Useful if Render is cold or history build is heavy.
 */
app.post("/backtest/jobs", async (req, res) => {
  const { tradepack, slippage_bps_per_side = 10 } = req.body || {};
  if (!tradepack?.candidates?.length) {
    return res.status(400).json({ ok: false, error: "Missing tradepack.candidates" });
  }

  const job_id = createJob("backtest", { tradepack, slippage_bps_per_side });

  // run async
  (async () => {
    try {
      setJobRunning(job_id);
      // reuse the same handler logic by calling internal function:
      // easiest: just call /backtest code path inline
      const fakeReq = { body: { tradepack, slippage_bps_per_side } };
      // We'll just compute here by reusing /backtest core logic:
      const asof = tradepack.asof;
      await ensureHistoryBuilt({ asof, lookbackTradingDays: 250 });

      const qty = tradepack.constraints?.qty ?? 50;
      const params = tradepack.strategy?.params ?? {};
      const symbols = tradepack.candidates.map(c => c.symbol);

      const results = [];
      for (const sym of symbols) {
        const bars = store.histBySymbol.get(sym);
        if (!bars || bars.length < 120) {
          results.push({ symbol: sym, error: "insufficient_history" });
          continue;
        }
        const bt = backtestD1Pullback(bars, params);
        const avgPrice = bars[bars.length - 1].close;
        const slipPerShare = (slippage_bps_per_side / 10000) * avgPrice * 2;
        const trades = bt.trades.map(t => ({ ...t, pnl_qty: (t.pnl - slipPerShare) * qty }));
        const sumPnlQty = trades.reduce((a, t) => a + t.pnl_qty, 0);
        const winRate = trades.length ? trades.filter(t => t.pnl_qty > 0).length / trades.length : 0;
        const avgHold = trades.length ? trades.reduce((a,t)=>a+t.hold_days,0)/trades.length : 0;

        results.push({
          symbol: sym,
          trades: trades.length,
          win_rate: winRate,
          expectancy_per_trade: trades.length ? sumPnlQty / trades.length : 0,
          total_pnl: sumPnlQty,
          avg_hold_days: avgHold
        });
      }

      const backtestpack = {
        backtestpack_version: "1.0",
        tradepack_version: tradepack.tradepack_version ?? "1.0",
        tested_symbols: symbols,
        period: { start: store.histDates[0], end: store.histDates[store.histDates.length - 1] },
        assumptions: { slippage_bps_per_side, qty },
        results,
        verdict: {
          keep_symbols: results.filter(r => r.total_pnl > 0).map(r => r.symbol),
          avoid_symbols: results.filter(r => !(r.total_pnl > 0)).map(r => r.symbol),
          notes: ["Async job completed"]
        }
      };

      setJobDone(job_id, backtestpack);
    } catch (e) {
      setJobError(job_id, e);
    }
  })();

  res.json({ ok: true, job_id });
});

app.get("/backtest/jobs/:job_id", async (req, res) => {
  const job = jobs.get(req.params.job_id);
  if (!job) return res.status(404).json({ ok: false, status: "error", error: "job_id not found" });
  if (job.status === "done") {
    return res.json({ ok: true, status: "done", backtestpack: job.result });
  }
  if (job.status === "error") {
    return res.json({ ok: false, status: "error", error: job.error });
  }
  return res.json({ ok: true, status: job.status });
});

app.get("/debug/keys", async (req, res) => {
  // shows bhavcopy and equity list counts + sample keys
  const sampleEq = store.equityList.values().next().value;
  const sampleBhav = store.latestBhav.values().next().value;

  res.json({
    ok: true,
    asof: store.asof,
    equity_count: store.equityList.size,
    bhav_count: store.latestBhav.size,
    equity_sample: sampleEq ?? null,
    bhav_sample: sampleBhav ?? null
  });
});

app.get("/debug/bhav", async (req, res) => {
  const d = new Date(store.asof || new Date());
  const url = bhavcopyUrlNew(d);
  const buf = await getArrayBuffer(url);
  const zip = new AdmZip(Buffer.from(buf));
  const csvEntry = zip.getEntries().find(e => e.entryName.toLowerCase().endsWith(".csv"));
  const csvText = csvEntry.getData().toString("utf-8");

  const firstLine = csvText.split(/\r?\n/)[0];
  const sampleLines = csvText.split(/\r?\n/).slice(0, 5);

  res.json({
    ok: true,
    url,
    firstLine,
    sampleLines
  });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, "0.0.0.0", () => console.log(`Listening on ${PORT}`));
