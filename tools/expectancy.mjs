// ===== tools/expectancy.mjs — does the fixed rule actually make money on 4H? =====
// Real OKX 4H candles, the same strategy code the platform runs, the same fees.
// Split: in-sample = first 60% of the bars, out-of-sample = the last 40%.
// Everything printed here is net of fees (10 bps each side).

import { runBacktest, walkForward, BT_FEE_BPS } from "../src/backtest.js";
import { AGENTS } from "../src/agents.js";
import { SYMBOLS } from "../src/market.js";

const DAYS = Number(process.env.NTX_DAYS || 120);
const BAR_MS = 4 * 3600 * 1000;
const need = Math.ceil((DAYS * 86400000) / BAR_MS) + 210; // + warmup for EMA200

const tm = AGENTS.find((a) => a.id === "trend_master");

async function jget(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (j.code !== "0") throw new Error("okx " + j.code);
      return j;
    } catch (e) {
      if (t === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 800 * (t + 1)));
    }
  }
}

async function candles(sym) {
  const instId = sym.replace("/", "-");
  let rows = [];
  let after = "";
  while (rows.length < need) {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=4H&limit=100${after ? `&after=${after}` : ""}`;
    const j = await jget(url);
    const page = j.data.filter((r) => r[8] === "1").map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
    if (!page.length) break;
    rows = rows.concat(page);
    after = String(Math.min(...page.map((r) => r.t)));
    await new Promise((r) => setTimeout(r, 120));
  }
  // ascending, de-duplicated
  const byT = new Map(rows.map((r) => [r.t, r]));
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

const stat = (trades) => {
  const n = trades.length;
  const wins = trades.filter((t) => t.pnl > 0).length;
  const sum = trades.reduce((a, t) => a + t.pnl, 0);
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl <= 0).reduce((a, t) => a + t.pnl, 0));
  return {
    trades: n,
    winRate: n ? +((wins / n) * 100).toFixed(1) : 0,
    expectancyPct: n ? +((sum / n) * 100).toFixed(4) : 0,
    sumPct: +(sum * 100).toFixed(2), // مجموع العوائد، ماشي تراكم على رأس المال كامل
    pf: grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : null,
  };
};

const rows = [];
const all = { is: [], oos: [], full: [] };
for (const s of SYMBOLS) {
  let arr;
  try {
    arr = await candles(s.sym);
  } catch (e) {
    rows.push({ sym: s.sym, error: String(e.message || e).slice(0, 40) });
    continue;
  }
  if (arr.length < 260) {
    rows.push({ sym: s.sym, error: `candles ${arr.length}` });
    continue;
  }
  const startIdx = Math.max(205, arr.length - Math.round((DAYS * 86400000) / BAR_MS));
  const strategy = (i, ser, cs) => tm.analyze({ i, s: ser, candles: cs, depth: null, market: {} });
  const res = runBacktest(arr, strategy, { startIdx, feeBps: BT_FEE_BPS });
  const wf = walkForward(arr.slice(startIdx), strategy, { startIdx: 205, feeBps: BT_FEE_BPS });
  all.is.push(...wf.inSample.trades);
  all.oos.push(...wf.outOfSample.trades);
  all.full.push(...res.trades);
  rows.push({ sym: s.sym, bars: arr.length - startIdx, ...stat(res.trades), isTrades: wf.inSample.count, oosTrades: wf.outOfSample.count });
}

const fmt = (r) => (r.error ? `${r.sym.padEnd(10)} — ${r.error}` : `${r.sym.padEnd(10)} ${String(r.bars).padStart(4)} شمعة · ${String(r.trades).padStart(3)} صفقة · نجاح ${String(r.winRate).padStart(5)}% · expectancy ${String(r.expectancyPct).padStart(8)}% · PF ${String(r.pf ?? "-").padStart(5)} · مجموع ${String(r.sumPct).padStart(8)}%`);
console.log(`\n=== القاعدة الثابتة على 4H (OKX حقيقي، ${DAYS} يوم، رسوم ${BT_FEE_BPS} نقطة أساس لكل جهة) ===`);
for (const r of rows) console.log(fmt(r));
const forced = all.full.filter((x) => x.open).length;
const closedOnly = all.full.filter((x) => !x.open);
const t = stat(all.full);
const tc = stat(closedOnly);
console.log(`\nكل المدة: ${t.trades} صفقة · نجاح ${t.winRate}% · expectancy ${t.expectancyPct}% · PF ${t.pf}`);
console.log(`بلا الصفقات اللي تسدّو قسراً فآخر الشمعة (${forced} صفقة): ${tc.trades} صفقة · نجاح ${tc.winRate}% · expectancy ${tc.expectancyPct}% · PF ${tc.pf}`);
console.log(`\nالإجمالي: ${t.trades} صفقة · نجاح ${t.winRate}% · expectancy ${t.expectancyPct}% فكل صفقة (بعد الرسوم) · PF ${t.pf} · مجموع العوائد ${t.sumPct}%`);
console.log(`داخل العينة:  ${JSON.stringify(stat(all.is))}`);
console.log(`خارج العينة: ${JSON.stringify(stat(all.oos))}`);
console.log(`\nحكم: ${t.expectancyPct > 0 ? "موجبة" : "سلبية"} — ${t.trades} صفقة كافية للحكم؟ ${t.trades >= 30 ? "نعم (أكثر من 30)" : "لا (أقل من 30، خاصنا داتا أكثر)"}`);
