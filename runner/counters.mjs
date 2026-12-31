// ===== runner/counters.mjs — what one run actually did =====
// The run record used to count `opened` from the wrong end of an oldest-first
// decisions array, so it reported positions that never opened. Every number here
// comes from the state diff against the cursor the previous run left behind:
// a position counts as opened when its entryTime is later than that cursor.

export function runCounters({ saved, state, cursor, intervalMs = 4 * 3600 * 1000 }) {
  const prevCursor = Number.isFinite(cursor)
    ? cursor
    : Math.max(0, ...Object.values(saved?.engine?.lastCandle || {}).map(Number).filter(Number.isFinite));
  // A candle cursor is the candle's OPEN time; decisions, entries and exits are stamped
  // with its CLOSE. The boundary is therefore the close of the last processed candle,
  // otherwise the previous run's own decisions keep counting as new business forever.
  const boundary = prevCursor + intervalMs;

  const positions = [];
  const trades = [];
  for (const as of Object.values(state?.agents || {})) {
    for (const p of as.positions || []) positions.push(p);
    for (const t of as.trades || []) trades.push(t);
  }

  const opened = positions.filter((p) => Number(p.entryTime) > boundary).length;
  const closed = trades.filter((t) => Number(t.exitTime) > boundary).length;
  const decisions = (state?.decisions || []).filter((d) => Number(d.t) > boundary);
  const exitLines = (state?.exitLog || []).filter((l) => Number(l.t) > boundary);

  return {
    prevCursor,
    boundary,
    opened,
    closed,
    accepted: decisions.filter((d) => d.accepted === true).length,
    rejected: decisions.filter((d) => d.outcome === "rejected").length,
    decisions: decisions.length,
    exitLines: exitLines.length,
    exitDecisions: exitLines.filter((l) => l.decision === "exit").length,
    holdLines: exitLines.filter((l) => l.decision === "hold").length,
    openPositions: positions.length,
  };
}
