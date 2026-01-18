export function sma(values, period) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function trueRange(high, low, prevClose) {
  if (prevClose == null) return high - low;
  return Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
}

export function atr(bars, period = 14) {
  const tr = [];
  for (let i = 0; i < bars.length; i++) {
    const prev = i > 0 ? bars[i - 1].close : null;
    tr.push(trueRange(bars[i].high, bars[i].low, prev));
  }
  const atrArr = sma(tr, period);
  return atrArr;
}

export function rollingMax(values, period) {
  const out = Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) continue;
    let m = -Infinity;
    for (let j = i - period + 1; j <= i; j++) m = Math.max(m, values[j]);
    out[i] = m;
  }
  return out;
}
