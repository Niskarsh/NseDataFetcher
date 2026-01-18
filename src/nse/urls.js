export const EQUITY_L_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";

const MON = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

export function bhavcopyUrlNew(date) {
  // BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const ymd = `${y}${m}${d}`;
  return `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${ymd}_F_0000.csv.zip`;
}

export function bhavcopyUrlOld(date) {
  // archives.nseindia.com/content/historical/EQUITIES/YYYY/MON/cmDDMONYYYYbhav.csv.zip
  const y = date.getFullYear();
  const mon = MON[date.getMonth()];
  const dd = String(date.getDate()).padStart(2, "0");
  return `https://archives.nseindia.com/content/historical/EQUITIES/${y}/${mon}/cm${dd}${mon}${y}bhav.csv.zip`;
}
