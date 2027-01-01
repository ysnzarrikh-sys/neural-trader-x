// ===== runner/run.mjs — the engine, outside the browser =====
// Runs the same code the page runs (same agents, same fixed rule, same risk engine,
// same traceability), but on a schedule, headless, and writes the result into the repo.
// The page only reads what this writes. Nothing here needs a phone to be on.

import { readFile, writeFile, appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { Engine } from "../src/engine.js";
import { INTERVAL } from "../src/market.js";
import { slimState, annotateGap } from "./slim-12312225.mjs";
import { runCounters } from "./counters.mjs";

const STATE_PATH = process.env.NTX_STATE || "data/state.json";
const RUNS_PATH = process.env.NTX_RUNS || "data/runs.jsonl";
const SUMMARY_PATH = process.env.NTX_SUMMARY || "data/summary.json";
const ARCHIVE_PATH = process.env.NTX_ARCHIVE || "data/archive.json";

const run = {
  startedAt: new Date().toISOString(),
  finishedAt: null,
  status: "failed",
  reason: null,
  interval: INTERVAL,
  source: null,
  candle: null,
  candlesProcessed: 0,
  accepted: 0,
  opened: 0,
  rejected: 0,
  orders: 0,
  trades: 0,
  equity: null,
  backfill: [],
};

let engine = null;
try {
  const raw = await readFile(STATE_PATH, "utf8").catch(() => null);
  const saved = raw ? JSON.parse(raw) : null;
  // One-time backfill (2027-01-01): positions opened before the entry-fee convention stored
  // entryNetPct = 0, which reads as "measured, and it cost nothing". The value is computed
  // from the position itself, never estimated: -(entryFee / notional * 100). Display only:
  // pnl, realized and equity come from prices and fees, never from this field.
  const backfill = [];
  for (const a of Object.values(saved?.agents || {})) {
    for (const p of (a.positions || [])) {
      if (p.entryNetPct === 0 && p.entryFee > 0 && p.notional > 0) {
        p.entryNetPct = -((p.entryFee / p.notional) * 100);
        backfill.push({ agentId: p.agentId, sym: p.sym, before: 0, after: +p.entryNetPct.toFixed(6), formula: "-(entryFee/notional*100)" });
      }
    }
  }
  const store = {
    kind: "file",
    load: () => saved,
    save: () => ({ bytes: 0, kind: "file" }),
    clear: () => true,
  };
  engine = new Engine({ storage: store });
  const before = {
    decisions: saved?.decisions?.length || 0,
    trades: Object.values(saved?.agents || {}).reduce((a, x) => a + ((x.trades || []).length), 0),
    cursor: Math.max(0, ...Object.values(saved?.engine?.lastCandle || {}).map(Number).filter(Number.isFinite)),
  };
  const view = await engine.boot();
  if (!engine.primary) throw new Error("ما كاين حتى مصدر داتا كيجاوب");
  run.backfill = backfill;
  run.source = engine.primary;
  const st = engine.state;
  // the archived ledger lives in the repo, not only in a browser profile
  // the archived ledger lives in the repo; data/archive.json is the working copy,
  // logs/paper-15m-archive.json is the original committed record
  const readJson = async (p) => JSON.parse((await readFile(p, "utf8").catch(() => "null")) || "null");
  const archiveFile = (await readJson(ARCHIVE_PATH)) || (await readJson("logs/paper-15m-archive.json"));
  const fileTrades = archiveFile?.totals?.trades || 0;
  const stateTrades = st.archive?.last?.totals?.trades || 0;
  // the file wins only when it holds a real ledger the state has lost (or never had)
  if (archiveFile && fileTrades > stateTrades) st.archive = { ...(st.archive || {}), last: archiveFile };
  const gapNote = annotateGap(st);
  const decisions = st.decisions || [];
  run.candle = st.engine?.lastCandle ? new Date(Math.max(...Object.values(st.engine.lastCandle))).toISOString() : null;
  run.candlesProcessed = st.engine?.processed || 0;
  // everything below is a state diff against the cursor the previous run left,
  // never a slice of an oldest-first array
  // the cursor is captured before boot: migrate() shares the lastCandle object with
  // the loaded save, so reading it afterwards would already show the new candle
  const counts = runCounters({ saved, state: st, cursor: before.cursor });
  run.accepted = counts.accepted;
  run.opened = counts.opened;
  run.rejected = counts.rejected;
  run.closed = counts.closed;
  run.exitLines = counts.exitLines;
  run.orders = (st.orders || []).filter((o) => o.status === "open").length;
  run.trades = Object.values(st.agents || {}).reduce((a, x) => a + ((x.trades || []).length), 0);
  run.openPositions = counts.openPositions;
  run.equity = view?.totals?.equity ?? null;
  run.status = run.opened > 0 || run.closed > 0 || run.accepted > 0 ? "traded" : "idle";
  run.reason = run.status === "idle"
    ? (counts.decisions ? "شمعة معالجة بلا قرار مقبول (غير ملاحظات)" : "ما كاينش شمعة 4H جديدة مسدودة من آخر تشغيل")
    : null;

  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(slimState(st)));
  if ((st.archive?.last?.totals?.trades || 0) > 0) await writeFile(ARCHIVE_PATH, JSON.stringify(st.archive.last, null, 1));
  await writeFile(SUMMARY_PATH, JSON.stringify({
    updatedAt: new Date().toISOString(),
    interval: INTERVAL,
    source: run.source,
    candle: run.candle,
    equity: run.equity,
    trades: run.trades,
    accepted: run.accepted,
    opened: run.opened,
    rejected: run.rejected,
    openOrders: run.orders,
    archiveTrades: st.archive?.last?.totals?.trades ?? 0,
    decisionLogFrom: (st.decisions || [])[0]?.t ? new Date((st.decisions || [])[0].t).toISOString() : null,
    decisionLogTo: (st.decisions || [])[st.decisions.length - 1]?.t ? new Date(st.decisions[st.decisions.length - 1].t).toISOString() : null,
    logGap: gapNote ? gapNote.text.slice(0, 200) : null,
    status: run.status,
    lastError: engine.lastError || null,
    closed: run.closed,
    exitLogTo: (st.exitLog || [])[st.exitLog.length - 1]?.t ? new Date(st.exitLog[st.exitLog.length - 1].t).toISOString() : null,
    openPositions: (st.agents ? Object.values(st.agents).flatMap((a) => (a.positions || []).map((p) => ({
      agentId: p.agentId, sym: p.sym, side: p.side, mark: p.mark ?? null,
      entryNetPct: p.entryNetPct ?? null, curNetPct: p.curNetPct ?? null,
      distStopPct: p.distStopPct ?? null, distTargetPct: p.distTargetPct ?? null,
      hoursHeld: p.hoursHeld ?? null,
    }))) : []),
    shadow: st.shadow?.totals || null,
  }, null, 1));
} catch (e) {
  run.status = "failed";
  run.reason = String(e && e.message ? e.message : e).slice(0, 300);
  if (engine) {
    try {
      await mkdir(dirname(STATE_PATH), { recursive: true });
      await writeFile(STATE_PATH, JSON.stringify(engine.state, null, 0));
    } catch (e2) { /* the run record still carries the failure */ }
  }
} finally {
  run.finishedAt = new Date().toISOString();
  await mkdir(dirname(RUNS_PATH), { recursive: true });
  await appendFile(RUNS_PATH, JSON.stringify(run) + "\n");
  console.log(JSON.stringify(run));
  if (run.status === "failed") process.exitCode = 1;
}
