export const store = {
  asof: null,
  equityList: new Map(),     // symbol -> meta
  latestBhav: new Map(),     // symbol -> {open,high,low,close,vol,value_traded}
  histBySymbol: new Map(),   // symbol -> [{date, open, high, low, close, volume, value_traded}]
  histDates: [],             // dates included in history
  lastHistoryBuild: null
};

export function resetHistory() {
  store.histBySymbol = new Map();
  store.histDates = [];
  store.lastHistoryBuild = null;
}
