# NEURAL TRADER X — المصدر الكامل

هاد الملف مولّد أوتوماتيكيا من نفس الملفات اللي كيتبنى منها `dist/index.html`.
ما تعدلوش باليد: عاود شغل `node tools/source.mjs`.

البناء: `node build.mjs` (esbuild → ملف واحد) · الاختبارات: `node --test tests/*.test.mjs` · تشخيص على داتا حقيقية: `node tools/diagnose.mjs`


## `src/agents.js` (480 سطر)

~~~js
// ===== agents.js — the ten independent strategies =====
// Every agent is a pure function of the data it is given: same candles in, same signal out.
// No agent can touch money, risk limits or another agent's portfolio. It can only propose.

import { clamp, safeDiv } from "./util.js";

const MIN_HISTORY = 60;

function atrOf(ctx) {
  const v = ctx.s.atr[ctx.i];
  return v != null && v > 0 ? v : null;
}

function bookImbalance(depth, levels = 10) {
  if (!depth?.bids?.length || !depth?.asks?.length) return null;
  const bidVol = depth.bids.slice(0, levels).reduce((a, r) => a + r[0] * r[1], 0);
  const askVol = depth.asks.slice(0, levels).reduce((a, r) => a + r[0] * r[1], 0);
  if (!bidVol || !askVol) return null;
  return { ratio: bidVol / askVol, bidVol, askVol };
}

// ---- L1 TREND MASTER -------------------------------------------------------
// القاعدة الثابتة اللي خرجت من المختبر (walk-forward على 8 جولات): 4H، EMA 13/34
// فوق EMA200، دخول مع الاتجاه، وقف 3×ATR، هدف 3R. ما كاين حتى تحسين أوتوماتيكي.
const trendMaster = {
  id: "trend_master",
  code: "L1",
  name: "TREND MASTER",
  nameAr: "سيد الاتجاه",
  strategyAr: "EMA 13/34 فوق EMA200 + ميل المتوسط — دخول مع الاتجاه، وقف 3×ATR، هدف 3R",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 205) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const e13 = s.ema13[i], e34 = s.ema34[i], e200 = s.ema200[i], slope = s.ema34Slope[i];
    if ([e13, e34, e200, slope].some((v) => v == null) || !atr) return null;
    const sep = Math.abs(e13 - e34) / atr;
    const up = e13 > e34 && c.c > e200 && slope > 0;
    const down = e13 < e34 && c.c < e200 && slope < 0;
    if (!up && !down) return null;
    if (sep < 0.15) return null; // averages still tangled: no real trend
    const strength = clamp(0.45 + Math.min(0.35, sep * 0.25) + Math.min(0.2, Math.abs(slope) / c.c * 100 * 40), 0, 1);
    const stopDist = 3 * atr;
    if (up) {
      return {
        side: "long", strength, entry: c.c, stop: c.c - stopDist, target: c.c + 3 * stopDist,
        reason: `EMA13 فوق EMA34 والسعر فوق EMA200، ميل EMA34 موجب. المسافة بين 13 و34 = ${sep.toFixed(2)}×ATR. وقف 3×ATR وهدف 3R.`,
        tags: ["trend", "ema"], meta: { sep, slope },
      };
    }
    return {
      side: "short", strength, entry: c.c, stop: c.c + stopDist, target: c.c - 3 * stopDist,
      reason: `EMA13 تحت EMA34 والسعر تحت EMA200، ميل EMA34 سالب. المسافة = ${sep.toFixed(2)}×ATR. وقف 3×ATR وهدف 3R.`,
      tags: ["trend", "ema"], meta: { sep, slope },
    };
  },
};

// ---- L2 SCALPING AI --------------------------------------------------------
const scalpingAi = {
  id: "scalping_ai",
  code: "L2",
  name: "SCALPING AI",
  nameAr: "الوكيل السريع",
  strategyAr: "حركة قصيرة المدى + RSI(7)، وكيرفض الإشارة إلا كانت الحركة كتغطي الرسوم والانزلاق",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 30) return null;
    const c = candles[i], prev = candles[i - 1];
    const atr = atrOf(ctx);
    const rsi7 = s.rsi7[i], atrPct = s.atrPct[i];
    if (!atr || rsi7 == null || atrPct == null) return null;
    if (atrPct < 0.06 || atrPct > 3.5) return null; // dead market or chaos
    const takerFeePct = 0.1; // OKX spot taker, both sides
    const slipPct = 0.04;
    const roundTripCost = (takerFeePct + slipPct) * 2;
    const expectedMovePct = ((1.2 * atr) / c.c) * 100;
    if (expectedMovePct < roundTripCost * 1.35) return null;
    const long = (c.c > prev.h || c.c > prev.c + 0.3 * atr) && rsi7 > 50 && rsi7 < 80;
    const short = (c.c < prev.l || c.c < prev.c - 0.3 * atr) && rsi7 < 50 && rsi7 > 20;
    if (!long && !short) return null;
    const strength = clamp(0.35 + Math.min(0.35, (expectedMovePct - roundTripCost) / 1.5) + Math.abs(rsi7 - 50) / 200, 0, 1);
    if (long) {
      return {
        side: "long", strength, entry: c.c, stop: c.c - 0.8 * atr, target: c.c + 1.2 * atr,
        reason: `إغلاق فوق قمة الشمعة السابقة مع RSI7=${rsi7.toFixed(0)}. الحركة المتوقعة ${expectedMovePct.toFixed(2)}% مقابل تكلفة ${roundTripCost.toFixed(2)}%.`,
        tags: ["scalp"], meta: { rsi7, atrPct, cost: roundTripCost },
      };
    }
    return {
      side: "short", strength, entry: c.c, stop: c.c + 0.8 * atr, target: c.c - 1.2 * atr,
      reason: `إغلاق تحت أدنى الشمعة السابقة مع RSI7=${rsi7.toFixed(0)}. الحركة المتوقعة ${expectedMovePct.toFixed(2)}% مقابل تكلفة ${roundTripCost.toFixed(2)}%.`,
      tags: ["scalp"], meta: { rsi7, atrPct, cost: roundTripCost },
    };
  },
};

// ---- L3 MOMENTUM HUNTER ----------------------------------------------------
const momentumHunter = {
  id: "momentum_hunter",
  code: "L3",
  name: "MOMENTUM HUNTER",
  nameAr: "صياد الزخم",
  strategyAr: "انفجار حجم + RSI + MACD + اختراق 20 شمعة، وكيمنع الدخول المتأخر بعد ارتفاع حاد",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 96) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const volZ = s.volZ[i], rsi14 = s.rsi14[i], hist = s.macdHist[i], histPrev = s.macdHist[i - 1];
    const upper = s.don20.upper[i - 1], lower = s.don20.lower[i - 1];
    if (!atr || volZ == null || rsi14 == null || hist == null || histPrev == null || upper == null) return null;
    const chg24 = (c.c / candles[i - 96].c - 1) * 100;
    if (chg24 > 8 || chg24 < -8) return null; // late entry guard, both directions
    const long = volZ > 1.5 && rsi14 > 55 && rsi14 < 74 && c.c > upper && hist > histPrev;
    const short = volZ > 1.5 && rsi14 < 45 && rsi14 > 26 && c.c < lower && hist < histPrev;
    if (!long && !short) return null;
    const strength = clamp(0.4 + Math.min(0.35, volZ / 6) + Math.min(0.25, Math.abs(chg24) / 12), 0, 1);
    if (long) {
      return {
        side: "long", strength, entry: c.c, stop: c.c - 1.2 * atr, target: c.c + 2.5 * atr,
        reason: `حجم غير عادي (z=${volZ.toFixed(1)}) + اختراق قمة 20 شمعة + RSI=${rsi14.toFixed(0)} + MACD كيتحسن. تغير 24 ساعة ${chg24.toFixed(1)}% (ماشي متأخر).`,
        tags: ["momentum"], meta: { volZ, rsi14, chg24 },
      };
    }
    return {
      side: "short", strength, entry: c.c, stop: c.c + 1.2 * atr, target: c.c - 2.5 * atr,
      reason: `حجم غير عادي (z=${volZ.toFixed(1)}) + كسر أدنى 20 شمعة + RSI=${rsi14.toFixed(0)} + MACD كيضعف. تغير 24 ساعة ${chg24.toFixed(1)}%.`,
      tags: ["momentum"], meta: { volZ, rsi14, chg24 },
    };
  },
};

// ---- L4 VOLUME INTELLIGENCE ------------------------------------------------
const volumeIntel = {
  id: "volume_intel",
  code: "L4",
  unproven: true,
  name: "VOLUME INTELLIGENCE",
  nameAr: "ذكاء السيولة",
  strategyAr: "حجم التداول + OBV + عمق دفتر الأوامر — وكيستبعد العملات ضعيفة السيولة",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles, ticker, depth } = ctx;
    if (i < 40) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const volZ = s.volZ[i], obv = s.obv[i], obvSma = s.obvSma[i], volSma = s.volSma20[i];
    if (!atr || volZ == null || obv == null || obvSma == null || volSma == null) return null;
    const volQuote = (ticker?.volQuote24 ?? volSma * c.c * 96);
    if (volQuote < 5_000_000) return null; // thin book: not tradable for this platform
    const imb = bookImbalance(depth);
    const obvUp = obv > obvSma;
    const long = volZ > (imb ? 1.8 : 2.4) && obvUp && (!imb || imb.ratio > 1.25);
    const short = volZ > (imb ? 1.8 : 2.4) && !obvUp && (!imb || imb.ratio < 0.8);
    if (!long && !short) return null;
    const strength = clamp(0.4 + Math.min(0.4, volZ / 7) + (imb ? Math.min(0.2, Math.abs(Math.log(imb.ratio))) : 0), 0, 1);
    const liq = `سيولة 24 ساعة ≈ ${(volQuote / 1e6).toFixed(1)} مليون$`;
    const bookTxt = imb ? `، اختلال الدفتر ${imb.ratio.toFixed(2)} (عرض/طلب)` : "، بلا دفتر أوامر فإعادة التشغيل";
    if (long) {
      return {
        side: "long", strength, entry: c.c, stop: c.c - 1.5 * atr, target: c.c + 2.2 * atr,
        reason: `حجم غير عادي (z=${volZ.toFixed(1)}) و OBV فوق متوسطه${bookTxt}، ${liq}.`,
        tags: ["volume", "liquidity"], meta: { volZ, volQuote, imb: imb?.ratio ?? null },
      };
    }
    return {
      side: "short", strength, entry: c.c, stop: c.c + 1.5 * atr, target: c.c - 2.2 * atr,
      reason: `حجم غير عادي (z=${volZ.toFixed(1)}) و OBV تحت متوسطه${bookTxt}، ${liq}.`,
      tags: ["volume", "liquidity"], meta: { volZ, volQuote, imb: imb?.ratio ?? null },
    };
  },
};

// ---- L5 BREAKOUT AI --------------------------------------------------------
const breakoutAi = {
  id: "breakout_ai",
  code: "L5",
  name: "BREAKOUT AI",
  nameAr: "كاشف الاختراقات",
  strategyAr: "دعم/مقاومة 20 و55 شمعة + تأكيد بالحجم، وكيرفض الاختراق إلا كان R:R ضعيف",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 60) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const upper = s.don20.upper[i - 1], lower = s.don20.lower[i - 1], volSma = s.volSma20[i];
    if (!atr || upper == null || lower == null || !volSma) return null;
    const volOk = c.v > volSma * 1.2;
    if (!volOk) return null;
    const upBreak = c.c > upper + 0.15 * atr;
    const downBreak = c.c < lower - 0.15 * atr;
    if (!upBreak && !downBreak) return null;
    if (upBreak) {
      const stop = Math.min(c.l, upper - 0.4 * atr);
      const target = c.c + 2 * (c.c - stop);
      const realRR = safeDiv(target - c.c, c.c - stop);
      if (realRR < 1.8) return null;
      return {
        side: "long", strength: clamp(0.45 + Math.min(0.35, (c.v / volSma - 1) / 2) + Math.min(0.2, realRR / 10), 0, 1),
        entry: c.c, stop, target,
        reason: `اختراق مقاومة 20 شمعة (${upper.toFixed(2)}) بتأكيد حجم ${(c.v / volSma).toFixed(1)}× المعدل. R:R = ${realRR.toFixed(2)}.`,
        tags: ["breakout"], meta: { level: upper, realRR },
      };
    }
    const stop = Math.max(c.h, lower + 0.4 * atr);
    const target = c.c - 2 * (stop - c.c);
    const realRR = safeDiv(c.c - target, stop - c.c);
    if (realRR < 1.8) return null;
    return {
      side: "short", strength: clamp(0.45 + Math.min(0.35, (c.v / volSma - 1) / 2) + Math.min(0.2, realRR / 10), 0, 1),
      entry: c.c, stop, target,
      reason: `كسر دعم 20 شمعة (${lower.toFixed(2)}) بتأكيد حجم ${(c.v / volSma).toFixed(1)}× المعدل. R:R = ${realRR.toFixed(2)}.`,
      tags: ["breakout"], meta: { level: lower, realRR },
    };
  },
};

// ---- R1 MEAN REVERSION -----------------------------------------------------
const meanReversion = {
  id: "mean_reversion",
  code: "R1",
  name: "MEAN REVERSION",
  nameAr: "العودة للمتوسط",
  strategyAr: "Bollinger + RSI — كيدخل عكس التطرف، وكيتجنب الدخول إلا كان النطاق كيتوسع (ترند)",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 40) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const pB = s.bb.percentB[i], rsi14 = s.rsi14[i], bw = s.bb.bandwidth[i], bwPrev = s.bb.bandwidth[i - 5], mid = s.bb.mid[i];
    if (!atr || pB == null || rsi14 == null || bw == null || bwPrev == null || mid == null) return null;
    if (bw > bwPrev * 1.25) return null; // volatility expanding: this is a trend, not a stretch
    const long = pB < 0.05 && rsi14 < 32;
    const short = pB > 0.95 && rsi14 > 68;
    if (!long && !short) return null;
    if (long) {
      const stop = c.c - 1.5 * atr;
      const rr = safeDiv(mid - c.c, c.c - stop);
      if (rr < 1.1) return null;
      return {
        side: "long", strength: clamp(0.4 + (0.05 - pB) * 6 + (32 - rsi14) / 60, 0, 1),
        entry: c.c, stop, target: mid,
        reason: `السعر تحت النطاق السفلي (Bollinger %B=${pB.toFixed(2)}) و RSI=${rsi14.toFixed(0)} تشبع بيعي، والنطاق ماشي كيتوسع. الهدف المتوسط ${mid.toFixed(2)} (R:R ${rr.toFixed(2)}).`,
        tags: ["reversion"], meta: { pB, rsi14, rr },
      };
    }
    const stop = c.c + 1.5 * atr;
    const rr = safeDiv(c.c - mid, stop - c.c);
    if (rr < 1.1) return null;
    return {
      side: "short", strength: clamp(0.4 + (pB - 0.95) * 6 + (rsi14 - 68) / 60, 0, 1),
      entry: c.c, stop, target: mid,
      reason: `السعر فوق النطاق العلوي (%B=${pB.toFixed(2)}) و RSI=${rsi14.toFixed(0)} تشبع شرائي، والنطاق ماشي كيتوسع. الهدف المتوسط ${mid.toFixed(2)} (R:R ${rr.toFixed(2)}).`,
      tags: ["reversion"], meta: { pB, rsi14, rr },
    };
  },
};

// ---- R2 MARKET SENTIMENT AI ------------------------------------------------
const sentimentAi = {
  id: "sentiment_ai",
  code: "R2",
  unproven: true,
  name: "MARKET SENTIMENT AI",
  nameAr: "معنويات السوق",
  strategyAr: "Fear & Greed + معدل التمويل + نسبة الشراء/البيع — كيخدم غير فالتطرف وفالعملات الكبار",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles, sym, market } = ctx;
    if (!["BTC/USDT", "ETH/USDT"].includes(sym)) return null;
    if (i < 30) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    if (!atr) return null;
    const base = sym.split("/")[0];
    const fngValue = market?.fngValue;   // resolved for THIS candle's timestamp
    const funding = market?.funding?.[base];
    const ls = market?.longShort?.[base];
    if (fngValue == null && funding == null) return null;
    let score = 0;
    const parts = [];
    if (fngValue != null && isFinite(fngValue)) {
      const f = clamp((50 - fngValue) / 40, -1, 1);
      score += f * 0.55;
      parts.push(`F&G=${fngValue}`);
    }
    if (funding != null && isFinite(funding)) {
      const f = clamp(-funding / 0.0004, -1, 1);
      score += f * 0.3;
      parts.push(`تمويل=${(funding * 100).toFixed(4)}%`);
    }
    if (ls != null && isFinite(ls)) {
      const f = clamp((1.05 - ls) * 2, -1, 1);
      score += f * 0.15;
      parts.push(`شراء/بيع=${ls.toFixed(2)}`);
    }
    if (Math.abs(score) < 0.42) return null;
    const ema50 = s.ema50[i];
    if (ema50 == null) return null;
    if (score > 0 && c.c < ema50 * 0.985 && fngValue != null && fngValue < 12) return null; // falling knife
    const strength = clamp(Math.abs(score), 0, 1);
    const txt = `درجة المعنويات ${score.toFixed(2)} من ${parts.join("، ")}`;
    if (score > 0) {
      return {
        side: "long", strength, entry: c.c, stop: c.c - 2 * atr, target: c.c + 3 * atr,
        reason: `${txt}. تطرف بيعي فالسوق → ميل شراء حذر (مصادر عمومية فقط).`,
        tags: ["sentiment"], meta: { score, parts },
      };
    }
    return {
      side: "short", strength, entry: c.c, stop: c.c + 2 * atr, target: c.c - 3 * atr,
      reason: `${txt}. تطرف شرائي فالسوق → ميل بيع حذر (مصادر عمومية فقط).`,
      tags: ["sentiment"], meta: { score, parts },
    };
  },
};

// ---- R3 ARBITRAGE SCANNER --------------------------------------------------
const arbitrageScanner = {
  id: "arbitrage",
  code: "R3",
  unproven: true,
  name: "ARBITRAGE SCANNER",
  nameAr: "ماسح الفروق",
  strategyAr: "كيقارن نفس الأصل بين المنصات، وكيحسب الرسوم والتحويل — وكيرفض إلا ما بقاش ربح صافي",
  timeframe: "live",
  needsLive: true,
  analyze(ctx) {
    const { sym, market, live } = ctx;
    if (!live) return null;
    const venues = market?.cross?.[sym];
    if (!venues) return null;
    const rows = Object.entries(venues).filter(([, q]) => q && q.bid > 0 && q.ask > 0);
    if (rows.length < 2) return null;
    let bestBid = null, bestAsk = null;
    for (const [venue, q] of rows) {
      if (!bestBid || q.bid > bestBid.price) bestBid = { venue, price: q.bid };
      if (!bestAsk || q.ask < bestAsk.price) bestAsk = { venue, price: q.ask };
    }
    if (bestBid.venue === bestAsk.venue) return null;
    const grossPct = ((bestBid.price - bestAsk.price) / bestAsk.price) * 100;
    const feePct = 0.1 * 2;      // taker on both legs
    const transferPct = 0.05;    // coin withdrawal/network cost, an estimate
    const netPct = grossPct - feePct - transferPct;
    if (netPct <= 0.08) return null;
    return {
      side: "spread", kind: "spread", strength: clamp(netPct / 0.5, 0.2, 1),
      entry: bestAsk.price, stop: 0, target: 0,
      reason: `فرق ${grossPct.toFixed(3)}% بين ${bestAsk.venue.toUpperCase()} (شراء) و${bestBid.venue.toUpperCase()} (بيع)، صافي ${netPct.toFixed(3)}% بعد رسوم 0.2% وتحويل 0.05%. ورقي فقط: بلا تحويل فعلي بين المنصات.`,
      tags: ["arbitrage"],
      meta: { grossPct, netPct, buyVenue: bestAsk.venue, sellVenue: bestBid.venue, entrySpread: netPct },
    };
  },
};

// ---- R4 SMART MONEY ANALYST ------------------------------------------------
const smartMoney = {
  id: "smart_money",
  code: "R4",
  unproven: true,
  name: "SMART MONEY ANALYST",
  nameAr: "تحليل دفتر الأوامر",
  strategyAr: "اختلال دفتر الأوامر (عرض/طلب) — بلا أي ادعاء بمعرفة تحركات المؤسسات",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles, depth } = ctx;
    if (i < 30) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    if (!atr) return null;
    const imb = bookImbalance(depth, 15);
    let ratio = null, source = "";
    if (imb) {
      ratio = imb.ratio;
      source = `دفتر الأوامر: عرض ${(imb.bidVol / 1000).toFixed(0)}k$ مقابل طلب ${(imb.askVol / 1000).toFixed(0)}k$`;
    } else {
      // replay mode: candle-level buying/selling pressure proxy, clearly labelled
      const span = c.h - c.l;
      if (span <= 0) return null;
      const closePos = (c.c - c.l) / span;
      ratio = 0.6 + closePos * 0.9;
      source = `ضغط الشمعة (إغلاق عند ${(closePos * 100).toFixed(0)}% من مداها) — بلا دفتر أوامر`;
    }
    if (ratio > 1.35 && ratio < 6) {
      return {
        side: "long", strength: clamp(0.4 + Math.min(0.5, (ratio - 1.35) / 1.5), 0, 1),
        entry: c.c, stop: c.c - 1.5 * atr, target: c.c + 2 * atr,
        reason: `${source}. ميل شراء على مستوى السيولة الظاهرة فقط، بلا ادعاء بمعرفة تحركات المؤسسات.`,
        tags: ["orderflow"], meta: { ratio },
      };
    }
    if (ratio < 0.72) {
      return {
        side: "short", strength: clamp(0.4 + Math.min(0.5, (0.72 - ratio) / 0.4), 0, 1),
        entry: c.c, stop: c.c + 1.5 * atr, target: c.c - 2 * atr,
        reason: `${source}. ميل بيع على مستوى السيولة الظاهرة فقط، بلا ادعاء بمعرفة تحركات المؤسسات.`,
        tags: ["orderflow"], meta: { ratio },
      };
    }
    return null;
  },
};

// ---- R5 EXPERIMENTAL AI ----------------------------------------------------
const experimentalAi = {
  id: "experimental",
  code: "R5",
  name: "EXPERIMENTAL AI",
  nameAr: "المختبر",
  strategyAr: "استراتيجية جديدة (EMA13/34 + فلتر ATR) — ما كتداولش حتى تجتاز اختبار خارج العينة",
  timeframe: "4H",
  analyze(ctx) {
    const { i, s, candles, sym, market } = ctx;
    if (i < 60) return null;
    const gate = market?.expGate?.[sym];
    if (!gate || !gate.pass) return null; // the lab is still testing on this symbol
    const c = candles[i];
    const atr = atrOf(ctx);
    const fast = s.ema13[i], slow = s.ema34[i];
    if (!atr || fast == null || slow == null) return null;
    const fastPrev = s.ema13[i - 1], slowPrev = s.ema34[i - 1];
    if (fastPrev == null || slowPrev == null) return null;
    const crossUp = fastPrev <= slowPrev && fast > slow;
    const crossDown = fastPrev >= slowPrev && fast < slow;
    if (!crossUp && !crossDown) return null;
    const base = {
      strength: clamp(0.3 + gate.pf / 5, 0.3, 0.85),
      meta: { gatePF: gate.pf, gateTrades: gate.trades },
    };
    if (crossUp) {
      return { ...base, side: "long", entry: c.c, stop: c.c - 1.5 * atr, target: c.c + 3 * atr,
        reason: `تقاطع صاعد EMA13/EMA34. هاد النسخة تجازت الاختبار خارج العينة: PF=${gate.pf.toFixed(2)} على ${gate.trades} صفقة.`,
        tags: ["experimental"] };
    }
    return { ...base, side: "short", entry: c.c, stop: c.c + 1.5 * atr, target: c.c - 3 * atr,
      reason: `تقاطع هابط EMA13/EMA34. هاد النسخة تجازت الاختبار خارج العينة: PF=${gate.pf.toFixed(2)} على ${gate.trades} صفقة.`,
      tags: ["experimental"] };
  },
};

export const AGENTS = [
  trendMaster, scalpingAi, momentumHunter, volumeIntel, breakoutAi,
  meanReversion, sentimentAi, arbitrageScanner, smartMoney, experimentalAi,
];

export const AGENT_BY_ID = Object.fromEntries(AGENTS.map((a) => [a.id, a]));

// Which market regime a strategy is expected to do well in — used by the orchestrator.
export const REGIME_FIT = {
  trend_master: { trend: 1.0, range: 0.3, chop: 0.2 },
  scalping_ai: { trend: 0.6, range: 0.8, chop: 0.4 },
  momentum_hunter: { trend: 0.9, range: 0.3, chop: 0.2 },
  volume_intel: { trend: 0.7, range: 0.5, chop: 0.4 },
  breakout_ai: { trend: 0.9, range: 0.4, chop: 0.2 },
  mean_reversion: { trend: 0.2, range: 1.0, chop: 0.6 },
  sentiment_ai: { trend: 0.5, range: 0.5, chop: 0.5 },
  arbitrage: { trend: 0.6, range: 0.6, chop: 0.6 },
  smart_money: { trend: 0.5, range: 0.6, chop: 0.4 },
  experimental: { trend: 0.7, range: 0.5, chop: 0.3 },
};

// Market regime from the BTC series: trend vs range vs chop.
export function detectRegime(btcSeries, i) {
  if (!btcSeries || i < 60) return "chop";
  const { ema21, ema50, atr, bb, closes } = btcSeries;
  if (ema21[i] == null || ema50[i] == null || atr[i] == null || bb.bandwidth[i] == null) return "chop";
  const sep = Math.abs(ema21[i] - ema50[i]) / atr[i];
  const bw = bb.bandwidth[i];
  if (sep > 0.6 && bw > 0.6) return "trend";
  if (sep < 0.25 && bw < 0.9) return "range";
  return "chop";
}
~~~


## `src/allocation.js` (62 سطر)

~~~js
// ===== allocation.js — adaptive capital allocation =====
// Every reallocation needs a minimum trade count, penalises drawdown, caps any single
// agent, and keeps a cash reserve. Each move is logged with the numbers that caused it.

import { clamp, round } from "./util.js";

export const MIN_TRADES_FOR_ALLOCATION = 15;
export const MIN_PER_AGENT = 5;
export const MAX_SHARE = 0.3;      // no agent may hold more than 30% of total capital
export const RESERVE_SHARE = 0;    // no phantom reserve: the allocation sums to the real capital

export function computeAllocation({ snapshots, current, totalCapital, now }) {
  const ids = Object.keys(snapshots);
  const equal = totalCapital / ids.length;
  const alloc = {};
  for (const id of ids) alloc[id] = current?.[id] ?? equal;

  // keep the pool honest: allocations must sum to totalCapital * (1 - reserve)
  const pool = totalCapital * (1 - RESERVE_SHARE);
  const sumNow = ids.reduce((a, id) => a + alloc[id], 0);
  if (sumNow > 0) for (const id of ids) alloc[id] = (alloc[id] / sumNow) * pool;

  const eligible = ids
    .map((id) => ({ id, snap: snapshots[id] }))
    .filter((x) => x.snap.trades >= MIN_TRADES_FOR_ALLOCATION);

  const changes = [];
  if (eligible.length < 2) {
    return { allocation: alloc, changes, note: `ما كاينش توزيع جديد: ${eligible.length} وكيل عندو ${MIN_TRADES_FOR_ALLOCATION}+ صفقة.` };
  }
  eligible.sort((a, b) => b.snap.score - a.snap.score);
  const best = eligible[0];
  const worst = eligible[eligible.length - 1];
  const gap = best.snap.score - worst.snap.score;
  if (gap < 0.4) {
    return { allocation: alloc, changes, note: `الفرق بين الأفضل والأضعف ${gap.toFixed(2)} صغير → ما تبدل والو.` };
  }
  const movable = Math.min(alloc[worst.id] * 0.2, pool * 0.03);
  // the cap is a ceiling on growth, never a forced cut of an allocation that is already larger
  const ceiling = Math.max(totalCapital * MAX_SHARE, alloc[best.id] * 1.5);
  const target = clamp(alloc[best.id] + movable, MIN_PER_AGENT, ceiling);
  const actualMove = Math.min(movable, target - alloc[best.id]);
  if (actualMove <= 0.01) {
    return { allocation: alloc, changes, note: "الأفضل وصل للسقف المسموح (30%) → ما كاين تحويل." };
  }
  alloc[worst.id] = Math.max(MIN_PER_AGENT, alloc[worst.id] - actualMove);
  alloc[best.id] += actualMove;
  changes.push({
    t: now,
    from: worst.id,
    to: best.id,
    amount: round(actualMove, 2),
    reason: `${best.id} عندو درجة معدلة بالمخاطر ${best.snap.score.toFixed(2)} (PF ${best.snap.pf.toFixed(2)}، تراجع ${best.snap.maxDD.toFixed(1)}%) مقابل ${worst.id} بدرجة ${worst.snap.score.toFixed(2)} (PF ${worst.snap.pf.toFixed(2)}، تراجع ${worst.snap.maxDD.toFixed(1)}%). تحويل ${round(actualMove, 2)}$.`,
  });
  return { allocation: alloc, changes, note: `تحويل ${round(actualMove, 2)}$ من ${worst.id} لـ${best.id}.` };
}

export function allocateEvenly(agentIds, totalCapital) {
  const each = totalCapital / agentIds.length;
  return Object.fromEntries(agentIds.map((id) => [id, each]));
}
~~~


## `src/app.js` (172 سطر)

~~~js
// ===== app.js — boot, timers, visibility =====

import { Engine } from "./engine.js";
import { createLocalStorageStore, saveMirror } from "./store.js";
import { attachEngine, render, initEvents } from "./render.js";

const LIVE_TICK_MS = 15000;

// The primary book is the daily rule now. This page is the experimental 4H layer, and it
// says so at the top with a way through to the daily one, so nobody reads the 4H numbers
// as the main account.
function dailyBanner() {
  if (typeof document === "undefined" || document.getElementById("ntx-daily-banner")) return;
  const el = document.getElementById("app");
  if (!el || !el.parentNode) return;
  const bar = document.createElement("div");
  bar.id = "ntx-daily-banner";
  bar.setAttribute("style", "background:#0d1017;border-bottom:1px solid #20242e;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:#8b93a7");
  bar.innerHTML = '<span>الكتاب الأساسي دابا: <b style="color:#e8ecf4">القاعدة اليومية</b> · هاد الصفحة = طبقة تجريبية 4 ساعات</span><a href="./daily.html" style="color:#37d399;text-decoration:none;white-space:nowrap">شوف الحالة اليومية ←</a>';
  el.parentNode.insertBefore(bar, el);
}

function splash(title, note = "", bad = false) {
  const el = document.getElementById("app");
  if (!el) return;
  el.innerHTML = `
  <div style="min-height:100vh;display:grid;place-items:center;padding:24px">
    <div style="max-width:420px;text-align:center">
      <div class="brand-mark" style="margin:0 auto 14px;width:46px;height:46px;font-size:19px">N</div>
      <div style="font-weight:800;letter-spacing:.08em;font-size:16px">NEURAL TRADER X</div>
      <div class="dim small" style="margin-top:6px">${title}</div>
      ${note ? `<div class="${bad ? "errbox" : "hint"}" style="margin-top:14px;text-align:right">${note}</div>` : ""}
      <div class="hint" style="margin-top:14px">PAPER TRADING · بلا مفاتيح · بلا فلوس حقيقية</div>
    </div>
  </div>`;
}

const store = createLocalStorageStore();
const engine = new Engine({ storage: store });
attachEngine(engine);
initEvents();

let rendering = false;
engine.on(() => {
  if (rendering) return;
  rendering = true;
  try { render(engine.view()); } finally { rendering = false; }
});

// The scheduled runner (GitHub Actions) owns the ledger when it is available:
// the page then only displays it, so the numbers keep moving with the phone off.
// Three outcomes, and they are never confused: ok / missing / error.
async function loadScheduledState() {
  const bust = `ts=${Date.now()}`;
  let summaryRes, stateRes;
  try {
    summaryRes = await fetch(`data/summary.json?${bust}`, { cache: "no-store" });
    stateRes = await fetch(`data/state.json?${bust}`, { cache: "no-store" });
  } catch (e) {
    return { kind: "error", reason: "الشبكة ما جاوباتش ملي حاولت نجيب السجل المجدول." };
  }
  if (summaryRes.status === 404 && stateRes.status === 404) return { kind: "missing" };
  if (!summaryRes.ok || !stateRes.ok) {
    return { kind: "error", reason: `السجل المجدول ما تحملش (summary ${summaryRes.status} · state ${stateRes.status}).` };
  }
  try {
    const summary = await summaryRes.json();
    const state = await stateRes.json();
    if (!state || !state.agents) return { kind: "error", reason: "السجل المجدول واصل ولكن ما فيهش محافظ — الملف مخربق." };
    return { kind: "ok", summary, state };
  } catch (e) {
    return { kind: "error", reason: "السجل المجدول واصل ولكن ما قدرتش نقراه (JSON مكسور)." };
  }
}

// A failed load must say so. Old local numbers that look live are worse than an error.
function showLoadFailure(reason) {
  const el = document.getElementById("app");
  if (!el) return;
  el.innerHTML = `
  <div style="min-height:100vh;display:grid;place-items:center;padding:24px">
    <div style="max-width:440px;text-align:center">
      <div class="brand-mark" style="margin:0 auto 14px;width:46px;height:46px;font-size:19px">N</div>
      <div style="font-weight:800;letter-spacing:.08em;font-size:16px">NEURAL TRADER X</div>
      <div class="errbox" style="margin-top:14px;text-align:right"><b>ما قدرتش نجيب السجل المجدول.</b><br>${reason}<br>الأرقام اللي فهاد التيليفون ماشي هي الأرقام الحية — ما بغيتش نوريك أرقام قديمة كأنها جديدة.</div>
      <div class="row" style="gap:8px;justify-content:center;margin-top:14px">
        <button class="btn primary" id="btnRetryCloud">عاود المحاولة</button>
        <button class="btn" id="btnForceLocal">شغّل المحرك المحلي (بلا سجل مجدول)</button>
      </div>
      <div class="hint" style="margin-top:14px">PAPER TRADING · بلا مفاتيح · بلا فلوس حقيقية</div>
    </div>
  </div>`;
  document.getElementById("btnRetryCloud")?.addEventListener("click", () => location.reload());
  document.getElementById("btnForceLocal")?.addEventListener("click", () => {
    if (confirm("غادي تشغل المحرك فهاد التيليفون بوحدو، والأرقام ماشي من السجل المجدول. متأكد؟")) {
      engine.localOnly = true;
      startLocal();
    }
  });
}

async function start() {
  dailyBanner();
  splash("كنجيب داتا السوق وكندير إعادة تشغيل الشموع…");
  const scheduled = await loadScheduledState();
  if (scheduled.kind === "error") {
    showLoadFailure(scheduled.reason);
    return;
  }
  if (scheduled.kind === "ok") {
    try {
      const view = await engine.hydrate(scheduled.state);
      saveMirror(scheduled.state); // its own key; the local wallet is never touched
      render({ ...view, scheduled: scheduled.summary });
      setInterval(async () => {
        const again = await loadScheduledState();
        if (again.kind !== "ok") {
          showLoadFailure(again.reason || "التحديث الدوري ما قدرش يجيب السجل المجدول.");
          return;
        }
        const v2 = await engine.hydrate(again.state);
        saveMirror(again.state);
        render({ ...v2, scheduled: again.summary });
      }, 5 * 60 * 1000);
      return;
    } catch (e) {
      showLoadFailure("السجل المجدول واصل ولكن ما قدرتش نعرضو: " + (e && e.message ? e.message : e));
      return;
    }
  }
  // kind === "missing": no scheduled ledger published at all. Run locally, but say so.
  await startLocal(true);
}

async function startLocal(noScheduledLedger = false) {
  engine.localOnly = true;
  engine.noScheduledLedger = !!noScheduledLedger;
  try {
    const view = await Promise.race([
      engine.boot(),
      new Promise((resolve) => setTimeout(() => resolve(null), 30000)),
    ]);
    if (!view) {
      splash("الشبكة بطيئة", "ما جاوبش حتى مصدر ف30 ثانية. شيك فالكونيكسيون ومن بعد عاود حّل الصفحة.", true);
      return;
    }
    if (!engine.primary) {
      splash("ما قدرتش نوصل لأي مصدر داتا", "كل المنصات العمومية ما جاوبوش. شيك فالكونيكسيون ومن بعد عاود حّل الصفحة.", true);
      return;
    }
    render(view);
  } catch (err) {
    splash("وقع خطأ فالتشغيل", String(err && err.message ? err.message : err), true);
    return;
  }
  setInterval(async () => {
    try {
      await engine.tickLive();
    } catch (e) {
      // a failed tick must not kill the loop, but it must not vanish either
      engine.lastError = "تحديث لحظي: " + (e && e.message ? e.message : e);
    }
  }, LIVE_TICK_MS);
  setInterval(() => render(engine.view()), 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) engine.tickLive().catch(() => {});
  });
  window.addEventListener("beforeunload", () => engine.save());
}

start();
~~~


## `src/backtest.js` (116 سطر)

~~~js
// ===== backtest.js — historical simulation, honestly labelled =====
// Same fee and stop rules as paper trading. Nothing here is presented as live data.

import { computeSeries } from "./indicators.js";
import { maxDrawdown } from "./portfolio.js";
import { sum } from "./util.js";

export const BT_FEE_BPS = 10;

// strategy(i, s, candles) -> {side, stop, target, reason} | null
export function runBacktest(candles, strategy, { startIdx = 60, feeBps = BT_FEE_BPS, oneAtATime = true } = {}) {
  const s = computeSeries(candles);
  const trades = [];
  let pos = null;
  let equity = 1;
  const curve = [1];
  for (let i = startIdx; i < candles.length; i++) {
    const c = candles[i];
    if (pos) {
      const hitStop = pos.side === "long" ? c.l <= pos.stop : c.h >= pos.stop;
      const hitTarget = pos.side === "long" ? c.h >= pos.target : c.l <= pos.target;
      if (hitStop || hitTarget) {
        const exit = hitStop ? pos.stop : pos.target; // stop first when both are inside
        const gross = pos.side === "long" ? (exit - pos.entry) / pos.entry : (pos.entry - exit) / pos.entry;
        const pnl = gross - (feeBps * 2) / 10000;
        equity *= 1 + pnl;
        curve.push(equity);
        trades.push({ entryIdx: pos.i, exitIdx: i, side: pos.side, entry: pos.entry, exit, pnl, reason: pos.reason, bars: i - pos.i });
        pos = null;
      }
    }
    if (!pos) {
      const sig = strategy(i, s, candles);
      if (sig) pos = { ...sig, entry: c.c, i };
    }
    if (oneAtATime && !pos) continue;
  }
  // force-close an open position at the last close so stats are not flattered
  if (pos) {
    const c = candles[candles.length - 1];
    const gross = pos.side === "long" ? (c.c - pos.entry) / pos.entry : (pos.entry - c.c) / pos.entry;
    const pnl = gross - (feeBps * 2) / 10000;
    equity *= 1 + pnl;
    curve.push(equity);
    trades.push({ entryIdx: pos.i, exitIdx: candles.length - 1, side: pos.side, entry: pos.entry, exit: c.c, pnl, reason: pos.reason, bars: candles.length - 1 - pos.i, open: true });
  }
  const wins = trades.filter((t) => t.pnl > 0);
  const grossWin = sum(wins.map((t) => t.pnl));
  const grossLoss = Math.abs(sum(trades.filter((t) => t.pnl <= 0).map((t) => t.pnl)));
  return {
    trades,
    count: trades.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    pf: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    netPct: (equity - 1) * 100,
    maxDD: maxDrawdown(curve),
    avgBars: trades.length ? sum(trades.map((t) => t.bars)) / trades.length : 0,
  };
}

// In-sample on the older 60%, out-of-sample on the newest 40%.
export function walkForward(candles, strategy, opts = {}) {
  const split = Math.floor(candles.length * 0.6);
  const is = runBacktest(candles.slice(0, split), strategy, opts);
  const os = runBacktest(candles.slice(split), strategy, opts);
  return { inSample: is, outOfSample: os, splitAt: candles[split]?.t ?? null };
}

// The experimental agent's variant: EMA13/EMA34 cross with an ATR filter.
export function experimentalStrategy(i, s, candles) {
  if (i < 40) return null;
  const atr = s.atr[i];
  const f = s.ema13[i], sl = s.ema34[i], fp = s.ema13[i - 1], sp = s.ema34[i - 1];
  if (!atr || f == null || sl == null || fp == null || sp == null) return null;
  const atrPct = (atr / candles[i].c) * 100;
  if (atrPct < 0.1) return null; // dead tape
  const up = fp <= sp && f > sl;
  const down = fp >= sp && f < sl;
  if (up) return { side: "long", stop: candles[i].c - 1.5 * atr, target: candles[i].c + 3 * atr, reason: "تقاطع صاعد EMA13/34" };
  if (down) return { side: "short", stop: candles[i].c + 1.5 * atr, target: candles[i].c - 3 * atr, reason: "تقاطع هابط EMA13/34" };
  return null;
}

// The gate: an experimental variant may trade only if it makes money out of sample.
export function experimentalGate(candles) {
  const wf = walkForward(candles, experimentalStrategy);
  const os = wf.outOfSample;
  const pass = os.count >= 8 && os.pf > 1.1 && os.netPct > 0;
  return {
    pass,
    pf: os.pf,
    trades: os.count,
    osNetPct: os.netPct,
    isPF: wf.inSample.pf,
    isTrades: wf.inSample.count,
    osWinRate: os.winRate,
    maxDD: os.maxDD,
    at: Date.now(),
  };
}

// Generic sandbox for a proposed parameter change: re-run the same variant with
// different stop/target multipliers and compare out of sample.
export function testVariant(candles, { stopMult = 1.5, targetMult = 3 } = {}) {
  const strategy = (i, s, candlesArr) => {
    const base = experimentalStrategy(i, s, candlesArr);
    if (!base) return null;
    const atr = s.atr[i];
    const c = candlesArr[i].c;
    const dist = Math.abs(base.stop - c);
    const dir = base.side === "long" ? 1 : -1;
    return { ...base, stop: c - dir * dist * (stopMult / 1.5), target: c + dir * Math.abs(base.target - c) * (targetMult / 3) };
  };
  return walkForward(candles, strategy);
}
~~~


## `src/charts.js` (176 سطر)

~~~js
// ===== charts.js — small canvas renderers, no external chart library =====

function setup(canvas) {
  if (!canvas || typeof canvas.getContext !== "function") return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { width: 300, height: 150 };
  const w = Math.max(rect.width || 0, 60);
  const h = Math.max(rect.height || 0, 40);
  let ctx = null;
  try {
    ctx = canvas.getContext("2d");
  } catch (e) {
    return null;
  }
  if (!ctx) return null;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function gridLines(ctx, w, h, rows = 4) {
  ctx.strokeStyle = "rgba(120,150,180,.12)";
  ctx.lineWidth = 1;
  for (let i = 1; i < rows; i++) {
    const y = (h / rows) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

export function drawEquity(canvas, points, { baseline = null } = {}) {
  if (!canvas) return;
  const g = setup(canvas);
  if (!g) return;
  const { ctx, w, h } = g;
  const values = points.map((p) => p[1]);
  if (values.length < 2) {
    ctx.fillStyle = css("--dim2");
    ctx.font = "12px Segoe UI, Tahoma";
    ctx.textAlign = "center";
    ctx.fillText("ما كاينش داتا كافية للرسم", w / 2, h / 2);
    return;
  }
  const min = Math.min(...values, baseline ?? Infinity);
  const max = Math.max(...values, baseline ?? -Infinity);
  const pad = (max - min) * 0.12 || 1;
  const lo = min - pad, hi = max + pad;
  const x = (i) => (i / (values.length - 1)) * (w - 2) + 1;
  const y = (v) => h - ((v - lo) / (hi - lo)) * (h - 4) - 2;
  gridLines(ctx, w, h);
  if (baseline != null) {
    ctx.strokeStyle = "rgba(139,155,176,.45)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y(baseline));
    ctx.lineTo(w, y(baseline));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const up = values[values.length - 1] >= (baseline ?? values[0]);
  const stroke = up ? css("--green") : css("--red");
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, up ? "rgba(34,197,94,.28)" : "rgba(239,68,68,.26)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.beginPath();
  ctx.moveTo(x(0), h);
  values.forEach((v, i) => ctx.lineTo(x(i), y(v)));
  ctx.lineTo(x(values.length - 1), h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  // last point marker
  const lx = x(values.length - 1), ly = y(values[values.length - 1]);
  ctx.beginPath();
  ctx.arc(lx, ly, 3, 0, Math.PI * 2);
  ctx.fillStyle = stroke;
  ctx.fill();
}

export function drawBars(canvas, rows, { signed = true } = {}) {
  if (!canvas) return;
  const g = setup(canvas);
  if (!g) return;
  const { ctx, w, h } = g;
  if (!rows.length) {
    ctx.fillStyle = css("--dim2");
    ctx.font = "12px Segoe UI, Tahoma";
    ctx.textAlign = "center";
    ctx.fillText("ما كاينش داتا", w / 2, h / 2);
    return;
  }
  const values = rows.map((r) => r.value);
  const maxAbs = Math.max(...values.map((v) => Math.abs(v)), 1e-6);
  const hasNeg = signed && values.some((v) => v < 0);
  const zero = hasNeg ? h / 2 : h - 14;
  const bw = Math.max(3, Math.min(26, (w - 8) / rows.length - 4));
  const gap = (w - 8 - bw * rows.length) / Math.max(rows.length, 1);
  if (hasNeg) {
    ctx.strokeStyle = "rgba(120,150,180,.25)";
    ctx.beginPath();
    ctx.moveTo(0, zero);
    ctx.lineTo(w, zero);
    ctx.stroke();
  }
  rows.forEach((r, i) => {
    const bh = Math.max(1, (Math.abs(r.value) / maxAbs) * (hasNeg ? h / 2 - 16 : h - 22));
    const x = 4 + i * (bw + gap);
    ctx.fillStyle = r.value >= 0 ? css("--green") : css("--red");
    ctx.globalAlpha = 0.9;
    if (r.value >= 0) ctx.fillRect(x, zero - bh, bw, bh);
    else ctx.fillRect(x, zero, bw, bh);
    ctx.globalAlpha = 1;
    if (rows.length <= 14 && r.label) {
      ctx.save();
      ctx.translate(x + bw / 2, h - 2);
      ctx.rotate(-Math.PI / 5);
      ctx.fillStyle = css("--dim2");
      ctx.font = "9px Segoe UI, Tahoma";
      ctx.textAlign = "right";
      ctx.fillText(String(r.label).slice(0, 10), 0, 0);
      ctx.restore();
    }
  });
}

export function drawSparkline(canvas, values, color = null) {
  if (!canvas || values.length < 2) return;
  const g = setup(canvas);
  if (!g) return;
  const { ctx, w, h } = g;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const x = (i) => (i / (values.length - 1)) * w;
  const y = (v) => h - ((v - min) / span) * (h - 4) - 2;
  ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
  ctx.strokeStyle = color || (values[values.length - 1] >= values[0] ? css("--green") : css("--red"));
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

export function drawHeat(canvas, rows) {
  // horizontal bars: rows = [{label, value, max}]
  if (!canvas) return;
  const g = setup(canvas);
  if (!g) return;
  const { ctx, w, h } = g;
  const rowH = Math.min(24, h / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = i * rowH + 3;
    const frac = r.max ? Math.abs(r.value) / r.max : 0;
    ctx.fillStyle = "rgba(120,150,180,.10)";
    ctx.fillRect(w * 0.42, y, w * 0.56, rowH - 6);
    ctx.fillStyle = r.value >= 0 ? css("--green") : css("--red");
    ctx.globalAlpha = 0.85;
    const bw = Math.max(2, w * 0.56 * frac);
    ctx.fillRect(w * 0.42, y, bw, rowH - 6);
    ctx.globalAlpha = 1;
    ctx.fillStyle = css("--dim");
    ctx.font = "11px Segoe UI, Tahoma";
    ctx.textAlign = "right";
    ctx.fillText(String(r.label).slice(0, 16), w * 0.38, y + rowH - 8);
  });
}
~~~


## `src/daily.js` (228 سطر)

~~~js
// ===== daily.js — the Turtle rule from the strategy document, on daily bars =====
// One rule, nothing else: buy a close above the highest high of the previous 20 days
// while price is above the 200-day average; leave on a close below the lowest low of
// the previous 10 days, or when the fixed 2xATR stop is hit. Long only, spot, no
// leverage, three symbols at most. Signal on the close, fill on the next open.
//
// The numbers in DAILY are the document's, not tunable knobs: 20/10/200/2xATR(14),
// 0.15% per side, 2% risk per trade with a 33% notional cap per slot.

export const DAILY = {
  symbols: ["BTC/USDT", "ETH/USDT", "SOL/USDT"],
  entryLookback: 20,
  exitLookback: 10,
  smaPeriod: 200,
  atrPeriod: 14,
  atrStopMult: 2,
  feeBps: 15,          // 0.15% per side
  riskPct: 2,          // 2% of equity risked per trade
  maxNotionalPct: 33,  // one slot is a third of the account
  maxSlots: 3,
  interval: "1D",
};

export function sma(values, n) {
  if (!values || values.length < n) return null;
  let sum = 0;
  for (let i = values.length - n; i < values.length; i++) sum += values[i];
  return sum / n;
}

// Wilder's ATR over the last n bars, computed from closed bars only.
export function atr(bars, n = DAILY.atrPeriod) {
  if (!bars || bars.length < n + 1) return null;
  const trs = [];
  for (let i = bars.length - n; i < bars.length; i++) {
    const b = bars[i], prev = bars[i - 1];
    trs.push(Math.max(b.h - b.l, Math.abs(b.h - prev.c), Math.abs(b.l - prev.c)));
  }
  return trs.reduce((a, x) => a + x, 0) / trs.length;
}

// Highest high / lowest low of the `n` bars BEFORE the last one: the rule looks at the
// previous 20 candles, so the signal bar itself must not be part of its own reference.
export function highestHigh(bars, n) {
  if (!bars || bars.length < n + 1) return null;
  let hi = -Infinity;
  for (let i = bars.length - 1 - n; i < bars.length - 1; i++) hi = Math.max(hi, bars[i].h);
  return hi;
}

export function lowestLow(bars, n) {
  if (!bars || bars.length < n + 1) return null;
  let lo = Infinity;
  for (let i = bars.length - 1 - n; i < bars.length - 1; i++) lo = Math.min(lo, bars[i].l);
  return lo;
}

// The whole decision for one symbol on its last closed bar.
// Returns { action, reason, ... }: "enter" (signal for the next open), "exit", "hold", "none".
export function evaluateSymbol(bars, position = null) {
  if (!bars || bars.length < DAILY.smaPeriod + 1) {
    return { action: "none", reason: `ما كايناش داتا كافية (${bars ? bars.length : 0} شمعة، خاص ${DAILY.smaPeriod + 1})` };
  }
  const bar = bars[bars.length - 1];
  const closes = bars.map((b) => b.c);
  const sma200 = sma(closes, DAILY.smaPeriod);
  const a14 = atr(bars, DAILY.atrPeriod);
  const hi20 = highestHigh(bars, DAILY.entryLookback);
  const lo10 = lowestLow(bars, DAILY.exitLookback);

  if (position) {
    // a resting stop is hit inside the bar before any close is printed
    if (bar.l <= position.stop) {
      return { action: "exit", at: position.stop, reason: `ضرب الوقف ${round(position.stop)}`, bar, lo10, sma200, a14 };
    }
    if (bar.c < lo10) {
      return { action: "exit", at: bar.c, reason: `إغلاق ${round(bar.c)} تحت أدنى 10 أيام ${round(lo10)}`, bar, lo10, sma200, a14 };
    }
    return { action: "hold", reason: `مفتوح: إغلاق ${round(bar.c)} فوق أدنى 10 أيام ${round(lo10)}`, bar, lo10, sma200, a14 };
  }

  if (!(bar.c > sma200)) {
    return { action: "none", reason: `تحت SMA200 (${round(bar.c)} < ${round(sma200)}) — بلا صفقة`, bar, hi20, lo10, sma200, a14 };
  }
  if (!(bar.c > hi20)) {
    return { action: "none", reason: `فوق SMA200 ولكن الإغلاق ${round(bar.c)} مازال تحت أعلى 20 يوم ${round(hi20)}`, bar, hi20, lo10, sma200, a14 };
  }
  const stop = bar.c - DAILY.atrStopMult * a14;
  return {
    action: "enter", at: bar.c, stop, reason: `اختراق: إغلاق ${round(bar.c)} فوق أعلى 20 يوم ${round(hi20)} و فوق SMA200 ${round(sma200)}`,
    bar, hi20, lo10, sma200, a14,
  };
}

// Size: risk a fixed percent of the account on the stop distance, and never let one
// slot take more than a third of it.
export function sizePosition({ equity, entry, stop, riskPct = DAILY.riskPct, maxNotionalPct = DAILY.maxNotionalPct, feeBps = DAILY.feeBps }) {
  const stopDist = entry - stop;
  if (!(stopDist > 0) || !(equity > 0)) return { qty: 0, notional: 0, riskUsd: 0, reason: "مسافة الوقف ماشي صحيحة" };
  const riskUsd = (equity * riskPct) / 100;
  let qty = riskUsd / stopDist;
  let notional = qty * entry;
  const cap = (equity * maxNotionalPct) / 100;
  let capped = false;
  if (notional > cap) { notional = cap; qty = cap / entry; capped = true; }
  const fee = (notional * feeBps) / 10000;
  if (!(notional >= 1)) return { qty: 0, notional: 0, riskUsd, reason: `الحجم ${notional.toFixed(2)}$ صغير بزاف` };
  return {
    qty, notional: round(notional, 2), riskUsd: round(qty * stopDist, 2), fee: round(fee, 4), capped,
    reason: `خطر ${round(qty * stopDist, 2)}$ على حساب ${round(equity, 2)}$${capped ? " (محدود بثلث الحساب)" : ""}`,
  };
}

export function freshDailyState(initial = 100) {
  const now = Date.now();
  return {
    v: 1,
    createdAt: now,
    updatedAt: now,
    initial,
    equity: initial,
    cash: initial,
    positions: [],     // {sym, qty, entry, stop, entryT, notional, fee}
    pending: [],       // {sym, signalT, stop, entry, reason} waiting for the next open
    trades: [],
    lastBar: {},       // sym -> timestamp of the last processed closed bar
    log: [],           // one line per symbol per day
    runs: [],
  };
}

// One day of decisions. `barsBySymbol` must contain CLOSED bars only, oldest first, with
// the last bar being the one that just closed. The fill price for a signal from the
// previous close is that bar's open — the next open after the signal, as the rule says.
export function stepDaily(state, barsBySymbol, now = Date.now()) {
  const next = clone(state);
  next.updatedAt = now;
  const actions = [];

  for (const sym of DAILY.symbols) {
    const bars = barsBySymbol[sym];
    if (!bars || !bars.length) continue;
    const bar = bars[bars.length - 1];
    const last = next.lastBar[sym] || 0;
    if (bar.t <= last) continue; // this bar was already processed: idempotent by design

    // 1. fill yesterday's signal at today's open
    const pIdx = next.pending.findIndex((p) => p.sym === sym);
    if (pIdx >= 0 && !next.positions.some((p) => p.sym === sym)) {
      const sig = next.pending[pIdx];
      const entry = bar.o;
      const stop = sig.stop; // computed from the signal bar's ATR, fixed for the trade
      const size = sizePosition({ equity: next.equity, entry, stop });
      if (size.qty > 0) {
        next.positions.push({
          sym, qty: size.qty, entry, stop, entryT: bar.t, notional: size.notional, fee: size.fee,
          signalT: sig.signalT, signalClose: sig.entry,
        });
        next.cash -= size.notional + size.fee;
        actions.push({ sym, action: "open", at: entry, stop, qty: size.qty, notional: size.notional, reason: sig.reason });
        next.log.push({ t: bar.t, sym, decision: "open", mark: entry, stop, reason: sig.reason, distStopPct: round(((entry - stop) / entry) * 100, 2) });
      } else {
        actions.push({ sym, action: "skip", reason: size.reason });
        next.log.push({ t: bar.t, sym, decision: "skip", mark: entry, stop, reason: size.reason });
      }
      next.pending.splice(pIdx, 1);
    }

    // 2. exits on this bar, and the daily line either way
    const posIdx = next.positions.findIndex((p) => p.sym === sym);
    const position = posIdx >= 0 ? next.positions[posIdx] : null;
    const verdict = evaluateSymbol(bars, position);
    if (position && verdict.action === "exit") {
      const exit = verdict.at;
      const gross = (exit - position.entry) * position.qty;
      const fee = (exit * position.qty * DAILY.feeBps) / 10000;
      const pnl = gross - fee - position.fee;
      next.cash += exit * position.qty - fee;
      next.trades.push({
        sym, qty: position.qty, entry: position.entry, exit, stop: position.stop,
        entryT: position.entryT, exitT: bar.t, pnl: round(pnl, 4),
        r: round(pnl / Math.max(position.qty * (position.entry - position.stop), 1e-9), 3),
        fees: round(fee + position.fee, 4), reason: verdict.reason,
      });
      next.positions.splice(posIdx, 1);
      actions.push({ sym, action: "close", at: exit, pnl: round(pnl, 4), reason: verdict.reason });
      next.log.push({ t: bar.t, sym, decision: "exit", mark: exit, stop: position.stop, reason: verdict.reason, distStopPct: round(((exit - position.stop) / exit) * 100, 2) });
    } else if (position) {
      next.log.push({ t: bar.t, sym, decision: "hold", mark: bar.c, stop: position.stop, reason: verdict.reason, distStopPct: round(((bar.c - position.stop) / bar.c) * 100, 2) });
    }

    // 3. a new signal on this close, to be filled at the next open
    const flat = !next.positions.some((p) => p.sym === sym) && !next.pending.some((p) => p.sym === sym);
    if (flat && next.positions.length < DAILY.maxSlots) {
      const sig = evaluateSymbol(bars, null);
      if (sig.action === "enter") {
        next.pending.push({ sym, signalT: bar.t, entry: bar.c, stop: sig.stop, reason: sig.reason });
        actions.push({ sym, action: "signal", at: bar.c, stop: sig.stop, reason: sig.reason });
        next.log.push({ t: bar.t, sym, decision: "signal", mark: bar.c, stop: sig.stop, reason: sig.reason, distStopPct: round(((bar.c - sig.stop) / bar.c) * 100, 2) });
      } else {
        next.log.push({ t: bar.t, sym, decision: "none", mark: bar.c, stop: null, reason: sig.reason, distStopPct: null });
      }
    }

    next.lastBar[sym] = bar.t;
  }

  // mark to the last close and value the account
  let mv = 0;
  for (const p of next.positions) {
    const bars = barsBySymbol[p.sym] || [];
    const last = bars[bars.length - 1];
    const mark = last ? last.c : p.entry;
    p.mark = mark;
    p.unrealized = round((mark - p.entry) * p.qty, 4);
    p.unrealizedPct = round(((mark - p.entry) / p.entry) * 100, 2);
    p.distStopPct = round(((mark - p.stop) / mark) * 100, 2);
    p.hoursHeld = round((now - p.entryT) / 3600000, 1);
    mv += mark * p.qty;
  }
  next.equity = round(next.cash + mv, 4);
  if (next.log.length > 2000) next.log = next.log.slice(-2000);
  return { state: next, actions };
}

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function round(x, n = 2) { const f = 10 ** n; return Math.round(x * f) / f; }
~~~


## `src/engine.js` (1381 سطر)

~~~js
// ===== engine.js — the tick loop that ties everything together =====
// PAPER TRADING ONLY. Nothing in this file can reach a real exchange order endpoint.

import { SYMBOLS, INTERVAL, INTERVAL_MS, probeSources, fetchHistory, fetchTickers, fetchDepth, fetchCrossPrices, fetchSentiment, fngAt, fundingAt, ADAPTER_ORDER, ADAPTERS } from "./market.js";
import { computeSeries } from "./indicators.js";
import { AGENTS, detectRegime } from "./agents.js";
import { orchestrate } from "./orchestrator.js";
import { checkEntry, correlationWithOpen, correlationProfile, createRiskState, updateRiskState, applyHalts, clampRisk, DEFAULT_RISK, dataFresh } from "./risk.js";
import { createAgentState, agentEquity, agentSnapshot, totalEquity, positionMarketValue, positionUnrealized } from "./portfolio.js";
import { openPosition, closePosition, checkStops, updateTrailing, FEE_BPS } from "./execution.js";
import { allocateEvenly, computeAllocation } from "./allocation.js";
import { agentLearning, makeProposal, applyParams, learningSummary } from "./learning.js";
import { experimentalGate, testVariant } from "./backtest.js";
import { dayKey, clamp, round, sum, uid } from "./util.js";

export const STATE_VERSION = 2;
export const MAX_AGENT_TRADES = 250;
// These two strategies wait for a better price instead of crossing the spread.
export const LIMIT_AGENTS = new Set(["mean_reversion", "breakout_ai"]);
export const LIMIT_OFFSET_ATR = 0.3;
export const ORDER_TTL_CANDLES = 4;
export const MAX_OPEN_ORDERS = 6;

export function defaultSettings() {
  return {
    capitalPerAgent: 10,
    risk: { ...DEFAULT_RISK },
    emergencyStop: false,
    universe: SYMBOLS.map((s) => s.sym),
    sourcePreference: "auto",
    autoRebalance: true,
  };
}

export function freshState() {
  const settings = defaultSettings();
  const agents = {};
  for (const a of AGENTS) {
    agents[a.id] = createAgentState(a.id, settings.capitalPerAgent);
    agents[a.id].cash = 0; // the book holds the cash; this is the attribution slice
  }
  const total = settings.capitalPerAgent * AGENTS.length;
  const now = Date.now();
  return {
    v: STATE_VERSION,
    createdAt: now,
    updatedAt: now,
    settings,
    agents,
    risk: createRiskState(total, now),
    allocation: { current: allocateEvenly(Object.keys(agents), total), lastRun: 0, log: [] },
    // one hundred-dollar book; the ten agents are strategies on it, not ten wallets
    book: { cash: settings.capitalPerAgent * AGENTS.length, opened: now },
    engine: { lastCandle: {}, processed: 0, mode: "paper", gaps: [], lastLiveAt: null, replayCandles: 0, interval: INTERVAL },
    decisions: [],
    riskLog: [],
    orders: [],
    equityCurve: [],
    proposals: [],
    // every exit, tied to the candle that caused it, so a close can be traced
    // instead of inferred from a trade row written after the fact
    exitLog: [],
    // the counterfactual on refused entries: what the trades we did not take did
    shadow: { open: [], closed: [], totals: { closed: 0, wins: 0, losses: 0, sumR: 0, sumUsd: 0, open: 0 } },
    stats: { startedAt: now, boots: 0 },
  };
}

export class Engine {
  constructor({ storage, clock = () => Date.now(), onSave, fetchers = {} } = {}) {
    this.storage = storage;
    // data functions are injectable so the whole engine can be tested offline
    this.fx = { probeSources, fetchHistory, fetchTickers, fetchDepth, fetchCrossPrices, fetchSentiment, ...fetchers };
    this.clock = clock;
    this.onSave = onSave;
    this.state = null;
    this.candles = {};
    this.series = {};
    this.prices = {};
    this.tickers = {};
    this.depth = {};
    this.depthAt = {};
    this.cross = null;
    this.crossAt = 0;
    this.sentiment = null;
    this.sentimentAt = 0;
    this.sources = null;
    this.primary = null;
    this.expGate = {};
    this.expGateAt = 0;
    this.cooldowns = {};
    this.fetchErrors = {};
    this.lastError = null;
    this.listeners = [];
    this.savedAt = 0;
    this.liveTicks = 0;
  }

  // ---------- lifecycle ----------
  on(fn) { this.listeners.push(fn); }
  emit() { for (const f of this.listeners) { try { f(this); } catch (e) { /* a broken listener must not stop trading */ } } }

  symbols() {
    const uni = new Set(this.state?.settings?.universe || []);
    return SYMBOLS.filter((s) => uni.has(s.sym));
  }

  async boot() {
    this.state = migrate(this.storage?.load?.() || freshState());
    this.state.stats.boots = (this.state.stats.boots || 0) + 1;
    this.sources = await this.fx.probeSources();
    this.primary = this.choosePrimary();
    if (!this.primary) {
      this.lastError = "ما كاين حتى مصدر داتا كيجاوب دابا";
      this.emit();
      return this.view();
    }
    await this.refreshAll({ initial: true });
    this.replay();
    this.save();
    this.emit();
    return this.view();
  }

  choosePrimary() {
    if (!this.sources) return null;
    const pref = this.state.settings.sourcePreference;
    if (pref && pref !== "auto" && this.sources.sources[pref]?.ok) return pref;
    return this.sources.primary;
  }

  healthyIds() {
    if (!this.sources) return [];
    return ADAPTER_ORDER.filter((id) => this.sources.sources[id]?.ok);
  }

  async refreshAll({ initial = false } = {}) {
    const symbols = this.symbols();
    const { candles, errors } = await this.fx.fetchHistory(this.primary, symbols, 300);
    this.fetchErrors = errors;
    for (const s of symbols) {
      const arr = candles[s.sym];
      if (arr && arr.length >= 210) {
        this.candles[s.sym] = arr;
        this.series[s.sym] = computeSeries(arr);
      }
    }
    try {
      const t = await this.fx.fetchTickers(this.primary, symbols);
      this.tickers = { ...this.tickers, ...t };
      for (const [k, v] of Object.entries(t)) if (v.last > 0) this.prices[k] = v.last;
    } catch (e) {
      this.lastError = "أسعار: " + (e.message || e);
    }
    if (initial || !this.sentiment || this.clock() - this.sentimentAt > 600000) {
      this.sentiment = await this.fx.fetchSentiment(symbols);
      this.sentimentAt = this.clock();
    }
    if (initial || !this.cross || this.clock() - this.crossAt > 60000) {
      this.cross = await this.fx.fetchCrossPrices(symbols, this.healthyIds());
      this.crossAt = this.clock();
    }
    this.buildExpGate();
  }

  buildExpGate() {
    const now = this.clock();
    if (now - this.expGateAt < 3600000 && Object.keys(this.expGate).length) return;
    const next = {};
    for (const s of this.symbols()) {
      const arr = this.candles[s.sym];
      if (!arr || arr.length < 160) continue;
      try {
        next[s.sym] = experimentalGate(arr);
      } catch (e) {
        next[s.sym] = { pass: false, pf: 0, trades: 0, error: String(e.message || e) };
      }
    }
    this.expGate = next;
    this.expGateAt = now;
  }

  // ---------- replay: every candle that closed while the app was closed ----------
  replay() {
    const groups = new Map();
    for (const s of this.symbols()) {
      const arr = this.candles[s.sym];
      if (!arr || arr.length < 60) continue;
      const last = this.state.engine.lastCandle[s.sym];
      let startIdx;
      if (last == null) {
        startIdx = Math.max(200, arr.length - 100); // first run: warm indicators, then trade the last 100 candles
      } else {
        const idx = arr.findIndex((c) => c.t > last);
        if (idx === -1) continue;
        startIdx = idx;
        const gapCandles = Math.round((arr[startIdx].t - last) / INTERVAL_MS) - 1;
        if (gapCandles > 2) this.logGap(s.sym, gapCandles, last, arr[startIdx].t);
      }
      for (let i = startIdx; i < arr.length; i++) {
        const t = arr[i].t;
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t).push({ sym: s.sym, idx: i });
      }
    }
    const times = [...groups.keys()].sort((a, b) => a - b);
    for (const t of times) {
      this.processTimeStep(groups.get(t), t);
      this.state.engine.replayCandles = (this.state.engine.replayCandles || 0) + 1;
    }
    if (times.length) this.state.engine.lastReplayAt = this.clock();
  }

  findIdx(sym, t) {
    const arr = this.candles[sym];
    if (!arr) return -1;
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].t === t) return mid;
      if (arr[mid].t < t) lo = mid + 1; else hi = mid - 1;
    }
    return Math.min(hi, arr.length - 1);
  }

  currentRegime(t) {
    const btc = "BTC/USDT";
    const arr = this.candles[btc];
    if (!arr) return "chop";
    const idx = t != null ? this.findIdx(btc, t) : arr.length - 1;
    return detectRegime(this.series[btc], idx);
  }

  makeCtx(sym, idx, live) {
    const candles = this.candles[sym];
    const s = this.series[sym];
    if (!candles || !s) return null;
    const ts = candles[idx]?.t ?? null;
    const sent = this.sentiment;
    // Point-in-time: a candle from yesterday is judged with yesterday's readings.
    // Live evaluation is the only place today's numbers are legitimate.
    const fngValue = live ? (sent?.fng?.value ?? null) : fngAt(sent, ts);
    const funding = {};
    for (const base of ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE"]) {
      const v = live ? sent?.funding?.[base] : fundingAt(sent, base, ts);
      if (v != null && isFinite(v)) funding[base] = v;
    }
    return {
      sym,
      candles,
      i: idx,
      s,
      ticker: this.tickers[sym] || null,
      depth: live ? this.depth[sym] || null : null,
      live,
      market: {
        fngValue,
        funding,
        longShort: live ? (sent?.longShort || {}) : {}, // no free intraday history: never back-filled
        cross: this.cross,
        expGate: this.expGate,
      },
    };
  }

  volQuote(sym) {
    const t = this.tickers[sym];
    if (t?.volQuote24) return t.volQuote24;
    const arr = this.candles[sym];
    if (!arr) return 0;
    return sum(arr.slice(-96).map((c) => c.v * c.c));
  }

  // Trailing 24h volume as of candle i — never the current day's total.
  volQuoteAt(sym, i) {
    const arr = this.candles[sym];
    if (!arr?.length) return 0;
    let total = 0;
    for (let k = Math.max(0, i - 95); k <= i; k++) total += arr[k].v * arr[k].c;
    return total;
  }

  returnsMap() {
    const out = {};
    for (const sym of Object.keys(this.series)) out[sym] = this.series[sym].returns;
    return out;
  }

  // the whole book: cash plus what the open positions are worth right now.
  // Opening a position takes its notional out of the book's cash, so the position's
  // market value has to come back in; adding the agents' realized PnL as well would
  // count every closed trade twice and shrink the book by the open exposure.
  bookEquity() {
    let eq = this.state.book ? this.state.book.cash : 0;
    for (const as of Object.values(this.state.agents)) {
      for (const p of as.positions) eq += positionMarketValue(p, this.prices[p.sym] ?? p.entryPrice);
    }
    return eq;
  }

  openPositions() {
    const out = [];
    for (const as of Object.values(this.state.agents)) for (const p of as.positions) out.push(p);
    return out;
  }

  snapshots() {
    const out = {};
    for (const [id, as] of Object.entries(this.state.agents)) out[id] = agentSnapshot(as, this.prices, this.clock());
    return out;
  }

  learnings() {
    const out = {};
    for (const [id, as] of Object.entries(this.state.agents)) out[id] = agentLearning(as);
    return out;
  }

  // ---------- one closed candle, all symbols sharing its timestamp ----------
  processTimeStep(group, t) {
    if (t == null) throw new Error("processTimeStep needs the candle timestamp");
    const now = t + INTERVAL_MS;
    const regime = this.currentRegime(t);
    this.state.engine.candlesSeen = (this.state.engine.candlesSeen || 0) + 1;

    for (const { sym, idx } of group) {
      const candle = this.candles[sym][idx];
      this.prices[sym] = candle.c;
      this.state.engine.lastCandle[sym] = candle.t;
      this.updatePositionsForCandle(sym, candle, idx, now);
      this.checkOrders(sym, candle, now);
      this.state.engine.processed += 1;
    }
    // follow the refused entries one candle forward, so the cost of refusing is measured
    this.markShadows(group, now);

    const snaps = this.snapshots();
    const learns = this.learnings();
    const returns = this.returnsMap();
    const open = this.openPositions();
    const candidates = [];
    for (const { sym, idx } of group) {
      const ctx = this.makeCtx(sym, idx, false);
      if (!ctx) continue;
      for (const agent of AGENTS) {
        let sig = null;
        try {
          sig = agent.analyze(ctx);
        } catch (e) {
          this.lastError = `${agent.id}: ${e.message || e}`;
          continue;
        }
        if (!sig) continue;
        const signal = { ...sig, sym, agentId: agent.id };
        this.bumpAgentStat(agent.id, "signals");
        candidates.push({
          agentId: agent.id,
          signal,
          agentSnapshot: snaps[agent.id],
          learningWeight: learns[agent.id].weight,
          volQuote: this.volQuoteAt(sym, idx),
          corrWithOpen: correlationWithOpen(signal, open, returns),
        });
      }
    }
    if (!candidates.length) {
      this.afterStep(now, true);
      return;
    }
    const { accepted, decisions } = orchestrate({
      candidates,
      regime,
      settings: this.state.settings,
      openPositions: open,
      now,
      cooldowns: this.cooldowns,
    });
    this.pushDecisions(decisions);
    for (const d of decisions) {
      if (!d.agentId) continue;
      if (d.accepted) this.bumpAgentStat(d.agentId, "accepted");
      else this.bumpAgentStat(d.agentId, "rejected", d.text);
    }
    for (const acc of accepted) {
      const res = this.tryOpen(acc, now, "replay", regime) || { status: "rejected", text: "بلا نتيجة" };
      this.markDecision(acc.decisionId, res.status, res.text);
    }
    this.afterStep(now, true);
  }

  updatePositionsForCandle(sym, candle, idx, now) {
    const atr = this.series[sym]?.atr?.[idx];
    for (const as of Object.values(this.state.agents)) {
      const mine = as.positions.filter((p) => p.sym === sym && p.kind !== "spread");
      for (const pos of mine) {
        updateTrailing(pos, candle, atr);
        const hit = checkStops(pos, candle);
        // the line goes down first: a hold, or the exit the candle just triggered
        this.logExitLine({
          now, pos, mark: candle.c,
          decision: hit ? "exit" : "hold",
          reason: hit
            ? `${hit.hit === "stop" ? "وقف الخسارة" : "الهدف"} عند ${hit.price} (إغلاق الشمعة ${candle.c})`
            : `مفتوح: ${Math.abs(((candle.c - pos.entryPrice) / pos.entryPrice) * 100 * (pos.side === "long" ? 1 : -1)).toFixed(2)}% من الدخول`,
        });
        if (!hit) continue;
        const trade = closePosition({
          agentState: as, book: this.state.book, pos, refPrice: hit.price, depth: this.depth[sym] || null, now,
          exitReason: hit.hit === "stop" ? "وقف الخسارة" : "الهدف",
          feeBps: this.state.settings.risk.feeBps,
        });
        this.onTradeClosed(as, trade, now);
      }
    }
  }

  onTradeClosed(as, trade, now) {
    if (trade.pnl > 0) {
      as.memory.streak = 0;
    } else {
      as.memory.streak = (as.memory.streak || 0) + 1;
      if (as.memory.streak >= 3) {
        this.cooldowns[`${as.agentId}:${trade.sym}`] = now + 12 * INTERVAL_MS;
        as.memory.streak = 0;
        this.pushRiskLog({
          t: now, kind: "cooldown", agentId: as.agentId,
          text: `${as.agentId}: 3 خسائر متتالية → استراحة 12 شمعة على ${trade.sym}.`,
        });
      }
    }
    if (as.trades.length > MAX_AGENT_TRADES) as.trades = as.trades.slice(-MAX_AGENT_TRADES);
  }

  tryOpen(candidate, now, mode, regime) {
    const { signal, agentId } = candidate;
    const as = this.state.agents[agentId];
    if (!as) return;
    const eq = agentEquity(as, this.prices);
    const open = this.openPositions();
    const returns = this.returnsMap();
    const corr = correlationWithOpen(signal, open, returns);
    const corrProf = correlationProfile(signal, open, returns);
    const res = checkEntry({
      settings: this.state.settings,
      risk: this.state.risk,
      signal,
      agentState: as,
      agentEquity: eq,
      bookEquity: this.bookEquity(),
      bookCash: this.state.book?.cash ?? 0,
      prices: this.prices,
      openPositions: open,
      corrWithOpen: corr,
      corrProfile: corrProf,
      lastCandleTime: this.lastCandleTime(),
      now,
      returnsBySymbol: returns,
    });
    if (!res.approved) {
      this.pushRiskLog({ t: now, sym: signal.sym, agentId, approved: false, reason: res.reason, checks: res.checks, score: candidate.score });
      this.pushShadow({ signal, agentId, reason: res.reason, now });
      return { status: "rejected", text: res.reason };
    }
    const sig = applyParams(signal, as.params);
    // price-sensitive strategies rest a limit order instead of taking the market
    if (LIMIT_AGENTS.has(agentId) && sig.kind !== "spread") {
      const placed = this.placeLimitOrder({ agentId, signal: sig, sizeQuote: res.sizeQuote, now, mode, regime });
      if (placed.ok) {
        placed.order.decisionId = candidate.decisionId || null;
        this.pushRiskLog({
          t: now, sym: sig.sym, agentId, approved: true,
          reason: `أمر محدود ${sig.side === "long" ? "شراء" : "بيع"} عند ${sig.entry.toFixed(4)} (${placed.offsetPct.toFixed(2)}% أحسن من السوق) صالح ${ORDER_TTL_CANDLES} شموع.`,
          checks: res.checks, size: res.sizeQuote, score: candidate.score,
        });
        return { status: "order", text: `أمر محدود عند ${sig.entry.toFixed(4)} صالح ${ORDER_TTL_CANDLES} شموع` };
      }
    }
    const r = openPosition({
      agentState: as,
      book: this.state.book,
      signal: sig,
      sizeQuote: res.sizeQuote,
      refPrice: this.prices[signal.sym] ?? sig.entry,
      depth: this.depth[signal.sym] || null,
      now,
      mode,
      feeBps: this.state.settings.risk.feeBps,
      regime,
    });
    this.pushRiskLog({
      t: now, sym: signal.sym, agentId, approved: !!r.ok,
      reason: r.ok ? `فتح ${signal.side === "long" ? "شراء" : "بيع"} بـ${res.sizeQuote.toFixed(2)}$ (انزلاق ${r.slipBps} نقطة أساس)${res.sizeScale && res.sizeScale < 1 ? " — نصف الحجم بسبب الارتباط" : ""}` : r.error,
      checks: res.checks, size: res.sizeQuote, score: candidate.score,
    });
    if (!r.ok) return { status: "rejected", text: r.error || "التنفيذ رفض الأمر" };
    return {
      status: "opened",
      text: `فتح ${signal.side === "long" ? "شراء" : "بيع"} بـ${res.sizeQuote.toFixed(2)}$${res.sizeScale && res.sizeScale < 1 ? " (نصف الحجم بسبب الارتباط)" : ""}`,
    };
  }

  // Attach the real outcome to the decision that produced it, so an "accepted"
  // line can never sit there without saying what happened next.
  markDecision(decisionId, status, text) {
    if (!decisionId) return;
    const d = (this.state.decisions || []).find((x) => x.id === decisionId);
    if (!d) return;
    d.outcome = status;
    d.outcomeText = text;
  }

  placeLimitOrder({ agentId, signal, sizeQuote, now, mode, regime }) {
    const open = (this.state.orders || []).filter((o) => o.status === "open");
    if (open.length >= MAX_OPEN_ORDERS) return { ok: false };
    const arr = this.candles[signal.sym];
    const idx = arr ? arr.length - 1 : -1;
    const atr = idx >= 0 ? this.series[signal.sym]?.atr?.[idx] : null;
    if (!atr) return { ok: false };
    const dir = signal.side === "long" ? -1 : 1; // wait for a better price
    const price = signal.entry + dir * LIMIT_OFFSET_ATR * atr;
    if (price <= 0) return { ok: false };
    if ((this.state.orders || []).some((o) => o.status === "open" && o.sym === signal.sym && o.agentId === agentId)) return { ok: false };
    const order = {
      id: uid("ord"),
      agentId,
      sym: signal.sym,
      side: signal.side,
      type: "limit",
      price,
      stop: signal.stop,
      target: signal.target,
      sizeQuote,
      createdAt: now,
      expiresAt: now + ORDER_TTL_CANDLES * INTERVAL_MS,
      status: "open",
      reason: signal.reason,
      strength: signal.strength,
      mode,
      regime,
    };
    this.state.orders.push(order);
    if (this.state.orders.length > 200) {
      const openOnes = this.state.orders.filter((o) => o.status === "open");
      const recent = this.state.orders.slice(-200);
      const seen = new Set();
      this.state.orders = [...openOnes, ...recent].filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)));
    }
    this.bumpAgentStat(agentId, "orders");
    return { ok: true, order, offsetPct: (Math.abs(price - signal.entry) / signal.entry) * 100 };
  }

  checkOrders(sym, candle, now) {
    for (const o of this.state.orders || []) {
      if (o.status !== "open" || o.sym !== sym) continue;
      if (now > o.expiresAt) {
        o.status = "expired";
        const text = `أمر محدود عند ${o.price.toFixed(4)} انتهت صلاحيتو بلا تنفيذ (السعر ما وصلوش).`;
        this.pushRiskLog({ t: now, sym, agentId: o.agentId, approved: false, reason: text });
        this.markDecision(o.decisionId, "expired", text);
        this.pushDecisions([{ t: now, sym, agentId: o.agentId, side: o.side, kind: "order-expired", accepted: false, marker: true, id: `d-${now}-exp-${o.id}`, text }]);
        continue;
      }
      const touched = o.side === "long" ? candle.l <= o.price : candle.h >= o.price;
      if (!touched) continue;
      this.fillOrder(o, o.price, now);
    }
  }

  checkOrdersLive(now) {
    for (const o of this.state.orders || []) {
      if (o.status !== "open") continue;
      const px = this.prices[o.sym];
      if (px == null) continue;
      if (now > o.expiresAt) {
        o.status = "expired";
        const text = `أمر محدود عند ${o.price.toFixed(4)} انتهت صلاحيتو بلا تنفيذ (السعر ما وصلوش).`;
        this.markDecision(o.decisionId, "expired", text);
        this.pushDecisions([{ t: now, sym: o.sym, agentId: o.agentId, side: o.side, kind: "order-expired", accepted: false, marker: true, id: `d-${now}-exp-${o.id}`, text }]);
        continue;
      }
      const touched = o.side === "long" ? px <= o.price : px >= o.price;
      if (touched) this.fillOrder(o, o.price, now);
    }
  }

  fillOrder(o, price, now) {
    const as = this.state.agents[o.agentId];
    if (!as) { o.status = "canceled"; return; }
    const signal = {
      sym: o.sym, side: o.side, entry: price, stop: o.stop, target: o.target,
      reason: o.reason, strength: o.strength, kind: "trade", agentId: o.agentId,
    };
    const res = checkEntry({
      settings: this.state.settings, risk: this.state.risk, signal, agentState: as,
      agentEquity: agentEquity(as, this.prices), prices: this.prices, openPositions: this.openPositions(),
      bookEquity: this.bookEquity(), bookCash: this.state.book?.cash ?? 0,
      corrWithOpen: correlationWithOpen(signal, this.openPositions(), this.returnsMap()),
      corrProfile: correlationProfile(signal, this.openPositions(), this.returnsMap()),
      lastCandleTime: this.lastCandleTime(), now, returnsBySymbol: this.returnsMap(),
    });
    if (!res.approved) {
      o.status = "canceled";
      this.markDecision(o.decisionId, "rejected", `الأمر المحدود تلغى وقت التنفيذ: ${res.reason}`);
      this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: false, reason: `أمر محدود تلغى وقت التنفيذ: ${res.reason}` });
      return;
    }
    const r = openPosition({
      agentState: as, book: this.state.book, signal, sizeQuote: Math.min(res.sizeQuote, o.sizeQuote), refPrice: price,
      depth: this.depth[o.sym] || null, now, mode: o.mode, feeBps: this.state.settings.risk.feeBps, regime: o.regime,
    });
    if (r.ok) {
      o.status = "filled";
      o.filledAt = now;
      o.fillPrice = r.fillPrice;
      this.markDecision(o.decisionId, "opened", `أمر محدود تنفّذ عند ${r.fillPrice.toFixed(4)} (${r.position?.notional?.toFixed(2) ?? "?"}$)`);
      this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: true, reason: `أمر محدود تنفّذ عند ${r.fillPrice.toFixed(4)}.` });
    } else {
      o.status = "canceled";
    }
  }

  cancelOrder(id, now = this.clock()) {
    const o = (this.state.orders || []).find((x) => x.id === id);
    if (!o || o.status !== "open") return { ok: false };
    o.status = "canceled";
    this.markDecision(o.decisionId, "canceled", "المستخدم لغى الأمر المحدود.");
    this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: false, reason: "المستخدم لغى الأمر المحدود." });
    this.save();
    return { ok: true };
  }

  afterStep(now, recordCurve) {
    this.markPositions(now);
    const totalEq = totalEquity(this.state.agents, this.prices);
    const { events } = updateRiskState(this.state.risk, { totalEq, dayKeyNow: dayKey(now), now });
    const halts = applyHalts(this.state.risk, this.state.settings, { totalEq, now });
    for (const e of [...events, ...halts]) this.pushRiskLog({ t: now, kind: e.kind, text: e.text });
    if (recordCurve) {
      const last = this.state.equityCurve[this.state.equityCurve.length - 1];
      if (!last || now - last[0] >= 60000) {
        this.state.equityCurve.push([now, round(totalEq, 4)]);
        if (this.state.equityCurve.length > 1500) this.state.equityCurve = this.state.equityCurve.slice(-1500);
      }
    }
    // rebalance on closed candles, not on symbol-candle steps (12 symbols would
    // otherwise fire it every 8 candles instead of every 96)
    if (this.state.engine.candlesSeen > 0 && this.state.engine.candlesSeen % 96 === 0 && now - (this.state.allocation.lastRun || 0) > 3600000) {
      this.rebalance(now);
      this.maybePropose(now);
    }
    this.state.updatedAt = this.clock();
  }

  // ---------- adaptive capital allocation: real cash moves between agents ----------
  rebalance(now) {
    if (!this.state.settings.autoRebalance) return;
    const snaps = this.snapshots();
    const total = sum(Object.values(snaps).map((s) => s.capitalBase));
    const { allocation, changes, note } = computeAllocation({
      snapshots: snaps,
      current: this.state.allocation.current,
      totalCapital: total,
      now,
    });
    this.state.allocation.current = allocation;
    this.state.allocation.lastRun = now;
    const applied = [];
    for (const ch of changes) {
      const donor = this.state.agents[ch.from];
      const recv = this.state.agents[ch.to];
      const free = Math.max(0, (donor.capitalBase ?? donor.initial ?? 0) - 1);
      const amount = Math.min(ch.amount, free);
      if (amount < 0.05) {
        this.state.allocation.log.push({ t: now, text: `تحويل ${ch.from} → ${ch.to} مؤجل: الرصيد الحر ${free.toFixed(2)}$.` });
        continue;
      }
      donor.capitalBase = Math.max(0.01, (donor.capitalBase || donor.initial) - amount);
      recv.capitalBase = (recv.capitalBase || recv.initial) + amount;
      applied.push({ t: now, from: ch.from, to: ch.to, amount: round(amount, 2), reason: ch.reason });
      this.state.allocation.log.push({ t: now, text: ch.reason });
    }
    if (applied.length) this.state.allocation.log.push({ t: now, text: `تطبيق: ${applied.map((a) => `${a.amount}$ ${a.from}→${a.to}`).join("، ")}` });
    else this.state.allocation.log.push({ t: now, text: note });
    if (this.state.allocation.log.length > 120) this.state.allocation.log = this.state.allocation.log.slice(-120);
  }

  maybePropose(now) {
    const learns = this.learnings();
    const pending = this.state.proposals.filter((p) => p.status === "pending");
    if (pending.length >= 3) return;
    const btc = this.candles["BTC/USDT"];
    for (const [id, l] of Object.entries(learns)) {
      if (!l.degrading) continue;
      if ((this.state.proposals || []).some((p) => p.agentId === id && p.status === "pending")) continue;
      let sandbox = null;
      try {
        if (btc?.length) sandbox = testVariant(btc, { stopMult: 1.9, targetMult: 2.6 });
      } catch (e) { sandbox = null; }
      this.state.proposals.push(makeProposal({ agentId: id, learning: l, sandbox, now }));
      if (this.state.proposals.length > 30) this.state.proposals = this.state.proposals.slice(-30);
    }
  }

  approveProposal(id) {
    const p = this.state.proposals.find((x) => x.id === id);
    if (!p || p.status !== "pending") return { ok: false };
    const as = this.state.agents[p.agentId];
    if (!as) return { ok: false };
    as.params = { ...(as.params || {}), ...p.params };
    p.status = "approved";
    p.decidedAt = this.clock();
    this.pushRiskLog({ t: this.clock(), kind: "params", text: `${p.agentId}: تطبيق تعديل «${p.label}» بموافقة المستخدم.` });
    this.save();
    return { ok: true };
  }

  rejectProposal(id) {
    const p = this.state.proposals.find((x) => x.id === id);
    if (!p || p.status !== "pending") return { ok: false };
    p.status = "rejected";
    p.decidedAt = this.clock();
    this.save();
    return { ok: true };
  }

  // ---------- live ----------
  async tickLive() {
    if (!this.primary) return this.view();
    const now = this.clock();
    const symbols = this.symbols();
    try {
      const t = await this.fx.fetchTickers(this.primary, symbols);
      if (Object.keys(t).length) {
        this.tickers = { ...this.tickers, ...t };
        for (const [k, v] of Object.entries(t)) if (v.last > 0) this.prices[k] = v.last;
        this.tickerAt = now;
      }
    } catch (e) {
      this.lastError = "أسعار: " + (e.message || e);
    }
    if (now - this.crossAt > 60000) {
      this.cross = await this.fx.fetchCrossPrices(symbols, this.healthyIds());
      this.crossAt = now;
    }
    if (now - this.sentimentAt > 600000) {
      this.sentiment = await this.fx.fetchSentiment(symbols);
      this.sentimentAt = now;
    }
    const need = new Set(this.openPositions().map((p) => p.sym));
    for (const sym of need) {
      if (!this.depthAt[sym] || now - this.depthAt[sym] > 45000) {
        try {
          this.depth[sym] = await this.fx.fetchDepth(this.primary, sym);
          this.depthAt[sym] = now;
        } catch (e) { /* book unavailable: fills fall back to the model */ }
      }
    }
    this.checkLiveStops(now);
    this.checkOrdersLive(now);
    this.updateSpreadPositions(now);
    if (now - (this.lastLiveEval || 0) > 90000) {
      this.lastLiveEval = now;
      this.evaluateLive(now);
    }
    this.liveTicks += 1;
    await this.refreshCandlesIfDue(now);
    this.afterStep(now, false);
    this.maybeSave();
    this.emit();
    return this.view();
  }

  // Agents flagged needsLive (the arbitrage scanner) only make sense on live
  // cross-venue prices, so they are evaluated here instead of on closed candles.
  evaluateLive(now) {
    const regime = this.currentRegime();
    const snaps = this.snapshots();
    const learns = this.learnings();
    const returns = this.returnsMap();
    const open = this.openPositions();
    const candidates = [];
    for (const s of this.symbols()) {
      const arr = this.candles[s.sym];
      if (!arr?.length) continue;
      const idx = arr.length - 1;
      const ctx = this.makeCtx(s.sym, idx, true);
      if (!ctx) continue;
      for (const agent of AGENTS) {
        if (!agent.needsLive) continue;
        let sig = null;
        try {
          sig = agent.analyze(ctx);
        } catch (e) {
          this.lastError = `${agent.id}: ${e.message || e}`;
          continue;
        }
        if (!sig) continue;
        const signal = { ...sig, sym: s.sym, agentId: agent.id };
        this.bumpAgentStat(agent.id, "signals");
        candidates.push({
          agentId: agent.id, signal, agentSnapshot: snaps[agent.id],
          learningWeight: learns[agent.id].weight,
          volQuote: this.volQuote(s.sym),
          corrWithOpen: correlationWithOpen(signal, open, returns),
        });
      }
    }
    if (!candidates.length) return;
    const { accepted, decisions } = orchestrate({
      candidates, regime, settings: this.state.settings, openPositions: open, now, cooldowns: this.cooldowns,
    });
    this.pushDecisions(decisions);
    for (const d of decisions) {
      if (!d.agentId) continue;
      if (d.accepted) this.bumpAgentStat(d.agentId, "accepted");
      else this.bumpAgentStat(d.agentId, "rejected", d.text);
    }
    for (const acc of accepted) {
      const res = this.tryOpen(acc, now, "live", regime) || { status: "rejected", text: "بلا نتيجة" };
      this.markDecision(acc.decisionId, res.status, res.text);
    }
  }

  bumpAgentStat(agentId, key, extra) {
    const stats = (this.state.stats.agentStats = this.state.stats.agentStats || {});
    const a = (stats[agentId] = stats[agentId] || { signals: 0, accepted: 0, rejected: 0, orders: 0, lastReject: null });
    a[key] = (a[key] || 0) + 1;
    if (extra) a.lastReject = extra;
  }

  checkLiveStops(now) {
    for (const as of Object.values(this.state.agents)) {
      for (const pos of as.positions.filter((p) => p.kind !== "spread")) {
        const px = this.prices[pos.sym];
        if (!px) continue;
        const atr = this.series[pos.sym]?.atr?.[this.candles[pos.sym]?.length - 1];
        updateTrailing(pos, { c: px, h: px, l: px }, atr);
        let hit = null;
        if (pos.side === "long") {
          if (px <= pos.stop) hit = { reason: "وقف الخسارة", price: Math.min(px, pos.stop) };
          else if (pos.target && px >= pos.target) hit = { reason: "الهدف", price: pos.target };
        } else {
          if (px >= pos.stop) hit = { reason: "وقف الخسارة", price: Math.max(px, pos.stop) };
          else if (pos.target && px <= pos.target) hit = { reason: "الهدف", price: pos.target };
        }
        if (!hit) continue;
        const trade = closePosition({
          agentState: as, book: this.state.book, pos, refPrice: hit.price, depth: this.depth[pos.sym] || null, now,
          exitReason: hit.reason + " (لحظي)", feeBps: this.state.settings.risk.feeBps,
        });
        this.onTradeClosed(as, trade, now);
      }
    }
  }

  updateSpreadPositions(now) {
    if (!this.cross) return;
    for (const as of Object.values(this.state.agents)) {
      for (const pos of as.positions.filter((p) => p.kind === "spread")) {
        const venues = this.cross[pos.sym];
        if (!venues) continue;
        const rows = Object.entries(venues).filter(([, q]) => q?.bid > 0 && q?.ask > 0);
        if (rows.length < 2) continue;
        let bestBid = null, bestAsk = null;
        for (const [v, q] of rows) {
          if (!bestBid || q.bid > bestBid.price) bestBid = { v, price: q.bid };
          if (!bestAsk || q.ask < bestAsk.price) bestAsk = { v, price: q.ask };
        }
        const grossPct = ((bestBid.price - bestAsk.price) / bestAsk.price) * 100;
        const net = grossPct - 0.2 - 0.05;
        pos.curNetPct = net;
        const age = now - pos.entryTime;
        const widened = net < pos.entryNetPct - 0.35;
        const closed = net < 0.03 || age > 8 * INTERVAL_MS || widened || bestBid.v === bestAsk.v;
        if (!closed) continue;
        const trade = closePosition({
          agentState: as, pos, refPrice: this.prices[pos.sym] || pos.entryPrice, depth: null, now,
          exitReason: widened ? "الفرق اتسع" : net < 0.03 ? "الفرق تقلص" : "مدة انتهت",
          feeBps: this.state.settings.risk.feeBps, exitNetPct: net,
        });
        this.onTradeClosed(as, trade, now);
      }
    }
  }

  async refreshCandlesIfDue(now) {
    const last = this.lastCandleTime();
    if (last && now < last + INTERVAL_MS + 20000) return;
    if (this.candleFetchAt && now - this.candleFetchAt < 30000) return;
    this.candleFetchAt = now;
    try {
      await this.refreshAll({});
      this.replay();
    } catch (e) {
      this.lastError = "شموع: " + (e.message || e);
    }
  }

  // ---------- misc ----------
  lastCandleTime() {
    const vals = Object.values(this.state.engine.lastCandle || {});
    return vals.length ? Math.max(...vals) : null;
  }

  logGap(sym, gapCandles, fromT, toT) {
    this.state.engine.gaps.push({ sym, candles: gapCandles, fromT, toT, at: this.clock() });
    if (this.state.engine.gaps.length > 40) this.state.engine.gaps = this.state.engine.gaps.slice(-40);
    this.pushRiskLog({
      t: this.clock(), kind: "gap",
      text: `فجوة داتا فـ${sym}: ${gapCandles} شمعة (${Math.round((gapCandles * INTERVAL_MS) / 3600000)} ساعة) ما تعاودتش.`,
    });
  }

  // One line per open position per candle, written BEFORE anything is executed, so a
  // crash cannot lose the reason a position was held or closed. The schema is fixed:
  // the daily report parses exactly these fields.
  //   {t, agentId, sym, side, mark, stop, target, distStopPct, distTargetPct, decision, reason}
  logExitLine({ now, pos, mark, decision, reason }) {
    const dir = pos.side === "long" ? 1 : -1;
    const line = {
      t: now,
      agentId: pos.agentId,
      sym: pos.sym,
      side: pos.side,
      mark: round(mark, 8),
      stop: pos.stop ?? null,
      target: pos.target ?? null,
      distStopPct: pos.stop ? round(((mark - pos.stop) / mark) * 100 * dir, 3) : null,
      distTargetPct: pos.target ? round(((pos.target - mark) / mark) * 100 * dir, 3) : null,
      decision: decision === "exit" ? "exit" : "hold",
      reason: String(reason || "").slice(0, 160),
    };
    this.state.exitLog = this.state.exitLog || [];
    this.state.exitLog.push(line);
    if (this.state.exitLog.length > 2000) this.state.exitLog = this.state.exitLog.slice(-2000);
    return line;
  }

  // Mark every open position to the current price: what it is worth, how far the
  // stop and the target are, and how long it has been held. Without this the fields
  // stay at their entry values and every distance has to be computed by hand.
  markPositions(at = this.clock()) {
    for (const as of Object.values(this.state.agents)) {
      for (const p of as.positions) {
        const px = this.prices[p.sym] ?? p.entryPrice;
        const unreal = positionUnrealized(p, px);
        const dir = p.side === "long" ? 1 : -1;
        p.mark = px;
        p.markAt = at;
        p.refPrice = px; // last price this position was valued at
        p.unrealized = round(unreal, 6);
        p.unrealizedPct = p.notional ? round((unreal / p.notional) * 100, 3) : 0;
        // the same two fields mean the same thing for every position: the net percent
        // at entry and the net percent now. Spreads carry the spread net, trades carry
        // the PnL percent, which starts at zero by definition.
        if (p.kind !== "spread") {
          // null stays null on purpose: a position opened before the fee convention has no
          // recorded entry cost, and a 0 here would claim the cost was measured when it was not.
          p.curNetPct = p.unrealizedPct;
        }
        // the same field names the exit log uses, so a report reads one vocabulary
        p.distStopPct = p.stop ? round(((px - p.stop) / px) * 100 * dir, 3) : null;
        p.distTargetPct = p.target ? round(((p.target - px) / px) * 100 * dir, 3) : null;
        p.hoursHeld = round(Math.max(0, (at - p.entryTime) / 3600000), 2);
      }
    }
  }

  // A refused entry still has a price, a stop and a target: follow it forward in
  // the same units as a real trade (R, and dollars at the same risk per trade) so
  // the cost of refusing is measured instead of argued about.
  pushShadow({ signal, agentId, reason, now }) {
    if (!signal || !Number.isFinite(signal.entry) || !Number.isFinite(signal.stop)) return null;
    const stopDist = Math.abs(signal.entry - signal.stop);
    if (!(stopDist > 0)) return null;
    const equity = this.bookEquity();
    const riskUsd = (equity * (this.state.settings.risk.perTradePct || 0.5)) / 100;
    const qty = riskUsd / stopDist;
    const shadow = {
      id: `sh-${now}-${agentId}-${signal.sym}-${(this.state.shadow?.open?.length || 0)}`,
      t: now, candle: now - INTERVAL_MS, agentId, sym: signal.sym, side: signal.side,
      entry: signal.entry, stop: signal.stop, target: signal.target,
      qty, notional: round(qty * signal.entry, 4), riskUsd: round(riskUsd, 4),
      reason: String(reason || "").slice(0, 180), bars: 0, status: "open",
    };
    this.state.shadow = this.state.shadow || { open: [], closed: [], totals: { closed: 0, wins: 0, losses: 0, sumR: 0, sumUsd: 0, open: 0 } };
    this.state.shadow.open.push(shadow);
    if (this.state.shadow.open.length > 200) this.state.shadow.open = this.state.shadow.open.slice(-200);
    return shadow;
  }

  // Walk the open counterfactuals one candle forward and close the ones the candle
  // resolved (stop, target, or the 24-candle horizon).
  markShadows(group, now) {
    const sh = this.state.shadow;
    if (!sh || !sh.open?.length) return;
    const bySym = new Map(group.map((g) => [g.sym, this.candles[g.sym][g.idx]]));
    const feeR = (bps, stopPct) => (bps * 2 / 10000) / Math.max(stopPct, 1e-9);
    const stillOpen = [];
    for (const s of sh.open) {
      const c = bySym.get(s.sym);
      s.bars = (s.bars || 0) + (c ? 1 : 0);
      if (!c) { stillOpen.push(s); continue; }
      const stopPct = Math.abs(s.entry - s.stop) / s.entry;
      const fees = s.notional * ((this.state.settings.risk.feeBps || 10) * 2 / 10000);
      let exit = null, why = null;
      if (s.side === "long") {
        if (c.l <= s.stop) { exit = s.stop; why = "وقف الخسارة"; }
        else if (c.h >= s.target) { exit = s.target; why = "الهدف"; }
      } else {
        if (c.h >= s.stop) { exit = s.stop; why = "وقف الخسارة"; }
        else if (c.l <= s.target) { exit = s.target; why = "الهدف"; }
      }
      if (!exit && s.bars >= 24) { exit = c.c; why = "أفق 24 شمعة"; }
      if (!exit) { stillOpen.push(s); continue; }
      const dir = s.side === "long" ? 1 : -1;
      const gross = (exit - s.entry) * dir * s.qty;
      const pnl = gross - fees;
      s.status = "closed"; s.exit = exit; s.exitWhy = why; s.exitT = now;
      s.pnl = round(pnl, 4); s.r = s.riskUsd > 0 ? round(pnl / s.riskUsd, 3) : null;
      sh.closed.push(s);
      sh.totals.closed += 1;
      if (pnl > 0) sh.totals.wins += 1; else sh.totals.losses += 1;
      sh.totals.sumR = round(sh.totals.sumR + (s.r || 0), 3);
      sh.totals.sumUsd = round(sh.totals.sumUsd + pnl, 4);
    }
    sh.open = stillOpen;
    sh.totals.open = stillOpen.length;
    if (sh.closed.length > 400) sh.closed = sh.closed.slice(-400);
  }

  pushDecisions(list) {
    for (const d of list) this.state.decisions.push(d);
    if (this.state.decisions.length > 600) this.state.decisions = this.state.decisions.slice(-600);
  }

  pushRiskLog(entry) {
    this.state.riskLog.push(entry);
    if (this.state.riskLog.length > 600) this.state.riskLog = this.state.riskLog.slice(-600);
  }

  maybeSave() {
    const now = this.clock();
    if (now - this.savedAt < 20000) return;
    this.save();
  }

  save() {
    this.savedAt = this.clock();
    this.state.updatedAt = this.savedAt;
    try {
      this.storage?.save?.(this.state);
    } catch (e) {
      this.lastError = "تخزين: " + (e.message || e);
    }
  }

  updateSettings(patch) {
    const s = this.state.settings;
    if (patch.risk) s.risk = clampRisk({ ...s.risk, ...patch.risk });
    if (patch.capitalPerAgent != null) s.capitalPerAgent = clamp(+patch.capitalPerAgent, 1, 1000);
    if (patch.emergencyStop != null) s.emergencyStop = !!patch.emergencyStop;
    if (patch.autoRebalance != null) s.autoRebalance = !!patch.autoRebalance;
    if (patch.sourcePreference) {
      s.sourcePreference = patch.sourcePreference;
      const next = this.choosePrimary();
      if (next && next !== this.primary) {
        this.primary = next;
        this.refreshAll({ initial: true }).then(() => { this.replay(); this.save(); this.emit(); });
      }
    }
    this.save();
    this.emit();
  }

  setEmergencyStop(on, why = "المستخدم ضغط الإيقاف الطارئ") {
    this.state.settings.emergencyStop = !!on;
    if (on) {
      this.state.risk.halted = true;
      this.state.risk.haltKind = "manual";
      this.state.risk.haltReason = why;
      this.pushRiskLog({ t: this.clock(), kind: "halt", text: why });
    } else {
      this.state.risk.halted = false;
      this.state.risk.haltKind = null;
      this.state.risk.haltReason = null;
      this.pushRiskLog({ t: this.clock(), kind: "resume", text: "الإيقاف تحيّد من طرف المستخدم." });
    }
    this.save();
    this.emit();
  }

  reset(initialCapital) {
    const capital = initialCapital ?? this.state.settings.capitalPerAgent;
    const keepSettings = { ...this.state.settings, capitalPerAgent: capital };
    this.state = freshState();
    this.state.settings = { ...keepSettings, risk: clampRisk(keepSettings.risk) };
    const total = capital * AGENTS.length;
    this.state.book = { cash: total, opened: this.clock() };
    for (const as of Object.values(this.state.agents)) {
      as.cash = 0;               // attribution only: the book holds the money
      as.capitalBase = capital;
      as.initial = capital;
    }
    this.state.allocation.current = allocateEvenly(Object.keys(this.state.agents), total);
    this.state.risk = createRiskState(total, this.clock());
    this.state.stats.startedAt = this.clock();
    this.candles = {};
    this.series = {};
    this.prices = {};
    this.cooldowns = {};
    this.save();
    return this.refreshAll({ initial: true }).then(() => {
      this.replay();
      this.save();
      this.emit();
      return this.view();
    });
  }

  // Read-only display of the state the scheduled runner wrote. Nothing here trades:
  // it only fills marks so the numbers on screen are current.
  async hydrate(state) {
    this.state = migrate(state);
    this.sources = { primary: "okx", sources: { okx: { ok: true } } };
    this.primary = "okx";
    try {
      const t = await this.fx.fetchTickers("okx", this.symbols());
      for (const [k, v] of Object.entries(t || {})) if (v && v.last > 0) this.prices[k] = v.last;
      this.tickerAt = this.clock();
    } catch (e) { /* marks stay at entry price; the ledger itself is untouched */ }
    this.hydrated = true;
    this.readOnly = true; // displaying a ledger this device did not produce
    this.emit();
    return this.view();
  }

  async adoptState(state) {
    this.state = migrate(state);
    this.candles = {};
    this.series = {};
    this.prices = {};
    this.cooldowns = {};
    this.save();
    await this.refreshAll({ initial: true });
    this.replay();
    this.save();
    this.emit();
    return this.view();
  }

  // ---------- market scanner ----------
  scannerRows() {
    const regime = this.currentRegime();
    return this.symbols().map((s) => {
      const arr = this.candles[s.sym] || [];
      const i = arr.length - 1;
      const ser = this.series[s.sym];
      const price = this.prices[s.sym] ?? (i >= 0 ? arr[i].c : 0);
      const chg24 = i >= 96 && arr[i - 96] ? ((price / arr[i - 96].c) - 1) * 100 : null;
      const volQuote = this.volQuote(s.sym);
      const atrPct = ser?.atrPct?.[i] ?? null;
      const volZ = ser?.volZ?.[i] ?? null;
      const liq = clamp(Math.log10(Math.max(volQuote, 1e6) / 1e6) / 1.7, 0, 1);
      const enough = arr.length >= 210;
      const liquid = volQuote >= 5_000_000;
      const reasons = [];
      if (!enough) reasons.push(`داتا ناقصة (${arr.length} شمعة من 210)`);
      if (!liquid) reasons.push("سيولة ضعيفة (أقل من 5 مليون$)");
      return {
        sym: s.sym, price, chg24, volQuote, atrPct, volZ, liq,
        candles: arr.length, eligible: enough && liquid, reasons, regime,
      };
    });
  }

  // ---------- view model for the UI ----------
  view() {
    const snaps = this.snapshots();
    const learns = this.learnings();
    const totalCapital = sum(Object.values(snaps).map((s) => s.capitalBase));
    const equity = totalEquity(this.state.agents, this.prices);
    const trades = [];
    for (const as of Object.values(this.state.agents)) for (const t of as.trades) trades.push(t);
    trades.sort((a, b) => b.exitTime - a.exitTime);
    const closed = trades.length;
    const wins = trades.filter((t) => t.pnl > 0).length;
    const positions = this.openPositions().map((p) => {
      const px = this.prices[p.sym] ?? p.entryPrice;
      const unreal = p.kind === "spread"
        ? (p.notional * ((p.curNetPct ?? p.entryNetPct) - p.entryNetPct)) / 100
        : p.side === "long" ? (px - p.entryPrice) * p.qty : (p.entryPrice - px) * p.qty;
      return { ...p, mark: px, unrealized: unreal, unrealPct: p.notional ? (unreal / p.notional) * 100 : 0 };
    });
    const last = this.lastCandleTime();
    const fresh = dataFresh(last, this.clock(), this.state.settings);
    return {
      mode: "paper",
      now: this.clock(),
      timeframe: INTERVAL,
      timeframeChange: this.state.engine.previousTimeframe
        ? { from: this.state.engine.previousTimeframe, to: INTERVAL, at: this.state.engine.timeframeChangedAt, archivedTrades: this.state.engine.archiveTrades || 0 }
        : null,
      archive: this.state.archive || null,
      source: this.primary,
      sources: this.sources,
      errors: this.fetchErrors,
      lastError: this.lastError,
      lastCandleTime: last,
      dataAgeMin: fresh.ageMin,
      dataFresh: fresh.fresh,
      tickerAt: this.tickerAt || null,
      hydrated: !!this.hydrated,
      readOnly: !!this.readOnly,
      localOnly: !!this.localOnly,
      noScheduledLedger: !!this.noScheduledLedger,
      sentiment: this.sentiment,
      expGate: this.expGate,
      settings: this.state.settings,
      risk: this.state.risk,
      totals: {
        capital: totalCapital,
        equity,
        pnl: equity - totalCapital,
        returnPct: totalCapital ? ((equity - totalCapital) / totalCapital) * 100 : 0,
        trades: closed,
        winRate: closed ? (wins / closed) * 100 : 0,
        openPositions: positions.length,
        activeAgents: Object.values(snaps).filter((s) => !s.halted).length,
        unrealized: positions.reduce((a, p) => a + p.unrealized, 0),
        fees: sum(trades.map((t) => t.fees)),
      },
      agents: snaps,
      exitLog: (this.state.exitLog || []).slice(-40),
      shadow: {
        totals: this.state.shadow?.totals || { closed: 0, wins: 0, losses: 0, sumR: 0, sumUsd: 0, open: 0 },
        open: (this.state.shadow?.open || []).length,
        recent: (this.state.shadow?.closed || []).slice(-5),
      },
      learnings: learns,
      learningSummary: learningSummary(learns),
      positions,
      trades: trades.slice(0, 120),
      decisions: [...this.state.decisions].reverse().slice(0, 80),
      riskLog: [...this.state.riskLog].reverse().slice(0, 60),
      allocation: {
        ...this.state.allocation,
        // always show the money each agent actually manages
        current: Object.fromEntries(Object.entries(this.state.agents).map(([id, as]) => [id, as.capitalBase ?? as.initial])),
      },
      orders: [...(this.state.orders || [])].reverse(),
      prices: { ...this.prices },
      agentStats: this.state.stats.agentStats || {},
      scanner: this.scannerRows(),
      equityCurve: this.state.equityCurve,
      proposals: [...this.state.proposals].reverse(),
      gaps: this.state.engine.gaps || [],
      engineStats: {
        processed: this.state.engine.processed,
        replayCandles: this.state.engine.replayCandles || 0,
        liveTicks: this.liveTicks,
        startedAt: this.state.stats.startedAt,
        boots: this.state.stats.boots,
        candlesLoaded: this.hydrated ? this.symbols().length : Object.keys(this.candles).length,
        universe: this.symbols().map((s) => s.sym),
      },
    };
  }
}


// Everything the paper ledger accumulated under one timeframe, kept as evidence
// instead of being silently deleted when the timeframe changes.
export function archiveLedger(state, timeframe) {
  const agents = {};
  let trades = 0, pnl = 0, fees = 0, wins = 0;
  for (const [id, as] of Object.entries(state.agents || {})) {
    const list = (as.trades || []).map((t) => ({ ...t }));
    agents[id] = { cash: as.cash, capitalBase: as.capitalBase, trades: list };
    for (const t of list) {
      trades += 1;
      pnl += Number(t.pnl) || 0;
      fees += Number(t.fees) || 0;
      if ((Number(t.pnl) || 0) > 0) wins += 1;
    }
  }
  return {
    archivedAt: new Date().toISOString(),
    timeframe,
    reason: "decision timeframe changed",
    totals: { trades, pnl: round(pnl, 4), fees: round(fees, 4), winRate: trades ? round((wins / trades) * 100, 1) : 0 },
    agents,
    equityCurve: (state.equityCurve || []).slice(-500),
    decisions: (state.decisions || []).slice(-200),
    orders: state.orders || [],
  };
}

function migrate(state) {
  const fresh = freshState();
  const merged = { ...fresh, ...state, v: STATE_VERSION };
  merged.settings = { ...fresh.settings, ...(state.settings || {}) };
  merged.settings.risk = clampRisk(merged.settings.risk || {});
  for (const a of AGENTS) {
    if (!merged.agents[a.id]) merged.agents[a.id] = createAgentState(a.id, merged.settings.capitalPerAgent);
    const as = merged.agents[a.id];
    if (as.capitalBase == null) as.capitalBase = as.initial ?? merged.settings.capitalPerAgent;
  }
  // decisions written by an older build never recorded what happened after them:
  // say so plainly instead of leaving an "accepted" line that explains nothing
  merged.decisions = (Array.isArray(state.decisions) ? state.decisions : []).map((d) =>
    d && d.agentId && d.accepted === true && !d.outcome && !d.marker
      ? { ...d, outcome: "legacy", outcomeText: "قرار من نسخة قديمة: ما تسجلش شنو وقع من بعدو" }
      : d
  );
  merged.engine = { ...fresh.engine, ...(state.engine || {}) };
  // A saved candle cursor only means something for the timeframe that wrote it.
  // When the decision timeframe changes (15m → 4H), the old cursor would block
  // every new candle until one opens after it, so the replay starts clean.
  const savedInterval = state.engine && state.engine.interval;
  // the cursor is only meaningful for the timeframe that wrote it: a saved 15m
  // timestamp is not aligned to a 4H bar, so it can never match a 4H candle
  const cursorOffGrid = Object.values(merged.engine.lastCandle || {}).some((t) => !Number.isFinite(t) || t % INTERVAL_MS !== 0);
  // ledgerEra names the timeframe the live paper ledger belongs to. A save from an
  // older era is archived once and the live numbers restart clean.
  const savedEra = state.ledgerEra;
  merged.ledgerEra = INTERVAL;
  if (savedEra !== INTERVAL || cursorOffGrid) {
    // The paper ledger belongs to the timeframe that produced it. Archiving it and
    // starting clean keeps the live numbers honest: what you see is 4H only.
    const previous = savedInterval || "15m";
    const archive = archiveLedger(state, previous);
    merged.archive = { last: archive, previous: (merged.archive && merged.archive.previous) || null };
    merged.agents = {};
    for (const a of AGENTS) merged.agents[a.id] = createAgentState(a.id, merged.settings.capitalPerAgent);
    const total = merged.settings.capitalPerAgent * AGENTS.length;
    merged.risk = createRiskState(total, Date.now());
    merged.allocation = { current: allocateEvenly(Object.keys(merged.agents), total), lastRun: 0, log: [] };
    merged.decisions = [];
    merged.riskLog = [];
    merged.orders = [];
    merged.equityCurve = [];
    merged.stats = { ...fresh.stats, boots: merged.stats.boots || 0, agentStats: {}, archiveNote: `تبديل الإطار: ${previous} → ${INTERVAL}` };
    merged.engine = {
      ...merged.engine,
      interval: INTERVAL,
      lastCandle: {},
      processed: 0,
      gaps: [],
      replayCandles: 0,
      previousTimeframe: previous,
      timeframeChangedAt: Date.now(),
      archiveTrades: archive.totals.trades,
    };
  }
  merged.orders = Array.isArray(state.orders) ? state.orders : [];
  merged.proposals = Array.isArray(state.proposals) ? state.proposals : [];
  merged.riskLog = Array.isArray(state.riskLog) ? state.riskLog : [];
  merged.equityCurve = Array.isArray(state.equityCurve) ? state.equityCurve : [];
  merged.stats = { ...fresh.stats, ...(state.stats || {}) };
  merged.stats.agentStats = merged.stats.agentStats || {};
  merged.allocation = { ...fresh.allocation, ...(state.allocation || {}) };
  merged.exitLog = Array.isArray(state.exitLog) ? state.exitLog : [];
  merged.shadow = {
    open: Array.isArray(state.shadow?.open) ? state.shadow.open : [],
    closed: Array.isArray(state.shadow?.closed) ? state.shadow.closed : [],
    totals: { closed: 0, wins: 0, losses: 0, sumR: 0, sumUsd: 0, open: 0, ...(state.shadow?.totals || {}) },
  };
  // A ledger written before the shared book kept the money inside the agents' wallets.
  // Convert once: the book inherits that cash (it already has the open exposure and the
  // fees taken out) and the agents keep only their attribution, which comes from trades.
  if (!state.book || typeof state.book !== "object") {
    const cashSum = Object.values(merged.agents).reduce((a, as) => a + (Number(as.cash) || 0), 0);
    merged.book = { cash: cashSum || merged.settings.capitalPerAgent * AGENTS.length, opened: Date.now(), migratedFrom: "per-agent wallets" };
  }
  for (const as of Object.values(merged.agents)) as.cash = 0; // attribution only
  // the traded universe is code-defined: a saved state must not keep a symbol we dropped
  merged.settings.universe = SYMBOLS.map((s) => s.sym);
  return merged;
}
~~~


## `src/execution.js` (201 سطر)

~~~js
// ===== execution.js — paper broker =====
// There is no live exchange call anywhere in this file. Orders are filled against
// the public order book when we have one (real depth → real slippage), and against a
// documented model when we do not (candle replay). Every fill records which one it was.

import { clamp, round, uid } from "./util.js";

export const FEE_BPS = 10;            // 0.10% taker, per side
export const MODEL_SLIP_BPS = 6;      // replay-mode slippage model

// Walk the book to price a market order of `notional` quote currency.
export function estimateFill(depth, side, notional, fallbackBps = MODEL_SLIP_BPS) {
  const levels = side === "long" ? depth?.asks : depth?.bids;
  if (!levels?.length) {
    return { bookUsed: false, slipBps: fallbackBps, price: null };
  }
  let remaining = notional;
  let spent = 0, qty = 0;
  let worst = levels[0][0];
  for (const [px, sz] of levels) {
    const levelNotional = px * sz;
    const take = Math.min(remaining, levelNotional);
    if (take <= 0) break;
    qty += take / px;
    spent += take;
    remaining -= take;
    worst = px;
    if (remaining <= 1e-9) break;
  }
  if (remaining > 0) {
    // not enough displayed liquidity: the rest fills at the worst visible price +0.2%
    const extraPx = worst * (side === "long" ? 1.002 : 0.998);
    qty += remaining / extraPx;
    spent += remaining;
    remaining = 0;
  }
  const avg = spent / qty;
  const ref = side === "long" ? levels[0][0] : levels[0][0];
  const slipBps = Math.abs((avg / ref - 1) * 10000);
  return { bookUsed: true, slipBps, price: avg };
}

export function applySlip(price, side, slipBps) {
  const f = slipBps / 10000;
  return side === "long" ? price * (1 + f) : price * (1 - f);
}

export function openPosition({ agentState, book, signal, sizeQuote, refPrice, depth, now, mode, feeBps = FEE_BPS, regime }) {
  const est = estimateFill(depth, signal.side, sizeQuote);
  const fillPrice = est.bookUsed ? est.price : applySlip(refPrice, signal.side, est.slipBps);
  const fee = (sizeQuote * feeBps) / 10000;
  const qty = sizeQuote / fillPrice;
  // a long pays for the position; a short receives the proceeds and posts margin
  const required = signal.side === "long" ? sizeQuote + fee : sizeQuote * 0.2 + fee;
  const cash = book ? book.cash : agentState.cash;
  if (cash < required) {
    return { ok: false, error: "الرصيد ما كافيش", need: required, have: cash };
  }
  const pos = {
    id: uid("pos"),
    agentId: agentState.agentId,
    sym: signal.sym,
    side: signal.side,
    kind: signal.kind || "trade",
    qty,
    notional: sizeQuote,
    entryPrice: fillPrice,
    refPrice,
    stop: signal.stop,
    target: signal.target,
    trailStop: null,
    entryTime: now,
    entryFee: fee,
    slipBps: round(est.slipBps, 2),
    bookUsed: est.bookUsed,
    entryReason: signal.reason,
    tags: signal.tags || [],
    strength: signal.strength,
    regime: regime || null,
    openedIn: mode,
    // Convention (documented in SOURCE.md): entryNetPct is the net percent at entry.
    // For a plain trade that is minus the entry fee, so the display shows what the entry
    // already cost instead of a flat zero that looks measured. curNetPct is the gross
    // percent now; the engine overwrites it from the mark on every run. The exit fee is
    // charged when the position closes, and realized P&L always uses prices and fees,
    // never these two fields. A position opened before this convention keeps null.
    entryNetPct: signal.kind === "spread" ? signal.meta?.entrySpread ?? 0 : (sizeQuote ? -((fee / sizeQuote) * 100) : null),
    curNetPct: signal.kind === "spread" ? signal.meta?.entrySpread ?? 0 : 0,
  };
  if (pos.kind === "spread") {
    pos.entryVenues = { buy: signal.meta?.buyVenue, sell: signal.meta?.sellVenue };
  }
  const delta = (signal.side === "long" ? -sizeQuote : sizeQuote) - fee;
  if (book) book.cash += delta; else agentState.cash += delta;
  agentState.positions.push(pos);
  return { ok: true, position: pos, fillPrice, slipBps: pos.slipBps };
}

export function closePosition({ agentState, book, pos, refPrice, depth, now, exitReason, feeBps = FEE_BPS, exitNetPct }) {
  let exitPrice = refPrice, slipBps = 0, bookUsed = false;
  if (pos.kind === "spread") {
    exitPrice = refPrice;
  } else {
    const est = estimateFill(depth, pos.side === "long" ? "short" : "long", pos.notional);
    exitPrice = est.bookUsed ? est.price : applySlip(refPrice, pos.side === "long" ? "short" : "long", est.slipBps);
    slipBps = est.slipBps;
    bookUsed = est.bookUsed;
  }
  const exitFee = (pos.notional * feeBps) / 10000;
  let gross;
  if (pos.kind === "spread") {
    const net = exitNetPct ?? pos.curNetPct ?? pos.entryNetPct;
    gross = (pos.notional * (net - pos.entryNetPct)) / 100;
  } else if (pos.side === "long") {
    gross = (exitPrice - pos.entryPrice) * pos.qty;
  } else {
    gross = (pos.entryPrice - exitPrice) * pos.qty;
  }
  const fees = pos.entryFee + exitFee;
  const pnl = gross - fees;
  // close out: a long gets its capital back plus the result, a short buys the position back
  const back = (pos.side === "long" ? pos.notional : -pos.notional) + gross - exitFee;
  if (book) book.cash += back; else agentState.cash += back;
  agentState.positions = agentState.positions.filter((p) => p.id !== pos.id);
  const trade = {
    id: pos.id,
    agentId: pos.agentId,
    sym: pos.sym,
    side: pos.side,
    kind: pos.kind,
    qty: pos.qty,
    notional: pos.notional,
    entryPrice: pos.entryPrice,
    exitPrice,
    stop: pos.stop,
    target: pos.target,
    fees,
    gross,
    pnl,
    pnlPct: pos.notional ? (pnl / pos.notional) * 100 : 0,
    entryTime: pos.entryTime,
    exitTime: now,
    durationMs: now - pos.entryTime,
    exitReason,
    entryReason: pos.entryReason,
    tags: pos.tags,
    regime: pos.regime,
    openedIn: pos.openedIn,
    slipBps: pos.slipBps,
    exitSlipBps: round(slipBps, 2),
    bookUsed: bookUsed || pos.bookUsed,
    spread: pos.kind === "spread" ? { entry: pos.entryNetPct, exit: exitNetPct ?? pos.curNetPct, venues: pos.entryVenues } : null,
  };
  agentState.trades.push(trade);
  if (agentState.trades.length > 400) agentState.trades = agentState.trades.slice(-400);
  agentState.memory.recentResults.push(pnl > 0 ? 1 : 0);
  if (agentState.memory.recentResults.length > 50) agentState.memory.recentResults.shift();
  if (pnl <= 0) agentState.memory.lastLossAt = now;
  return trade;
}

// Does this candle hit the stop or the target? Conservative rule: if both are
// inside the same candle we assume the stop filled first.
export function checkStops(pos, candle) {
  if (pos.kind === "spread") return null;
  const { h, l } = candle;
  if (pos.side === "long") {
    if (pos.stop != null && l <= pos.stop) return { hit: "stop", price: pos.stop };
    if (pos.target != null && h >= pos.target) return { hit: "target", price: pos.target };
  } else {
    if (pos.stop != null && h >= pos.stop) return { hit: "stop", price: pos.stop };
    if (pos.target != null && l <= pos.target) return { hit: "target", price: pos.target };
  }
  return null;
}

// Trailing stop: only ever moves in the trade's favour.
export function updateTrailing(pos, candle, atr) {
  if (!atr || pos.kind === "spread") return;
  const move = Math.abs(pos.entryPrice - pos.stop) || atr * 1.5;
  if (pos.side === "long") {
    const profit = candle.c - pos.entryPrice;
    if (profit > move) {
      const next = candle.c - move;
      if (pos.trailStop == null || next > pos.trailStop) pos.trailStop = next;
      if (pos.trailStop > pos.stop) pos.stop = pos.trailStop;
    }
  } else {
    const profit = pos.entryPrice - candle.c;
    if (profit > move) {
      const next = candle.c + move;
      if (pos.trailStop == null || next < pos.trailStop) pos.trailStop = next;
      if (pos.trailStop < pos.stop) pos.stop = pos.trailStop;
    }
  }
}

export function clampFee(bps) {
  return clamp(bps, 0, 50);
}
~~~


## `src/indicators.js` (205 سطر)

~~~js
// ===== indicators.js — every indicator is a series aligned to the candle array =====
// A series value is null until enough data exists, so callers can index by candle i
// without ever reading a number that was computed from the future.

import { mean, stdev } from "./util.js";

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += values[i];
    if (i >= period) acc -= values[i - period];
    if (i >= period - 1) out[i] = acc / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = mean(values.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// Wilder's RSI
export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  const fastE = ema(values, fast);
  const slowE = ema(values, slow);
  const line = values.map((_, i) => (fastE[i] != null && slowE[i] != null ? fastE[i] - slowE[i] : null));
  const firstIdx = line.findIndex((v) => v != null);
  const compact = firstIdx === -1 ? [] : line.slice(firstIdx);
  const sig = ema(compact, signalPeriod);
  const signal = new Array(values.length).fill(null);
  if (firstIdx !== -1) for (let i = 0; i < sig.length; i++) signal[firstIdx + i] = sig[i];
  const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { line, signal, hist };
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const bandwidth = new Array(values.length).fill(null);
  const percentB = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const win = values.slice(i - period + 1, i + 1);
    const sd = stdev(win);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
    bandwidth[i] = mid[i] ? ((upper[i] - lower[i]) / mid[i]) * 100 : null;
    const span = upper[i] - lower[i];
    percentB[i] = span ? (values[i] - lower[i]) / span : 0.5;
  }
  return { mid, upper, lower, bandwidth, percentB };
}

export function trueRange(candles) {
  return candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const p = candles[i - 1].c;
    return Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p));
  });
}

export function atr(candles, period = 14) {
  const tr = trueRange(candles);
  const out = new Array(candles.length).fill(null);
  if (tr.length < period) return out;
  let prev = mean(tr.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < tr.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function donchian(candles, period = 20) {
  const upper = new Array(candles.length).fill(null);
  const lower = new Array(candles.length).fill(null);
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].h > hi) hi = candles[j].h;
      if (candles[j].l < lo) lo = candles[j].l;
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}

// z-score of volume against its own recent mean/std — how unusual this candle's volume is
export function zscore(values, period = 20) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    const win = values.slice(i - period, i);
    const sd = stdev(win);
    out[i] = sd ? (values[i] - mean(win)) / sd : 0;
  }
  return out;
}

export function obv(candles) {
  const out = new Array(candles.length).fill(null);
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < candles.length; i++) {
    const dir = Math.sign(candles[i].c - candles[i - 1].c);
    acc += dir * candles[i].v;
    out[i] = acc;
  }
  return out;
}

export function logReturns(values) {
  const out = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i] > 0 && values[i - 1] > 0) out.push(Math.log(values[i] / values[i - 1]));
  }
  return out;
}

export function slope(values, period = 5) {
  // simple linear-regression slope of the last `period` points, normalised by the level
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    const win = values.slice(i - period + 1, i + 1);
    if (win.some((v) => v == null)) continue;
    const n = win.length;
    const mx = (n - 1) / 2, my = mean(win);
    let num = 0, den = 0;
    for (let j = 0; j < n; j++) {
      num += (j - mx) * (win[j] - my);
      den += (j - mx) ** 2;
    }
    out[i] = den ? num / den : 0;
  }
  return out;
}

// One pass that gives every agent the same view of a symbol.
export function computeSeries(candles) {
  const closes = candles.map((c) => c.c);
  const vols = candles.map((c) => c.v);
  const bb = bollinger(closes, 20, 2);
  const m = macd(closes);
  const a = atr(candles, 14);
  const d20 = donchian(candles, 20);
  const d55 = donchian(candles, 55);
  return {
    closes,
    vols,
    ema9: ema(closes, 9),
    ema13: ema(closes, 13),
    ema34: ema(closes, 34),
    ema21: ema(closes, 21),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    ema21Slope: slope(ema(closes, 21), 5),
    ema34Slope: slope(ema(closes, 34), 5),
    rsi7: rsi(closes, 7),
    rsi14: rsi(closes, 14),
    macd: m.line,
    macdSignal: m.signal,
    macdHist: m.hist,
    bb,
    atr: a,
    atrPct: a.map((v, i) => (v != null && closes[i] ? (v / closes[i]) * 100 : null)),
    volSma20: sma(vols, 20),
    volZ: zscore(vols, 20),
    don20: d20,
    don55: d55,
    obv: obv(candles),
    obvSma: sma(obv(candles), 10),
    returns: logReturns(closes),
  };
}
~~~


## `src/learning.js` (108 سطر)

~~~js
// ===== learning.js — memory, degradation detection, proposals =====
// The platform never rewrites a live strategy by itself. It notices a drop, drafts a
// parameter change, tests it out of sample, and waits for the user's approval.

import { clamp, round } from "./util.js";
import { realizedStats } from "./portfolio.js";

export function agentLearning(agentState) {
  const trades = agentState.trades || [];
  const stats = realizedStats(trades);
  const recent = trades.slice(-20);
  const recentStats = realizedStats(recent);
  const baselineWin = stats.trades >= 30 ? stats.winRate : null;
  const degrading = baselineWin != null && recent.length >= 10 && recentStats.winRate < baselineWin - 15;
  const improving = baselineWin != null && recent.length >= 10 && recentStats.winRate > baselineWin + 10;
  let note = "ما كاينش داتا كافية للحكم.";
  if (stats.trades >= 10) {
    note = `PF ${stats.pf.toFixed(2)} · نجاح ${stats.winRate.toFixed(0)}% · ${stats.trades} صفقة`;
    if (degrading) note += ` · تراجع: آخر ${recent.length} صفقة نجاحها ${recentStats.winRate.toFixed(0)}%`;
    if (improving) note += " · كيتحسن";
  }
  return {
    trades: stats.trades,
    winRate: stats.winRate,
    recentWinRate: recentStats.winRate,
    recentTrades: recent.length,
    pf: stats.pf,
    degrading,
    improving,
    note,
    // ما كاينش تعديل أوتوماتيكي: الوزن ثابت 1. المختبر بيّن بلي «أحسن بارامترات فكل جولة»
    // كتخسر (−0.116% فكل صفقة) والقاعدة الثابتة كتربح (+0.100%). الاقتراحات كتبقى
    // محتاجة موافقة المستخدم، وما كتطبقش بوحدها.
    weight: 1,
  };
}

export const PARAM_VARIANTS = {
  trend_master: [
    { label: "وقف أوسع 1.8×ATR وهدف 2.5×ATR", params: { stopMult: 1.2, targetMult: 0.83 } },
    { label: "وقف أضيق 1.2×ATR وهدف 2×ATR", params: { stopMult: 0.8, targetMult: 0.66 } },
  ],
  scalping_ai: [
    { label: "وقف 1.2×ATR وهدف 2×ATR", params: { stopMult: 1.5, targetMult: 1.66 } },
  ],
  momentum_hunter: [
    { label: "وقف 1.5×ATR وهدف 3.5×ATR", params: { stopMult: 1.25, targetMult: 1.4 } },
  ],
  mean_reversion: [
    { label: "وقف 2×ATR وهدف أوسع 1.3×", params: { stopMult: 1.33, targetMult: 1.3 } },
  ],
  breakout_ai: [
    { label: "وقف 1×ATR وهدف 3×", params: { stopMult: 0.8, targetMult: 1.2 } },
  ],
  default: [{ label: "وقف 1.3× وهدف 1.15×", params: { stopMult: 1.3, targetMult: 1.15 } }],
};

export function makeProposal({ agentId, learning, sandbox, now }) {
  const variants = PARAM_VARIANTS[agentId] || PARAM_VARIANTS.default;
  const v = variants[0];
  const os = sandbox?.outOfSample;
  const is = sandbox?.inSample;
  const better = os && os.pf > 1.05 && os.count >= 6;
  return {
    id: `prop-${agentId}-${now}`,
    agentId,
    t: now,
    label: v.label,
    params: v.params,
    reason: `تراجع الأداء: نجاح ${learning.winRate.toFixed(0)}% عموما مقابل ${learning.recentWinRate.toFixed(0)}% فآخر ${learning.recentTrades} صفقة.`,
    sandbox: os ? {
      osPF: round(os.pf, 2), osTrades: os.count, osWinRate: round(os.winRate, 1), osNetPct: round(os.netPct, 2),
      isPF: round(is?.pf ?? 0, 2), isTrades: is?.count ?? 0, maxDD: round(os.maxDD, 1),
    } : null,
    verdict: better ? "النسخة المقترحة أحسن خارج العينة" : "النسخة المقترحة ما فيهاش دليل كافٍ",
    status: "pending", // pending → approved | rejected
  };
}

export function applyParams(signal, params) {
  if (!params || !signal || signal.kind === "spread") return signal;
  const s = { ...signal };
  const dir = s.side === "long" ? 1 : -1;
  if (params.stopMult) {
    const d = Math.abs(s.entry - s.stop);
    s.stop = s.entry - dir * d * params.stopMult;
  }
  if (params.targetMult) {
    const d = Math.abs(s.target - s.entry);
    s.target = s.entry + dir * d * params.targetMult;
  }
  return s;
}

// Health of a whole strategy set: how many are degrading right now.
export function learningSummary(learnings) {
  const list = Object.values(learnings);
  const degrading = list.filter((l) => l.degrading);
  return {
    tracked: list.length,
    degrading: degrading.length,
    improving: list.filter((l) => l.improving).length,
    note: degrading.length
      ? `${degrading.length} وكيل كيتراجع — كاين اقتراح تعديل فصفحة الإعدادات.`
      : "ما كاينش تراجع مكشوف حاليا.",
  };
}
~~~


## `src/market.js` (379 سطر)

~~~js
// ===== market.js — public market data with automatic source failover =====
// No API keys, no account, no trading permission anywhere in this file.
// Every number the platform acts on comes from one of these public endpoints,
// and the UI always shows which source answered.

// القرار كيتاخد على شمعة 4 ساعات. 15 دقيقة بقات غير للتنفيذ ومراقبة السعر
// (الأسعار اللحظية ودفتر الأوامر كل 15 ثانية)، ماشي لقرار الدخول.
export const INTERVAL = "4H";
export const INTERVAL_MS = 4 * 60 * 60 * 1000;

export const SYMBOLS = [
  { sym: "BTC/USDT", base: "BTC" },
  { sym: "ETH/USDT", base: "ETH" },
  { sym: "SOL/USDT", base: "SOL" },
  { sym: "BNB/USDT", base: "BNB" },
  { sym: "XRP/USDT", base: "XRP" },
  { sym: "DOGE/USDT", base: "DOGE" },
  { sym: "ADA/USDT", base: "ADA" },
  { sym: "AVAX/USDT", base: "AVAX" },
  { sym: "LINK/USDT", base: "LINK" },
  { sym: "DOT/USDT", base: "DOT" },
  { sym: "LTC/USDT", base: "LTC" },
  { sym: "TRX/USDT", base: "TRX" },
];

const KRAKEN_NAMES = { BTC: "XBT", DOGE: "XDG" };

async function jget(url, ms = 9000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

// Never let one slow venue hold up the whole app.
function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}


// A fallback venue that cannot serve our bar size must not silently change the
// timeframe: fetch the finest bar it offers and aggregate up to INTERVAL_MS.
function resample(rows, ms = INTERVAL_MS) {
  const buckets = new Map();
  for (const r of rows) {
    const b = Math.floor(r.t / ms) * ms;
    const cur = buckets.get(b);
    if (!cur) buckets.set(b, { t: b, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v });
    else {
      cur.h = Math.max(cur.h, r.h);
      cur.l = Math.min(cur.l, r.l);
      cur.c = r.c;
      cur.v += r.v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

const BAR_MINUTES = Math.round(INTERVAL_MS / 60000);
export const __resampleForTest = resample;

function normalise(rows) {
  // rows: [{t,o,h,l,c,v}] ascending, closed candles only
  return rows
    .filter((r) => [r.t, r.o, r.h, r.l, r.c].every((x) => typeof x === "number" && isFinite(x)) && r.c > 0)
    .sort((a, b) => a.t - b.t);
}

const okx = {
  id: "okx",
  label: "OKX",
  quoteLabel: "USDT",
  pair: (s) => `${s.base}-USDT`,
  async klines(sym, limit = 300) {
    const d = await jget(`https://www.okx.com/api/v5/market/candles?instId=${okx.pair(sym)}&bar=${INTERVAL}&limit=${Math.min(limit, 300)}`);
    if (d.code !== "0") throw new Error("okx " + d.code);
    const rows = d.data.filter((r) => r[8] === "1").map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
    return normalise(rows);
  },
  async tickers(symbols) {
    const d = await jget("https://www.okx.com/api/v5/market/tickers?instType=SPOT");
    if (d.code !== "0") throw new Error("okx tickers " + d.code);
    const map = {};
    for (const t of d.data) map[t.instId] = t;
    const out = {};
    for (const s of symbols) {
      const t = map[okx.pair(s)];
      if (!t) continue;
      // OKX spot: volCcy24h is already volume in the quote currency (USD) — multiplying by price double-counts it
      out[s.sym] = { last: +t.last, bid: +t.bidPx, ask: +t.askPx, volQuote24: +t.volCcy24h, ts: +t.ts };
    }
    return out;
  },
  async depth(sym, limit = 20) {
    const d = await jget(`https://www.okx.com/api/v5/market/books?instId=${okx.pair(sym)}&sz=${limit}`);
    if (d.code !== "0" || !d.data?.[0]) throw new Error("okx book");
    const book = d.data[0];
    return { bids: book.bids.map((r) => [+r[0], +r[1]]), asks: book.asks.map((r) => [+r[0], +r[1]]) };
  },
};

const binance = {
  id: "binance",
  label: "Binance",
  quoteLabel: "USDT",
  pair: (s) => `${s.base}USDT`,
  async klines(sym, limit = 300) {
    const d = await jget(`https://api.binance.com/api/v3/klines?symbol=${binance.pair(sym)}&interval=${INTERVAL}&limit=${Math.min(limit, 500)}`);
    if (!Array.isArray(d)) throw new Error("binance klines");
    const now = Date.now();
    const rows = d.filter((r) => r[6] < now).map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
    return normalise(rows);
  },
  async tickers(symbols) {
    const out = {};
    await Promise.all(
      symbols.map(async (s) => {
        try {
          const t = await jget(`https://api.binance.com/api/v3/ticker/24hr?symbol=${binance.pair(s)}`, 7000);
          out[s.sym] = { last: +t.lastPrice, bid: +t.bidPrice, ask: +t.askPrice, volQuote24: +t.quoteVolume, ts: Date.now() };
        } catch (e) { /* one symbol missing must not kill the batch */ }
      })
    );
    return out;
  },
  async depth(sym, limit = 20) {
    const d = await jget(`https://api.binance.com/api/v3/depth?symbol=${binance.pair(sym)}&limit=${limit}`);
    return { bids: d.bids.map((r) => [+r[0], +r[1]]), asks: d.asks.map((r) => [+r[0], +r[1]]) };
  },
};

const bybit = {
  id: "bybit",
  label: "Bybit",
  quoteLabel: "USDT",
  pair: (s) => `${s.base}USDT`,
  async klines(sym, limit = 300) {
    const d = await jget(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${bybit.pair(sym)}&interval=${Math.min(BAR_MINUTES, 1440)}&limit=${Math.min(limit, 1000)}`);
    if (d.retCode !== 0) throw new Error("bybit " + d.retMsg);
    const rows = d.result.list.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
    return normalise(rows);
  },
  async tickers(symbols) {
    const d = await jget("https://api.bybit.com/v5/market/tickers?category=spot");
    if (d.retCode !== 0) throw new Error("bybit tickers");
    const map = {};
    for (const t of d.result.list) map[t.symbol] = t;
    const out = {};
    for (const s of symbols) {
      const t = map[bybit.pair(s)];
      if (!t) continue;
      out[s.sym] = { last: +t.lastPrice, bid: +t.bid1Price, ask: +t.ask1Price, volQuote24: +t.turnover24h, ts: Date.now() };
    }
    return out;
  },
  async depth(sym, limit = 20) {
    const d = await jget(`https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${bybit.pair(sym)}&limit=${limit}`);
    if (d.retCode !== 0) throw new Error("bybit book");
    return { bids: d.result.b.map((r) => [+r[0], +r[1]]), asks: d.result.a.map((r) => [+r[0], +r[1]]) };
  },
};

const coinbase = {
  id: "coinbase",
  label: "Coinbase",
  quoteLabel: "USD",
  pair: (s) => `${s.base}-USD`,
  async klines(sym, limit = 300) {
    // Coinbase has no 4H granularity: take 1h and aggregate to the decision bar
    const d = await jget(`https://api.exchange.coinbase.com/products/${coinbase.pair(sym)}/candles?granularity=3600`);
    if (!Array.isArray(d)) throw new Error("coinbase candles");
    const rows = d.map((r) => ({ t: r[0] * 1000, o: r[3], h: r[2], l: r[1], c: r[4], v: r[5] }));
    return resample(normalise(rows)).slice(-limit);
  },
  async tickers(symbols) {
    const out = {};
    await Promise.all(
      symbols.map(async (s) => {
        try {
          const t = await jget(`https://api.exchange.coinbase.com/products/${coinbase.pair(s)}/ticker`, 7000);
          out[s.sym] = { last: +t.price, bid: +t.bid, ask: +t.ask, volQuote24: +t.volume * +t.price, ts: Date.parse(t.time) || Date.now() };
        } catch (e) { /* symbol not listed here */ }
      })
    );
    return out;
  },
  async depth(sym, limit = 20) {
    const d = await jget(`https://api.exchange.coinbase.com/products/${coinbase.pair(sym)}/book?level=2`);
    return { bids: d.bids.slice(0, limit).map((r) => [+r[0], +r[1]]), asks: d.asks.slice(0, limit).map((r) => [+r[0], +r[1]]) };
  },
};

const kraken = {
  id: "kraken",
  label: "Kraken",
  quoteLabel: "USD",
  pair: (s) => `${KRAKEN_NAMES[s.base] || s.base}USD`,
  async klines(sym, limit = 300) {
    const d = await jget(`https://api.kraken.com/0/public/OHLC?pair=${kraken.pair(sym)}&interval=${Math.min(BAR_MINUTES, 1440)}`);
    if (d.error?.length) throw new Error("kraken " + d.error[0]);
    const key = Object.keys(d.result).find((k) => k !== "last");
    if (!key) throw new Error("kraken pair");
    const rows = d.result[key].slice(0, -1).map((r) => ({ t: r[0] * 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
    return normalise(rows).slice(-limit);
  },
  async tickers(symbols) {
    const out = {};
    await Promise.all(symbols.map(async (s) => {
      try {
        const d = await jget(`https://api.kraken.com/0/public/Ticker?pair=${kraken.pair(s)}`, 6000);
        if (d.error?.length) return;
        const key = Object.keys(d.result)[0];
        const t = d.result[key];
        out[s.sym] = { last: +t.c[0], bid: +t.b[0], ask: +t.a[0], volQuote24: +t.v[1] * +t.c[0], ts: Date.now() };
      } catch (e) { /* one symbol missing must not stall the batch */ }
    }));
    return out;
  },
  async depth(sym, limit = 20) {
    const d = await jget(`https://api.kraken.com/0/public/Depth?pair=${kraken.pair(sym)}&count=${limit}`);
    const key = Object.keys(d.result)[0];
    return { bids: d.result[key].bids.map((r) => [+r[0], +r[1]]), asks: d.result[key].asks.map((r) => [+r[0], +r[1]]) };
  },
};

export const ADAPTERS = { okx, binance, bybit, coinbase, kraken };
// order matters: the first healthy one becomes the primary price source
export const ADAPTER_ORDER = ["okx", "binance", "bybit", "coinbase", "kraken"];

// Probe every source once and report honestly which answered.
export async function probeSources() {
  const results = {};
  await Promise.all(
    ADAPTER_ORDER.map(async (id) => {
      const a = ADAPTERS[id];
      const t0 = Date.now();
      try {
        const rows = await a.klines(SYMBOLS[0], 5);
        if (rows.length < 3) throw new Error("few candles");
        results[id] = { id, label: a.label, ok: true, ms: Date.now() - t0, candles: rows.length, quote: a.quoteLabel };
      } catch (e) {
        results[id] = { id, label: a.label, ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 120), quote: a.quoteLabel };
      }
    })
  );
  const primary = ADAPTER_ORDER.find((id) => results[id].ok) || null;
  return { at: Date.now(), primary, sources: results };
}

export async function fetchHistory(adapterId, symbols, limit = 300) {
  const a = ADAPTERS[adapterId];
  if (!a) throw new Error("unknown source " + adapterId);
  const out = {};
  const errors = {};
  await Promise.all(
    symbols.map(async (s) => {
      try {
        out[s.sym] = await a.klines(s, limit);
      } catch (e) {
        errors[s.sym] = String(e.message || e).slice(0, 80);
      }
    })
  );
  return { candles: out, errors };
}

export async function fetchTickers(adapterId, symbols) {
  const a = ADAPTERS[adapterId];
  if (!a) throw new Error("unknown source");
  return a.tickers(symbols);
}

export async function fetchDepth(adapterId, sym, limit = 20) {
  const a = ADAPTERS[adapterId];
  if (!a) throw new Error("unknown source");
  return a.depth(sym, limit);
}

// Prices for the same asset on every exchange that answered — used by the arbitrage agent.
export async function fetchCrossPrices(symbols, healthyIds) {
  const bySym = {};
  await Promise.all(
    healthyIds.map(async (id) => {
      // a venue that does not answer within 6s is simply not part of this comparison
      const t = await withTimeout(ADAPTERS[id].tickers(symbols), 6000, null);
      if (!t) return;
      for (const [sym, q] of Object.entries(t)) {
        (bySym[sym] = bySym[sym] || {})[id] = q;
      }
    })
  );
  return bySym;
}

// Sentiment inputs, all public. Each one keeps its real timestamps so a historical
// candle is judged with what was known at that time, never with today's reading.
export async function fetchSentiment(symbols) {
  return withTimeout(fetchSentimentInner(symbols), 12000, {
    at: Date.now(), fng: null, fngHistory: {}, funding: {}, fundingHistory: {}, longShort: {}, errors: ["sentiment-timeout"],
  });
}

async function fetchSentimentInner(symbols) {
  const out = { at: Date.now(), fng: null, fngHistory: {}, funding: {}, fundingHistory: {}, longShort: {}, errors: [] };
  try {
    const d = await jget("https://api.alternative.me/fng/?limit=90", 8000);
    const rows = Array.isArray(d?.data) ? d.data : [];
    for (const row of rows) {
      const ts = +row.timestamp * 1000;
      const v = +row.value;
      if (!isFinite(ts) || !isFinite(v)) continue;
      out.fngHistory[Math.floor(ts / 86400000)] = v; // one value per UTC day
      if (!out.fng) out.fng = { value: v, label: row.value_classification, ts };
    }
  } catch (e) {
    out.errors.push("fng");
  }
  const majors = symbols.slice(0, 6).map((s) => s.base);
  await Promise.all(
    majors.map(async (base) => {
      try {
        const d = await jget(`https://www.okx.com/api/v5/public/funding-rate?instId=${base}-USDT-SWAP`, 7000);
        if (d.code === "0" && d.data?.[0]) out.funding[base] = +d.data[0].fundingRate;
      } catch (e) { out.errors.push("funding:" + base); }
      try {
        const d = await jget(`https://www.okx.com/api/v5/public/funding-rate-history?instId=${base}-USDT-SWAP&limit=100`, 8000);
        if (d.code === "0" && Array.isArray(d.data)) {
          out.fundingHistory[base] = d.data
            .map((r) => ({ t: +r.fundingTime, rate: +r.fundingRate }))
            .filter((r) => isFinite(r.t) && isFinite(r.rate))
            .sort((a, b) => a.t - b.t);
        }
      } catch (e) { out.errors.push("funding-history:" + base); }
      try {
        const d = await jget(`https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${base}&period=5m`, 7000);
        if (d.code === "0" && d.data?.length) out.longShort[base] = +d.data[0][1];
      } catch (e) { out.errors.push("ls:" + base); }
    })
  );
  return out;
}

// What the Fear & Greed index read on the day a candle belongs to.
export function fngAt(sentiment, ts) {
  const hist = sentiment?.fngHistory;
  if (!hist || !ts) return null;
  const day = Math.floor(ts / 86400000);
  for (let k = 0; k < 8; k++) {
    const v = hist[day - k];
    if (isFinite(v)) return v;
  }
  return null;
}

// The funding rate that was in force at a timestamp (8h settlements, real history).
export function fundingAt(sentiment, base, ts) {
  const rows = sentiment?.fundingHistory?.[base];
  if (!rows?.length || !ts) return null;
  let lo = 0, hi = rows.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].t <= ts) { best = rows[mid].rate; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

export function lastClosedCandleTime(now = Date.now()) {
  return Math.floor(now / INTERVAL_MS) * INTERVAL_MS - INTERVAL_MS;
}
~~~


## `src/orchestrator.js` (176 سطر)

~~~js
// ===== orchestrator.js — the central mind =====
// It does not vote. It scores every signal on several criteria, resolves conflicts,
// blocks duplicates, and writes down why it accepted or refused every single one.

import { clamp, safeDiv } from "./util.js";
import { REGIME_FIT } from "./agents.js";

export const WEIGHTS = {
  strength: 0.3,
  performance: 0.22,
  regimeFit: 0.16,
  liquidity: 0.12,
  cost: 0.1,
  correlation: 0.1,
};

export const ACCEPT_THRESHOLD = 0.6;
export const CHOP_THRESHOLD = 0.66;
export const MIN_STRENGTH = 0.35;
// التكلفة ما كتاكولش أكثر من 10% من الحركة المتوقعة. على 15 دقيقة كانت كتوصل 0.23
// من الحركة (الصفقة كتاكل ربحها فالرسوم)، وعلى 4 ساعات كتنزل لـ0.045.
export const MAX_COST_RATIO = 0.10;
// four entries per agent per candle; the platform itself has no cap beyond the risk engine
export const MAX_PER_AGENT_PER_CANDLE = 4;

function agentPerformance(agentSnapshot) {
  if (!agentSnapshot || !agentSnapshot.trades) return { score: 0.5, note: "بلا سجل → محايد" };
  const { pf, winRate, trades } = agentSnapshot;
  const pfScore = clamp((Math.min(pf, 3) - 1) / 1.4, 0, 1);
  const wrScore = clamp((winRate - 35) / 30, 0, 1);
  const confidence = clamp(trades / 20, 0.25, 1);
  const raw = 0.6 * pfScore + 0.4 * wrScore;
  return {
    score: clamp(0.5 * (1 - confidence) + raw * confidence, 0, 1),
    note: `PF=${pf.toFixed(2)} نجاح=${winRate.toFixed(0)}% (${trades} صفقة)`,
  };
}

export function scoreSignal({ signal, agentSnapshot, regime, volQuote, corrWithOpen, feeBps, slipBps, learningWeight = 1 }) {
  const perf = agentPerformance(agentSnapshot);
  perf.score = clamp(perf.score * learningWeight, 0, 1);
  const fit = REGIME_FIT[signal.agentId]?.[regime] ?? 0.5;
  const liq = clamp(Math.log10(Math.max(volQuote || 1e6, 1e6) / 1e6) / 1.7, 0, 1);
  const expectedMove = Math.abs((signal.target - signal.entry) / signal.entry);
  const costPct = ((feeBps * 2 + slipBps) / 10000) / Math.max(expectedMove, 1e-6);
  const costScore = 1 - clamp(costPct, 0, 1);
  const corrScore = 1 - clamp(corrWithOpen, 0, 1);
  const parts = {
    strength: signal.strength * WEIGHTS.strength,
    performance: perf.score * WEIGHTS.performance,
    regimeFit: fit * WEIGHTS.regimeFit,
    liquidity: liq * WEIGHTS.liquidity,
    cost: costScore * WEIGHTS.cost,
    correlation: corrScore * WEIGHTS.correlation,
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  return { score, parts, perfNote: perf.note, fit, liq, costPct, corrScore };
}

// signals: [{agentId, signal, agentSnapshot, volQuote, corrWithOpen}]
export function orchestrate({ candidates, regime, settings, openPositions, now, cooldowns = {} }) {
  const decisions = [];
  const accepted = [];

  // 1. score everything
  const scored = candidates.map((c) => {
    const s = scoreSignal({
      signal: c.signal,
      agentSnapshot: c.agentSnapshot,
      regime,
      volQuote: c.volQuote,
      corrWithOpen: c.corrWithOpen,
      feeBps: settings.risk.feeBps,
      slipBps: 6,
      learningWeight: c.learningWeight ?? 1,
    });
    return { ...c, ...s };
  });

  // 2. conflicts: same symbol with opposite sides
  const bySym = {};
  for (const s of scored) (bySym[s.signal.sym] = bySym[s.signal.sym] || []).push(s);
  const blocked = new Set();
  for (const [sym, list] of Object.entries(bySym)) {
    const longs = list.filter((x) => x.signal.side === "long");
    const shorts = list.filter((x) => x.signal.side === "short");
    if (longs.length && shorts.length) {
      const bestLong = Math.max(...longs.map((x) => x.score));
      const bestShort = Math.max(...shorts.map((x) => x.score));
      const gap = Math.abs(bestLong - bestShort);
      if (gap < 0.12) {
        for (const x of list) blocked.add(x);
        decisions.push({
          t: now, sym, kind: "conflict", accepted: false, marker: false,
          id: `d-${now}-conflict-${sym}`,
          text: `تعارض فـ${sym}: ${longs.length} شراء مقابل ${shorts.length} بيع، والفرق ${gap.toFixed(2)} صغير → رفض الجميع.`,
        });
      } else {
        const winnerSide = bestLong > bestShort ? "long" : "short";
        for (const x of list) if (x.signal.side !== winnerSide) blocked.add(x);
        // this is a tie-break note, not a trade: it must never be counted as an accepted signal
        decisions.push({
          t: now, sym, kind: "conflict-resolved", accepted: null, marker: true,
          id: `d-${now}-resolved-${sym}`,
          text: `تعارض فـ${sym}: غلب جهة ${winnerSide === "long" ? "الشراء" : "البيع"} بفرق ${gap.toFixed(2)} — ملاحظة، ماشي صفقة.`,
        });
      }
    }
  }

  // 3. rank and gate
  const threshold = regime === "chop" ? CHOP_THRESHOLD : ACCEPT_THRESHOLD;
  scored.sort((a, b) => b.score - a.score);
  for (const s of scored) {
    const sig = s.signal;
    const base = {
      t: now, sym: sig.sym, agentId: sig.agentId, side: sig.side,
      score: +s.score.toFixed(3), parts: s.parts, threshold,
      id: `d-${now}-${sig.agentId}-${sig.sym}-${decisions.length}`,
      marker: false, outcome: null,
    };
    if (blocked.has(s)) {
      decisions.push({ ...base, accepted: false, text: "مرفوض بسبب تعارض الإشارات." });
      continue;
    }
    const cd = cooldowns[`${sig.agentId}:${sig.sym}`];
    if (cd && now < cd) {
      decisions.push({ ...base, accepted: false, text: `الوكيل فاستراحة على ${sig.sym} حتى ${new Date(cd).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.` });
      continue;
    }
    if (sig.strength < MIN_STRENGTH) {
      decisions.push({ ...base, accepted: false, text: `قوة الإشارة ${(sig.strength * 100).toFixed(0)}% تحت الحد الأدنى ${(MIN_STRENGTH * 100).toFixed(0)}% → رفض.` });
      continue;
    }
    if (s.costPct > MAX_COST_RATIO) {
      decisions.push({ ...base, accepted: false, text: `التكلفة ${(s.costPct * 100).toFixed(0)}% من الحركة المتوقعة (الحد ${(MAX_COST_RATIO * 100).toFixed(0)}%) → رفض: الصفقة كتاكل ربحها فالرسوم.` });
      continue;
    }
    if (s.score < threshold) {
      decisions.push({
        ...base, accepted: false,
        text: `الدرجة ${s.score.toFixed(2)} تحت العتبة ${threshold} (${regime === "chop" ? "سوق مذبذب" : "سوق عادي"}). ${s.perfNote}`,
      });
      continue;
    }
    // the cap is per agent: a platform-wide cap turns a ranked signal into a lottery
    const mine = accepted.filter((a) => a.agentId === s.agentId).length;
    if (mine >= MAX_PER_AGENT_PER_CANDLE) {
      decisions.push({
        ...base, accepted: false,
        text: `تجاوز سقف الصفقات ديال الوكيل فهاد الشمعة (${MAX_PER_AGENT_PER_CANDLE}).`,
      });
      continue;
    }
    accepted.push({ ...s, decision: base, decisionId: base.id });
    decisions.push({
      ...base, accepted: true,
      text: `مقبول: قوة ${(sig.strength * 100).toFixed(0)}%، توافق النظام ${(s.fit * 100).toFixed(0)}%، سيولة ${(s.liq * 100).toFixed(0)}%، تكلفة ${(s.costPct * 100).toFixed(0)}% من الحركة. ${s.perfNote}`,
    });
  }
  return { accepted, decisions };
}

export function explainScore(parts) {
  const names = {
    strength: "قوة الإشارة", performance: "أداء الوكيل", regimeFit: "ملاءمة الظروف",
    liquidity: "السيولة", cost: "التكاليف", correlation: "الارتباط",
  };
  return Object.entries(parts).map(([k, v]) => `${names[k]} ${v.toFixed(2)}`).join(" · ");
}

export function costRatio(entry, target, feeBps, slipBps) {
  const move = Math.abs(safeDiv(target - entry, entry));
  return move ? ((feeBps * 2 + slipBps) / 10000) / move : 1;
}
~~~


## `src/pages.js` (291 سطر)

~~~js
// ===== pages.js — agents comparison, trade log, analytics =====

import { AGENTS, AGENT_BY_ID } from "./agents.js";
import { fmtMoney, fmtPct, fmtPrice, fmtUsd, fmtSigned, dateTime, timeAgo, hhmm, ddmm, dayKey } from "./util.js";
import { S, agentColor, statusStrip } from "./ui.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const signClass = (v) => (v > 0 ? "green" : v < 0 ? "red" : "dim");
const usd = (v, d = 2) => `<span class="num">${fmtUsd(v, d)}</span>`;
const pct = (v, d = 2) => `<span class="num">${fmtPct(v, d)}</span>`;
const signedUsd = (v) => `<span class="num ${signClass(v)}">${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtMoney(Math.abs(v), 2)}$</span>`;
const signedPct = (v) => `<span class="num ${signClass(v)}">${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%</span>`;

const RISK_LEVEL = (snap) => {
  if (!snap.trades) return "—";
  if (snap.maxDD > 12 || snap.pf < 0.8) return "عالي";
  if (snap.maxDD > 6 || snap.pf < 1.1) return "متوسط";
  return "منخفض";
};

// ---------- AGENTS ----------
export function pageAgents(v) {
  const rows = AGENTS.map((a) => {
    const s = v.agents[a.id];
    return { a, s, score: s.score };
  }).sort((x, y) => y.score - x.score);
  return `
  ${statusStrip(v)}
  <div class="card" style="margin-top:10px">
    <div class="row between"><h3 style="margin:0">مقارنة الوكلاء العشرة</h3><span class="tiny dim2">الترتيب حسب الأداء المعدّل بالمخاطر</span></div>
    <div class="sep"></div>
    <div class="tablewrap"><table class="wide">
      <thead><tr>
        <th>#</th><th>الوكيل</th><th>رأس المال</th><th>الرصيد</th><th>صافي الربح</th><th>العائد</th>
        <th>صفقات</th><th>الفوز</th><th>PF</th><th>أقصى تراجع</th><th>مدة</th><th>مخاطرة</th><th>الحالة</th>
      </tr></thead>
      <tbody>
      ${rows.map(({ a, s }, i) => `
        <tr data-agent="${a.id}" style="cursor:pointer">
          <td class="dim">${i + 1}</td>
          <td><span class="bold">${a.code}</span> <span class="small">${esc(a.nameAr)}</span></td>
          <td class="num">${fmtMoney(s.capitalBase, 2)}$</td>
          <td class="num">${fmtMoney(s.equity, 2)}$</td>
          <td class="${signClass(s.netPnl)}">${fmtSigned(s.netPnl, 2)}$</td>
          <td>${signedPct(s.returnPct)}</td>
          <td class="num">${s.trades}</td>
          <td class="num">${s.trades ? s.winRate.toFixed(0) + "%" : "—"}</td>
          <td class="num">${s.trades ? s.pf.toFixed(2) : "—"}</td>
          <td class="num ${s.maxDD > 10 ? "red" : "dim"}">${s.trades ? s.maxDD.toFixed(1) + "%" : "—"}</td>
          <td class="num dim tiny">${s.avgDurationMs ? Math.round(s.avgDurationMs / 60000) + "د" : "—"}</td>
          <td class="tiny">${RISK_LEVEL(s)}</td>
          <td><span class="pill" style="color:${agentColor(s)};border-color:${agentColor(s)}44;padding:2px 7px;font-size:11px">${s.halted ? "موقوف" : s.openPositions ? "فمركز" : s.trades ? "شغال" : "تحليل"}</span></td>
        </tr>`).join("")}
      </tbody>
    </table></div>
    <div class="scroll-hint">← اسحب الجدول أفقيا باش تشوف كل الأعمدة</div>
    <div class="tiny dim2" style="margin-top:8px">PF = مجموع الأرباح ÷ مجموع الخسائر. الترتيب كيعتمد على العائد المعدّل بالتراجع وعدد الصفقات، ماشي على الربح الخام.</div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>الاستراتيجيات</h3>
    <div class="stack">
      ${AGENTS.map((a) => `
        <div class="row" style="align-items:flex-start;gap:10px">
          <span class="agent-badge" style="width:32px;height:32px;font-size:12px;border-color:${agentColor(v.agents[a.id])};color:${agentColor(v.agents[a.id])}">${a.code}</span>
          <div style="flex:1">
            <div class="small bold">${esc(a.nameAr)} <span class="dim2 tiny">${esc(a.name)} · ${a.timeframe}</span>${a.unproven ? ' <span class="tag no" style="font-size:10px">غير مثبت</span>' : ''}</div>
            <div class="tiny dim">${esc(a.strategyAr)}</div>
          </div>
        </div>`).join("")}
    </div>
  </div>`;
}

// ---------- TRADES ----------
export function pageTrades(v) {
  const f = S.tradeFilter;
  const orders = (v.orders || []).filter((o) => o.status === "open");
  const list = v.trades.filter((t) =>
    (f.agent === "all" || t.agentId === f.agent) &&
    (f.side === "all" || t.side === f.side) &&
    (f.result === "all" || (f.result === "win" ? t.pnl > 0 : t.pnl <= 0))
  );
  const totals = list.reduce((a, t) => ({ pnl: a.pnl + t.pnl, fees: a.fees + t.fees }), { pnl: 0, fees: 0 });
  return `
  ${statusStrip(v)}
  ${orders.length ? `
  <div class="card" style="margin-top:10px">
    <h3>أوامر محدودة معلقة (${orders.length})</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>الوكيل</th><th>العملة</th><th>النوع</th><th>السعر المطلوب</th><th>السوق</th><th>الحجم</th><th>تنتهي</th><th></th></tr></thead>
      <tbody>
      ${orders.map((o) => `<tr>
        <td>${esc(AGENT_BY_ID[o.agentId]?.code || o.agentId)}</td>
        <td class="bold">${esc(o.sym)}</td>
        <td><span class="tag ${o.side}">${o.side === "long" ? "شراء" : "بيع"}</span></td>
        <td class="num">${fmtPrice(o.price)}</td>
        <td class="num dim">${fmtPrice(v.prices ? v.prices[o.sym] : (v.scanner || []).find((r) => r.sym === o.sym)?.price || 0)}</td>
        <td class="num">${fmtMoney(o.sizeQuote, 2)}$</td>
        <td class="tiny dim">${hhmm(o.expiresAt)}</td>
        <td><button class="btn sm ghost" data-cancel="${o.id}">إلغاء</button></td>
      </tr>`).join("")}
      </tbody>
    </table></div>
    <div class="hint">الوكلاء اللي كيتسناو سعر أحسن (العودة للمتوسط والاختراقات) كيحطو أمر محدود بدل ما يدخلو بالسوق. كيتنفذ إلا وصل السعر، وكيتلغى أوتوماتيكيا بعد 4 شموع.</div>
  </div>` : ""}
  <div class="card" style="margin-top:10px">
    <div class="row between wrap">
      <h3 style="margin:0">سجل الصفقات (${list.length})</h3>
      <div class="row wrap" style="gap:6px">
        <select id="f-agent" style="width:auto">
          <option value="all">كل الوكلاء</option>
          ${AGENTS.map((a) => `<option value="${a.id}" ${f.agent === a.id ? "selected" : ""}>${a.code} · ${esc(a.nameAr)}</option>`).join("")}
        </select>
        <select id="f-side" style="width:auto">
          <option value="all">الكل</option>
          <option value="long" ${f.side === "long" ? "selected" : ""}>شراء</option>
          <option value="short" ${f.side === "short" ? "selected" : ""}>بيع</option>
        </select>
        <select id="f-result" style="width:auto">
          <option value="all">النتيجة</option>
          <option value="win" ${f.result === "win" ? "selected" : ""}>رابحة</option>
          <option value="loss" ${f.result === "loss" ? "selected" : ""}>خاسرة</option>
        </select>
      </div>
    </div>
    <div class="row wrap tiny dim" style="gap:14px;margin-top:6px">
      <span>صافي: <b class="${signClass(totals.pnl)}">${fmtSigned(totals.pnl, 2)}$</b></span>
      <span>رسوم: <b>${fmtMoney(totals.fees, 2)}$</b></span>
      <span>عرض ${Math.min(list.length, 120)} من ${list.length}</span>
    </div>
    <div class="sep"></div>
    ${list.length ? `
    <div class="tablewrap"><table class="wide">
      <thead><tr>
        <th>الوقت</th><th>الوكيل</th><th>العملة</th><th>النوع</th><th>الدخول</th><th>الخروج</th>
        <th>الحجم</th><th>الرسوم</th><th>صافي</th><th>%</th><th>المدة</th><th>الخروج بسبب</th><th>سبب الدخول</th>
      </tr></thead>
      <tbody>
      ${list.slice(0, 120).map((t) => `
        <tr>
          <td class="tiny dim">${dateTime(t.exitTime)}</td>
          <td>${esc(AGENT_BY_ID[t.agentId]?.code || t.agentId)}</td>
          <td class="bold">${esc(t.sym)}</td>
          <td><span class="tag ${t.side}">${t.side === "long" ? "شراء" : t.side === "short" ? "بيع" : "فرق"}</span></td>
          <td class="num">${fmtPrice(t.entryPrice)}</td>
          <td class="num">${t.kind === "spread" ? "—" : fmtPrice(t.exitPrice)}</td>
          <td class="num">${fmtMoney(t.notional, 2)}$</td>
          <td class="num dim">${fmtMoney(t.fees, 3)}$</td>
          <td class="num ${signClass(t.pnl)} bold">${fmtSigned(t.pnl, 2)}$</td>
          <td class="num ${signClass(t.pnl)}">${fmtSigned(t.pnlPct, 2)}</td>
          <td class="num tiny dim">${t.durationMs ? Math.max(1, Math.round(t.durationMs / 60000)) + "د" : "—"}</td>
          <td class="tiny">${esc(t.exitReason)}</td>
          <td class="wrapcell tiny dim">${esc(t.entryReason)}</td>
        </tr>`).join("")}
      </tbody>
    </table></div>` : `<div class="dim small">ما كاينش صفقات فهاد الفلتر.</div>`}
  </div>`;
}

// ---------- ANALYTICS ----------
export function pageAnalytics(v) {
  const trades = v.trades;
  const byDay = {};
  for (const t of trades) {
    const k = dayKey(t.exitTime);
    byDay[k] = (byDay[k] || 0) + t.pnl;
  }
  const dayRows = Object.entries(byDay).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-14).map(([k, pnl]) => ({ label: k.slice(5), value: pnl }));
  const byAgent = AGENTS.map((a) => ({ label: a.code, value: v.agents[a.id].netPnl })).filter((r) => Math.abs(r.value) > 1e-9);
  const bySymbol = {};
  for (const t of trades) bySymbol[t.sym] = (bySymbol[t.sym] || 0) + t.pnl;
  const symRows = Object.entries(bySymbol).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, val]) => ({ label: k, value: val }));
  const maxSym = Math.max(...symRows.map((r) => Math.abs(r.value)), 1e-6);
  const byStrat = {};
  for (const t of trades) {
    const id = t.agentId;
    const o = (byStrat[id] = byStrat[id] || { n: 0, w: 0 });
    o.n += 1;
    if (t.pnl > 0) o.w += 1;
  }
  const regime = {};
  for (const t of trades) {
    const r = t.regime || "—";
    const o = (regime[r] = regime[r] || { n: 0, pnl: 0, w: 0 });
    o.n += 1;
    o.pnl += t.pnl;
    if (t.pnl > 0) o.w += 1;
  }
  const ddCurve = [];
  let peak = -Infinity;
  for (const [t, eq] of v.equityCurve) {
    peak = Math.max(peak, eq);
    ddCurve.push([t, peak ? ((eq - peak) / peak) * 100 : 0]);
  }
  const REGIME_AR = { trend: "اتجاه", range: "نطاق", chop: "مذبذب" };
  return `
  ${statusStrip(v)}
  <div class="grid g2" style="margin-top:10px">
    <div class="card"><h3>منحنى الرصيد</h3><canvas class="chart tall" id="anEquity"></canvas></div>
    <div class="card"><h3>التراجع من القمة (%)</h3><canvas class="chart tall" id="anDD"></canvas></div>
  </div>
  <div class="grid g2" style="margin-top:10px">
    <div class="card"><h3>الأرباح اليومية (14 يوم)</h3><canvas class="chart" id="anDays"></canvas></div>
    <div class="card"><h3>صافي كل وكيل</h3><canvas class="chart" id="anAgents"></canvas></div>
  </div>
  <div class="card" style="margin-top:10px">
    <h3>العملات الأكثر تأثيرا على النتيجة</h3>
    <canvas class="chart" id="anSymbols" style="height:${Math.max(90, symRows.length * 22)}px"></canvas>
  </div>
  <div class="card" style="margin-top:10px">
    <h3>معدل النجاح حسب الاستراتيجية</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>الوكيل</th><th>صفقات</th><th>رابحة</th><th>نسبة النجاح</th><th>صافي</th></tr></thead>
      <tbody>
      ${AGENTS.map((a) => {
        const o = byStrat[a.id];
        if (!o) return `<tr><td>${a.code} <span class="tiny dim">${esc(a.nameAr)}</span></td><td colspan="4" class="dim tiny">ما كاينش صفقات</td></tr>`;
        return `<tr><td>${a.code} <span class="tiny dim">${esc(a.nameAr)}</span></td><td class="num">${o.n}</td><td class="num">${o.w}</td>
          <td class="num">${((o.w / o.n) * 100).toFixed(0)}%</td><td class="${signClass(v.agents[a.id].netPnl)}">${fmtSigned(v.agents[a.id].netPnl, 2)}$</td></tr>`;
      }).join("")}
      </tbody>
    </table></div>
  </div>
  <div class="card" style="margin-top:10px">
    <h3>الأداء حسب ظروف السوق</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>الظرف</th><th>صفقات</th><th>نسبة النجاح</th><th>صافي</th></tr></thead>
      <tbody>
      ${Object.entries(regime).map(([k, o]) => `<tr><td>${REGIME_AR[k] || k}</td><td class="num">${o.n}</td><td class="num">${((o.w / o.n) * 100).toFixed(0)}%</td><td class="${signClass(o.pnl)}">${fmtSigned(o.pnl, 2)}$</td></tr>`).join("") || `<tr><td colspan="4" class="dim small">ما كاينش داتا.</td></tr>`}
      </tbody>
    </table></div>
    <div class="tiny dim2" style="margin-top:8px">الظرف كيتحدد من متوسطات BTC والنطاق: اتجاه / نطاق / مذبذب. هاد الجدول كيبيّن فين كل استراتيجية كتبان أحسن — بلا ما نضيف أي تفسير من عندنا.</div>
  </div>`;
}


// ---------- MARKET SCANNER ----------
export const SCAN_FILTERS = [
  ["all", "الكل"],
  ["volume", "أعلى حجم"],
  ["gainers", "أعلى تغير"],
  ["volatility", "أعلى تقلب"],
  ["liquidity", "سيولة عالية"],
  ["clean", "المؤهلة فقط"],
];

export function pageScanner(v) {
  const rows = (v.scanner || []).slice();
  const f = S.scanFilter || "all";
  const maxVol = Math.max(...rows.map((r) => r.volQuote || 0), 1);
  let list = rows;
  if (f === "clean") list = rows.filter((r) => r.eligible);
  if (f === "liquidity") list = rows.filter((r) => (r.liq || 0) >= 0.5);
  if (f === "volume") list = rows.filter((r) => (r.volQuote || 0) >= maxVol * 0.15).sort((a, b) => b.volQuote - a.volQuote);
  if (f === "gainers") list = rows.filter((r) => r.chg24 != null).sort((a, b) => Math.abs(b.chg24) - Math.abs(a.chg24));
  if (f === "volatility") list = rows.filter((r) => r.atrPct != null).sort((a, b) => b.atrPct - a.atrPct);
  return `
  ${statusStrip(v)}
  <div class="card" style="margin-top:10px">
    <div class="row between wrap">
      <h3 style="margin:0">ماسح السوق (${rows.filter((r) => r.eligible).length}/${rows.length} مؤهلة)</h3>
      <span class="tiny dim2">${esc(rows[0]?.regime === "trend" ? "ظرف السوق: اتجاه" : rows[0]?.regime === "range" ? "ظرف السوق: نطاق" : "ظرف السوق: مذبذب")}</span>
    </div>
    <div class="sep"></div>
    <div class="chips">
      ${SCAN_FILTERS.map(([id, label]) => `<button data-scan="${id}" class="${f === id ? "on" : ""}">${label}</button>`).join("")}
    </div>
    <div class="sep"></div>
    <div class="tablewrap"><table class="wide">
      <thead><tr><th>العملة</th><th>السعر</th><th>تغير 24س</th><th>حجم 24س</th><th>تقلب ATR</th><th>حجم غير عادي (z)</th><th>السيولة</th><th>شموع</th><th>الحالة</th></tr></thead>
      <tbody>
      ${list.map((r) => `
        <tr>
          <td class="bold">${esc(r.sym)}</td>
          <td class="num">${fmtPrice(r.price)}</td>
          <td class="num ${signClass(r.chg24 || 0)}">${r.chg24 == null ? "—" : fmtSigned(r.chg24, 2) + "%"}</td>
          <td class="num">${r.volQuote ? "$" + (r.volQuote / 1e6).toFixed(1) + "M" : "—"}</td>
          <td class="num">${r.atrPct == null ? "—" : r.atrPct.toFixed(2) + "%"}</td>
          <td class="num ${r.volZ > 1.5 ? "amber" : "dim"}">${r.volZ == null ? "—" : r.volZ.toFixed(1)}</td>
          <td class="num">${Math.round((r.liq || 0) * 100)}%</td>
          <td class="num dim tiny">${r.candles}</td>
          <td class="tiny ${r.eligible ? "green" : "red"}">${r.eligible ? "مؤهلة للوكلاء" : esc(r.reasons.join(" · "))}</td>
        </tr>`).join("")}
      </tbody>
    </table></div>
    <div class="scroll-hint">← اسحب الجدول أفقيا</div>
    <div class="tiny dim2" style="margin-top:8px">السعر وحده ماشي فرصة شراء: الماسح كيستبعد أي عملة عندها أقل من 210 شمعة أو سيولة 24 ساعة أقل من 5 مليون$. الفلاتر كتختار من نفس الداتا اللي كتغذي الوكلاء.</div>
  </div>`;
}
~~~


## `src/pages2.js` (348 سطر)

~~~js
// ===== pages2.js — risk, learning, docs, settings =====

import { AGENTS, AGENT_BY_ID } from "./agents.js";
import { fmtMoney, fmtPct, fmtPrice, fmtUsd, fmtSigned, dateTime, hhmm, timeAgo } from "./util.js";
import { S, statusStrip, agentColor } from "./ui.js";
import { HARD_CAPS } from "./risk.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const signClass = (v) => (v > 0 ? "green" : v < 0 ? "red" : "dim");
const usd = (v, d = 2) => `<span class="num">${fmtUsd(v, d)}</span>`;
const pct = (v, d = 2) => `<span class="num">${fmtPct(v, d)}</span>`;
const signedUsd = (v) => `<span class="num ${signClass(v)}">${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtMoney(Math.abs(v), 2)}$</span>`;

// ---------- RISK ----------
export function pageRisk(v) {
  const r = v.settings.risk;
  const risk = v.risk;
  const alloc = v.allocation.current || {};
  const totalAlloc = Object.values(alloc).reduce((a, b) => a + b, 0) || 1;
  const sources = v.sources?.sources || {};
  return `
  ${statusStrip(v)}
  <div class="grid g2" style="margin-top:10px">
    <div class="card">
      <h3>حالة المخاطر</h3>
      <div class="stack small">
        <div class="row between"><span class="dim">خسارة اليوم</span><span class="${signClass(risk.dayPct || 0)}">${(risk.dayPct || 0).toFixed(2)}%</span></div>
        <div class="bar"><i style="width:${Math.min(100, Math.abs(risk.dayPct || 0) / r.dailyLossPct * 100)}%;background:${Math.abs(risk.dayPct || 0) >= r.dailyLossPct ? "var(--red)" : "var(--amber)"}"></i></div>
        <div class="row between"><span class="dim">التراجع من القمة</span><span class="${signClass(risk.ddPct || 0)}">${(risk.ddPct || 0).toFixed(2)}%</span></div>
        <div class="bar"><i style="width:${Math.min(100, Math.abs(risk.ddPct || 0) / r.maxDrawdownPct * 100)}%;background:${Math.abs(risk.ddPct || 0) >= r.maxDrawdownPct ? "var(--red)" : "var(--amber)"}"></i></div>
        <div class="row between"><span class="dim">الحالة</span><span class="${risk.halted ? "red" : "green"}">${risk.halted ? "موقوف" : "مسموح"}</span></div>
        ${risk.halted ? `<div class="warnbox">${esc(risk.haltReason || "")}</div>` : ""}
        <div class="row between"><span class="dim">آخر شمعة</span><span class="num tiny">${v.lastCandleTime ? dateTime(v.lastCandleTime) : "—"} (${v.dataAgeMin != null ? v.dataAgeMin + " د" : "—"})</span></div>
        <div class="row between"><span class="dim">آخر تحديث سعر</span><span class="num tiny">${v.tickerAt ? timeAgo(v.tickerAt, v.now) : "—"}</span></div>
      </div>
      <div class="sep"></div>
      <button class="btn ${v.settings.emergencyStop ? "primary" : "danger"}" id="btnEmergency" ${v.readOnly ? "disabled" : ""} style="width:100%">
        ${v.settings.emergencyStop ? "حيّد الإيقاف الطارئ" : "⛔ إيقاف طارئ — وقّف كل الدخول"}
      </button>
      <div class="hint">الإيقاف الطارئ كيمنع أي دخول جديد فالحين. المراكز المفتوحة كتبقى كتتبع الهدف والوقف ديالها.</div>
    </div>

    <div class="card">
      <h3>حدود المخاطر (قابلة للتعديل)</h3>
      <div class="grid g2">
        <div><label class="field">مخاطرة الصفقة (% من رصيد الوكيل)</label><input type="number" id="r-perTrade" step="0.1" min="0.05" max="${HARD_CAPS.perTradePct}" value="${r.perTradePct}"><div class="hint">أقصى ${HARD_CAPS.perTradePct}%</div></div>
        <div><label class="field">حد الخسارة اليومي (%)</label><input type="number" id="r-daily" step="0.5" min="0.2" max="${HARD_CAPS.dailyLossPct}" value="${r.dailyLossPct}"><div class="hint">أقصى ${HARD_CAPS.dailyLossPct}%</div></div>
        <div><label class="field">حد التراجع (%)</label><input type="number" id="r-dd" step="1" min="1" max="${HARD_CAPS.maxDrawdownPct}" value="${r.maxDrawdownPct}"><div class="hint">أقصى ${HARD_CAPS.maxDrawdownPct}%</div></div>
        <div><label class="field">أقصى مراكز مفتوحة (الكل)</label><input type="number" id="r-open" step="1" min="1" max="${HARD_CAPS.maxOpenTotal}" value="${r.maxOpenTotal}"></div>
        <div><label class="field">أقصى مراكز لكل وكيل</label><input type="number" id="r-openAgent" step="1" min="1" max="${HARD_CAPS.maxOpenPerAgent}" value="${r.maxOpenPerAgent}"></div>
        <div><label class="field">أقصى حجم مركز (% من رصيد الوكيل)</label><input type="number" id="r-maxPos" step="5" min="5" max="${HARD_CAPS.maxPositionPct}" value="${r.maxPositionPct}"></div>
        <div><label class="field">حد الارتباط</label><input type="number" id="r-corr" step="0.05" min="0.5" max="0.95" value="${r.corrThreshold}"></div>
        <div><label class="field">الرسوم (نقطة أساس لكل جهة)</label><input type="number" id="r-fee" step="1" min="0" max="50" value="${r.feeBps}"></div>
      </div>
      <button class="btn primary" id="btnSaveRisk" ${v.readOnly ? "disabled" : ""} style="margin-top:10px;width:100%">حفظ الحدود</button>
      <div class="hint">حتى لو زدتي فالرقم، النظام كيقصّو على السقف الصلب (${HARD_CAPS.perTradePct}% للصفقة، ${HARD_CAPS.dailyLossPct}% يومي، ${HARD_CAPS.maxDrawdownPct}% تراجع). الرافعة معطلة.</div>
    </div>
  </div>

  <div class="card" style="margin-top:10px">
    <div class="row between"><h3 style="margin:0">توزيع رأس المال الحالي</h3><span class="tiny dim2">${v.settings.autoRebalance ? "إعادة توزيع تلقائية مفعلة" : "إعادة التوزيع مطفية"}</span></div>
    <div class="sep"></div>
    <div class="stack">
      ${AGENTS.map((a) => {
        const val = alloc[a.id] || 0;
        const share = (val / totalAlloc) * 100;
        return `<div class="row" style="gap:8px">
          <span class="tiny" style="width:34px;color:${agentColor(v.agents[a.id])}">${a.code}</span>
          <div class="bar" style="flex:1"><i style="width:${share}%;background:${agentColor(v.agents[a.id])}"></i></div>
          <span class="tiny num dim" style="width:64px;text-align:left">${fmtMoney(val, 2)}$ · ${share.toFixed(0)}%</span>
        </div>`;
      }).join("")}
    </div>
    <div class="sep"></div>
    <details><summary>سجل إعادة التوزيع (${v.allocation.log?.length || 0})</summary>
      <div class="log" style="max-height:220px">
        ${(v.allocation.log || []).slice(-25).reverse().map((l) => `<div class="item"><span class="t">${dateTime(l.t)}</span><span class="tiny dim">${esc(l.text)}</span></div>`).join("") || `<div class="item"><span class="dim tiny">ما كاينش تحويلات بعد.</span></div>`}
      </div>
    </details>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>سجل المخاطر والتنفيذ (${v.riskLog.length})</h3>
    <div class="log">
      ${v.riskLog.map((r2) => `
        <div class="item ${r2.approved === true ? "ok" : r2.approved === false ? "no" : ""}">
          <span class="t">${r2.t ? hhmm(r2.t) : "—"}</span>
          ${r2.sym ? `<span class="tag">${esc(r2.sym)}</span>` : ""}
          ${r2.agentId ? `<span class="tiny bold">${esc(AGENT_BY_ID[r2.agentId]?.code || r2.agentId)}</span>` : ""}
          <span class="tiny dim">${esc(r2.text || r2.reason || "")}</span>
        </div>`).join("") || `<div class="item"><span class="dim">ما كاينش أحداث.</span></div>`}
    </div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>مصادر البيانات</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>المصدر</th><th>الحالة</th><th>الزمن</th><th>ملاحظة</th></tr></thead>
      <tbody>
      ${Object.entries(sources).map(([id, s]) => `
        <tr>
          <td class="bold">${esc(s.label || id)}${id === v.source ? ' <span class="tag ok">مستعمل</span>' : ""}</td>
          <td class="${s.ok ? "green" : "red"}">${s.ok ? "كيجاوب" : "ما كيجاوبش"}</td>
          <td class="num dim tiny">${s.ms}ms</td>
          <td class="tiny dim">${esc(s.error || (s.ok ? `${s.candles} شموع اختبار` : ""))}</td>
        </tr>`).join("") || `<tr><td colspan="4" class="dim small">ما تعملش الفحص بعد.</td></tr>`}
      </tbody>
    </table></div>
    <div class="tiny dim2" style="margin-top:8px">إلا حبس المصدر الرئيسي، المنصة كتدوز أوتوماتيكيا على اللي مورا. إلا حبسو كاملين، الدخول كيتوقف (ما كاينش تخمين).</div>
  </div>`;
}

// ---------- LEARNING ----------
export function pageLearning(v) {
  const props = v.proposals || [];
  return `
  ${statusStrip(v)}
  <div class="card" style="margin-top:10px">
    <div class="row between"><h3 style="margin:0">ذاكرة الوكلاء والتعلم</h3><span class="tiny dim2">${esc(v.learningSummary.note)}</span></div>
    <div class="sep"></div>
    <div class="tablewrap"><table>
      <thead><tr><th>الوكيل</th><th>صفقات</th><th>نجاح كلي</th><th>آخر 20</th><th>PF</th><th>الحالة</th><th>تعديل مطبّق</th></tr></thead>
      <tbody>
      ${AGENTS.map((a) => {
        const l = v.learnings[a.id] || {};
        const params = v.agents[a.id].params || {};
        const hasParams = Object.keys(params).length > 0;
        return `<tr>
          <td>${a.code} <span class="tiny dim">${esc(a.nameAr)}</span></td>
          <td class="num">${l.trades ?? 0}</td>
          <td class="num">${l.trades ? l.winRate.toFixed(0) + "%" : "—"}</td>
          <td class="num">${l.recentTrades ? l.recentWinRate.toFixed(0) + "%" : "—"}</td>
          <td class="num">${l.trades ? l.pf.toFixed(2) : "—"}</td>
          <td class="tiny ${l.degrading ? "red" : l.improving ? "green" : "dim"}">${l.degrading ? "كيتراجع" : l.improving ? "كيتحسن" : "مستقر"}</td>
          <td class="tiny dim">${hasParams ? esc(JSON.stringify(params)) : "—"}</td>
        </tr>`;
      }).join("")}
      </tbody>
    </table></div>
    <div class="tiny dim2" style="margin-top:8px">كل وكيل كيسجل قراراتو وأسبابها ونتائجها. ملي كيبان تراجع (نسبة نجاح آخر 20 صفقة طاحت 15 نقطة وأكثر بعد 30 صفقة)، النظام كيقترح تعديل — ولكن ما كيبدلش استراتيجية حية بلا موافقتك.</div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>اقتراحات تعديل كتسنى الموافقة (${props.filter((p) => p.status === "pending").length})</h3>
    <div class="stack">
      ${props.length ? props.map((p) => `
        <div class="card" style="background:#0b1219">
          <div class="row between wrap">
            <div class="small bold">${esc(AGENT_BY_ID[p.agentId]?.code || p.agentId)} · ${esc(p.label)}</div>
            <span class="pill ${p.status === "pending" ? "warn" : p.status === "approved" ? "paper" : "bad"}">${p.status === "pending" ? "كتسنى" : p.status === "approved" ? "تطبّق" : "مرفوض"}</span>
          </div>
          <div class="tiny dim" style="margin-top:4px">${esc(p.reason)}</div>
          ${p.sandbox ? `<div class="tiny dim2" style="margin-top:4px">اختبار خارج العينة: PF ${p.sandbox.osPF} · ${p.sandbox.osTrades} صفقة · نجاح ${p.sandbox.osWinRate}% · نتيجة ${p.sandbox.osNetPct}% · (داخل العينة PF ${p.sandbox.isPF} على ${p.sandbox.isTrades}) → ${esc(p.verdict)}</div>` : `<div class="tiny dim2" style="margin-top:4px">ما كانش داتا كافية للاختبار.</div>`}
          ${p.status === "pending" ? `<div class="row" style="gap:8px;margin-top:8px">
            <button class="btn sm primary" data-approve="${p.id}" ${v.readOnly ? "disabled" : ""}>موافق، طبّق</button>
            <button class="btn sm ghost" data-reject="${p.id}">لا، خلّيها</button>
          </div>` : ""}
        </div>`).join("") : `<div class="dim small">ما كاينش اقتراحات دابا. النظام كيقترح فقط ملي كيشوف تراجع مؤكد بالداتا.</div>`}
    </div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>واش الوكلاء "كيتعلمو" فعلا؟</h3>
    <div class="doc small">
      <p>باش نكونو صادقين: الوكلاء ما كيتدربوش بنموذج تعلم آلي على الداتا. اللي كاين فعلا هو:</p>
      <ul>
        <li><b>ذاكرة تنفيذية:</b> كل قرار وكل صفقة كتتسجل بسببها ونتيجتها وظرف السوق اللي كانت فيه.</li>
        <li><b>قياس مستمر:</b> نسبة النجاح و PF كيتحسبو على كل الصفقات وآخر 20 صفقة.</li>
        <li><b>كشف التراجع:</b> ملي آخر 20 صفقة كتطيح 15 نقطة تحت المعدل العام (بعد 30 صفقة على الأقل)، الوكيل كيتعلمن "كيتراجع" ووزنو فالعقل المركزي كينقص.</li>
        <li><b>اقتراح + اختبار خارج العينة:</b> التعديل كيتجرب على 40% من الداتا اللي ما تخدّماتش فالتجربة الأولى، ونتيجتو كتبان ليك قبل الموافقة.</li>
        <li><b>ما كاينش تغيير أوتوماتيكي:</b> الاستراتيجية الحية ما كتبدلش بلا موافقتك.</li>
      </ul>
      <p class="dim2 tiny">نموذج تعلم آلي حقيقي كيحتاج داتا تاريخية كبيرة وسيرفر للتدريب — هادشي ماشي فهاد النسخة، وما كنقولوش بلي كاين.</p>
    </div>
  </div>`;
}

// ---------- DOCS ----------
export function pageDocs(v) {
  return `
  ${statusStrip(v)}
  <div class="card doc" style="margin-top:10px">
    <h3 style="margin-bottom:8px">المعمارية التقنية</h3>
    <p>NEURAL TRADER X مبنية كوحدة واحدة كتخدم كاملة فالمتصفح: نفس محرك التداول، نفس الوكلاء، نفس إدارة المخاطر اللي كتشوفو فهاد الصفحة هو اللي كيخدم. ما كاينش واجهة مزوقة فوق منطق وهمي.</p>

    <h4>الوحدات (كل وحدة عندها مسؤولية وحدة)</h4>
    <div class="tablewrap"><table>
      <thead><tr><th>الوحدة</th><th>المسؤولية</th></tr></thead>
      <tbody>
        <tr><td><code>market.js</code></td><td class="wrapcell">جلب الشموع والأسعار ودفتر الأوامر من منصات عمومية (OKX, Binance, Bybit, Coinbase, Kraken) بلا مفاتيح، مع تبديل أوتوماتيكي للمصدر.</td></tr>
        <tr><td><code>indicators.js</code></td><td class="wrapcell">EMA, RSI, MACD, Bollinger, ATR, Donchian, OBV, z-score — كلها سلاسل محسوبة على الشموع المسدودة فقط (بلا نظر للمستقبل).</td></tr>
        <tr><td><code>agents.js</code></td><td class="wrapcell">10 استراتيجيات مستقلة. كل وكيل دالة نقية: كتاخد الداتا وترجع إشارة أو لا شي.</td></tr>
        <tr><td><code>orchestrator.js</code></td><td class="wrapcell">تنقيط متعدد المعايير، حل التعارض، منع التكرار، تسجيل سبب كل قبول ورفض.</td></tr>
        <tr><td><code>risk.js</code></td><td class="wrapcell">حدود الصفقة واليوم والتراجع، الارتباط، حداثة الداتا، الحجم. ما كاين وكيل كيدوز منو.</td></tr>
        <tr><td><code>execution.js</code></td><td class="wrapcell">تنفيذ ورقي: انزلاق محسوب من دفتر الأوامر الحقيقي، رسوم، وقف/هدف/تريلينغ.</td></tr>
        <tr><td><code>portfolio.js</code></td><td class="wrapcell">محفظة منفصلة لكل وكيل: نقد، مراكز، صفقات، منحنى، تراجع أقصى.</td></tr>
        <tr><td><code>allocation.js</code></td><td class="wrapcell">إعادة توزيع رأس المال بحد أدنى من الصفقات وسقف لكل وكيل واحتياطي 10%، مع سجل أسباب.</td></tr>
        <tr><td><code>learning.js</code></td><td class="wrapcell">ذاكرة، كشف تراجع، اقتراح تعديل + اختبار خارج العينة، والموافقة ديالك قبل التطبيق.</td></tr>
        <tr><td><code>backtest.js</code></td><td class="wrapcell">اختبار تاريخي و Walk-forward (60% داخل العينة / 40% خارجها) بنفس الرسوم.</td></tr>
        <tr><td><code>engine.js</code></td><td class="wrapcell">الحلقة الرئيسية: إعادة تشغيل الشموع اللي فاتت، ثم التحديث اللحظي، والحفظ.</td></tr>
        <tr><td><code>store.js</code></td><td class="wrapcell">الحفظ فالتليفون (localStorage) + تصدير/استيراد نسخة.</td></tr>
      </tbody>
    </table></div>

    <h4>كيفاش كتخدم الحلقة</h4>
    <ul>
      <li>عند الفتح: كتجيب 300 شمعة (4 ساعات) لكل عملة، كتحسب المؤشرات، ومن بعد <b>كتعاود تشغل</b> كل شمعة مسدودة من آخر نقطة مسجلة حتى دابا.</li>
      <li>كل شمعة: تحديث المراكز (وقف/هدف/تريلينغ) → الوكلاء كيحللو → العقل المركزي كينقط → المخاطر كتقيس → التنفيذ الورقي → تحديث الرصيد والتراجع.</li>
      <li>كل 15 ثانية: أسعار لحظية ودفتر الأوامر، فحص الوقف والهدف والأوامر المحدودة بالثمن الحقيقي — هادا هو التنفيذ ومراقبة السعر، وتحديث الشموع إلا تسدات شمعة 4 ساعات جديدة.</li>
    </ul>

    <h4>إعادة التشغيل = نتائج قابلة للتكرار</h4>
    <p>نفس الشموع، نفس القرارات، نفس الصفقات. هادشي كيخليك تقدر تتحقق من أي نتيجة: كل صفقة مسجلة بسبب الدخول، سبب الخروج، الانزلاق، والرسوم.</p>
    <div class="warnbox" style="margin-top:8px"><b>حدود لازم تعرفها:</b> ملي التليفون مطفي، المحرك ماشي خدام. ملي كتحل الصفحة كيعاود يشغل الشموع اللي فاتت — يعني كيحاكي اللي كان غادي يوقع، ماشي بلي كان خدام فالوقت الحقيقي. فجوة أكثر من 3 أيام ما كتتعاودش، وكيتسجل تنبيه بهاد الخصوص.</div>

    <h4>الداتا كتحترم وقتها</h4>
    <p>كل شمعة تاريخية كتتحاكم باللي كان معروف وقتها، ماشي باللي معروف دابا:</p>
    <ul>
      <li><b>Fear &amp; Greed:</b> سلسلة يومية كاملة من alternative.me؛ الشمعة كتاخد قيمة نهارها.</li>
      <li><b>معدل التمويل:</b> تاريخ تسويات 8 ساعات من OKX؛ الشمعة كتاخد آخر تسوية قبل وقتها.</li>
      <li><b>نسبة الشراء/البيع:</b> ما كاينش تاريخ مجاني كافي، فكتستعمل غير فالوقت الحقيقي وما كتتعمرش بالغد.</li>
      <li><b>حجم التداول:</b> للشمعة التاريخية كيتحسب من 96 شمعة اللي قبلها، ماشي من حجم 24 ساعة ديال دابا.</li>
    </ul>
    <p class="tiny dim2">اختبار آلي كيثبت هادشي: نفس الشموع مع F&amp;G مبدل من 10 لـ88 كتعطي نفس الصفقات بالضبط.</p>

    <h4>الأوامر المحدودة والماسح</h4>
    <ul>
      <li><b>أوامر محدودة:</b> الوكلاء اللي كيتسناو سعر أحسن (العودة للمتوسط والاختراقات) كيحطو أمر بسعر أحسن بـ0.3×ATR، صالح 4 شموع، كيتنفذ إلا لمس السعر وكيتلغى إلا انتهت المدة — وكل خطوة مسجلة.</li>
      <li><b>ماسح السوق:</b> صفحة كتعرض كل عملة بالسعر والتغير والحجم والتقلب والسيولة، وكتقول علاش عملة مؤهلة ولا مستبعدة (داتا ناقصة ولا سيولة ضعيفة).</li>
      <li><b>مسح الفروق:</b> كيخدم غير على الأسعار الحية بين المنصات، حيت الفرق بين منصتين ماشي حاجة تاريخية. وفالعادة الفرق الحقيقي أصغر من الرسوم (0.25%)، فهاد الوكيل كيبقى بلا صفقات — وهادشي صحيح: ما كاينش ربح صافي.</li>
    </ul>

    <h4>وكلاء غير مثبتين</h4>
    <p>هاد الوكلاء الأربعة ما قدروش يتختبرو بالشموع التاريخية، حيت كيعتمدو على داتا ما كاينش ليها تاريخ مجاني:</p>
    <ul>
      <li><b>R2 MARKET SENTIMENT AI</b> — نسبة الشراء/البيع ما كاينش ليها تاريخ مجاني كافي.</li>
      <li><b>R3 ARBITRAGE SCANNER</b> — الفروق بين المنصات كتوجد غير فالوقت الحقيقي، والفرق الحقيقي فالعادة أصغر من الرسوم.</li>
      <li><b>R4 SMART MONEY ANALYST</b> — دفتر الأوامر التاريخي ما كاينش، فالإشارة كتخدم غير فاللحظة.</li>
      <li><b>L4 VOLUME INTELLIGENCE</b> — ما عندو نتيجة مثبتة فالتجارب (426 تركيبة، 4 سنين داتا).</li>
    </ul>
    <p class="tiny dim2">«غير مثبت» ماشي «خايب»: كيعني ما عندناش دليل إحصائي على أنو كيربح. باقي كيخدم ومسجل، ولكن ما كتحسبش نتيجتو كأنها مثبتة.</p>

    <h4>شنو حقيقي وشنو محاكاة</h4>
    <ul>
      <li><b>حقيقي:</b> الأسعار، الشموع، الحجم، دفتر الأوامر، معدل التمويل، نسبة الشراء/البيع، Fear &amp; Greed — كلها من APIs عمومية، والمصدر ظاهر فوق.</li>
      <li><b>محاكاة:</b> الأموال. كل صفقة ورقية. الرصيد ماشي فلوس حقيقية، وما كاينش أي اتصال بمنصة تداول.</li>
      <li><b>محسوب:</b> الانزلاق من دفتر الأوامر الحقيقي وقت التحديث اللحظي؛ وفإعادة التشغيل من نموذج ثابت (6 نقاط أساس) حيت دفتر الأوامر التاريخي ما كاينش. كل صفقة كتسجل أي وحدة استعملت.</li>
    </ul>

    <h4>شنو كيحتاج سيرفر (ماشي فهاد النسخة)</h4>
    <ul>
      <li>تشغيل 24/7 بلا ما تكون الصفحة محلولة (هاد النسخة كتشتغل غير ملي كتحل).</li>
      <li>التداول الحقيقي: مفاتيح API، إدارة أوامر على المنصة، سجلات غير قابلة للتلاعب.</li>
      <li>قاعدة بيانات مركزية (PostgreSQL/TimescaleDB) بدل التخزين فالتليفون.</li>
      <li>تنبيهات Push و WebSocket للأسعار بدل الـ polling.</li>
      <li>اختبارات Walk-forward ثقيلة ونماذج تعلم آلي.</li>
    </ul>
    <p class="tiny dim2">هاد النسخة سطاتيك بالكامل: GitHub Pages، بلا backend، بلا مفاتيح، بلا أي حاجة مدفوعة.</p>

    <h4>الأمان</h4>
    <ul>
      <li>ما كاينش أي مفتاح API ولا سر فالكود، حيت ما كاينش اتصال بحساب تداول.</li>
      <li>البيانات كاملة كتبقى فالتليفون. ما كتطلعش لأي سيرفر ديالنا.</li>
      <li>التداول الحقيقي كيتفعل غير بمفاتيح كتحطها نتا، ومن بعد موافقة صريحة — وماشي فالنسخة الحالية.</li>
    </ul>

    <h4>الاختبارات</h4>
    <div id="testsReport" class="small"></div>
  </div>`;
}

// ---------- SETTINGS ----------
export function pageSettings(v) {
  const sources = Object.keys(v.sources?.sources || {});
  return `
  ${statusStrip(v)}
  <div class="grid g2" style="margin-top:10px">
    <div class="card">
      <h3>رأس المال</h3>
      <label class="field">رأس المال لكل وكيل ($)</label>
      <input type="number" id="set-capital" step="1" min="1" max="1000" value="${v.settings.capitalPerAgent}">
      <div class="hint">10 وكلاء × المبلغ = إجمالي رأس المال الورقي. التغيير كيتم فـ"ريسيت" جديد.</div>
      <div class="row" style="gap:8px;margin-top:10px">
        <button class="btn" id="btnCapital" ${v.readOnly ? "disabled" : ""}>طبّق على رأس المال</button>
      </div>
      <div class="sep"></div>
      <label class="row" style="gap:8px">
        <input type="checkbox" id="set-autoRebalance" ${v.settings.autoRebalance ? "checked" : ""} style="width:auto">
        <span class="small">إعادة توزيع رأس المال تلقائيا حسب الأداء</span>
      </label>
      <div class="hint">كتحتاج 15 صفقة على الأقل لكل وكيل، سقف 30% لوكيل واحد، واحتياطي 10% ما كيتوزعش.</div>
    </div>

    <div class="card">
      <h3>مصدر البيانات</h3>
      <label class="field">المصدر</label>
      <select id="set-source">
        <option value="auto" ${v.settings.sourcePreference === "auto" ? "selected" : ""}>أوتوماتيكي (الأول اللي كيجاوب)</option>
        ${sources.map((id) => `<option value="${id}" ${v.settings.sourcePreference === id ? "selected" : ""}>${esc(v.sources.sources[id].label)}${v.sources.sources[id].ok ? "" : " (ما كيجاوبش)"}</option>`).join("")}
      </select>
      <div class="hint">بدّل المصدر إلا كان اللي كتستعمل كيتبلوكا فالمغرب. المنصة كتبقى كتخدم بنفس الطريقة.</div>
      <div class="sep"></div>
      ${v.readOnly ? `<div class="hint" style="margin-bottom:8px">هاد الشاشة كتعرض السجل المجدول (المحرك كيدور فـGitHub Actions). الأزرار اللي كتبدل السجل مطفيّة هنا، والمحفظة ديال هاد التيليفون ما تمسّاتش.</div>` : ""}
      <h3>النسخ الاحتياطي</h3>
      <div class="row wrap" style="gap:8px">
        <button class="btn sm" id="btnExport">تصدير نسخة (JSON)</button>
        <button class="btn sm" id="btnImport" ${v.readOnly ? "disabled" : ""}>استيراد نسخة</button>
        ${v.timeframeChange || v.archive ? `<button class="btn sm" id="btnArchive">تنزيل أرشيف الإطار السابق (JSON)</button>` : ""}
        <input type="file" id="fileImport" accept="application/json" style="display:none">
      </div>
      <div class="hint">النسخة فيها كل شي: المحافظ، الصفقات، القرارات، السجلات. كتقدر ترجعها فأي تليفون.</div>
      ${v.timeframeChange ? `<div class="hint">الأرقام الحالية بدات من جديد على ${esc(v.timeframeChange.to)}. الصفقات القديمة (${v.archive?.last?.totals?.trades ?? v.timeframeChange.archivedTrades} صفقة على ${esc(v.timeframeChange.from)}) محفوظة فالأرشيف وماشي محسوبة فالأرقام الحية.</div>` : ""}
    </div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>المنصة</h3>
    <div class="grid g4">
      <div><div class="label tiny dim">الوضع</div><div class="bold">PAPER TRADING</div></div>
      <div><div class="label tiny dim">الشمعة</div><div class="bold num">${esc(v.timeframe || "4H")}</div></div>
      <div><div class="label tiny dim">العملات</div><div class="bold num">${v.engineStats.universe.length}</div></div>
      <div><div class="label tiny dim">بدا</div><div class="bold tiny">${dateTime(v.engineStats.startedAt)}</div></div>
    </div>
    <div class="sep"></div>
    <div class="stack small">
      <div class="row between"><span class="dim">شموع معالجة</span><span class="num">${v.engineStats.processed.toLocaleString("en-US")}</span></div>
      <div class="row between"><span class="dim">شموع معاد تشغيلها</span><span class="num">${v.engineStats.replayCandles.toLocaleString("en-US")}</span></div>
      <div class="row between"><span class="dim">تحديثات لحظية</span><span class="num">${v.engineStats.liveTicks}</span></div>
      <div class="row between"><span class="dim">مرات التشغيل</span><span class="num">${v.engineStats.boots}</span></div>
      <div class="row between"><span class="dim">فجوات داتا</span><span class="num ${v.gaps.length ? "amber" : ""}">${v.gaps.length}</span></div>
    </div>
    ${v.gaps.length ? `<div class="warnbox" style="margin-top:8px">${v.gaps.slice(-3).map((g) => `${esc(g.sym)}: ${g.candles} شمعة (~${Math.round(g.candles * 15 / 60)} ساعة)`).join("<br>")}</div>` : ""}
    <div class="sep"></div>
    <div class="row wrap" style="gap:8px">
      <button class="btn danger" id="btnReset" ${v.readOnly ? "disabled" : ""}>ريسيت كامل (بدا من جديد)</button>
    </div>
    <div class="hint">الريسيت كيمسح المحافظ والصفقات والسجلات من هاد التليفون، وكيعاود يشغل المحرك من الشموع الحقيقية. ما كيمسحش أي حاجة عند المنصات — ما كاينش اتصال بهاديك.</div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>على المنصة</h3>
    <div class="doc small">
      <p>NEURAL TRADER X — منصة تداول ورقية ب10 وكلاء مستقلين، عقل مركزي، وإدارة مخاطر. كل الأرقام اللي كتشوف محسوبة من داتا سوق حقيقية، وكل صفقة مسجلة بالسبب ديالها.</p>
      <p class="dim2 tiny">هادي أداة قياس وتجريب استراتيجيات، ماشي وعد بالربح. أي نتيجة هنا ورقية، وما كتصلحش كاستشارة مالية.</p>
    </div>
  </div>`;
}
~~~


## `src/portfolio.js` (138 سطر)

~~~js
// ===== portfolio.js — one independent paper portfolio per agent =====
// Accounting is explicit: cash + signed position value. A short is not a magic
// negative balance, it is cash received against a negative position value.

import { clamp, mean, sum, safeDiv } from "./util.js";

export function createAgentState(agentId, initialCapital) {
  return {
    agentId,
    initial: initialCapital,      // original grant, never changed
    capitalBase: initialCapital,  // capital currently under management (moves on reallocation)
    cash: initialCapital,
    positions: [],
    trades: [],
    peakEquity: initialCapital,
    dayKey: null,
    dayStartEquity: initialCapital,
    halted: false,
    haltReason: null,
    params: {},          // only ever changed by an approved proposal
    memory: { streak: 0, lastLossAt: 0, recentResults: [] },
  };
}

export function positionMarketValue(pos, price) {
  if (pos.kind === "spread") return 0; // capital never left the account for a spread paper trade
  return pos.side === "long" ? pos.qty * price : -pos.qty * price;
}

export function positionUnrealized(pos, price) {
  if (pos.kind === "spread") {
    const curNet = pos.curNetPct ?? pos.entryNetPct;
    return (pos.notional * (curNet - pos.entryNetPct)) / 100;
  }
  if (pos.side === "long") return (price - pos.entryPrice) * pos.qty;
  return (pos.entryPrice - price) * pos.qty;
}

// Equity is attribution, not a private wallet: the capital the agent was given,
// plus what it has actually won or lost, plus what its open positions are worth.
// When positions are funded by the shared book this is the only correct measure.
export function agentEquity(as, prices) {
  const base = as.capitalBase ?? as.initial ?? 0;
  const realized = sum((as.trades || []).map((t) => t.pnl || 0));
  let unreal = 0;
  let openFees = 0;
  for (const p of as.positions) {
    unreal += positionUnrealized(p, prices[p.sym] ?? p.entryPrice);
    openFees += p.entryFee || 0; // already paid, not yet in a closed trade
  }
  return base + realized + unreal - openFees;
}

export function agentUnrealized(as, prices) {
  return sum(as.positions.map((p) => positionUnrealized(p, prices[p.sym] ?? p.entryPrice)));
}

export function realizedStats(trades) {
  const n = trades.length;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = sum(wins.map((t) => t.pnl));
  const grossLoss = Math.abs(sum(losses.map((t) => t.pnl)));
  const netPnl = sum(trades.map((t) => t.pnl));
  const fees = sum(trades.map((t) => t.fees));
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? (wins.length / n) * 100 : 0,
    pf: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    avgWin: wins.length ? grossWin / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    netPnl,
    fees,
    avgDurationMs: n ? mean(trades.map((t) => t.durationMs || 0)) : 0,
  };
}

export function equityCurve(initial, trades) {
  const out = [initial];
  let eq = initial;
  for (const t of [...trades].sort((a, b) => a.exitTime - b.exitTime)) {
    eq += t.pnl;
    out.push(eq);
  }
  return out;
}

export function maxDrawdown(values) {
  let peak = -Infinity, worst = 0;
  for (const v of values) {
    if (v > peak) peak = v;
    if (peak > 0) worst = Math.min(worst, ((v - peak) / peak) * 100);
  }
  return Math.abs(worst);
}

export function agentSnapshot(as, prices, now) {
  const equity = agentEquity(as, prices);
  const stats = realizedStats(as.trades);
  const curve = equityCurve(as.initial, as.trades);
  const dd = maxDrawdown([...curve, equity]);
  const unrealized = agentUnrealized(as, prices);
  const base = as.capitalBase ?? as.initial;
  return {
    agentId: as.agentId,
    initial: as.initial,
    capitalBase: base,
    cash: as.cash,
    equity,
    unrealized,
    netPnl: equity - base,
    returnPct: base ? ((equity - base) / base) * 100 : 0,
    openPositions: as.positions.length,
    ...stats,
    maxDD: dd,
    halted: as.halted,
    haltReason: as.haltReason,
    score: riskAdjustedScore({ equity, initial: base, stats, dd }),
    params: as.params || {},
  };
}

// Rank by risk-adjusted performance, not raw profit: return per unit of drawdown,
// shrunk toward zero while the trade count is small.
export function riskAdjustedScore({ equity, initial, stats, dd }) {
  if (!stats.trades) return 0;
  const ret = initial ? (equity - initial) / initial : 0;
  const confidence = clamp(stats.trades / 25, 0.15, 1);
  const ddPenalty = 1 / (1 + dd / 8);
  return ret * 100 * confidence * ddPenalty;
}

export function totalEquity(agentStates, prices) {
  return sum(Object.values(agentStates).map((as) => agentEquity(as, prices)));
}
~~~


## `src/render.js` (299 سطر)

~~~js
// ===== render.js — shell, routing, charts and event wiring =====

import { S, pageHome, agentColor } from "./ui.js";
import { pageAgents, pageTrades, pageAnalytics, pageScanner } from "./pages.js";
import { pageRisk, pageLearning, pageDocs, pageSettings } from "./pages2.js";
import { AGENTS, AGENT_BY_ID } from "./agents.js";
import { drawEquity, drawBars, drawHeat, drawSparkline } from "./charts.js";
import { exportState, importState } from "./store.js";
import { dayKey, dateTime, hhmm, fmtMoney } from "./util.js";

let engine = null;
export function attachEngine(e) { engine = e; }

export const TABS = [
  ["home", "الرئيسية", "◈"],
  ["agents", "الوكلاء", "☰"],
  ["scanner", "الماسح", "◎"],
  ["trades", "الصفقات", "⇄"],
  ["analytics", "التحليلات", "∿"],
  ["risk", "المخاطر", "⛨"],
  ["learning", "التعلم", "⌁"],
  ["docs", "المعمارية", "❖"],
  ["settings", "الإعدادات", "⚙"],
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function shell(v) {
  const step = 15 * 60000;
  const mins = v.lastCandleTime ? Math.max(0, Math.ceil((step - (v.now % step)) / 60000)) : null;
  return `
  <header class="top">
    <div class="brand-mark">N</div>
    <div class="brand"><b>NEURAL TRADER X</b><span>10 وكلاء · عقل مركزي · إدارة مخاطر</span></div>
    <div class="spacer"></div>
    <div class="row" style="gap:6px">
      <span class="pill paper"><span class="dot"></span> PAPER</span>
      <span class="pill ${v.dataFresh ? "" : "warn"}">${mins != null ? `شمعة جديدة بعد ${mins}د` : "—"}</span>
    </div>
  </header>
  <nav class="tabs">
    ${TABS.map(([id, label, ic]) => `<button data-tab="${id}" class="${S.tab === id ? "on" : ""}"><span class="ic">${ic}</span>${label}</button>`).join("")}
  </nav>
  <main id="view"></main>`;
}

function currentPage(v) {
  switch (S.tab) {
    case "agents": return pageAgents(v);
    case "scanner": return pageScanner(v);
    case "trades": return pageTrades(v);
    case "analytics": return pageAnalytics(v);
    case "risk": return pageRisk(v);
    case "learning": return pageLearning(v);
    case "docs": return pageDocs(v);
    case "settings": return pageSettings(v);
    default: return pageHome(v);
  }
}

export function render(v) {
  if (!v) return;
  const root = document.getElementById("app");
  if (!root) return;
  const typing = document.activeElement && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
  if (typing && S.tab === S.lastRenderedTab) {
    // do not wipe a form the user is filling in
    S.lastView = v;
    return;
  }
  S.lastView = v;
  S.lastRenderedTab = S.tab;
  const scrollY = window.scrollY;
  root.innerHTML = shell(v);
  document.getElementById("view").innerHTML = currentPage(v);
  drawCharts(v);
  paintTests();
  window.scrollTo(0, scrollY);
}

function agentCurve(v, id) {
  const initial = v.agents[id]?.initial ?? 0;
  const trades = [...v.trades].filter((t) => t.agentId === id).reverse();
  const out = [initial];
  let eq = initial;
  for (const t of trades) { eq += t.pnl; out.push(eq); }
  return out;
}

function drawCharts(v) {
  if (S.tab === "home") {
    drawEquity(document.getElementById("equityChart"), v.equityCurve, { baseline: v.totals.capital });
    if (S.agent) {
      const c = document.querySelector(`[data-spark="${S.agent}"]`);
      if (c) drawSparkline(c, agentCurve(v, S.agent), agentColor(v.agents[S.agent]));
    }
  }
  if (S.tab === "analytics") {
    drawEquity(document.getElementById("anEquity"), v.equityCurve, { baseline: v.totals.capital });
    const dd = [];
    let peak = -Infinity;
    for (const [t, eq] of v.equityCurve) {
      peak = Math.max(peak, eq);
      dd.push([t, peak ? ((eq - peak) / peak) * 100 : 0]);
    }
    drawEquity(document.getElementById("anDD"), dd, { baseline: 0 });
    const byDay = {};
    for (const t of v.trades) byDay[dayKey(t.exitTime)] = (byDay[dayKey(t.exitTime)] || 0) + t.pnl;
    drawBars(document.getElementById("anDays"), Object.entries(byDay).sort().slice(-14).map(([k, val]) => ({ label: k.slice(5), value: val })));
    drawBars(document.getElementById("anAgents"), AGENTS.map((a) => ({ label: a.code, value: v.agents[a.id].netPnl })));
    const bySym = {};
    for (const t of v.trades) bySym[t.sym] = (bySym[t.sym] || 0) + t.pnl;
    const rows = Object.entries(bySym).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const max = Math.max(...rows.map((r) => Math.abs(r[1])), 1e-6);
    drawHeat(document.getElementById("anSymbols"), rows.map(([k, val]) => ({ label: k, value: val, max })));
  }
}

function paintTests() {
  const el = document.getElementById("testsReport");
  if (!el) return;
  const t = window.__NTX_TESTS__;
  if (!t) {
    el.innerHTML = `<div class="hint">تقرير الاختبارات كيتولد وقت البناء.</div>`;
    return;
  }
  el.innerHTML = `
    <div class="${t.failed ? "warnbox" : "okbox"}" style="margin-bottom:8px">
      ${t.passed} اختبار ناجح من ${t.total}${t.failed ? ` · ${t.failed} فاشل` : " · كلشي ناجح"} — ${esc(t.when)}
    </div>
    <details><summary>قائمة الاختبارات</summary>
      <div class="log" style="max-height:280px">
        ${t.tests.map((x) => `<div class="item ${x.ok ? "ok" : "no"}"><span class="tag ${x.ok ? "ok" : "no"}">${x.ok ? "✓" : "✗"}</span><span class="tiny">${esc(x.name)}</span>${x.ms ? `<span style="flex:1"></span><span class="tiny dim2">${x.ms}ms</span>` : ""}</div>`).join("")}
      </div>
    </details>
    <div class="hint">هاد الاختبارات كتشغل نفس محرك التداول بداتا اصطناعية: محاسبة المحافظ، حدود المخاطر، الانزلاق، حل التعارض، إعادة التشغيل بلا تكرار، وتطابق النتائج.</div>`;
}

// ---------- events ----------
const MUTATING = "#btnEmergency,#btnSaveRisk,#btnCapital,#btnReset,#btnImport,[data-approve],[data-cancel]";

function readOnlyNotice() {
  const old = document.getElementById("ro-toast");
  if (old) old.remove();
  const el = document.createElement("div");
  el.id = "ro-toast";
  el.setAttribute("role", "status");
  el.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:92vw;background:#1b2330;border:1px solid #2d3a4d;color:#e7edf5;padding:10px 14px;border-radius:12px;font-size:13px;z-index:9999;text-align:center;line-height:1.5";
  el.textContent = "هاد الشاشة كتعرض السجل المجدول فقط — ما كتعدلش فالتيليفون. المحرك كيدور فـGitHub Actions.";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

export function initEvents() {
  document.addEventListener("click", async (e) => {
    if (engine?.readOnly && e.target.closest(MUTATING)) {
      e.preventDefault();
      e.stopPropagation();
      readOnlyNotice();
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      S.tab = tabBtn.dataset.tab;
      render(engine?.view());
      window.scrollTo(0, 0);
      return;
    }
    const finger = e.target.closest("[data-agent]");
    if (finger && !e.target.closest("tr[data-agent]")) {
      const id = finger.dataset.agent;
      S.agent = S.agent === id ? null : id;
      if (S.tab !== "home") S.tab = "home";
      render(engine?.view());
      const card = document.getElementById("agent-detail");
      if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const row = e.target.closest("tr[data-agent]");
    if (row) {
      S.agent = row.dataset.agent;
      S.tab = "home";
      render(engine?.view());
      const card = document.getElementById("agent-detail");
      if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (e.target.closest("#btnEmergency")) {
      const on = !engine.state.settings.emergencyStop;
      engine.setEmergencyStop(on, on ? "إيقاف طارئ من المستخدم" : undefined);
      render(engine.view());
      return;
    }
    if (e.target.closest("#btnSaveRisk")) {
      const num = (id) => parseFloat(document.getElementById(id)?.value);
      engine.updateSettings({
        risk: {
          perTradePct: num("r-perTrade"),
          dailyLossPct: num("r-daily"),
          maxDrawdownPct: num("r-dd"),
          maxOpenTotal: num("r-open"),
          maxOpenPerAgent: num("r-openAgent"),
          maxPositionPct: num("r-maxPos"),
          corrThreshold: num("r-corr"),
          feeBps: num("r-fee"),
        },
      });
      render(engine.view());
      return;
    }
    if (e.target.closest("#btnCapital")) {
      const val = parseFloat(document.getElementById("set-capital")?.value);
      if (val >= 1 && confirm(`ريسيت كامل برأس مال ${val}$ لكل وكيل (${val * 10}$ إجمالي)؟ المحافظ الحالية غادي تتمسح.`)) {
        await engine.reset(val);
        render(engine.view());
      }
      return;
    }
    if (e.target.closest("#btnReset")) {
      if (confirm("ريسيت كامل: المحافظ، الصفقات والسجلات غادي يتمسحو من هاد التليفون. متأكد؟")) {
        await engine.reset(engine.state.settings.capitalPerAgent);
        render(engine.view());
      }
      return;
    }
    if (e.target.closest("#btnExport")) {
      const blob = new Blob([exportState(engine.state)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `neural-trader-x-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return;
    }
    if (e.target.closest("#btnArchive")) {
      const payload = engine.state.archive?.last || { note: "ما كاينش أرشيف" };
      const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `ntx-archive-${payload.timeframe || "old"}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return;
    }
    if (e.target.closest("#btnImport")) {
      document.getElementById("fileImport")?.click();
      return;
    }
    const approve = e.target.closest("[data-approve]");
    if (approve) {
      engine.approveProposal(approve.dataset.approve);
      render(engine.view());
      return;
    }
    const cancel = e.target.closest("[data-cancel]");
    if (cancel) {
      engine.cancelOrder(cancel.dataset.cancel);
      render(engine.view());
      return;
    }
    const scan = e.target.closest("[data-scan]");
    if (scan) {
      S.scanFilter = scan.dataset.scan;
      render(engine.view());
      return;
    }
    const reject = e.target.closest("[data-reject]");
    if (reject) {
      engine.rejectProposal(reject.dataset.reject);
      render(engine.view());
      return;
    }
  });

  document.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.id === "f-agent") { S.tradeFilter.agent = t.value; render(engine?.view()); }
    if (t.id === "f-side") { S.tradeFilter.side = t.value; render(engine?.view()); }
    if (t.id === "f-result") { S.tradeFilter.result = t.value; render(engine?.view()); }
    if (t.id === "set-autoRebalance") { engine.updateSettings({ autoRebalance: t.checked }); render(engine.view()); }
    if (t.id === "set-source") { engine.updateSettings({ sourcePreference: t.value }); render(engine.view()); }
    if (t.id === "fileImport" && t.files?.[0]) {
      const text = await t.files[0].text();
      try {
        const state = importState(text);
        await engine.adoptState(state);
        render(engine.view());
        alert("النسخة تحملات.");
      } catch (err) {
        alert("ما قدرتش نقرا الملف: " + (err.message || err));
      }
    }
  });

  window.addEventListener("resize", () => {
    if (S.lastView) drawCharts(S.lastView);
  });
}
~~~


## `src/risk.js` (239 سطر)

~~~js
// ===== risk.js — the engine that sits between every agent and every order =====
// No agent can bypass it. Every check returns a readable reason so a rejected
// trade is as auditable as an accepted one.

import { clamp } from "./util.js";
import { INTERVAL_MS } from "./market.js";

export const HARD_CAPS = {
  perTradePct: 2,        // the user can never risk more than 2% of an agent's equity on one trade
  dailyLossPct: 10,
  maxDrawdownPct: 30,
  maxOpenTotal: 20,
  maxOpenPerAgent: 5,
  maxPositionPct: 90,
};

export const DEFAULT_RISK = {
  perTradePct: 0.5,
  dailyLossPct: 2,
  maxDrawdownPct: 10,
  maxOpenTotal: 8,
  maxOpenPerAgent: 2,
  maxPerSymbol: 2,
  corrThreshold: 0.8,
  maxPositionPct: 50,
  feeBps: 10,
  staleCandles: 2,
  leverage: false,
};

export function clampRisk(r) {
  return {
    ...DEFAULT_RISK,
    ...r,
    perTradePct: clamp(+r.perTradePct || DEFAULT_RISK.perTradePct, 0.05, HARD_CAPS.perTradePct),
    dailyLossPct: clamp(+r.dailyLossPct || DEFAULT_RISK.dailyLossPct, 0.2, HARD_CAPS.dailyLossPct),
    maxDrawdownPct: clamp(+r.maxDrawdownPct || DEFAULT_RISK.maxDrawdownPct, 1, HARD_CAPS.maxDrawdownPct),
    maxOpenTotal: clamp(Math.round(+r.maxOpenTotal || DEFAULT_RISK.maxOpenTotal), 1, HARD_CAPS.maxOpenTotal),
    maxOpenPerAgent: clamp(Math.round(+r.maxOpenPerAgent || DEFAULT_RISK.maxOpenPerAgent), 1, HARD_CAPS.maxOpenPerAgent),
    maxPositionPct: clamp(+r.maxPositionPct || DEFAULT_RISK.maxPositionPct, 5, HARD_CAPS.maxPositionPct),
  };
}

export function createRiskState(totalEquity, now) {
  return {
    peakEquity: totalEquity,
    dayKey: null,
    dayStartEquity: totalEquity,
    halted: false,
    haltReason: null,
    haltKind: null,     // 'daily' | 'drawdown' | 'manual' | 'data'
    haltedAt: null,
    log: [],
  };
}

// Runs after every candle: updates peak, rolls the day, applies the hard halts.
export function updateRiskState(risk, { totalEq, dayKeyNow, now }) {
  const events = [];
  if (risk.dayKey !== dayKeyNow) {
    risk.dayKey = dayKeyNow;
    risk.dayStartEquity = totalEq;
    if (risk.haltKind === "daily") {
      risk.halted = false;
      risk.haltReason = null;
      risk.haltKind = null;
      events.push({ t: now, kind: "resume", text: "نهار جديد: توقف الخسارة اليومية تحيّد." });
    }
  }
  if (totalEq > risk.peakEquity) risk.peakEquity = totalEq;
  const dayPct = risk.dayStartEquity ? ((totalEq - risk.dayStartEquity) / risk.dayStartEquity) * 100 : 0;
  const ddPct = risk.peakEquity ? ((totalEq - risk.peakEquity) / risk.peakEquity) * 100 : 0;
  risk.dayPct = dayPct;
  risk.ddPct = ddPct;
  return { events, dayPct, ddPct };
}

export function applyHalts(risk, settings, { totalEq, now }) {
  const events = [];
  const dayPct = risk.dayStartEquity ? ((totalEq - risk.dayStartEquity) / risk.dayStartEquity) * 100 : 0;
  const ddPct = risk.peakEquity ? ((totalEq - risk.peakEquity) / risk.peakEquity) * 100 : 0;
  if (!risk.halted && dayPct <= -settings.risk.dailyLossPct) {
    risk.halted = true;
    risk.haltKind = "daily";
    risk.haltedAt = now;
    risk.haltReason = `خسارة اليوم وصلات ${dayPct.toFixed(2)}% (الحد ${settings.risk.dailyLossPct}%). توقف الدخول حتى نهار جديد.`;
    events.push({ t: now, kind: "halt", text: risk.haltReason });
  }
  if (!risk.halted && ddPct <= -settings.risk.maxDrawdownPct) {
    risk.halted = true;
    risk.haltKind = "drawdown";
    risk.haltedAt = now;
    risk.haltReason = `التراجع من القمة وصل ${Math.abs(ddPct).toFixed(2)}% (الحد ${settings.risk.maxDrawdownPct}%). توقف كامل حتى تراجع يدوي.`;
    events.push({ t: now, kind: "halt", text: risk.haltReason });
  }
  return events;
}

export function dataFresh(lastCandleTime, now, settings) {
  if (!lastCandleTime) return { fresh: false, ageMin: null };
  const ageMs = now - (lastCandleTime + INTERVAL_MS);
  const fresh = ageMs <= settings.risk.staleCandles * INTERVAL_MS;
  return { fresh, ageMin: Math.round(ageMs / 60000) };
}

// The gate every proposed order must pass.
export function checkEntry({
  settings, risk, signal, agentState, agentEquity, prices, openPositions,
  corrWithOpen, corrProfile, lastCandleTime, now, returnsBySymbol, bookEquity, bookCash,
}) {
  const checks = [];
  const push = (name, pass, detail) => checks.push({ name, pass, detail });
  const r = settings.risk;

  push("الطوارئ", !settings.emergencyStop, settings.emergencyStop ? "زر الإيقاف الطارئ مضغوط" : "سليم");
  push("حالة النظام", !risk.halted, risk.halted ? risk.haltReason : "التداول مسموح");

  const fresh = dataFresh(lastCandleTime, now, settings);
  push("حداثة الداتا", fresh.fresh, fresh.fresh ? `آخر شمعة عمرها ${fresh.ageMin} دقيقة` : `الداتا واقفة من ${fresh.ageMin ?? "؟"} دقيقة → الدخول موقوف`);

  const mine = agentState.positions.length;
  push("مراكز الوكيل", mine < r.maxOpenPerAgent, `${mine}/${r.maxOpenPerAgent}`);
  push("مجموع المراكز", openPositions.length < r.maxOpenTotal, `${openPositions.length}/${r.maxOpenTotal}`);

  const sameSym = openPositions.filter((p) => p.sym === signal.sym);
  push("نفس العملة", sameSym.length < r.maxPerSymbol, sameSym.length ? `${sameSym.length} مركز مفتوح فـ${signal.sym}` : "حرة");

  const dup = agentState.positions.some((p) => p.sym === signal.sym && p.side === signal.side);
  push("تكرار الصفقة", !dup, dup ? "نفس الوكيل عندو نفس المركز" : "ما كاينش تكرار");

  if (signal.kind !== "spread") {
    const stopDist = Math.abs(signal.entry - signal.stop);
    push("وقف الخسارة", stopDist > 0, stopDist > 0 ? `المسافة ${stopDist.toPrecision(4)}` : "بلا وقف خسارة → مرفوض");
    const rr = stopDist > 0 ? Math.abs(signal.target - signal.entry) / stopDist : 0;
    push("المخاطرة/العائد", rr >= 1.0, `R:R = ${rr.toFixed(2)}`);
  }

  const corrMax = corrProfile ? corrProfile.max : corrWithOpen;
  const corrCount = corrProfile ? corrProfile.count : 0;
  let sizeScale = 1;
  if (corrMax >= 0.95) {
    push("الارتباط", false, `ارتباط شبه تام مع مركز مفتوح (${corrMax.toFixed(2)}) → رفض: نفس المخاطرة مرتين`);
  } else if (corrCount >= 2) {
    push("الارتباط", false, `${corrCount} مراكز مفتوحة بنفس الاتجاه ومرتبطة (${corrMax.toFixed(2)}) → رفض: المخاطرة متراكمة`);
  } else if (corrMax >= r.corrThreshold) {
    sizeScale = 0.5;
    push("الارتباط", true, `مرتبط بمركز مفتوح (${corrMax.toFixed(2)}) → نصف الحجم`);
  } else {
    push("الارتباط", true, `أعلى ارتباط مع مركز مفتوح = ${corrMax.toFixed(2)}`);
  }

  const streak = agentState.memory?.streak || 0;
  push("سلسلة الخسائر", streak < 3, streak >= 3 ? `${streak} خسائر متتالية → استراحة` : "سليم");

  const failed = checks.filter((c) => !c.pass);
  if (failed.length) return { approved: false, sizeQuote: 0, checks, reason: failed.map((c) => `${c.name}: ${c.detail}`).join(" · ") };

  // position sizing from the risk budget. With a shared book the budget is the
  // book's equity, not one agent's slice: ten 10$ wallets cannot size a 3×ATR stop.
  const sizingEquity = bookEquity ?? agentEquity;
  const riskAmount = (sizingEquity * r.perTradePct) / 100;
  const stopDist = Math.abs(signal.entry - signal.stop);
  let qty = stopDist > 0 ? riskAmount / stopDist : 0;
  let notional = qty * signal.entry;
  const sizingCash = bookCash ?? agentState.cash;
  const maxNotional = Math.min((sizingEquity * r.maxPositionPct) / 100, sizingCash * 0.98);
  if (notional > maxNotional) {
    notional = maxNotional;
    qty = notional / signal.entry;
  }
  if (signal.kind === "spread") {
    notional = Math.min(riskAmount * 6, agentState.cash * 0.5, 40);
    qty = 0;
  }
  if (!(notional >= 1)) {
    checks.push({ name: "الحجم", pass: false, detail: `الحجم المحسوب ${notional.toFixed(2)}$ صغير بزاف` });
    return { approved: false, sizeQuote: 0, checks, reason: "الحجم صغير بزاف بعد حدود المخاطرة" };
  }
  const scaled = notional * sizeScale;
  if (!(scaled >= 1)) {
    checks.push({ name: "الحجم", pass: false, detail: `الحجم بعد تعديل الارتباط ${scaled.toFixed(2)}$ صغير بزاف` });
    return { approved: false, sizeQuote: 0, checks, reason: "الحجم صغير بزاف بعد تعديل الارتباط" };
  }
  checks.push({ name: "الحجم", pass: true, detail: `مخاطرة ${riskAmount.toFixed(2)}$ → مركز ${scaled.toFixed(2)}$${sizeScale < 1 ? " (نصف الحجم بسبب الارتباط)" : ""}` });
  return { approved: true, sizeQuote: scaled, sizeScale, riskAmount, checks, reason: "كل الحدود محترمة" };
}

// Returns { max, count }: the strongest same-direction correlation with an open
// position, and how many open positions share that correlation.
export function correlationProfile(signal, openPositions, returnsBySymbol) {
  const mine = returnsBySymbol?.[signal.sym];
  if (!mine?.length) return { max: 0, count: 0 };
  let max = 0, count = 0;
  for (const p of openPositions) {
    if (p.sym === signal.sym) continue;
    const other = returnsBySymbol?.[p.sym];
    if (!other?.length) continue;
    const n = Math.min(mine.length, other.length, 96);
    const a = mine.slice(-n), b = other.slice(-n);
    let num = 0, da = 0, db = 0;
    const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    const corr = da && db ? num / Math.sqrt(da * db) : 0;
    const sameWay = p.side === signal.side ? 1 : -1;
    const signed = corr * sameWay;
    if (signed > 0.5) count += 1;
    if (signed > max) max = signed;
  }
  return { max: Math.max(0, max), count };
}

export function correlationWithOpen(signal, openPositions, returnsBySymbol) {
  const mine = returnsBySymbol?.[signal.sym];
  if (!mine?.length) return 0;
  let worst = 0;
  for (const p of openPositions) {
    if (p.sym === signal.sym) continue;
    const other = returnsBySymbol?.[p.sym];
    if (!other?.length) continue;
    const n = Math.min(mine.length, other.length, 96);
    const a = mine.slice(-n), b = other.slice(-n);
    let num = 0, da = 0, db = 0;
    const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    const corr = da && db ? num / Math.sqrt(da * db) : 0;
    const sameWay = p.side === signal.side ? 1 : -1;
    worst = Math.max(worst, corr * sameWay);
  }
  return Math.max(0, worst);
}
~~~


## `src/store.js` (98 سطر)

~~~js
// ===== store.js — persistence =====
// The whole state lives on the user's own device (localStorage). No account, no server,
// nothing leaves the phone. Export/import gives a portable, auditable snapshot.

export const KEY = "ntx.state.v2";
export const BACKUP_KEY = "ntx.backup.v2";
// The scheduled ledger is written by the GitHub Actions runner, not by this phone.
// It is mirrored under its own key so the screen never mixes it with the local wallet.
export const MIRROR_KEY = "ntx.mirror.v2";

export function createLocalStorageStore(key = KEY) {
  const available = (() => {
    try {
      const t = "__ntx_probe__";
      localStorage.setItem(t, "1");
      localStorage.removeItem(t);
      return true;
    } catch (e) {
      return false;
    }
  })();
  let memory = null; // fallback when storage is blocked (private mode)
  return {
    kind: available ? "localStorage" : "memory",
    load() {
      if (!available) return memory ? JSON.parse(memory) : null;
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    },
    save(state) {
      const raw = JSON.stringify(state);
      if (!available) { memory = raw; return { bytes: raw.length, kind: "memory" }; }
      try {
        localStorage.setItem(key, raw);
        return { bytes: raw.length, kind: "localStorage" };
      } catch (e) {
        // storage full: keep a smaller state (drop the curve and old decisions) and retry once
        const slim = { ...state, equityCurve: (state.equityCurve || []).slice(-300), decisions: (state.decisions || []).slice(-120), riskLog: (state.riskLog || []).slice(-80) };
        const slimRaw = JSON.stringify(slim);
        try {
          localStorage.setItem(key, slimRaw);
          return { bytes: slimRaw.length, kind: "localStorage-slim", error: String(e.message || e) };
        } catch (e2) {
          memory = slimRaw;
          return { bytes: slimRaw.length, kind: "memory", error: String(e2.message || e2) };
        }
      }
    },
    clear() {
      memory = null;
      if (!available) return true;
      try {
        const raw = localStorage.getItem(key);
        if (raw) localStorage.setItem(BACKUP_KEY, raw);
        localStorage.removeItem(key);
        return true;
      } catch (e) {
        return false;
      }
    },
  };
}

export function saveMirror(state, when = Date.now()) {
  try {
    localStorage.setItem(MIRROR_KEY, JSON.stringify({ savedAt: when, state }));
    return true;
  } catch (e) {
    return false;
  }
}

export function loadMirror() {
  try {
    const raw = localStorage.getItem(MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.state ? parsed : null;
  } catch (e) {
    return null;
  }
}

export function exportState(state) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), app: "NEURAL TRADER X", mode: "paper", state }, null, 2);
}

export function importState(text) {
  const parsed = JSON.parse(text);
  const state = parsed?.state ?? parsed;
  if (!state || typeof state !== "object" || !state.agents) throw new Error("الملف ماشي نسخة صحيحة من المنصة");
  return state;
}
~~~


## `src/ui.js` (317 سطر)

~~~js
// ===== ui.js (part 1) — shell, the two hands, home page =====

import { AGENTS, AGENT_BY_ID } from "./agents.js";
import {
  fmtMoney, fmtPct, fmtPrice, fmtUsd, fmtSigned, hhmm, ddmm, dateTime, timeAgo, clamp,
} from "./util.js";
import { drawEquity, drawBars, drawSparkline, drawHeat } from "./charts.js";

export const S = {
  tab: "home",
  agent: null,
  tradeFilter: { agent: "all", side: "all", result: "all" },
  scanFilter: "all",
  lastView: null,
};

const TABS = [
  ["home", "الرئيسية", "◈"],
  ["agents", "الوكلاء", "☰"],
  ["trades", "الصفقات", "⇄"],
  ["analytics", "التحليلات", "∿"],
  ["risk", "المخاطر", "⛨"],
  ["learning", "التعلم", "⌁"],
  ["docs", "المعمارية", "❖"],
  ["settings", "الإعدادات", "⚙"],
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const signClass = (v) => (v > 0 ? "green" : v < 0 ? "red" : "dim");
const money = (v, d = 2) => `<span class="num">${fmtMoney(v, d)}</span>`;
const usd = (v, d = 2) => `<span class="num">${fmtUsd(v, d)}</span>`;
const pct = (v, d = 2) => `<span class="num">${fmtPct(v, d)}</span>`;
const signedUsd = (v) => `<span class="num ${signClass(v)}">${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtMoney(Math.abs(v), 2)}$</span>`;
const signedPct = (v) => `<span class="num ${signClass(v)}">${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%</span>`;

// green = making money, red = losing money, amber = analysing, grey = inactive.
// Holding a position is not a reason to look green: the P&L decides.
export function agentColor(snap) {
  if (!snap) return "#4a5b6d";
  if (snap.halted) return "#ef4444";
  if (!snap.trades && !snap.openPositions) return "#f59e0b";
  const pnl = (snap.netPnl || 0) + (snap.unrealized || 0);
  if (pnl > 0.005) return "#22c55e";
  if (pnl < -0.005) return "#ef4444";
  return snap.openPositions > 0 ? "#22c55e" : "#4a5b6d";
}

const STATUS_TXT = { "#22c55e": "نشط", "#ef4444": "خسارة", "#f59e0b": "تحليل", "#4a5b6d": "متوقف" };

const OUTCOME_LABEL = {
  opened: ["تنفذت", "ok"],
  order: ["أمر محدود", "warn"],
  rejected: ["مرفوضة", "no"],
  expired: ["انتهت", "no"],
  canceled: ["تلغت", "no"],
  legacy: ["نسخة قديمة", "warn"],
};

function outcomeLine(d) {
  if (d.marker && d.kind === "conflict-resolved") return `<span class="tag">ملاحظة توافق</span>`;
  if (d.kind === "order-expired") return `<span class="tag no">أمر انتهى</span> <span class="dim tiny">${esc(d.text)}</span>`;
  if (!d.outcome) return "";
  const [label, cls] = OUTCOME_LABEL[d.outcome] || [d.outcome, ""];
  return `<div class="tiny" style="margin-top:2px"><span class="tag ${cls}">${label}</span> <span class="dim">${esc(d.outcomeText || "")}</span></div>`;
}


// ---------- the two robotic hands ----------
// Five agents per hand: four fingers plus a thumb. No mirror transform anywhere,
// so every label stays readable; the thumb side is built per hand instead.
function fingerShape(x, baseY, w, hgt, color, code, selected, key, rotate = 0, pivot = null) {
  const active = selected === key;
  const tf = rotate ? ` transform="rotate(${rotate} ${pivot[0]} ${pivot[1]})"` : "";
  const knuckle = `<line x1="${x + 4}" y1="${baseY - hgt * 0.55}" x2="${x + w - 4}" y2="${baseY - hgt * 0.55}" stroke="#22303d" stroke-width="1.4"/>`;
  return `
  <g class="finger" data-agent="${key}"${tf}>
    <rect x="${x}" y="${baseY - hgt}" width="${w}" height="${hgt + 10}" rx="${w / 2}"
      fill="url(#metal)" stroke="${color}" stroke-width="${active ? 2.8 : 1.5}" opacity="${active ? 1 : 0.96}"/>
    <rect x="${x + w * 0.24}" y="${baseY - hgt + 7}" width="${w * 0.52}" height="${hgt - 18}" rx="${w * 0.26}"
      fill="${color}" opacity="0.09"/>
    ${knuckle}
    <circle cx="${x + w / 2}" cy="${baseY - hgt + 12}" r="3.6" fill="${color}"/>
    <text class="finger-label" x="${x + w / 2}" y="${baseY - hgt * 0.32}" text-anchor="middle">${code}</text>
  </g>`;
}

export function handSVG(side, snaps, selected) {
  const codes = side === "left" ? ["L1", "L2", "L3", "L4", "L5"] : ["R1", "R2", "R3", "R4", "R5"];
  const agents = AGENTS.filter((a) => codes.includes(a.code));
  const byCode = Object.fromEntries(agents.map((a) => [a.code, a]));
  const color = (code) => agentColor(snaps[byCode[code]?.id]);
  const id = (code) => byCode[code]?.id;
  const fingers = [
    { code: codes[1], x: 74, baseY: 128, w: 32, h: 84 },
    { code: codes[2], x: 112, baseY: 128, w: 32, h: 100 },
    { code: codes[3], x: 150, baseY: 128, w: 32, h: 92 },
    { code: codes[4], x: 188, baseY: 128, w: 32, h: 72 },
  ];
  const thumbRight = side === "left";
  const thumb = thumbRight
    ? { x: 226, baseY: 152, w: 32, h: 64, rot: 40, pivot: [242, 152] }
    : { x: 42, baseY: 152, w: 32, h: 64, rot: -40, pivot: [58, 152] };
  return `
  <svg class="hand" viewBox="0 0 300 262" role="img" aria-label="${side === "left" ? "اليد اليسرى: L1 إلى L5" : "اليد اليمنى: R1 إلى R5"}">
    <defs>
      <linearGradient id="metal-${side}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1b2632"/><stop offset="55%" stop-color="#111a24"/><stop offset="100%" stop-color="#0a1118"/>
      </linearGradient>
    </defs>
    ${fingerShape(thumb.x, thumb.baseY, thumb.w, thumb.h, color(codes[0]), codes[0], selected, id(codes[0]), thumb.rot, thumb.pivot)}
    ${fingers.map((f) => fingerShape(f.x, f.baseY, f.w, f.h, color(f.code), f.code, selected, id(f.code))).join("")}
    <rect x="62" y="122" width="176" height="94" rx="24" fill="url(#metal-${side})" stroke="#26333f" stroke-width="1.5"/>
    <rect x="74" y="132" width="152" height="8" rx="4" fill="#1a2531"/>
    <circle cx="150" cy="170" r="15" fill="none" stroke="${color(codes[2])}" stroke-width="1.6" opacity="0.55"/>
    <circle cx="150" cy="170" r="5" fill="${color(codes[2])}" opacity="0.85"/>
    <rect x="110" y="210" width="80" height="34" rx="10" fill="#0c141c" stroke="#212d39" stroke-width="1.2"/>
    <rect x="126" y="224" width="48" height="4" rx="2" fill="#1c2836"/>
  </svg>`;
}

// ---------- shared fragments ----------
export function statusStrip(v) {
  const src = v.sources?.sources?.[v.source];
  const fresh = v.dataFresh;
  return `
  <div class="card" style="padding:10px 12px">
    <div class="row wrap between">
      <div class="row wrap" style="gap:8px">
        <span class="pill paper"><span class="dot"></span> PAPER TRADING</span>
        ${v.scheduled ? `<span class="pill ok" title="المحرك كيخدم مجدولاً من برا المتصفح — الأرقام من السجل المجدول، ماشي من هاد التيليفون">مجدول · السجل من المستودع · آخر تشغيل ${esc(v.scheduled.status === "failed" ? "فشل" : hhmm(Date.parse(v.scheduled.updatedAt)))}</span>` : ""}
        ${v.readOnly ? `<span class="pill warn">عرض فقط</span>` : ""}
        ${v.localOnly ? `<span class="pill warn" title="المحرك كيدور فهاد التيليفون فقط">محلي · ماشي مجدول</span>` : ""}
        <span class="pill"><span class="dot ${fresh ? "" : "warn"}"></span> ${fresh ? "داتا حية" : "داتا واقفة"}</span>
        <span class="pill">المصدر: ${esc(src?.label || v.source || "—")}</span>
        <span class="pill">آخر شمعة: ${v.lastCandleTime ? hhmm(v.lastCandleTime) : "—"}</span>
        ${v.risk?.halted ? `<span class="pill bad">⛔ ${esc(v.risk.haltKind === "daily" ? "توقف يومي" : v.risk.haltKind === "drawdown" ? "توقف تراجع" : "متوقف")}</span>` : ""}
        ${v.timeframeChange && v.timeframeChange.archivedTrades > 0 ? `<span class="pill warn" title="الأرقام بدات من جديد على ${esc(v.timeframeChange.to)}">إطار جديد: ${esc(v.timeframeChange.to)} · أرشيف ${v.timeframeChange.archivedTrades} صفقة ${esc(v.timeframeChange.from)}</span>` : ""}
      </div>
      <div class="tiny dim">${v.engineStats.processed.toLocaleString("en-US")} شمعة معالجة · ${v.engineStats.candlesLoaded} عملة · ${v.engineStats.liveTicks} تحديث لحظي</div>
    </div>
  </div>`;
}

function kpi(label, value, sub = "", cls = "") {
  return `<div class="card kpi"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="sub">${sub}</div></div>`;
}

function agentDetailCard(v, id) {
  const a = AGENT_BY_ID[id];
  const snap = v.agents[id];
  if (!a || !snap) return "";
  const learn = v.learnings[id] || {};
  const mine = v.trades.filter((t) => t.agentId === id).slice(0, 5);
  const curve = [];
  let eq = snap.initial;
  for (const t of [...v.trades].filter((x) => x.agentId === id).reverse()) { eq += t.pnl; curve.push(eq); }
  const color = agentColor(snap);
  return `
  <div class="card" id="agent-detail">
    <div class="agent-head">
      <div class="agent-badge" style="border-color:${color};color:${color}">${a.code}</div>
      <div style="flex:1">
        <div class="bold">${esc(a.nameAr)} <span class="dim2 tiny">${esc(a.name)}</span></div>
        <div class="tiny dim">${esc(a.strategyAr)}</div>
      </div>
      <span class="pill" style="color:${color};border-color:${color}44">${STATUS_TXT[color] || ""}</span>
    </div>
    <div class="grid g4">
      ${kpi("الرصيد المخصص", usd(snap.capitalBase), `ابتدائي ${fmtMoney(snap.initial, 0)}$`)}
      ${kpi("الرصيد الحالي", usd(snap.equity), `نقد ${fmtMoney(snap.cash, 2)}$`)}
      ${kpi("صافي الربح", signedUsd(snap.netPnl), signedPct(snap.returnPct), signClass(snap.netPnl))}
      ${kpi("مراكز مفتوحة", String(snap.openPositions), `عائم ${fmtSigned(snap.unrealized, 2)}$`, signClass(snap.unrealized))}
      ${kpi("عدد الصفقات", String(snap.trades), `${snap.wins} ربح / ${snap.losses} خسارة`)}
      ${kpi("نسبة النجاح", pct(snap.winRate, 0), `PF ${snap.pf.toFixed(2)}`)}
      ${kpi("أقصى تراجع", pct(snap.maxDD, 1), "من قمة الرصيد", snap.maxDD > 10 ? "red" : "")}
      ${kpi("متوسط المدة", snap.avgDurationMs ? `${Math.round(snap.avgDurationMs / 60000)} د` : "—", `متوسط ربح ${fmtMoney(snap.avgWin, 2)}$`)}
    </div>
    <div class="sep"></div>
    <div class="row between small">
      <span class="dim">سجل الأداء</span>
      <span class="tiny dim2">${esc(learn.note || "")}${Object.keys(snap.params || {}).length ? " · تعديل مطبّق ✓" : ""}</span>
    </div>
    <canvas class="chart" data-spark="${id}" style="height:70px"></canvas>
    <div class="sep"></div>
    <div class="small dim" style="margin-bottom:6px">حالة الوكيل — علاش كيتداول ولا ما كيتداولش</div>
    <div class="stack tiny" style="margin-bottom:8px">
      ${(() => {
        const st = (v.agentStats || {})[id] || {};
        const rows = [];
        rows.push(`<div class="row between"><span class="dim">إشارات ولّدها</span><span class="num">${st.signals || 0}</span></div>`);
        rows.push(`<div class="row between"><span class="dim">قبول العقل المركزي</span><span class="num green">${st.accepted || 0}</span></div>`);
        rows.push(`<div class="row between"><span class="dim">مرفوضة</span><span class="num red">${st.rejected || 0}</span></div>`);
        if (st.orders) rows.push(`<div class="row between"><span class="dim">أوامر محدودة</span><span class="num">${st.orders}</span></div>`);
        if (a.needsLive) rows.push(`<div class="row between"><span class="dim">كيخدم</span><span class="num">فالوقت الحقيقي فقط</span></div>`);
        if (!st.signals) rows.push(`<div class="row"><span class="dim">ما ولّدش حتى إشارة: الشروط ديال الاستراتيجية ما تحققاتش فهاد الشموع.</span></div>`);
        else if (st.lastReject && !(st.accepted > 0)) rows.push(`<div class="row"><span class="dim">آخر رفض: ${esc(st.lastReject)}</span></div>`);
        return rows.join("");
      })()}
    </div>
    <div class="small dim" style="margin-bottom:6px">آخر القرارات والصفقات</div>
    <div class="log" style="max-height:220px">
      ${mine.length ? mine.map((t) => `
        <div class="item ${t.pnl >= 0 ? "ok" : "no"}">
          <span class="t">${dateTime(t.exitTime)}</span>
          <span class="tag ${t.side}">${t.side === "long" ? "شراء" : t.side === "short" ? "بيع" : "فرق"}</span>
          <span class="bold">${esc(t.sym)}</span>
          <span class="dim tiny">${esc(t.exitReason)}</span>
          <span style="flex:1"></span>
          ${signedUsd(t.pnl)}
        </div>`).join("") : `<div class="item"><span class="dim">ما كاينش صفقات مسدودة لهاد الوكيل بعد.</span></div>`}
      ${v.decisions.filter((d) => d.agentId === id).slice(0, 4).map((d) => `
        <div class="item ${d.accepted ? "ok" : ""}">
          <span class="t">${d.t ? hhmm(d.t) : "—"}</span>
          <span class="tag">${d.accepted ? "قبول" : "رفض"}</span>
          <span class="dim tiny">${esc(d.text)}</span>
        </div>`).join("")}
    </div>
  </div>`;
}

function positionsCard(v) {
  if (!v.positions.length) {
    return `<div class="card"><h3>المراكز المفتوحة</h3><div class="dim small">ما كاينش مراكز مفتوحة دابا. الوكلاء كيحللو وكيتسناو إشارة تستاحق.</div></div>`;
  }
  return `
  <div class="card">
    <h3>المراكز المفتوحة (${v.positions.length})</h3>
    <div class="tablewrap"><table class="wide">
      <thead><tr><th>الوكيل</th><th>العملة</th><th>الاتجاه</th><th>الدخول</th><th>السعر</th><th>الحجم</th><th>الوقف</th><th>الهدف</th><th>عائم</th><th>من</th></tr></thead>
      <tbody>
      ${v.positions.map((p) => `
        <tr>
          <td>${esc(AGENT_BY_ID[p.agentId]?.code || p.agentId)}</td>
          <td class="bold">${esc(p.sym)}</td>
          <td><span class="tag ${p.side}">${p.side === "long" ? "شراء" : p.side === "short" ? "بيع" : "فرق"}</span></td>
          <td class="num">${fmtPrice(p.entryPrice)}</td>
          <td class="num">${fmtPrice(p.mark)}</td>
          <td class="num">${fmtMoney(p.notional, 2)}$</td>
          <td class="num dim">${p.kind === "spread" ? "—" : fmtPrice(p.stop)}</td>
          <td class="num dim">${p.kind === "spread" ? "—" : fmtPrice(p.target)}</td>
          <td class="num ${signClass(p.unrealized)}">${fmtSigned(p.unrealized, 2)}$</td>
          <td class="tiny dim">${timeAgo(p.entryTime, v.now)}</td>
        </tr>`).join("")}
      </tbody>
    </table></div>
    <div class="scroll-hint">← اسحب الجدول أفقيا باش تشوف الوقف والهدف</div>
  </div>`;
}

function decisionsCard(v, n = 8) {
  const list = v.decisions.slice(0, n);
  return `
  <div class="card">
    <div class="row between"><h3 style="margin:0">قرارات العقل المركزي</h3><span class="tiny dim2">آخر ${list.length}</span></div>
    <div class="sep"></div>
    <div class="log">
      ${list.length ? list.map((d) => `
        <div class="item ${d.outcome === "opened" || (d.accepted === true && !d.outcome) ? "ok" : d.accepted === false || d.outcome === "rejected" || d.outcome === "expired" ? "no" : ""}">
          <div style="flex:1">
            <div class="row wrap" style="gap:6px">
              <span class="t">${d.t ? hhmm(d.t) : "—"}</span>
              ${d.side ? `<span class="tag ${d.side}">${d.side === "long" ? "شراء" : d.side === "short" ? "بيع" : "فرق"}</span>` : ""}
              <span class="bold tiny">${esc(AGENT_BY_ID[d.agentId]?.code || d.agentId || "—")}</span>
              <span class="dim tiny">${esc(d.text)}</span>
            </div>
            ${outcomeLine(d)}
          </div>
        </div>`).join("") : `<div class="item"><span class="dim">العقل المركزي ما استقبلش إشارات بعد.</span></div>`}
    </div>
  </div>`;
}

// ---------- HOME ----------
export function pageHome(v) {
  const t = v.totals;
  return `
  ${statusStrip(v)}
  <div class="grid g4" style="margin-top:10px">
    ${kpi("إجمالي رأس المال", usd(t.capital), "موزع على 10 وكلاء")}
    ${kpi("الرصيد الحالي", usd(t.equity), `عائم ${fmtSigned(t.unrealized, 2)}$`, signClass(t.pnl))}
    ${kpi("الأرباح / الخسائر", signedUsd(t.pnl), signedPct(t.returnPct), signClass(t.pnl))}
    ${kpi("نسبة العائد", signedPct(t.returnPct), "على رأس المال المخصص", signClass(t.returnPct))}
    ${kpi("عدد الصفقات", String(t.trades), `رسوم ${fmtMoney(t.fees, 2)}$`)}
    ${kpi("نسبة نجاح الصفقات", pct(t.winRate, 1), t.trades ? `${v.trades.filter((x) => x.pnl > 0).length} رابحة` : "ما كاينش صفقات")}
    ${kpi("وكلاء نشطين", `${t.activeAgents}/10`, v.learningSummary.degrading ? `${v.learningSummary.degrading} كيتراجع` : "كلشي سليم")}
    ${kpi("مراكز مفتوحة", String(t.openPositions), v.risk?.halted ? "التداول موقوف" : "التداول شغال", v.risk?.halted ? "amber" : "")}
    ${kpi("أوامر محدودة معلقة", String((v.orders || []).filter((o) => o.status === "open").length), "كتسنى السعر يوصل", "")}
  </div>

  <div class="card" style="margin-top:10px">
    <div class="row between"><h3 style="margin:0">اليدين الآليتين</h3><span class="tiny dim2">دق على أي صبع باش تشوف الوكيل</span></div>
    <div class="sep"></div>
    <div class="hands-wrap">
      <div>${handSVG("right", v.agents, S.agent)}<div class="hand-caption">اليد اليمنى · R1–R5</div></div>
      <div>${handSVG("left", v.agents, S.agent)}<div class="hand-caption">اليد اليسرى · L1–L5</div></div>
    </div>
    <div class="row wrap tiny dim2" style="gap:12px;margin-top:6px">
      <span><span class="dot"></span> نشط</span>
      <span><span class="dot" style="background:var(--amber);box-shadow:0 0 8px var(--amber)"></span> تحليل/انتظار</span>
      <span><span class="dot" style="background:var(--red);box-shadow:0 0 8px var(--red)"></span> خسارة/توقف</span>
      <span><span class="dot off"></span> غير نشط</span>
    </div>
  </div>

  ${S.agent ? agentDetailCard(v, S.agent) : `<div class="card" style="margin-top:10px"><div class="dim small">دق على صبع من اليدين باش تفتح تفاصيل الوكيل: الرصيد، الصفقات، نسبة النجاح، آخر القرارات.</div></div>`}

  <div style="margin-top:10px">${positionsCard(v)}</div>
  <div style="margin-top:10px">${decisionsCard(v)}</div>

  <div class="card" style="margin-top:10px">
    <h3>منحنى الرصيد الإجمالي</h3>
    <canvas class="chart tall" id="equityChart"></canvas>
    <div class="row between tiny dim2"><span>${v.equityCurve.length ? dateTime(v.equityCurve[0][0]) : "—"}</span><span>${v.equityCurve.length ? dateTime(v.equityCurve[v.equityCurve.length - 1][0]) : "—"}</span></div>
  </div>`;
}
~~~


## `src/util.js` (115 سطر)

~~~js
// ===== util.js — small helpers shared by every module =====

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
export const lastOf = (a) => a[a.length - 1];
export const safeDiv = (a, b) => (b ? a / b : 0);
export const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
export const isNum = (v) => typeof v === "number" && isFinite(v);

export function stdev(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / (a.length - 1));
}

export function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 8) return 0;
  const x = a.slice(-n), y = b.slice(-n);
  const mx = mean(x), my = mean(y);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    num += (x[i] - mx) * (y[i] - my);
    dx += (x[i] - mx) ** 2;
    dy += (y[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return clamp(num / Math.sqrt(dx * dy), -1, 1);
}

export function percentileRank(arr, v) {
  if (!arr.length) return 0.5;
  const below = arr.filter((x) => x < v).length;
  return below / arr.length;
}

export function fmtUsd(v, d = 2) {
  if (!isNum(v)) return "—";
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d ?? digits, maximumFractionDigits: d ?? digits });
}

export function fmtMoney(v, d = 2) {
  if (!isNum(v)) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtPct(v, d = 2) {
  if (!isNum(v)) return "—";
  return v.toFixed(d) + "%";
}

export function fmtSigned(v, d = 2) {
  if (!isNum(v)) return "—";
  const s = v > 0 ? "+" : v < 0 ? "−" : "";
  return s + Math.abs(v).toFixed(d);
}

export function fmtPrice(v) {
  if (!isNum(v)) return "—";
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (v >= 1) return v.toFixed(3);
  if (v >= 0.01) return v.toFixed(4);
  return v.toPrecision(4);
}

export function timeAgo(ms, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "دابا";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ساعة`;
  return `${Math.round(h / 24)} يوم`;
}

const pad2 = (n) => String(n).padStart(2, "0");

// device-local day key (the user's own phone clock decides the trading day)
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function hhmm(ts) {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function ddmm(ts) {
  const d = new Date(ts);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

export function dateTime(ts) {
  return `${ddmm(ts)} ${hhmm(ts)}`;
}

let uidCounter = 0;
export function uid(prefix = "id") {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}`;
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
~~~
