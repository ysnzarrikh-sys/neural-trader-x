// ===== shadow/ls2.mjs — the filtered long/short daily rule, paper only, running in parallel =====
// Donchian 20 / exit 5 / SMA200 filter, long above and short below, 2xATR(14) stop.
// Volatility gate: only take the signal when today's ATR% is below its own 100-day median.
// 24 liquid pairs, 0.30% of equity risked per trade. Fees 0.15% per side, funding 0.03%/day.
// Deterministic replay: every run rebuilds the same book from the same candles, so the
// record cannot drift. No exchange account, no keys, no orders.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

const STATE_PATH = process.env.NTX_SHADOW_STATE || "data-shadow-ls2/state.json";
const SUMMARY_PATH = process.env.NTX_SHADOW_SUMMARY || "data-shadow-ls2/summary.json";
const BASE = "https://www.okx.com/api/v5/market/history-candles";
const CACHE = process.env.NTX_SHADOW_CACHE || ""; // local testing only
const ATR_MED_WINDOW = 100;

export const SYMBOLS = ["BTC/USDT","ETH/USDT","SOL/USDT","XRP/USDT","DOGE/USDT","LINK/USDT",
  "ADA/USDT","AVAX/USDT","DOT/USDT","LTC/USDT","BCH/USDT","TRX/USDT","ATOM/USDT","NEAR/USDT","FIL/USDT","HBAR/USDT",
  "SUI/USDT","INJ/USDT","OP/USDT","ARB/USDT","APT/USDT","ICP/USDT","TIA/USDT","ETC/USDT"];
export const RULE = { entry: 20, exit: 5, sma: 200, atrMult: 2, volGate: "atr% < median(100)" };
export const RISK_PCT = 0.3, FEE_PCT = 0.15, FUND_PCT_PER_DAY = 0.03, START_EQUITY = 100;
const BARS_WANTED = 1400;
const okxPair = (s) => s.replace("/", "-");

async function jget(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (j.code !== "0") throw new Error("okx " + j.code);
      return j.data;
    } catch (e) { if (t === tries - 1) throw e; await new Promise((r) => setTimeout(r, 800 * (t + 1))); }
  }
}

export async function daily(sym) {
  if (CACHE) { const p = `${CACHE}/${sym.replace("/", "-")}_1D_3.json`; if (existsSync(p)) return JSON.parse(await readFile(p, "utf8")); }
  const out = []; let after = "";
  while (out.length < BARS_WANTED) {
    const url = `${BASE}?instId=${okxPair(sym)}&bar=1D&limit=100${after ? `&after=${after}` : ""}`;
    const rows = await jget(url);
    if (!rows || !rows.length) break;
    for (const r of rows) out.push({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] });
    after = rows[rows.length - 1][0];
    if (rows.length < 100) break;
  }
  out.sort((a, b) => a.t - b.t);
  const seen = new Set();
  return out.filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true)));
}

const sma = (a, n, i) => { if (i < n) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k].c; return s / n; };
const atr = (a, n, i) => { if (i < n) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) { const p = a[k - 1]; s += Math.max(a[k].h - a[k].l, Math.abs(a[k].h - p.c), Math.abs(a[k].l - p.c)); } return s / n; };
const hi = (a, n, i) => { if (i < n) return null; let m = -Infinity; for (let k = i - n; k < i; k++) m = Math.max(m, a[k].h); return m; };
const lo = (a, n, i) => { if (i < n) return null; let m = Infinity; for (let k = i - n; k < i; k++) m = Math.min(m, a[k].l); return m; };

// ATR as a percent of price, and its rolling median over the last ATR_MED_WINDOW bars
function atrPctAndMedian(a) {
  const raw = a.map((b, i) => { const v = atr(a, 14, i); return v && b.c ? (v / b.c) * 100 : null; });
  const med = new Array(a.length).fill(null);
  for (let i = 0; i < a.length; i++) {
    const w = raw.slice(Math.max(0, i - ATR_MED_WINDOW + 1), i + 1).filter((x) => x != null);
    if (w.length >= ATR_MED_WINDOW * 0.8) { const s = [...w].sort((x, y) => x - y); med[i] = s[Math.floor(s.length / 2)]; }
  }
  return { raw, med };
}

// one pass over the calendar: every symbol is stepped bar by bar, the book is shared
export function replay(bySym, p = RULE) {
  const syms = Object.keys(bySym);
  const times = [...new Set(syms.flatMap((s) => bySym[s].map((b) => b.t)))].sort((x, y) => x - y);
  const idx = {}, vol = {};
  for (const s of syms) { idx[s] = new Map(); bySym[s].forEach((b, i) => idx[s].set(b.t, i)); vol[s] = atrPctAndMedian(bySym[s]); }
  let equity = START_EQUITY;
  const open = {};       // sym -> position
  const closed = [];     // finished trades
  const log = [];        // one line per decision, the way the live engine does it
  for (const t of times) {
    for (const s of syms) {
      const a = bySym[s], i = idx[s].get(t);
      if (i == null || i < 1) continue;
      const bar = a[i];
      const pos = open[s];
      if (pos) {
        const hit = pos.side === "long" ? bar.l <= pos.stop : bar.h >= pos.stop;
        const exitSig = pos.side === "long" ? bar.c < lo(a, p.exit, i) : bar.c > hi(a, p.exit, i);
        if (hit || exitSig) {
          const px = hit ? pos.stop : bar.c;
          const gross = pos.side === "long" ? ((px - pos.entry) / pos.entry) * 100 : ((pos.entry - px) / pos.entry) * 100;
          const days = (bar.t - pos.t) / 86400e3;
          const net = gross - 2 * FEE_PCT - FUND_PCT_PER_DAY * days;
          const pnl = (net / 100) * pos.notional;
          equity += pnl;
          closed.push({ sym: s, side: pos.side, entryT: new Date(pos.t).toISOString(), exitT: new Date(bar.t).toISOString(),
            entry: +pos.entry.toFixed(6), exit: +px.toFixed(6), grossPct: +gross.toFixed(3), netPct: +net.toFixed(3), riskPct: +pos.riskPct.toFixed(3),
            notional: +pos.notional.toFixed(2), pnl: +pnl.toFixed(4), equityAfter: +equity.toFixed(4), why: hit ? "stop" : "channel" });
          log.push({ t: new Date(bar.t).toISOString(), sym: s, decision: "exit", side: pos.side, px, reason: hit ? "stop" : "channel-exit", equity: +equity.toFixed(4) });
          delete open[s];
          continue;
        }
        log.push({ t: new Date(bar.t).toISOString(), sym: s, decision: "hold", side: pos.side, px: bar.c, stop: +pos.stop.toFixed(6), equity: +equity.toFixed(4) });
        continue;
      }
      const h = hi(a, p.entry, i - 1), l = lo(a, p.entry, i - 1), m = sma(a, p.sma, i - 1), sd = atr(a, 14, i - 1);
      if (h == null || l == null || m == null || sd == null) continue;
      const prev = a[i - 1].c;
      const longSig = prev > h && prev > m, shortSig = prev < l && prev < m;
      if (!longSig && !shortSig) continue;
      const vg = vol[s];
      if (!vg || vg.raw[i - 1] == null || vg.med[i - 1] == null || vg.raw[i - 1] >= vg.med[i - 1]) {
        log.push({ t: new Date(bar.t).toISOString(), sym: s, decision: "skip", side: longSig ? "long" : "short", reason: "volatility above its 100-day median" });
        continue;
      }
      const entry = bar.o;
      const stop = longSig ? entry - p.atrMult * sd : entry + p.atrMult * sd;
      const riskPct = (Math.abs(entry - stop) / entry) * 100;
      const riskAmount = (equity * RISK_PCT) / 100;
      const notional = riskAmount / (riskPct / 100);
      open[s] = { side: longSig ? "long" : "short", entry, stop, riskPct, notional, t: bar.t };
      log.push({ t: new Date(bar.t).toISOString(), sym: s, decision: "open", side: open[s].side, px: entry, stop: +stop.toFixed(6),
        riskPct: +riskPct.toFixed(2), notional: +notional.toFixed(2), equity: +equity.toFixed(4) });
    }
  }
  return { equity, open, closed, log, lastT: times[times.length - 1] };
}

function stats(closed) {
  if (!closed.length) return { trades: 0, winRate: 0, pf: 0, expectancyR: 0, maxDD: 0, netPct: 0 };
  const wins = closed.filter((c) => c.netPct > 0), losses = closed.filter((c) => c.netPct <= 0);
  const gw = wins.reduce((a, c) => a + c.netPct, 0), gl = Math.abs(losses.reduce((a, c) => a + c.netPct, 0));
  let eq = START_EQUITY, peak = START_EQUITY, dd = 0;
  for (const c of closed) { eq = c.equityAfter; peak = Math.max(peak, eq); dd = Math.max(dd, ((peak - eq) / peak) * 100); }
  return {
    trades: closed.length,
    winRate: +((wins.length / closed.length) * 100).toFixed(1),
    pf: gl > 0 ? +(gw / gl).toFixed(2) : 99,
    expectancyR: +(closed.reduce((a, c) => a + c.netPct / Math.max(0.01, c.riskPct || 1), 0) / closed.length).toFixed(3),
    maxDD: +dd.toFixed(1),
    netPct: +((eq / START_EQUITY - 1) * 100).toFixed(1),
  };
}

async function main() {
  const bySym = {};
  for (const s of SYMBOLS) { try { bySym[s] = await daily(s); } catch (e) { console.error(`skip ${s}: ${e.message}`); } }
  const r = replay(bySym);
  const st = stats(r.closed);
  let unrealized = 0;
  const openList = Object.entries(r.open).map(([sym, p]) => {
    const a = bySym[sym], last = a[a.length - 1];
    const gross = p.side === "long" ? ((last.c - p.entry) / p.entry) * 100 : ((p.entry - last.c) / p.entry) * 100;
    const net = gross - FEE_PCT - FUND_PCT_PER_DAY * ((last.t - p.t) / 86400e3);
    const pnl = (net / 100) * p.notional;
    unrealized += pnl;
    return {
      sym, side: p.side, entry: +p.entry.toFixed(6), stop: +p.stop.toFixed(6), riskPct: +p.riskPct.toFixed(2),
      notional: +p.notional.toFixed(2), openedAt: new Date(p.t).toISOString(), hoursHeld: +((last.t - p.t) / 3600e3).toFixed(1),
      mark: last.c, netPct: +net.toFixed(3), pnl: +pnl.toFixed(4),
    };
  });
  const equity = +r.equity.toFixed(4);
  const state = {
    rule: RULE, riskPctPerTrade: RISK_PCT, feePctPerSide: FEE_PCT, fundPctPerDay: FUND_PCT_PER_DAY,
    symbols: Object.keys(bySym).length, lastCandle: new Date(r.lastT).toISOString(),
    equity, startEquity: START_EQUITY, realizedPnl: +(equity - START_EQUITY).toFixed(4), unrealizedPnl: +unrealized.toFixed(4),
    equityMarked: +(equity + unrealized).toFixed(4), openPositions: openList,
    closedTrades: r.closed.slice(-400), stats: st, generatedAt: new Date().toISOString(),
  };
  const summary = {
    generatedAt: state.generatedAt, lastCandle: state.lastCandle, equity,
    realizedPnl: state.realizedPnl, unrealizedPnl: state.unrealizedPnl, equityMarked: state.equityMarked,
    expectancyR: st.expectancyR,
    totalPct: st.netPct, trades: st.trades, winRate: st.winRate, pf: st.pf, maxDD: st.maxDD,
    openPositions: openList.length, symbols: state.symbols, rule: "Donchian 20/5 + SMA200, long+short, 1D, volatility gate (ATR% below its 100-day median)",
    riskPerTradePct: RISK_PCT, note: "paper shadow, no exchange account, no keys, no orders",
  };
  await mkdir(STATE_PATH.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(state, null, 1));
  await mkdir(SUMMARY_PATH.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  console.log(`log lines: ${r.log.length}, closed: ${r.closed.length}`);
}

if (process.argv[1] && /ls2\.mjs$/.test(process.argv[1])) await main();
