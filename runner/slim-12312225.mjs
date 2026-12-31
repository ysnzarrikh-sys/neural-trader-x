// ===== runner/slim.mjs — what the scheduled run keeps, and in which direction =====
// The engine appends decisions (newest last) and caps them itself. When the runner
// writes the ledger it must keep the NEWEST, never the oldest: keeping the head of
// the array is what silently froze the decision log on 24 Dec while trades kept going.

export const KEEP = { decisions: 400, riskLog: 200, equityCurve: 400, exitLog: 800, shadowClosed: 300, shadowOpen: 120 };

export function slimState(state, keep = KEEP) {
  return {
    ...state,
    equityCurve: (state.equityCurve || []).slice(-keep.equityCurve),
    decisions: (state.decisions || []).slice(-keep.decisions),
    riskLog: (state.riskLog || []).slice(-keep.riskLog),
    exitLog: (state.exitLog || []).slice(-keep.exitLog),
    shadow: state.shadow
      ? {
        open: (state.shadow.open || []).slice(-keep.shadowOpen),
        closed: (state.shadow.closed || []).slice(-keep.shadowClosed),
        totals: state.shadow.totals || {},
      }
      : state.shadow,
  };
}

// If decisions stopped long before the last trade, say so in the log itself instead
// of leaving a silent hole that nobody can explain later.
export function annotateGap(state, { gapHours = 6, now = Date.now() } = {}) {
  const decisions = state.decisions || [];
  let lastDecisionT = 0;
  for (const d of decisions) if (Number(d.t) > lastDecisionT) lastDecisionT = Number(d.t);
  let lastTradeT = 0;
  for (const as of Object.values(state.agents || {})) {
    for (const t of as.trades || []) {
      const t2 = Number(t.exitTime || t.entryTime || 0);
      if (t2 > lastTradeT) lastTradeT = t2;
    }
  }
  if (!lastTradeT || !lastDecisionT) return null;
  if (lastTradeT - lastDecisionT < gapHours * 3600000) return null;
  const already = decisions.some((d) => d && d.kind === "log-gap");
  if (already) return null;
  const entry = {
    t: lastDecisionT + 1,
    kind: "log-gap",
    marker: true,
    accepted: null,
    agentId: null,
    sym: null,
    text: `فجوة فسجل القرارات: آخر قرار مسجل ${new Date(lastDecisionT).toISOString()}، ولكن كاين صفقات حتى ${new Date(lastTradeT).toISOString()}. السبب: النسخة القديمة كانت كتحفظ أقدم 300 قرار وكتضيع الجدد. تصلح النهار ${new Date(now).toISOString()} — القرارات من دابا كتتسجل كاملة.`,
    outcome: "gap",
    outcomeText: "قرارات هاد المدة ما تسجلوش — ما يمكنش نعاودهم بلا اختراع داتا.",
  };
  decisions.push(entry);
  return entry;
}
