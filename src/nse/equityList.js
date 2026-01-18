import Papa from "papaparse";
import { getText } from "./http.js";
import { EQUITY_L_URL } from "./urls.js";

export async function fetchEquityList() {
  const csv = await getText(EQUITY_L_URL);

  // quick sanity check: sometimes servers return HTML
  if (csv.slice(0, 50).toLowerCase().includes("<html")) {
    throw new Error("EQUITY_L.csv returned HTML (blocked or redirected)");
  }

  const parsed = Papa.parse(csv, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toUpperCase()
  });

  const map = new Map();

  for (const r of parsed.data) {
    const symbol = String(r.SYMBOL ?? "").trim();
    const series = String(r.SERIES ?? "").trim(); // now works even if file had " SERIES"
    if (!symbol || series !== "EQ") continue;

    map.set(symbol, {
      symbol,
      series,
      isin: String(r["ISIN NUMBER"] ?? r["ISIN"] ?? "").trim(),
      name: String(r["NAME OF COMPANY"] ?? r["NAME"] ?? "").trim()
    });
  }

  return map;
}
