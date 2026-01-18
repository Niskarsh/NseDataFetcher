import axios from "axios";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36";

export const http = axios.create({
  timeout: 25000,
  headers: {
    "User-Agent": UA,
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/"
  },
  validateStatus: () => true
});

export async function getText(url) {
  const r = await http.get(url, { responseType: "text" });
  if (r.status !== 200) throw new Error(`GET ${url} -> ${r.status}`);
  return r.data;
}

export async function getArrayBuffer(url) {
  const r = await http.get(url, { responseType: "arraybuffer" });
  if (r.status !== 200) throw new Error(`GET ${url} -> ${r.status}`);
  return r.data;
}
