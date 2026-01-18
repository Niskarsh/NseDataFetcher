import AdmZip from "adm-zip";
import Papa from "papaparse";
import { getArrayBuffer } from "./http.js";
import { bhavcopyUrlNew, bhavcopyUrlOld } from "./urls.js";

function toNum(x) {
  if (x == null) return null;
  const s = String(x).replace(/,/g, "").trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function pick(r, keys) {
  for (const k of keys) {
    const v = r[k];
    if (v != null && String(v).trim() !== "") return v;
  }
  return null;
}

export async function fetchBhavcopyForDate(date) {
  const urls = [bhavcopyUrlNew(date), bhavcopyUrlOld(date)];
  let lastErr = null;

  for (const url of urls) {
    try {
      const buf = await getArrayBuffer(url);
      const zip = new AdmZip(Buffer.from(buf));
      const csvEntry = zip.getEntries().find(e => e.entryName.toLowerCase().endsWith(".csv"));
      if (!csvEntry) throw new Error(`No CSV inside zip: ${url}`);
      const csvText = csvEntry.getData().toString("utf-8");

      if (csvText.slice(0, 50).toLowerCase().includes("<html")) {
        throw new Error("Bhavcopy CSV returned HTML (blocked or redirected)");
      }

      const parsed = Papa.parse(csvText, {
        header: true,
        skipEmptyLines: true,
        transformHeader: (h) => h.trim().toUpperCase()
      });

      const out = [];
      for (const r of parsed.data) {
        const symbol = String(pick(r, ["SYMBOL", "TCKRSYMB", "TICKRSYMB", "TRDGSYMB", "SECURITY"]) ?? "").trim();
        const series = String(pick(r, ["SERIES", "SCTYSRS", "INSTRUMENT SERIES", "INSTRUMENTSERIES"]) ?? "").trim();

        if (!symbol || series !== "EQ") continue;

        // In new/old formats these are usually OPEN/HIGH/LOW/CLOSE,
        // but keep a few fallbacks.
        const open = toNum(pick(r, ["OPEN", "OPNPRIC", "OPEN_PRICE", "OPEN PRICE"]));
        const high = toNum(pick(r, ["HIGH", "HGHPRIC", "HIGH_PRICE", "HIGH PRICE"]));
        const low = toNum(pick(r, ["LOW", "LWPRIC", "LOW_PRICE", "LOW PRICE"]));
        const close = toNum(pick(r, ["CLOSE", "CLSPRIC", "CLOSE_PRICE", "CLOSE PRICE"]));



        if (close == null) continue;
        const volume = toNum(pick(r, ["TOTTRDQTY", "TTLTRADGVOL", "TOTAL_TRADED_QUANTITY"])) ?? 0;
        const value = toNum(pick(r, ["TOTTRDVAL", "TTLTRFVAL", "TURNOVER", "TURNOVER (₹ LAKHS)"])) ?? 0;

        out.push({ symbol, open, high, low, close, volume, value_traded: value });
      }

      return { asof: date.toISOString().slice(0, 10), url, rows: out };
    } catch (e) {
      lastErr = e;
    }
  }

  throw lastErr ?? new Error("Failed to fetch bhavcopy");
}

export async function fetchLatestBhavcopy(maxLookbackDays = 20) {
  const now = new Date();
  for (let i = 0; i <= maxLookbackDays; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    try {
      return await fetchBhavcopyForDate(d);
    } catch (_) { }
  }
  throw new Error("Could not fetch bhavcopy within lookback window");
}
