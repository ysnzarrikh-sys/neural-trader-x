// ===== daily/catchup.mjs — replay the candles a scheduled run missed =====
// stepDaily processes only the newest closed bar. When a run is skipped, the bars in
// between would be jumped over: no fill, no stop check, no log line. This replays them
// one round at a time, oldest first, each round handing stepDaily only the next unseen
// bar per symbol so the rule sees exactly what it would have seen that day.
import { DAILY, stepDaily } from "../src/daily.js";

// Replay every closed candle the book has not seen yet, oldest first, one round at a
// time: each round hands stepDaily only the next unseen bar of each symbol, so the rule
// evaluates exactly the information it would have had on that day.
export function stepWithCatchUp(state, barsBySymbol, now = Date.now()) {
  let cur = state;
  const actions = [];
  let rounds = 0;
  const MAX_ROUNDS = 400;
  for (;;) {
    const trimmed = {};
    let any = false;
    for (const sym of DAILY.symbols) {
      const bars = barsBySymbol[sym] || [];
      const last = (cur.lastBar && cur.lastBar[sym]) || 0;
      const idx = bars.findIndex((b) => b.t > last);
      if (idx >= 0) { trimmed[sym] = bars.slice(0, idx + 1); any = true; }
    }
    if (!any) break;
    if (rounds >= MAX_ROUNDS) break;
    const step = stepDaily(cur, trimmed, now);
    cur = step.state;
    actions.push(...step.actions);
    rounds += 1;
  }
  // one last pass over the full history: nothing is left to process, this only marks
  // the open positions to the newest close and values the account
  const fin = stepDaily(cur, barsBySymbol, now);
  cur = fin.state;
  actions.push(...fin.actions);
  return { state: cur, actions, rounds };
}

const STATE_PATH = process.env.NTX_DAILY_STATE || "data-daily/state.json";
const SUMMARY_PATH = process.env.NTX_DAILY_SUMMARY || "data-daily/summary.json";
const BASE = "https://www.okx.com/api/v5/market/history-candles";
// OKX spot instruments are written BTC-USDT, the platform calls them BTC/USDT
const okxPair = (sym) => sym.replace("/", "-");
const DAY_MS = 24 * 3600 * 1000;

async function jget(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (j.code !== "0") throw new Error("okx " + j.code);
      return j.data;
    } catch (e) {
      if (t === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 900 * (t + 1)));
    }
  }
}

// OKX daily candles are aligned to 00:00 UTC+8, i.e. they close at 16:00 UTC.
// history-candles pages backwards; walk until we have enough bars for SMA200.
async function dailyBars(instId, want = 260) {
  let out = [];
  let after = "";
  for (let page = 0; page < 6 && out.length < want; page++) {
    const url = `${BASE}?instId=${okxPair(instId)}&bar=1D&limit=100${after ? `&after=${after}` : ""}`;
    const rows = await jget(url);
    if (!rows || !rows.length) break;
    out = out.concat(rows.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })));
    after = rows[rows.length - 1][0];
    if (rows.length < 100) break;
  }
  out.sort((a, b) => a.t - b.t);
  // the last candle is the one still forming: keep it aside and hand the rule only closed bars
  const now = Date.now();
  const closed = out.filter((b) => b.t + DAY_MS <= now);
  const forming = out.filter((b) => b.t + DAY_MS > now).pop() || null;
  return { closed, forming };
}

