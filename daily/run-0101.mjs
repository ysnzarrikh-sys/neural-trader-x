// ===== daily/run-0101.mjs — the daily rule, once a day, with catch-up =====
// Same rule, same state, same files as daily/run.mjs. The one difference: when the
// scheduled run misses a day (a failed push, a skipped cron, a paused workflow), the
// missed candles are replayed one by one, in order, instead of being jumped over.
// Every replayed candle writes its own log line, and the run records how many it replayed.
// Runs right after the daily candle closes on OKX (16:00 UTC = 17:00 in Morocco),
// evaluates the rule on the closed bar, fills yesterday's signal at today's open,
// writes the paper state. No exchange account, no keys, no orders: paper only.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DAILY, freshDailyState, stepDaily, evaluateSymbol } from "../src/daily.js";
import { stepWithCatchUp } from "./catchup.mjs";

const run = {
  startedAt: new Date().toISOString(),
  finishedAt: null,
  status: "failed",
  reason: null,
  interval: DAILY.interval,
  catchUpCandles: 0,
  bars: {},
  actions: [],
  equity: null,
  positions: 0,
  lastCandle: null,
};

try {
  const raw = await readFile(STATE_PATH, "utf8").catch(() => null);
  const saved = raw ? JSON.parse(raw) : null;
  const state = saved || freshDailyState(100);

  // One record of what the book looked like the day the daily rule became the primary
  // book: the same paper account, so the comparison is before/against after and nothing
  // else. Read once, kept forever.
  if (!state.baseline) {
    const four = JSON.parse((await readFile(process.env.NTX_FOUR_SUMMARY || "data/summary.json", "utf8").catch(() => "null")) || "null");
    state.baseline = {
      switchAt: new Date().toISOString(),
      dailyStartEquity: state.equity,
      fourHour: four ? { equity: four.equity ?? null, trades: four.trades ?? null, candle: four.candle ?? null, updatedAt: four.updatedAt ?? null } : null,
      note: "القاعدة اليومية ولّات الكتاب الأساسي؛ 4 ساعات بقات طبقة تجريبية. نفس الحساب الافتراضي 100$.",
    };
  }

  const barsBySymbol = {};
  for (const sym of DAILY.symbols) {
    const { closed, forming } = await dailyBars(sym);
    if (!closed.length) throw new Error(`ما كايناش شموع يومية لـ${sym}`);
    // the fill for a pending signal is the open of the bar that just closed
    barsBySymbol[sym] = closed;
    const last = closed[closed.length - 1];
    run.bars[sym] = {
      lastClosed: new Date(last.t).toISOString(),
      close: last.c,
      formingOpen: forming ? forming.o : null,
    };
    if (!run.lastCandle || last.t > Date.parse(run.lastCandle)) run.lastCandle = new Date(last.t).toISOString();
  }

  const { state: next, actions, rounds } = stepWithCatchUp(state, barsBySymbol, Date.now());
  run.catchUpCandles = rounds;
  if (rounds > 1) {
    next.log.push({ t: Date.parse(run.lastCandle) || Date.now(), sym: "*", decision: "catch-up", mark: null, stop: null,
      reason: `catch-up: ${rounds} شمعة معالجة بالترتيب (التشغيل السابق كان متأخر)`, distStopPct: null });
  }
  run.actions = actions.map((a) => ({ sym: a.sym, action: a.action, at: a.at ?? null, reason: a.reason }));

  // what the page shows in one line
  const perSymbol = {};
  for (const sym of DAILY.symbols) {
    const bars = barsBySymbol[sym];
    const pos = next.positions.find((p) => p.sym === sym) || null;
    const verdict = evaluateSymbol(bars, pos);
    perSymbol[sym] = {
      inMarket: !!pos,
      position: pos ? { entry: pos.entry, stop: pos.stop, mark: pos.mark, unrealizedPct: pos.unrealizedPct, distStopPct: pos.distStopPct, since: new Date(pos.entryT).toISOString() } : null,
      close: verdict.bar ? verdict.bar.c : null,
      sma200: verdict.sma200 == null ? null : Math.round(verdict.sma200 * 100) / 100,
      high20: verdict.hi20 == null ? null : Math.round(verdict.hi20 * 100) / 100,
      low10: verdict.lo10 == null ? null : Math.round(verdict.lo10 * 100) / 100,
      state: verdict.action,
      reason: verdict.reason,
    };
  }

  next.runs = [...(next.runs || []), { at: run.startedAt, equity: next.equity, actions: run.actions.length }].slice(-400);
  run.equity = next.equity;
  run.positions = next.positions.length;
  run.status = run.actions.length ? "acted" : "idle";
  run.reason = run.actions.length ? null : "ما كايناش إشارة جديدة اليوم";

  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(next, null, 1));
  await writeFile(SUMMARY_PATH, JSON.stringify({
    updatedAt: new Date().toISOString(),
    rule: "Donchian 20 / exit 10 / SMA200 / 2xATR stop · long only · daily · BTC ETH SOL",
    equity: next.equity,
    initial: next.initial,
    returnPct: Math.round(((next.equity - next.initial) / next.initial) * 10000) / 100,
    trades: next.trades.length,
    openPositions: next.positions.length,
    pendingSignals: next.pending.length,
    lastCandle: run.lastCandle,
    baseline: next.baseline || null,
    status: run.status,
    perSymbol,
    lastActions: run.actions,
    recentTrades: next.trades.slice(-5),
    exitLogTo: (next.log || [])[next.log.length - 1]?.t ? new Date(next.log[next.log.length - 1].t).toISOString() : null,
  }, null, 1));
} catch (e) {
  run.status = "failed";
  run.reason = String(e && e.message ? e.message : e).slice(0, 300);
} finally {
  run.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(run));
  if (run.status === "failed") process.exitCode = 1;
}
