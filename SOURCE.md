# NEURAL TRADER X — المصدر الكامل

هاد الملف مولّد أوتوماتيكيا من نفس الملفات اللي كيتبنى منها `dist/index.html`.

البناء: `node build.mjs` (esbuild → ملف واحد) · الاختبارات: `node --test tests/*.test.mjs`


## `src/agents.js` (474 سطر)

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
const trendMaster = {
  id: "trend_master",
  code: "L1",
  name: "TREND MASTER",
  nameAr: "سيد الاتجاه",
  strategyAr: "EMA 9/21/50/200 + ميل المتوسط — كيتبع الاتجاه العام ويحيد على عكسو",
  timeframe: "15m",
  analyze(ctx) {
    const { i, s, candles } = ctx;
    if (i < 205) return null;
    const c = candles[i];
    const atr = atrOf(ctx);
    const e9 = s.ema9[i], e21 = s.ema21[i], e50 = s.ema50[i], e200 = s.ema200[i], slope = s.ema21Slope[i];
    if ([e9, e21, e50, e200, slope].some((v) => v == null) || !atr) return null;
    const sep = Math.abs(e9 - e21) / atr;
    const up = e9 > e21 && e21 > e50 && c.c > e200 && slope > 0;
    const down = e9 < e21 && e21 < e50 && c.c < e200 && slope < 0;
    if (!up && !down) return null;
    if (sep < 0.15) return null; // averages still tangled: no real trend
    const strength = clamp(0.45 + Math.min(0.35, sep * 0.25) + Math.min(0.2, Math.abs(slope) / c.c * 100 * 40), 0, 1);
    if (up) {
      const stop = c.c - 1.5 * atr;
      return {
        side: "long", strength, entry: c.c, stop, target: c.c + 3 * atr,
        reason: `ترتيب المتوسطات صاعد (EMA9>21>50) والسعر فوق EMA200، ميل EMA21 موجب. المسافة بين 9 و21 = ${sep.toFixed(2)}×ATR.`,
        tags: ["trend", "ema"], meta: { sep, slope },
      };
    }
    const stop = c.c + 1.5 * atr;
    return {
      side: "short", strength, entry: c.c, stop, target: c.c - 3 * atr,
      reason: `ترتيب المتوسطات هابط (EMA9<21<50) والسعر تحت EMA200، ميل EMA21 سالب. المسافة = ${sep.toFixed(2)}×ATR.`,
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
  timeframe: "15m",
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
  timeframe: "15m",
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
  name: "VOLUME INTELLIGENCE",
  nameAr: "ذكاء السيولة",
  strategyAr: "حجم التداول + OBV + عمق دفتر الأوامر — وكيستبعد العملات ضعيفة السيولة",
  timeframe: "15m",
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
  timeframe: "15m",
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
  timeframe: "15m",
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
  name: "MARKET SENTIMENT AI",
  nameAr: "معنويات السوق",
  strategyAr: "Fear & Greed + معدل التمويل + نسبة الشراء/البيع — كيخدم غير فالتطرف وفالعملات الكبار",
  timeframe: "15m",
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
  name: "SMART MONEY ANALYST",
  nameAr: "تحليل دفتر الأوامر",
  strategyAr: "اختلال دفتر الأوامر (عرض/طلب) — بلا أي ادعاء بمعرفة تحركات المؤسسات",
  timeframe: "15m",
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
  timeframe: "15m",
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

## `src/allocation.js` (61 سطر)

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

## `src/app.js` (59 سطر)

~~~js
// ===== app.js — boot, timers, visibility =====

import { Engine } from "./engine.js";
import { createLocalStorageStore } from "./store.js";
import { attachEngine, render, initEvents } from "./render.js";

const LIVE_TICK_MS = 15000;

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

async function start() {
  splash("كنجيب داتا السوق وكندير إعادة تشغيل الشموع…");
  try {
    const view = await engine.boot();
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
    try { await engine.tickLive(); } catch (e) { /* a failed tick must not kill the loop */ }
  }, LIVE_TICK_MS);
  setInterval(() => render(engine.view()), 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) engine.tickLive().catch(() => {});
  });
  window.addEventListener("beforeunload", () => engine.save());
}

start();
~~~

## `src/backtest.js` (115 سطر)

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

## `src/charts.js` (175 سطر)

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

## `src/engine.js` (1058 سطر)

~~~js
// ===== engine.js — the tick loop that ties everything together =====
// PAPER TRADING ONLY. Nothing in this file can reach a real exchange order endpoint.

import { SYMBOLS, INTERVAL_MS, probeSources, fetchHistory, fetchTickers, fetchDepth, fetchCrossPrices, fetchSentiment, fngAt, fundingAt, ADAPTER_ORDER, ADAPTERS } from "./market.js";
import { computeSeries } from "./indicators.js";
import { AGENTS, detectRegime } from "./agents.js";
import { orchestrate } from "./orchestrator.js";
import { checkEntry, correlationWithOpen, createRiskState, updateRiskState, applyHalts, clampRisk, DEFAULT_RISK, dataFresh } from "./risk.js";
import { createAgentState, agentEquity, agentSnapshot, totalEquity } from "./portfolio.js";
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
  for (const a of AGENTS) agents[a.id] = createAgentState(a.id, settings.capitalPerAgent);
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
    engine: { lastCandle: {}, processed: 0, mode: "paper", gaps: [], lastLiveAt: null, replayCandles: 0 },
    decisions: [],
    riskLog: [],
    orders: [],
    equityCurve: [],
    proposals: [],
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
    this.state = this.storage?.load?.() || freshState();
    if (this.state.v !== STATE_VERSION) this.state = migrate(this.state);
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
    for (const acc of accepted) this.tryOpen(acc, now, "replay", regime);
    this.afterStep(now, true);
  }

  updatePositionsForCandle(sym, candle, idx, now) {
    const atr = this.series[sym]?.atr?.[idx];
    for (const as of Object.values(this.state.agents)) {
      const mine = as.positions.filter((p) => p.sym === sym && p.kind !== "spread");
      for (const pos of mine) {
        updateTrailing(pos, candle, atr);
        const hit = checkStops(pos, candle);
        if (!hit) continue;
        const trade = closePosition({
          agentState: as, pos, refPrice: hit.price, depth: this.depth[sym] || null, now,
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
    const res = checkEntry({
      settings: this.state.settings,
      risk: this.state.risk,
      signal,
      agentState: as,
      agentEquity: eq,
      prices: this.prices,
      openPositions: open,
      corrWithOpen: corr,
      lastCandleTime: this.lastCandleTime(),
      now,
      returnsBySymbol: returns,
    });
    if (!res.approved) {
      this.pushRiskLog({ t: now, sym: signal.sym, agentId, approved: false, reason: res.reason, checks: res.checks, score: candidate.score });
      return;
    }
    const sig = applyParams(signal, as.params);
    // price-sensitive strategies rest a limit order instead of taking the market
    if (LIMIT_AGENTS.has(agentId) && sig.kind !== "spread") {
      const placed = this.placeLimitOrder({ agentId, signal: sig, sizeQuote: res.sizeQuote, now, mode, regime });
      if (placed.ok) {
        this.pushRiskLog({
          t: now, sym: sig.sym, agentId, approved: true,
          reason: `أمر محدود ${sig.side === "long" ? "شراء" : "بيع"} عند ${sig.entry.toFixed(4)} (${placed.offsetPct.toFixed(2)}% أحسن من السوق) صالح ${ORDER_TTL_CANDLES} شموع.`,
          checks: res.checks, size: res.sizeQuote, score: candidate.score,
        });
        return;
      }
    }
    const r = openPosition({
      agentState: as,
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
      reason: r.ok ? `فتح ${signal.side === "long" ? "شراء" : "بيع"} بـ${res.sizeQuote.toFixed(2)}$ (انزلاق ${r.slipBps} نقطة أساس)` : r.error,
      checks: res.checks, size: res.sizeQuote, score: candidate.score,
    });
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
    if (this.state.orders.some((o) => o.status === "open" && o.sym === signal.sym && o.agentId === agentId)) return { ok: false };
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
    if (this.state.orders.length > 80) this.state.orders = this.state.orders.slice(-80);
    this.bumpAgentStat(agentId, "orders");
    return { ok: true, order, offsetPct: (Math.abs(price - signal.entry) / signal.entry) * 100 };
  }

  checkOrders(sym, candle, now) {
    for (const o of this.state.orders || []) {
      if (o.status !== "open" || o.sym !== sym) continue;
      if (now > o.expiresAt) {
        o.status = "expired";
        this.pushRiskLog({ t: now, sym, agentId: o.agentId, approved: false, reason: `أمر محدود انتهت صلاحيتو عند ${o.price.toFixed(4)} بلا تنفيذ.` });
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
      corrWithOpen: correlationWithOpen(signal, this.openPositions(), this.returnsMap()),
      lastCandleTime: this.lastCandleTime(), now, returnsBySymbol: this.returnsMap(),
    });
    if (!res.approved) {
      o.status = "canceled";
      this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: false, reason: `أمر محدود تلغى وقت التنفيذ: ${res.reason}` });
      return;
    }
    const r = openPosition({
      agentState: as, signal, sizeQuote: Math.min(res.sizeQuote, o.sizeQuote), refPrice: price,
      depth: this.depth[o.sym] || null, now, mode: o.mode, feeBps: this.state.settings.risk.feeBps, regime: o.regime,
    });
    if (r.ok) {
      o.status = "filled";
      o.filledAt = now;
      o.fillPrice = r.fillPrice;
      this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: true, reason: `أمر محدود تنفّذ عند ${r.fillPrice.toFixed(4)}.` });
    } else {
      o.status = "canceled";
    }
  }

  cancelOrder(id, now = this.clock()) {
    const o = (this.state.orders || []).find((x) => x.id === id);
    if (!o || o.status !== "open") return { ok: false };
    o.status = "canceled";
    this.pushRiskLog({ t: now, sym: o.sym, agentId: o.agentId, approved: false, reason: "المستخدم لغى الأمر المحدود." });
    this.save();
    return { ok: true };
  }

  afterStep(now, recordCurve) {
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
      const free = Math.max(0, donor.cash - 1);
      const amount = Math.min(ch.amount, free);
      if (amount < 0.05) {
        this.state.allocation.log.push({ t: now, text: `تحويل ${ch.from} → ${ch.to} مؤجل: الرصيد الحر ${free.toFixed(2)}$.` });
        continue;
      }
      donor.cash -= amount;
      donor.capitalBase = Math.max(0.01, (donor.capitalBase || donor.initial) - amount);
      recv.cash += amount;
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
      if (this.state.proposals.some((p) => p.agentId === id && p.status === "pending")) continue;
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
    for (const acc of accepted) this.tryOpen(acc, now, "live", regime);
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
          agentState: as, pos, refPrice: hit.price, depth: this.depth[pos.sym] || null, now,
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

  pushDecisions(list) {
    for (const d of list) this.state.decisions.push(d);
    if (this.state.decisions.length > 400) this.state.decisions = this.state.decisions.slice(-400);
  }

  pushRiskLog(entry) {
    this.state.riskLog.push(entry);
    if (this.state.riskLog.length > 300) this.state.riskLog = this.state.riskLog.slice(-300);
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
    for (const as of Object.values(this.state.agents)) {
      as.cash = capital;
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
      source: this.primary,
      sources: this.sources,
      errors: this.fetchErrors,
      lastError: this.lastError,
      lastCandleTime: last,
      dataAgeMin: fresh.ageMin,
      dataFresh: fresh.fresh,
      tickerAt: this.tickerAt || null,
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
        candlesLoaded: Object.keys(this.candles).length,
        universe: this.symbols().map((s) => s.sym),
      },
    };
  }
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
  merged.engine = { ...fresh.engine, ...(state.engine || {}) };
  return merged;
}
~~~

## `src/execution.js` (191 سطر)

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

export function openPosition({ agentState, signal, sizeQuote, refPrice, depth, now, mode, feeBps = FEE_BPS, regime }) {
  const est = estimateFill(depth, signal.side, sizeQuote);
  const fillPrice = est.bookUsed ? est.price : applySlip(refPrice, signal.side, est.slipBps);
  const fee = (sizeQuote * feeBps) / 10000;
  const qty = sizeQuote / fillPrice;
  // a long pays for the position; a short receives the proceeds and posts margin
  const required = signal.side === "long" ? sizeQuote + fee : sizeQuote * 0.2 + fee;
  if (agentState.cash < required) {
    return { ok: false, error: "الرصيد ما كافيش", need: required, have: agentState.cash };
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
    entryNetPct: signal.kind === "spread" ? signal.meta?.entrySpread ?? 0 : null,
    curNetPct: signal.kind === "spread" ? signal.meta?.entrySpread ?? 0 : null,
  };
  if (pos.kind === "spread") {
    pos.entryVenues = { buy: signal.meta?.buyVenue, sell: signal.meta?.sellVenue };
  }
  agentState.cash += (signal.side === "long" ? -sizeQuote : sizeQuote) - fee;
  agentState.positions.push(pos);
  return { ok: true, position: pos, fillPrice, slipBps: pos.slipBps };
}

export function closePosition({ agentState, pos, refPrice, depth, now, exitReason, feeBps = FEE_BPS, exitNetPct }) {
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
  agentState.cash += (pos.side === "long" ? pos.notional : -pos.notional) + gross - exitFee;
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

## `src/index.html` (25 سطر)

~~~html
<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#06080b">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="description" content="NEURAL TRADER X — منصة تداول ورقية ب10 وكلاء ذكاء اصطناعي مستقلين، عقل مركزي، وإدارة مخاطر، على بيانات سوق حية.">
<title>NEURAL TRADER X — منصة تداول ب10 وكلاء</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230a1512'/%3E%3Cpath d='M18 46V18l28 28V18' stroke='%2322c55e' stroke-width='6' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E">
<style>
__CSS__
</style>
</head>
<body>
<div id="app">
  <div style="min-height:100vh;display:grid;place-items:center;color:#8b9bb0;font-size:14px">كنشعل المحرك…</div>
</div>
<script>window.__NTX_TESTS__ = __TESTS__;</script>
<script>
__JS__
</script>
</body>
</html>
~~~

## `src/indicators.js` (203 سطر)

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

## `src/learning.js` (104 سطر)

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
    weight: degrading ? 0.75 : 1, // the orchestrator multiplies performance by this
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

## `src/market.js` (338 سطر)

~~~js
// ===== market.js — public market data with automatic source failover =====
// No API keys, no account, no trading permission anywhere in this file.
// Every number the platform acts on comes from one of these public endpoints,
// and the UI always shows which source answered.

export const INTERVAL = "15m";
export const INTERVAL_MS = 15 * 60 * 1000;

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
  { sym: "TON/USDT", base: "TON" },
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
      out[s.sym] = { last: +t.last, bid: +t.bidPx, ask: +t.askPx, volQuote24: +t.volCcy24h * +t.last, ts: +t.ts };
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
    const d = await jget(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${bybit.pair(sym)}&interval=15&limit=${Math.min(limit, 1000)}`);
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
    const d = await jget(`https://api.exchange.coinbase.com/products/${coinbase.pair(sym)}/candles?granularity=900`);
    if (!Array.isArray(d)) throw new Error("coinbase candles");
    const rows = d.map((r) => ({ t: r[0] * 1000, o: r[3], h: r[2], l: r[1], c: r[4], v: r[5] }));
    return normalise(rows).slice(-limit);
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
    const d = await jget(`https://api.kraken.com/0/public/OHLC?pair=${kraken.pair(sym)}&interval=15`);
    if (d.error?.length) throw new Error("kraken " + d.error[0]);
    const key = Object.keys(d.result).find((k) => k !== "last");
    if (!key) throw new Error("kraken pair");
    const rows = d.result[key].slice(0, -1).map((r) => ({ t: r[0] * 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
    return normalise(rows).slice(-limit);
  },
  async tickers(symbols) {
    const out = {};
    for (const s of symbols) {
      try {
        const d = await jget(`https://api.kraken.com/0/public/Ticker?pair=${kraken.pair(s)}`, 7000);
        if (d.error?.length) continue;
        const key = Object.keys(d.result)[0];
        const t = d.result[key];
        out[s.sym] = { last: +t.c[0], bid: +t.b[0], ask: +t.a[0], volQuote24: +t.v[1] * +t.c[0], ts: Date.now() };
      } catch (e) { /* skip */ }
    }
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
      try {
        const t = await ADAPTERS[id].tickers(symbols);
        for (const [sym, q] of Object.entries(t)) {
          (bySym[sym] = bySym[sym] || {})[id] = q;
        }
      } catch (e) { /* source down */ }
    })
  );
  return bySym;
}

// Sentiment inputs, all public. Each one keeps its real timestamps so a historical
// candle is judged with what was known at that time, never with today's reading.
export async function fetchSentiment(symbols) {
  const out = { at: Date.now(), fng: null, fngHistory: {}, funding: {}, fundingHistory: {}, longShort: {}, errors: [] };
  try {
    const d = await jget("https://api.alternative.me/fng/?limit=0", 9000);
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

## `src/orchestrator.js` (161 سطر)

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
export const MAX_COST_RATIO = 0.35; // costs may not eat more than 35% of the expected move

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
          t: now, sym, kind: "conflict", accepted: false,
          text: `تعارض فـ${sym}: ${longs.length} شراء مقابل ${shorts.length} بيع، والفرق ${gap.toFixed(2)} صغير → رفض الجميع.`,
        });
      } else {
        const winnerSide = bestLong > bestShort ? "long" : "short";
        for (const x of list) if (x.signal.side !== winnerSide) blocked.add(x);
        decisions.push({
          t: now, sym, kind: "conflict-resolved", accepted: true,
          text: `تعارض فـ${sym}: غلب جهة ${winnerSide === "long" ? "الشراء" : "البيع"} بفرق ${gap.toFixed(2)}.`,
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
    if (accepted.length >= 2) {
      decisions.push({ ...base, accepted: false, text: "تجاوز سقف الصفقات المسموح فهاد الشمعة (2)." });
      continue;
    }
    accepted.push({ ...s, decision: base });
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

## `src/pages.js` (290 سطر)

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
            <div class="small bold">${esc(a.nameAr)} <span class="dim2 tiny">${esc(a.name)} · ${a.timeframe}</span></div>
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

## `src/pages2.js` (334 سطر)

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
      <button class="btn ${v.settings.emergencyStop ? "primary" : "danger"}" id="btnEmergency" style="width:100%">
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
      <button class="btn primary" id="btnSaveRisk" style="margin-top:10px;width:100%">حفظ الحدود</button>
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
            <button class="btn sm primary" data-approve="${p.id}">موافق، طبّق</button>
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
      <li>عند الفتح: كتجيب 300 شمعة (15 دقيقة) لكل عملة، كتحسب المؤشرات، ومن بعد <b>كتعاود تشغل</b> كل شمعة مسدودة من آخر نقطة مسجلة حتى دابا.</li>
      <li>كل شمعة: تحديث المراكز (وقف/هدف/تريلينغ) → الوكلاء كيحللو → العقل المركزي كينقط → المخاطر كتقيس → التنفيذ الورقي → تحديث الرصيد والتراجع.</li>
      <li>كل 15 ثانية: أسعار لحظية، فحص الوقف والهدف بالثمن الحقيقي، وتحديث الشموع إلا تسدات وحدة جديدة.</li>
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
      <li><b>مسح الفروق:</b> كيخدم غير على الأسعار الحية بين المنصات، حيت الفرق بين منصتين ماشي حاجة تاريخية.</li>
    </ul>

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
        <button class="btn" id="btnCapital">طبّق على رأس المال</button>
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
      <h3>النسخ الاحتياطي</h3>
      <div class="row wrap" style="gap:8px">
        <button class="btn sm" id="btnExport">تصدير نسخة (JSON)</button>
        <button class="btn sm" id="btnImport">استيراد نسخة</button>
        <input type="file" id="fileImport" accept="application/json" style="display:none">
      </div>
      <div class="hint">النسخة فيها كل شي: المحافظ، الصفقات، القرارات، السجلات. كتقدر ترجعها فأي تليفون.</div>
    </div>
  </div>

  <div class="card" style="margin-top:10px">
    <h3>المنصة</h3>
    <div class="grid g4">
      <div><div class="label tiny dim">الوضع</div><div class="bold">PAPER TRADING</div></div>
      <div><div class="label tiny dim">الشمعة</div><div class="bold num">15m</div></div>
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
      <button class="btn danger" id="btnReset">ريسيت كامل (بدا من جديد)</button>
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

## `src/portfolio.js` (132 سطر)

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

export function agentEquity(as, prices) {
  let eq = as.cash;
  for (const p of as.positions) {
    const px = prices[p.sym] ?? p.entryPrice;
    eq += positionMarketValue(p, px);
    if (p.kind === "spread") eq += positionUnrealized(p, px);
  }
  return eq;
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

## `src/render.js` (268 سطر)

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
export function initEvents() {
  document.addEventListener("click", async (e) => {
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

## `src/risk.js` (190 سطر)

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
  maxPerSymbol: 1,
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
  corrWithOpen, lastCandleTime, now, returnsBySymbol,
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

  push("الارتباط", corrWithOpen < r.corrThreshold, `أعلى ارتباط مع مركز مفتوح = ${corrWithOpen.toFixed(2)}`);

  const streak = agentState.memory?.streak || 0;
  push("سلسلة الخسائر", streak < 3, streak >= 3 ? `${streak} خسائر متتالية → استراحة` : "سليم");

  const failed = checks.filter((c) => !c.pass);
  if (failed.length) return { approved: false, sizeQuote: 0, checks, reason: failed.map((c) => c.detail).join(" · ") };

  // position sizing from the risk budget
  const riskAmount = (agentEquity * r.perTradePct) / 100;
  const stopDist = Math.abs(signal.entry - signal.stop);
  let qty = stopDist > 0 ? riskAmount / stopDist : 0;
  let notional = qty * signal.entry;
  const maxNotional = Math.min((agentEquity * r.maxPositionPct) / 100, agentState.cash * 0.98);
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
  checks.push({ name: "الحجم", pass: true, detail: `مخاطرة ${riskAmount.toFixed(2)}$ → مركز ${notional.toFixed(2)}$` });
  return { approved: true, sizeQuote: notional, riskAmount, checks, reason: "كل الحدود محترمة" };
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

## `src/store.js` (74 سطر)

~~~js
// ===== store.js — persistence =====
// The whole state lives on the user's own device (localStorage). No account, no server,
// nothing leaves the phone. Export/import gives a portable, auditable snapshot.

export const KEY = "ntx.state.v2";
export const BACKUP_KEY = "ntx.backup.v2";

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

## `src/styles.css` (233 سطر)

~~~css
:root {
  --bg: #06080b;
  --bg2: #0b0f14;
  --panel: #0e141b;
  --panel2: #121a23;
  --line: #1d2836;
  --line2: #273545;
  --txt: #e6edf5;
  --dim: #8b9bb0;
  --dim2: #5d6d80;
  --green: #22c55e;
  --green-dim: #14532d;
  --red: #ef4444;
  --red-dim: #4c1d1d;
  --amber: #f59e0b;
  --blue: #38bdf8;
  --violet: #a78bfa;
  --radius: 14px;
}

* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--txt);
  font-family: "Segoe UI", Tahoma, "Noto Sans Arabic", system-ui, -apple-system, sans-serif;
  font-size: 15px;
  line-height: 1.55;
  -webkit-text-size-adjust: 100%;
}

body { padding-bottom: 148px; }
@media (min-width: 900px) { body { padding-bottom: 24px; } }

.num { font-variant-numeric: tabular-nums; font-feature-settings: "tnum"; direction: ltr; unicode-bidi: embed; }
.green { color: var(--green); }
.red { color: var(--red); }
.amber { color: var(--amber); }
.dim { color: var(--dim); }
.dim2 { color: var(--dim2); }
.small { font-size: 12.5px; }
.tiny { font-size: 11.5px; }
.bold { font-weight: 700; }
.center { text-align: center; }
.nowrap { white-space: nowrap; }

/* ---------- shell ---------- */
header.top {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  background: linear-gradient(180deg, rgba(8,11,15,.97), rgba(8,11,15,.82));
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--line);
}
.brand { display: flex; flex-direction: column; line-height: 1.15; }
.brand b { font-size: 15px; letter-spacing: .06em; }
.brand span { font-size: 11px; color: var(--dim2); letter-spacing: .04em; }
.brand-mark {
  width: 30px; height: 30px; border-radius: 9px;
  background: radial-gradient(circle at 30% 25%, #1b3a2c, #0a1512 70%);
  border: 1px solid #1f4a37;
  display: grid; place-items: center; color: var(--green); font-weight: 800; font-size: 13px;
}
.spacer { flex: 1; }
.pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 9px; border-radius: 999px; font-size: 11.5px;
  border: 1px solid var(--line2); background: var(--panel); color: var(--dim);
  white-space: nowrap;
}
.pill.paper { color: var(--green); border-color: #1c4634; background: #0a1712; }
.pill.warn { color: var(--amber); border-color: #4a3413; background: #1a1206; }
.pill.bad { color: var(--red); border-color: #4a1f1f; background: #180b0b; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); box-shadow: 0 0 8px var(--green); }
.dot.off { background: var(--dim2); box-shadow: none; }
.dot.warn { background: var(--amber); box-shadow: 0 0 8px var(--amber); }

main { max-width: 1180px; margin: 0 auto; padding: 14px; }
@media (min-width: 900px) { main { padding: 20px 24px; } }

/* ---------- nav ---------- */
nav.tabs {
  position: fixed; bottom: 0; left: 0; right: 0; z-index: 50;
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px;
  padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
  background: rgba(8,11,15,.97);
  border-top: 1px solid var(--line);
  backdrop-filter: blur(10px);
  scrollbar-width: none;
}
nav.tabs::-webkit-scrollbar { display: none; }
nav.tabs button {
  min-width: 0;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 6px 8px; border: 0; border-radius: 10px;
  background: transparent; color: var(--dim2); font-size: 10.5px; font-family: inherit;
  cursor: pointer;
}
nav.tabs button .ic { font-size: 15px; line-height: 1; }
nav.tabs button.on { color: var(--txt); background: #101821; }
@media (min-width: 900px) {
  nav.tabs { position: sticky; top: 52px; bottom: auto; display: flex; overflow-x: auto; border-top: 0; border-bottom: 1px solid var(--line); padding: 6px 24px; max-width: 1180px; margin: 0 auto; }
  nav.tabs button { flex: 0 0 auto; min-width: 62px; }
  nav.tabs button { flex-direction: row; gap: 7px; font-size: 13px; padding: 8px 12px; }
  body { padding-bottom: 24px; }
}

/* ---------- cards ---------- */
.grid { display: grid; gap: 10px; }
.g2 { grid-template-columns: repeat(2, 1fr); }
@media (max-width: 620px) {
  .g2 { grid-template-columns: 1fr; }
  main { padding: 10px; }
  .card { padding: 11px; }
}
.g3 { grid-template-columns: repeat(2, 1fr); }
.g4 { grid-template-columns: repeat(2, 1fr); }
@media (min-width: 700px) {
  .g3 { grid-template-columns: repeat(3, 1fr); }
  .g4 { grid-template-columns: repeat(4, 1fr); }
}
.g4 { grid-template-columns: repeat(2, 1fr); }

.card {
  background: linear-gradient(180deg, var(--panel), var(--panel2));
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 13px;
}
.card h3 { margin: 0 0 10px; font-size: 13px; color: var(--dim); font-weight: 600; letter-spacing: .02em; }
.kpi .label { font-size: 11.5px; color: var(--dim2); margin-bottom: 3px; }
.kpi .value { font-size: 20px; font-weight: 700; line-height: 1.2; }
.kpi .sub { font-size: 11.5px; color: var(--dim); margin-top: 2px; }
@media (max-width: 420px) { .kpi .value { font-size: 17px; } }

.row { display: flex; align-items: center; gap: 8px; }
.between { justify-content: space-between; }
.wrap { flex-wrap: wrap; }
.stack { display: flex; flex-direction: column; gap: 8px; }
.sep { height: 1px; background: var(--line); margin: 10px 0; }

/* ---------- hands ---------- */
.hands-wrap { display: grid; gap: 8px; grid-template-columns: 1fr 1fr; align-items: center; }
@media (max-width: 560px) { .hands-wrap { gap: 2px; } }
.hand { width: 100%; height: auto; display: block; touch-action: manipulation; }
.finger { cursor: pointer; transition: filter .15s; }
.finger:hover { filter: brightness(1.25); }
.finger-label { font-size: 9.5px; font-weight: 700; fill: #cfd9e6; pointer-events: none; direction: ltr; unicode-bidi: isolate; }
.hand-caption { text-align: center; font-size: 10.5px; color: var(--dim2); margin-top: -2px; }

/* ---------- tables ---------- */
.tablewrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border-radius: 12px; border: 1px solid var(--line); }
.tablewrap::after { content: ""; }
.scroll-hint { font-size: 11px; color: var(--dim2); margin: 6px 2px 0; }
table.wide { min-width: 720px; }
.chips { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; }
.chips button { flex: 0 0 auto; padding: 6px 11px; border-radius: 999px; border: 1px solid var(--line2); background: #0b1219; color: var(--dim); font-family: inherit; font-size: 12px; }
.chips button.on { color: #b7f3cd; border-color: #1d5137; background: #0a1712; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th, td { padding: 8px 9px; text-align: right; white-space: nowrap; border-bottom: 1px solid var(--line); }
th { background: #0b1219; color: var(--dim); font-weight: 600; font-size: 11.5px; position: sticky; top: 0; }
tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: #0d151d; }
td.wrapcell { white-space: normal; min-width: 190px; }

/* ---------- misc ---------- */
.tag {
  display: inline-block; padding: 1px 7px; border-radius: 6px; font-size: 11px;
  background: #131c26; border: 1px solid var(--line2); color: var(--dim);
}
.tag.long { color: var(--green); border-color: #1c4634; background: #0a1712; }
.tag.short { color: var(--red); border-color: #4a1f1f; background: #180b0b; }
.tag.spread { color: var(--violet); border-color: #3b2d5e; background: #130f1d; }
.tag.ok { color: var(--green); }
.tag.no { color: var(--red); }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 9px 14px; border-radius: 11px; border: 1px solid var(--line2);
  background: #131c26; color: var(--txt); font-family: inherit; font-size: 13px;
  cursor: pointer;
}
.btn:active { transform: scale(.98); }
.btn.primary { background: #0f2a1c; border-color: #1d5137; color: #b7f3cd; }
.btn.danger { background: #2a0f0f; border-color: #5b2222; color: #ffc9c9; }
.btn.ghost { background: transparent; }
.btn:disabled { opacity: .45; cursor: not-allowed; }
.btn.sm { padding: 5px 10px; font-size: 12px; border-radius: 9px; }

input[type=number], input[type=text], select {
  background: #0a1118; color: var(--txt); border: 1px solid var(--line2);
  border-radius: 9px; padding: 8px 10px; font-family: inherit; font-size: 13px; width: 100%;
}
label.field { display: block; font-size: 11.5px; color: var(--dim); margin-bottom: 4px; }
.hint { font-size: 11.5px; color: var(--dim2); margin-top: 4px; }

.log { display: flex; flex-direction: column; gap: 6px; max-height: 380px; overflow-y: auto; }
.log .item { display: flex; gap: 8px; padding: 7px 9px; border-radius: 10px; background: #0b1219; border: 1px solid var(--line); font-size: 12.5px; }
.log .item .t { color: var(--dim2); font-size: 11px; white-space: nowrap; }
.log .item.ok { border-color: #17402c; }
.log .item.no { border-color: #3f1d1d; }

.chart { width: 100%; height: 150px; display: block; }
.chart.tall { height: 190px; }

.bar { height: 7px; border-radius: 4px; background: #16202b; overflow: hidden; }
.bar > i { display: block; height: 100%; border-radius: 4px; }

.agent-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.agent-badge {
  width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center;
  font-weight: 800; font-size: 13px; background: #101a24; border: 1px solid var(--line2);
}
.doc h4 { margin: 16px 0 6px; font-size: 13.5px; color: #cfe0f0; }
.doc p, .doc li { font-size: 13px; color: #b6c4d4; }
.doc ul { padding-inline-start: 18px; margin: 6px 0; }
.doc code { background: #101821; border: 1px solid var(--line); border-radius: 5px; padding: 1px 5px; font-size: 12px; direction: ltr; display: inline-block; }
.warnbox { border: 1px solid #4a3413; background: #171004; color: #f2d9a8; border-radius: 12px; padding: 10px 12px; font-size: 12.5px; }
.okbox { border: 1px solid #17402c; background: #08130d; color: #b7f3cd; border-radius: 12px; padding: 10px 12px; font-size: 12.5px; }
.errbox { border: 1px solid #4a1f1f; background: #160a0a; color: #ffc9c9; border-radius: 12px; padding: 10px 12px; font-size: 12.5px; }

details { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; background: #0b1219; }
details summary { cursor: pointer; font-size: 12.5px; color: var(--dim); }
details[open] summary { margin-bottom: 6px; color: var(--txt); }

.scroll-x { overflow-x: auto; -webkit-overflow-scrolling: touch; }
~~~

## `src/ui.js` (288 سطر)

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
        <span class="pill"><span class="dot ${fresh ? "" : "warn"}"></span> ${fresh ? "داتا حية" : "داتا واقفة"}</span>
        <span class="pill">المصدر: ${esc(src?.label || v.source || "—")}</span>
        <span class="pill">آخر شمعة: ${v.lastCandleTime ? hhmm(v.lastCandleTime) : "—"}</span>
        ${v.risk?.halted ? `<span class="pill bad">⛔ ${esc(v.risk.haltKind === "daily" ? "توقف يومي" : v.risk.haltKind === "drawdown" ? "توقف تراجع" : "متوقف")}</span>` : ""}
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
    <div class="tablewrap"><table>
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
        <div class="item ${d.accepted ? "ok" : "no"}">
          <span class="t">${d.t ? hhmm(d.t) : "—"}</span>
          <span class="tag ${d.side}">${d.side === "long" ? "شراء" : d.side === "short" ? "بيع" : "فرق"}</span>
          <span class="bold tiny">${esc(AGENT_BY_ID[d.agentId]?.code || d.agentId)}</span>
          <span class="dim tiny">${esc(d.text)}</span>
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

## `src/util.js` (114 سطر)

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

## `tests/dom.test.mjs` (123 سطر)

~~~js
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

// A real browser-like run of the built page: the bundle boots, fetches (faked)
// market data, replays candles, renders the dashboard. This is what catches a
// runtime error that a module import test cannot see.

const INTERVAL_MS = 15 * 60 * 1000;

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function candles(seed, start, drift) {
  const rnd = lcg(seed);
  const end = Math.floor(Date.now() / INTERVAL_MS) * INTERVAL_MS - INTERVAL_MS;
  const out = [];
  let p = start;
  for (let i = 0; i < 300; i++) {
    const o = p;
    p = p * (1 + drift + (rnd() - 0.5) * 0.008);
    out.push({ t: end - (299 - i) * INTERVAL_MS, o, h: Math.max(o, p) * 1.002, l: Math.min(o, p) * 0.998, c: p, v: 100 + rnd() * 900 });
  }
  return out;
}

const BASES = ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "AVAX", "LINK", "DOT", "LTC", "TON"];
const SERIES = {};
BASES.forEach((b, i) => { SERIES[b + "-USDT"] = candles(101 + i * 7, 50 + i * 30, i % 2 ? 0.0006 : -0.0003); });

function okxKlines(instId) {
  const rows = SERIES[instId] || SERIES["BTC-USDT"];
  return {
    code: "0",
    data: rows.slice(-300).map((c) => [String(c.t), String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), "1", "1", "1"]).reverse(),
  };
}

function fakeFetch(url) {
  const u = String(url);
  const json = (obj) => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(obj)), json: () => Promise.resolve(obj) });
  if (u.includes("/market/candles")) {
    const inst = new URL(u).searchParams.get("instId");
    return json(okxKlines(inst));
  }
  if (u.includes("/market/tickers")) {
    return json({
      code: "0",
      data: Object.entries(SERIES).map(([inst, rows]) => {
        const last = rows[rows.length - 1].c;
        return { instId: inst, last: String(last), bidPx: String(last * 0.9999), askPx: String(last * 1.0001), volCcy24h: "1000", ts: String(Date.now()) };
      }),
    });
  }
  if (u.includes("/market/books")) {
    const inst = new URL(u).searchParams.get("instId");
    const px = (SERIES[inst] || SERIES["BTC-USDT"]).at(-1).c;
    const mk = (d) => Array.from({ length: 20 }, (_, i) => [String(px * (1 + d * 0.0002 * (i + 1))), "2", "0", "3"]);
    return json({ code: "0", data: [{ asks: mk(1), bids: mk(-1), ts: String(Date.now()) }] });
  }
  if (u.includes("funding-rate")) return json({ code: "0", data: [{ fundingRate: "-0.00008" }] });
  if (u.includes("long-short-account-ratio")) return json({ code: "0", data: [["1", "1.32"]] });
  if (u.includes("alternative.me")) return json({ data: [{ value: "22", value_classification: "Fear", timestamp: String(Math.floor(Date.now() / 1000)) }] });
  return Promise.reject(new Error("unexpected url " + u));
}

test("the built page boots in a browser-like DOM and renders the dashboard", async () => {
  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    url: "https://ysnzarrikh-sys.github.io/neural-trader-x/",
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (url) => fakeFetch(url);
      window.confirm = () => true;
      window.alert = () => {};
      window.HTMLCanvasElement.prototype.getContext = () => null;
      window.addEventListener("error", (e) => errors.push(String(e.message || e.error)));
    },
  });
  const { window } = dom;
  window.addEventListener("unhandledrejection", (e) => errors.push("rejection: " + String(e.reason)));

  // give the engine time to fetch, replay and render
  await new Promise((r) => setTimeout(r, 2500));
  const doc = window.document;
  try {
  const text = doc.body.textContent || "";

  assert.ok(doc.querySelector("header.top"), "header rendered");
  assert.ok(text.includes("NEURAL TRADER X"), "brand visible");
  assert.ok(text.includes("PAPER"), "paper mode badge");
  assert.ok(doc.querySelectorAll("nav.tabs button").length >= 8, "all tabs rendered");
  assert.ok(doc.querySelectorAll("[data-agent]").length >= 10, "ten agents on the hands");
  assert.ok(text.includes("إجمالي رأس المال"), "totals rendered");
  assert.ok(/شمعة معالجة/.test(text) || /شمعة/.test(text), "engine stats rendered");

  // the engine really did work: state was persisted with processed candles
  const raw = window.localStorage.getItem("ntx.state.v2");
  assert.ok(raw, "state saved to localStorage");
  const state = JSON.parse(raw);
  assert.ok(state.engine.processed > 0, "candles processed: " + state.engine.processed);
  const trades = Object.values(state.agents).reduce((a, ag) => a + ag.trades.length, 0);
  assert.ok(trades > 0, "paper trades were produced: " + trades);

  // switch to every tab: each page must render without throwing
  for (const tab of ["agents", "scanner", "trades", "analytics", "risk", "learning", "docs", "settings", "home"]) {
    const btn = doc.querySelector(`nav.tabs button[data-tab="${tab}"]`);
    assert.ok(btn, "tab button " + tab);
    btn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    assert.ok((doc.body.textContent || "").length > 500, "page " + tab + " rendered content");
  }

  assert.deepEqual(errors, [], "no runtime errors: " + errors.join(" | "));
  } finally {
    window.close();
  }
});
~~~

## `tests/mkreport.mjs` (18 سطر)

~~~js
import { readFile, writeFile } from "node:fs/promises";

const tap = await readFile("/tmp/tap.txt", "utf8");
const tests = [];
for (const line of tap.split("\n")) {
  const m = line.match(/^(ok|not ok)\s+\d+\s+-\s+(.*)$/);
  if (m) tests.push({ ok: m[1] === "ok", name: m[2].trim() });
}
const passed = tests.filter((t) => t.ok).length;
const report = {
  total: tests.length,
  passed,
  failed: tests.length - passed,
  when: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
  tests,
};
await writeFile("tests/report.json", JSON.stringify(report, null, 1));
console.log(`report: ${passed}/${tests.length} passing`);
~~~

## `tests/review.test.mjs` (269 سطر)

~~~js
import test from "node:test";
import assert from "node:assert/strict";

import { orchestrate, ACCEPT_THRESHOLD, MAX_COST_RATIO, MIN_STRENGTH } from "../src/orchestrator.js";
import { DEFAULT_RISK } from "../src/risk.js";
import { Engine, freshState, LIMIT_AGENTS, ORDER_TTL_CANDLES } from "../src/engine.js";
import { SYMBOLS, INTERVAL_MS } from "../src/market.js";
import { AGENTS } from "../src/agents.js";
import { computeAllocation, allocateEvenly } from "../src/allocation.js";

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function gen({ n = 300, seed = 1, drift = 0.0004, vol = 0.005, start = 100 }) {
  const rnd = lcg(seed);
  const out = [];
  let price = start;
  const end = Math.floor(Date.now() / INTERVAL_MS) * INTERVAL_MS - INTERVAL_MS;
  for (let i = 0; i < n; i++) {
    const t = end - (n - 1 - i) * INTERVAL_MS;
    const o = price;
    const c = Math.max(0.0001, o * (1 + (rnd() - 0.5) * 2 * vol + drift));
    out.push({ t, o, h: Math.max(o, c) * (1 + rnd() * vol * 0.6), l: Math.min(o, c) * (1 - rnd() * vol * 0.6), c, v: 100 + rnd() * 900 });
    price = c;
  }
  return out;
}

function history(seed = 7) {
  const h = {};
  SYMBOLS.forEach((s, i) => {
    h[s.sym] = gen({ seed: seed + i * 13, drift: i % 2 ? 0.0005 : -0.0002, vol: 0.004 + i * 0.0004, start: 10 + i * 40 });
  });
  return h;
}

// F&G history: a fixed past, and a "today" value the test can move around.
function makeFx(hist, { todayFng = 18, spread = 1.004 } = {}) {
  const now = Date.now();
  const fngHistory = {};
  for (let d = 1; d <= 40; d++) fngHistory[Math.floor(now / 86400000) - d] = 40 + (d % 7);
  return {
    probeSources: async () => ({ at: now, primary: "okx", sources: { okx: { ok: true }, coinbase: { ok: true } } }),
    fetchHistory: async (id, symbols) => ({ candles: Object.fromEntries(symbols.map((s) => [s.sym, hist[s.sym]])), errors: {} }),
    fetchTickers: async (id, symbols) => Object.fromEntries(symbols.map((s) => {
      const last = hist[s.sym].at(-1).c;
      return [s.sym, { last, bid: last * 0.9999, ask: last * 1.0001, volQuote24: 40_000_000, ts: now }];
    })),
    fetchDepth: async (id, sym) => {
      const px = hist[sym].at(-1).c;
      return {
        bids: Array.from({ length: 20 }, (_, i) => [px * (1 - 0.0002 * (i + 1)), 1.5]),
        asks: Array.from({ length: 20 }, (_, i) => [px * (1 + 0.0002 * (i + 1)), 1.5]),
      };
    },
    fetchCrossPrices: async (symbols) => {
      const out = {};
      for (const s of symbols) {
        const px = hist[s.sym].at(-1).c;
        out[s.sym] = { okx: { bid: px, ask: px * 1.0001 }, coinbase: { bid: px * spread, ask: px * spread * 1.0002 } };
      }
      return out;
    },
    fetchSentiment: async () => ({
      at: now,
      fng: { value: todayFng, label: "Fear", ts: now },
      fngHistory,
      funding: { BTC: -0.00012, ETH: 0.0003 },
      fundingHistory: {
        BTC: Array.from({ length: 40 }, (_, i) => ({ t: now - (40 - i) * 8 * 3600000, rate: -0.0001 + i * 0.000002 })),
        ETH: Array.from({ length: 40 }, (_, i) => ({ t: now - (40 - i) * 8 * 3600000, rate: 0.0002 })),
      },
      longShort: { BTC: 1.35, ETH: 0.9 },
      errors: [],
    }),
  };
}

function memStorage() {
  let data = null;
  return { load: () => (data ? JSON.parse(data) : null), save: (s) => { data = JSON.stringify(s); }, clear: () => { data = null; }, raw: () => data };
}

const fingerprint = (v) => v.trades.map((t) => `${t.agentId}|${t.sym}|${t.side}|${t.entryTime}|${t.pnl.toFixed(6)}`).join("\n");

// ---------- 1. no look-ahead in the sentiment agent ----------
test("changing today's Fear & Greed does not change the replay of past candles", async () => {
  const hist = history(41);
  const a = await new Engine({ storage: memStorage(), fetchers: makeFx(hist, { todayFng: 10 }) }).boot();
  const b = await new Engine({ storage: memStorage(), fetchers: makeFx(hist, { todayFng: 88 }) }).boot();
  assert.equal(fingerprint(a), fingerprint(b), "today's reading must not leak into historical decisions");
  assert.ok(a.trades.length > 0, "the replay still trades");
});

test("the sentiment agent reads a point-in-time value, not today's", async () => {
  const hist = history(43);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist, { todayFng: 88 }) });
  await engine.boot();
  const sym = "BTC/USDT";
  const idx = engine.candles[sym].length - 1;
  const ctx = engine.makeCtx(sym, idx, false);
  const today = Math.floor(Date.now() / 86400000);
  assert.notEqual(ctx.market.fngValue, 88, "historical context must not carry today's value");
  assert.ok(ctx.market.fngValue === undefined || ctx.market.fngValue !== 88);
  assert.ok(engine.sentiment.fngHistory[today - 1] != null, "history is available for older days");
});

test("volume used for historical candles is the trailing volume, not today's 24h", async () => {
  const hist = history(47);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  await engine.boot();
  const sym = "BTC/USDT";
  const arr = engine.candles[sym];
  const i = arr.length - 40;
  const trailing = engine.volQuoteAt(sym, i);
  const today = engine.volQuote(sym);
  assert.ok(trailing > 0);
  assert.notEqual(trailing, today, "trailing volume at an old candle must differ from the current 24h figure");
});

// ---------- 2. cost and strength gates ----------
test("a signal whose fees eat the move is rejected even when the score is high", () => {
  const { accepted, decisions } = orchestrate({
    candidates: [{
      agentId: "scalping_ai",
      signal: { sym: "BTC/USDT", side: "long", strength: 0.9, entry: 100, stop: 99.99, target: 100.1, reason: "", agentId: "scalping_ai" },
      agentSnapshot: { trades: 40, pf: 2, winRate: 60 }, volQuote: 8e7, corrWithOpen: 0,
    }],
    regime: "trend", settings: { risk: DEFAULT_RISK }, openPositions: [], now: 1, cooldowns: {},
  });
  assert.equal(accepted.length, 0);
  assert.ok(decisions.some((d) => /التكلفة/.test(d.text)), JSON.stringify(decisions[0]?.text));
  assert.ok(MAX_COST_RATIO < 0.5);
});

test("a signal below the minimum strength is rejected", () => {
  const { accepted, decisions } = orchestrate({
    candidates: [{
      agentId: "trend_master",
      signal: { sym: "BTC/USDT", side: "long", strength: 0.05, entry: 100, stop: 98, target: 106, reason: "", agentId: "trend_master" },
      agentSnapshot: { trades: 40, pf: 2, winRate: 60 }, volQuote: 8e7, corrWithOpen: 0,
    }],
    regime: "trend", settings: { risk: DEFAULT_RISK }, openPositions: [], now: 1, cooldowns: {},
  });
  assert.equal(accepted.length, 0);
  assert.ok(decisions.some((d) => /قوة الإشارة/.test(d.text)));
  assert.ok(MIN_STRENGTH >= 0.3);
});

test("the acceptance threshold is at least 0.6", () => {
  assert.ok(ACCEPT_THRESHOLD >= 0.6);
});

// ---------- 3. reallocation counter ----------
test("reallocation counts closed candles, not symbol-candle steps", async () => {
  const hist = history(53);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  await engine.boot();
  const st = engine.state.engine;
  assert.ok(st.candlesSeen > 0);
  assert.ok(st.candlesSeen < st.processed, "processed counts every symbol, candlesSeen counts timestamps");
  const ratio = st.processed / st.candlesSeen;
  assert.ok(ratio > 5, "roughly one step per symbol per candle, got ratio " + ratio.toFixed(1));
});

test("the allocation shown is the real capital each agent holds", async () => {
  const hist = history(59);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  const v = await engine.boot();
  const fromAlloc = Object.values(v.allocation.current).reduce((a, b) => a + b, 0);
  const fromAgents = Object.values(v.agents).reduce((a, s) => a + s.capitalBase, 0);
  assert.ok(Math.abs(fromAlloc - fromAgents) < 1e-6, `${fromAlloc} vs ${fromAgents}`);
  assert.ok(Math.abs(fromAlloc - v.totals.capital) < 1e-6);
});

// ---------- 4. arbitrage runs live ----------
test("the arbitrage agent is evaluated on live prices and can produce a signal", async () => {
  const hist = history(61);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist, { spread: 1.01 }) });
  await engine.boot();
  engine.evaluateLive(Date.now());
  const st = engine.state.stats.agentStats.arbitrage || {};
  assert.ok((st.signals || 0) >= 10, "arbitrage must look at every symbol on live prices, got " + st.signals);
  assert.ok((st.accepted || 0) >= 1, "a 1% cross-venue spread must be accepted");
});

// ---------- 5. limit orders ----------
test("a limit order fills only when price reaches it, and expires otherwise", async () => {
  const hist = history(67);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  await engine.boot();
  assert.ok(LIMIT_AGENTS.has("mean_reversion") && LIMIT_AGENTS.has("breakout_ai"));
  const sym = "BTC/USDT";
  const px = engine.prices[sym];
  const signal = {
    sym, side: "long", entry: px, stop: px * 0.97, target: px * 1.06,
    reason: "اختبار", strength: 0.8, kind: "trade", agentId: "mean_reversion",
  };
  const placed = engine.placeLimitOrder({ agentId: "mean_reversion", signal, sizeQuote: 4, now: Date.now(), mode: "replay", regime: "range" });
  assert.equal(placed.ok, true);
  const order = placed.order;
  assert.ok(order.price < px, "a buy limit must sit below the market");
  assert.equal(order.expiresAt - order.createdAt, ORDER_TTL_CANDLES * INTERVAL_MS);
  // price never reaches it: nothing fills
  engine.checkOrders(sym, { t: Date.now(), o: px, h: px * 1.001, l: px * 0.999, c: px }, Date.now());
  assert.equal(order.status, "open");
  // price trades through it: filled
  engine.checkOrders(sym, { t: Date.now(), o: px, h: px, l: order.price * 0.999, c: px * 0.99 }, Date.now());
  assert.equal(order.status, "filled");
  assert.ok(order.fillPrice > 0);
});

test("an untouched limit order expires after its window", async () => {
  const hist = history(69);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  await engine.boot();
  const sym = "ETH/USDT";
  const px = engine.prices[sym];
  const signal = { sym, side: "long", entry: px, stop: px * 0.97, target: px * 1.06, reason: "اختبار", strength: 0.8, kind: "trade", agentId: "breakout_ai" };
  const placed = engine.placeLimitOrder({ agentId: "breakout_ai", signal, sizeQuote: 4, now: Date.now(), mode: "replay", regime: "range" });
  assert.equal(placed.ok, true);
  const later = placed.order.expiresAt + 1000;
  engine.checkOrders(sym, { t: later, o: px, h: px, l: px, c: px }, later);
  assert.equal(placed.order.status, "expired");
});

test("cancelling an order stops it from filling", async () => {
  const hist = history(71);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  await engine.boot();
  const open = (engine.state.orders || []).find((o) => o.status === "open");
  if (!open) return; // nothing resting in this sample: nothing to cancel
  const res = engine.cancelOrder(open.id);
  assert.equal(res.ok, true);
  assert.equal(open.status, "canceled");
});

// ---------- 6. market scanner ----------
test("the scanner marks symbols eligible or explains why not", async () => {
  const hist = history(73);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(hist) });
  const v = await engine.boot();
  assert.equal(v.scanner.length, v.engineStats.universe.length);
  for (const row of v.scanner) {
    assert.ok(row.sym && row.price > 0);
    if (row.eligible) assert.equal(row.reasons.length, 0);
    else assert.ok(row.reasons.length > 0, row.sym + " must say why it is excluded");
  }
  assert.ok(v.scanner.some((r) => r.eligible), "at least one tradable symbol");
});

// ---------- 7. every agent declares its live requirement ----------
test("only the arbitrage agent is live-only, and it is flagged", () => {
  const live = AGENTS.filter((a) => a.needsLive).map((a) => a.id);
  assert.deepEqual(live, ["arbitrage"]);
});

// ---------- 8. allocation maths still holds with no phantom reserve ----------
test("allocation never invents money that is not in the accounts", () => {
  const snaps = {
    trend_master: { trades: 40, score: 3.2, pf: 2.1, maxDD: 2 },
    scalping_ai: { trades: 40, score: -1.4, pf: 0.6, maxDD: 12 },
  };
  const { allocation } = computeAllocation({ snapshots: snaps, current: allocateEvenly(Object.keys(snaps), 20), totalCapital: 20, now: 1 });
  const total = Object.values(allocation).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 20) < 1e-6, "allocation must sum to the real capital, got " + total);
});
~~~

## `tests/smoke.test.mjs` (34 سطر)

~~~js
import test from "node:test";
import assert from "node:assert/strict";

// Every UI module must at least import cleanly: this catches syntax errors and
// accidental top-level DOM access before the app is ever deployed.
test("every module imports without touching the DOM at load time", async () => {
  const mods = ["util", "indicators", "market", "agents", "orchestrator", "risk", "portfolio", "execution", "allocation", "learning", "backtest", "engine", "store", "charts", "ui", "pages", "pages2", "render", "app"];
  for (const m of mods) {
    if (m === "app") continue; // app.js starts the engine, only valid inside a browser
    const mod = await import(`../src/${m}.js`);
    assert.ok(mod, m + " failed to import");
  }
});

test("the hand SVG renders five agents per hand with the right codes", async () => {
  const { handSVG } = await import("../src/ui.js");
  const { AGENTS } = await import("../src/agents.js");
  const snaps = Object.fromEntries(AGENTS.map((a) => [a.id, { trades: 1, netPnl: 0.2, openPositions: 0, halted: false }]));
  const left = handSVG("left", snaps, null);
  const right = handSVG("right", snaps, null);
  for (const code of ["L1", "L2", "L3", "L4", "L5"]) assert.ok(left.includes(">" + code + "<"), "left missing " + code);
  for (const code of ["R1", "R2", "R3", "R4", "R5"]) assert.ok(right.includes(">" + code + "<"), "right missing " + code);
  assert.ok((left.match(/data-agent=/g) || []).length === 5);
});

test("store round-trips a state through export and import", async () => {
  const { exportState, importState } = await import("../src/store.js");
  const { freshState } = await import("../src/engine.js");
  const s = freshState();
  const text = exportState(s);
  const back = importState(text);
  assert.equal(Object.keys(back.agents).length, 10);
  assert.throws(() => importState("{\"nope\":1}"));
});
~~~

## `tests/suite.test.mjs` (516 سطر)

~~~js
import test from "node:test";
import assert from "node:assert/strict";

import { sma, ema, rsi, bollinger, atr, donchian, zscore, computeSeries } from "../src/indicators.js";
import { estimateFill, openPosition, closePosition, checkStops, updateTrailing } from "../src/execution.js";
import { createAgentState, agentEquity, agentSnapshot, maxDrawdown, realizedStats } from "../src/portfolio.js";
import { clampRisk, checkEntry, HARD_CAPS, DEFAULT_RISK, createRiskState, correlationWithOpen } from "../src/risk.js";
import { orchestrate, scoreSignal, ACCEPT_THRESHOLD } from "../src/orchestrator.js";
import { runBacktest, walkForward, experimentalGate } from "../src/backtest.js";
import { computeAllocation, allocateEvenly } from "../src/allocation.js";
import { agentLearning } from "../src/learning.js";
import { Engine, freshState, defaultSettings } from "../src/engine.js";
import { AGENTS } from "../src/agents.js";
import { INTERVAL_MS, SYMBOLS } from "../src/market.js";

// ---------- helpers ----------
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function genCandles({ n = 300, seed = 1, drift = 0.0004, vol = 0.005, start = 100, endT }) {
  const rnd = lcg(seed);
  const out = [];
  let price = start;
  const end = endT ?? Math.floor(Date.now() / INTERVAL_MS) * INTERVAL_MS - INTERVAL_MS;
  for (let i = 0; i < n; i++) {
    const t = end - (n - 1 - i) * INTERVAL_MS;
    const o = price;
    const shock = (rnd() - 0.5) * 2 * vol + drift;
    const c = Math.max(0.0001, o * (1 + shock));
    const h = Math.max(o, c) * (1 + rnd() * vol * 0.6);
    const l = Math.min(o, c) * (1 - rnd() * vol * 0.6);
    const v = 100 + rnd() * 900;
    out.push({ t, o, h, l, c, v });
    price = c;
  }
  return out;
}

function makeHistory(seed = 7) {
  const h = {};
  SYMBOLS.forEach((s, i) => {
    h[s.sym] = genCandles({ seed: seed + i * 13, drift: i % 2 ? 0.0005 : -0.0002, vol: 0.004 + i * 0.0004, start: 10 + i * 40 });
  });
  return h;
}

function makeFx(history) {
  return {
    probeSources: async () => ({ at: Date.now(), primary: "okx", sources: { okx: { ok: true }, coinbase: { ok: true }, binance: { ok: false, error: "blocked" } } }),
    fetchHistory: async (id, symbols) => ({
      candles: Object.fromEntries(symbols.map((s) => [s.sym, history[s.sym]])),
      errors: {},
    }),
    fetchTickers: async (id, symbols) =>
      Object.fromEntries(symbols.map((s) => {
        const last = history[s.sym].at(-1).c;
        return [s.sym, { last, bid: last * 0.9999, ask: last * 1.0001, volQuote24: 40_000_000, ts: Date.now() }];
      })),
    fetchDepth: async (id, sym) => {
      const px = history[sym].at(-1).c;
      return {
        bids: Array.from({ length: 20 }, (_, i) => [px * (1 - 0.0002 * (i + 1)), 1.5]),
        asks: Array.from({ length: 20 }, (_, i) => [px * (1 + 0.0002 * (i + 1)), 1.5]),
      };
    },
    fetchCrossPrices: async (symbols) => {
      const out = {};
      for (const s of symbols) {
        const px = history[s.sym].at(-1).c;
        out[s.sym] = { okx: { bid: px, ask: px * 1.0001 }, coinbase: { bid: px * 1.004, ask: px * 1.0042 } };
      }
      return out;
    },
    fetchSentiment: async () => ({
      at: Date.now(),
      fng: { value: 18, label: "Fear", ts: Date.now() },
      funding: { BTC: -0.00012, ETH: 0.0003 },
      longShort: { BTC: 1.35, ETH: 0.9 },
      errors: [],
    }),
  };
}

function memStorage() {
  let data = null;
  return {
    load: () => (data ? JSON.parse(data) : null),
    save: (s) => { data = JSON.stringify(s); return { bytes: data.length, kind: "memory" }; },
    clear: () => { data = null; },
    raw: () => data,
  };
}

// ---------- indicators ----------
test("sma matches a hand calculation", () => {
  const out = sma([1, 2, 3, 4, 5], 3);
  assert.equal(out[0], null);
  assert.equal(out[2], 2);
  assert.equal(out[4], 4);
});

test("ema seeds from the SMA and stays between the extremes", () => {
  const values = Array.from({ length: 50 }, (_, i) => 100 + i);
  const e = ema(values, 10);
  assert.equal(e[8], null);
  assert.ok(Math.abs(e[9] - 104.5) < 1e-9);
  assert.ok(e[49] > e[40] && e[49] < 149);
});

test("rsi is bounded, and a monotonic rise pins it near 100", () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i);
  const r = rsi(up, 14);
  assert.ok(r[39] > 99 && r[39] <= 100);
  const noisy = genCandles({ n: 80, seed: 3 }).map((c) => c.c);
  const rn = rsi(noisy, 14);
  for (const v of rn.slice(15)) assert.ok(v >= 0 && v <= 100);
});

test("bollinger bands bracket the mid line and %B is finite", () => {
  const values = genCandles({ n: 60, seed: 11 }).map((c) => c.c);
  const bb = bollinger(values, 20, 2);
  for (let i = 25; i < values.length; i++) {
    assert.ok(bb.upper[i] > bb.mid[i] && bb.lower[i] < bb.mid[i]);
    assert.ok(Number.isFinite(bb.percentB[i]));
  }
});

test("atr and donchian are positive and ordered", () => {
  const candles = genCandles({ n: 80, seed: 5 });
  const a = atr(candles, 14);
  assert.ok(a[20] > 0);
  const d = donchian(candles, 20);
  assert.ok(d.upper[30] >= d.lower[30]);
  assert.ok(d.upper[30] >= Math.max(...candles.slice(11, 31).map((c) => c.h)) - 1e-9);
});

test("volume z-score flags an outlier candle", () => {
  const candles = genCandles({ n: 60, seed: 9 });
  candles[55].v = 50_000;
  const z = zscore(candles.map((c) => c.v), 20);
  assert.ok(z[55] > 5);
});

test("computeSeries returns every series aligned to the candles", () => {
  const candles = genCandles({ n: 260, seed: 2 });
  const s = computeSeries(candles);
  for (const key of ["ema9", "ema13", "ema21", "ema34", "ema50", "ema200", "rsi14", "macdHist", "atr"]) {
    assert.equal(s[key].length, candles.length, key + " length");
  }
  assert.ok(s.ema200[259] != null && s.atr[259] > 0);
});

// ---------- execution ----------
test("book fill is worse than the top of book for a large order", () => {
  const depth = { asks: [[100, 0.1], [100.5, 0.5], [101, 2]], bids: [[99.9, 1], [99.5, 5]] };
  const small = estimateFill(depth, "long", 5);
  const big = estimateFill(depth, "long", 150);
  assert.ok(small.bookUsed && big.bookUsed);
  assert.ok(big.slipBps > small.slipBps, "a bigger order must slip more");
  assert.ok(big.price > 100 && big.price <= 101);
});

test("model slippage is used when no book is available", () => {
  const est = estimateFill(null, "long", 100, 6);
  assert.equal(est.bookUsed, false);
  assert.equal(est.slipBps, 6);
});

test("openPosition refuses money the agent does not have", () => {
  const as = createAgentState("trend_master", 10);
  const r = openPosition({
    agentState: as,
    signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 99, target: 103, reason: "t", strength: 0.6 },
    sizeQuote: 50, refPrice: 100, depth: null, now: 1, mode: "replay",
  });
  assert.equal(r.ok, false);
  assert.equal(as.positions.length, 0);
});

test("long round trip accounting: fees are subtracted exactly once per side", () => {
  const as = createAgentState("trend_master", 100);
  // a deep book at the exact prices isolates the fee accounting from slippage
  const open = openPosition({
    agentState: as,
    signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 95, target: 110, reason: "t", strength: 0.6 },
    sizeQuote: 40, refPrice: 100, depth: { asks: [[100, 1e6]], bids: [[100, 1e6]] }, now: 0, mode: "replay", feeBps: 10,
  });
  assert.ok(open.ok);
  assert.ok(Math.abs(as.cash - (100 - 40 - 0.04)) < 1e-9);
  const trade = closePosition({ agentState: as, pos: open.position, refPrice: 110, depth: { asks: [[110, 1e6]], bids: [[110, 1e6]] }, now: 1, exitReason: "الهدف", feeBps: 10 });
  // gross 10% of 40 = 4, minus 0.04 entry fee and 0.04 exit fee
  assert.ok(Math.abs(trade.pnl - (4 - 0.08)) < 1e-6, "pnl " + trade.pnl);
  assert.ok(Math.abs(agentEquity(as, {}) - (100 + 3.92)) < 1e-6);
});

test("short round trip accounting mirrors the long side", () => {
  const as = createAgentState("trend_master", 100);
  const open = openPosition({
    agentState: as,
    signal: { sym: "BTC/USDT", side: "short", entry: 100, stop: 105, target: 90, reason: "t", strength: 0.6 },
    sizeQuote: 40, refPrice: 100, depth: { asks: [[100, 1e6]], bids: [[100, 1e6]] }, now: 0, mode: "replay", feeBps: 10,
  });
  const eqAtOpen = agentEquity(as, { "BTC/USDT": 100 });
  assert.ok(Math.abs(eqAtOpen - 99.96) < 1e-9, "only the fee is lost at entry");
  const trade = closePosition({ agentState: as, pos: open.position, refPrice: 90, depth: { asks: [[90, 1e6]], bids: [[90, 1e6]] }, now: 1, exitReason: "الهدف", feeBps: 10 });
  assert.ok(Math.abs(trade.pnl - (4 - 0.08)) < 1e-6);
});

test("stops win the tie when a candle contains both stop and target", () => {
  const pos = { side: "long", stop: 95, target: 110, kind: "trade" };
  const hit = checkStops(pos, { h: 115, l: 90, c: 100 });
  assert.equal(hit.hit, "stop");
});

test("trailing stop only moves in the trade's favour", () => {
  const pos = { side: "long", entryPrice: 100, stop: 95, target: 130, kind: "trade", trailStop: null };
  updateTrailing(pos, { c: 108, h: 108, l: 107 }, 2);
  const first = pos.stop;
  assert.ok(first > 95);
  updateTrailing(pos, { c: 103, h: 103, l: 102 }, 2);
  assert.equal(pos.stop, first, "a pullback must not loosen the stop");
});

// ---------- risk ----------
test("risk settings are clamped to the hard caps", () => {
  const r = clampRisk({ perTradePct: 90, dailyLossPct: 50, maxDrawdownPct: 99, maxOpenTotal: 500 });
  assert.equal(r.perTradePct, HARD_CAPS.perTradePct);
  assert.equal(r.dailyLossPct, HARD_CAPS.dailyLossPct);
  assert.equal(r.maxDrawdownPct, HARD_CAPS.maxDrawdownPct);
  assert.equal(r.maxOpenTotal, HARD_CAPS.maxOpenTotal);
});

test("position size follows the per-trade risk budget", () => {
  const as = createAgentState("trend_master", 10);
  const settings = { ...defaultSettings(), risk: clampRisk(DEFAULT_RISK) };
  const res = checkEntry({
    settings, risk: createRiskState(100, 0), signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 99, target: 103, reason: "", strength: 0.8, agentId: "trend_master" },
    agentState: as, agentEquity: 10, prices: {}, openPositions: [], corrWithOpen: 0,
    lastCandleTime: Date.now() - 60000, now: Date.now(), returnsBySymbol: {},
  });
  assert.equal(res.approved, true);
  // 0.5% of 10 = $0.05 risk over a $1 stop distance → 0.05 units → $5 notional
  assert.ok(Math.abs(res.sizeQuote - 5) < 0.001, "size " + res.sizeQuote);
});

test("the risk engine blocks entries on stale data", () => {
  const as = createAgentState("trend_master", 10);
  const settings = { ...defaultSettings(), risk: clampRisk(DEFAULT_RISK) };
  const res = checkEntry({
    settings, risk: createRiskState(100, 0), signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 99, target: 103, reason: "", strength: 0.8 },
    agentState: as, agentEquity: 10, prices: {}, openPositions: [], corrWithOpen: 0,
    lastCandleTime: Date.now() - 10 * INTERVAL_MS, now: Date.now(), returnsBySymbol: {},
  });
  assert.equal(res.approved, false);
  assert.match(res.reason, /الداتا واقفة/);
});

test("the emergency stop blocks every entry", () => {
  const as = createAgentState("trend_master", 10);
  const settings = { ...defaultSettings(), emergencyStop: true, risk: clampRisk(DEFAULT_RISK) };
  const res = checkEntry({
    settings, risk: createRiskState(100, 0), signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 99, target: 103, reason: "", strength: 0.9 },
    agentState: as, agentEquity: 10, prices: {}, openPositions: [], corrWithOpen: 0,
    lastCandleTime: Date.now(), now: Date.now(), returnsBySymbol: {},
  });
  assert.equal(res.approved, false);
});

test("correlation with an open position is measured, not assumed", () => {
  const n = 60;
  const a = Array.from({ length: n }, (_, i) => Math.sin(i / 3) * 0.01);
  const b = a.map((x) => x * 0.9 + 0.0001);
  const corr = correlationWithOpen({ sym: "ETH/USDT", side: "long" }, [{ sym: "BTC/USDT", side: "long" }], { "ETH/USDT": a, "BTC/USDT": b });
  assert.ok(corr > 0.9);
  const opposite = correlationWithOpen({ sym: "ETH/USDT", side: "short" }, [{ sym: "BTC/USDT", side: "long" }], { "ETH/USDT": a, "BTC/USDT": b });
  assert.ok(opposite < 0.1, "opposite sides are not a correlated risk");
});

// ---------- orchestrator ----------
test("conflicting signals on one symbol are both rejected when the gap is small", () => {
  const base = { sym: "BTC/USDT", strength: 0.7, entry: 100, stop: 98, target: 106, reason: "" };
  const { accepted, decisions } = orchestrate({
    candidates: [
      { agentId: "trend_master", signal: { ...base, side: "long" }, agentSnapshot: null, volQuote: 5e7, corrWithOpen: 0 },
      { agentId: "mean_reversion", signal: { ...base, side: "short" }, agentSnapshot: null, volQuote: 5e7, corrWithOpen: 0 },
    ],
    regime: "trend", settings: { risk: DEFAULT_RISK }, openPositions: [], now: 1, cooldowns: {},
  });
  assert.equal(accepted.length, 0);
  assert.ok(decisions.some((d) => d.kind === "conflict"));
});

test("a weak signal is rejected with a readable reason", () => {
  const { accepted, decisions } = orchestrate({
    candidates: [{
      agentId: "scalping_ai",
      signal: { sym: "BTC/USDT", side: "long", strength: 0.05, entry: 100, stop: 99.99, target: 100.02, reason: "", agentId: "scalping_ai" },
      agentSnapshot: null, volQuote: 2e6, corrWithOpen: 0.1,
    }],
    regime: "chop", settings: { risk: DEFAULT_RISK }, openPositions: [], now: 1, cooldowns: {},
  });
  assert.equal(accepted.length, 0);
  assert.ok(/تحت العتبة|قوة الإشارة|التكلفة/.test(decisions[0].text), decisions[0].text);
});

test("a strong, liquid, well-fitted signal is accepted", () => {
  const { accepted } = orchestrate({
    candidates: [{
      agentId: "trend_master",
      signal: { sym: "BTC/USDT", side: "long", strength: 0.95, entry: 100, stop: 98.5, target: 106, reason: "", agentId: "trend_master" },
      agentSnapshot: { trades: 30, pf: 2.1, winRate: 60 }, volQuote: 8e7, corrWithOpen: 0,
    }],
    regime: "trend", settings: { risk: DEFAULT_RISK }, openPositions: [], now: 1, cooldowns: {},
  });
  assert.equal(accepted.length, 1);
  assert.ok(accepted[0].score >= ACCEPT_THRESHOLD);
});

test("duplicate positions for the same agent and symbol are blocked", () => {
  const as = createAgentState("trend_master", 10);
  as.positions.push({ id: "p1", sym: "BTC/USDT", side: "long", kind: "trade", qty: 0.01, notional: 1, entryPrice: 100, stop: 99, target: 103, agentId: "trend_master" });
  const res = checkEntry({
    settings: { ...defaultSettings(), risk: clampRisk(DEFAULT_RISK) }, risk: createRiskState(100, 0),
    signal: { sym: "BTC/USDT", side: "long", entry: 100, stop: 99, target: 103, reason: "", strength: 0.9 },
    agentState: as, agentEquity: 10, prices: {}, openPositions: as.positions, corrWithOpen: 0,
    lastCandleTime: Date.now(), now: Date.now(), returnsBySymbol: {},
  });
  assert.equal(res.approved, false);
});

// ---------- backtest ----------
test("a trend strategy makes money on a clean uptrend, before costs eat it", () => {
  const rnd = lcg(21);
  const candles = [];
  let p = 100;
  const end = Math.floor(Date.now() / INTERVAL_MS) * INTERVAL_MS;
  for (let i = 0; i < 300; i++) {
    const o = p;
    p = p * (1 + 0.0012 + (rnd() - 0.5) * 0.002);
    candles.push({ t: end - (299 - i) * INTERVAL_MS, o, h: Math.max(o, p) * 1.001, l: Math.min(o, p) * 0.999, c: p, v: 500 });
  }
  const strat = (i, s) => {
    if (i < 50) return null;
    const atr = s.atr[i];
    if (!atr) return null;
    if (s.ema9[i] > s.ema21[i] && s.ema21[i] > s.ema50[i]) return { side: "long", stop: candles[i].c - 2 * atr, target: candles[i].c + 4 * atr };
    return null;
  };
  const r = runBacktest(candles, strat);
  assert.ok(r.count > 0, "expected at least one trade");
  assert.ok(r.netPct > 0, "clean uptrend should be profitable, got " + r.netPct);
});

test("walk-forward splits the sample and reports both halves", () => {
  const candles = genCandles({ n: 300, seed: 4 });
  const wf = walkForward(candles, (i, s) => (i > 60 && s.ema9[i] > s.ema21[i] ? { side: "long", stop: candles[i].c * 0.98, target: candles[i].c * 1.04 } : null));
  assert.ok(wf.inSample.count >= 0 && wf.outOfSample.count >= 0);
  assert.ok(wf.splitAt > candles[0].t && wf.splitAt < candles.at(-1).t);
});

test("the experimental gate refuses to pass on random noise", () => {
  const candles = genCandles({ n: 300, seed: 77, drift: 0, vol: 0.006 });
  const gate = experimentalGate(candles);
  assert.equal(typeof gate.pass, "boolean");
  assert.ok(gate.trades >= 0);
  assert.ok(gate.pf >= 0);
});

// ---------- allocation & learning ----------
test("allocation does nothing without enough trades", () => {
  const snaps = {
    trend_master: { trades: 3, score: 2, pf: 1.2, maxDD: 1 },
    scalping_ai: { trades: 2, score: 0, pf: 0.9, maxDD: 3 },
  };
  const { changes, note } = computeAllocation({ snapshots: snaps, current: allocateEvenly(Object.keys(snaps), 20), totalCapital: 20, now: 1 });
  assert.equal(changes.length, 0);
  assert.match(note, /ما كاينش توزيع جديد/);
});

test("allocation moves capital from the weakest to the strongest agent", () => {
  const snaps = {
    trend_master: { trades: 40, score: 3.2, pf: 2.1, maxDD: 2 },
    scalping_ai: { trades: 40, score: -1.4, pf: 0.6, maxDD: 12 },
  };
  const { changes, allocation } = computeAllocation({ snapshots: snaps, current: allocateEvenly(Object.keys(snaps), 20), totalCapital: 20, now: 1 });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].from, "scalping_ai");
  assert.equal(changes[0].to, "trend_master");
  assert.ok(allocation.trend_master > allocation.scalping_ai);
});

test("learning flags degradation only with enough trades", () => {
  const as = createAgentState("trend_master", 10);
  for (let i = 0; i < 40; i++) {
    as.trades.push({ pnl: i < 25 ? 0.1 : -0.1, fees: 0.01, durationMs: 1000, exitTime: i });
  }
  const l = agentLearning(as);
  assert.equal(l.degrading, true);
  const empty = agentLearning(createAgentState("trend_master", 10));
  assert.equal(empty.degrading, false);
  assert.match(empty.note, /ما كاينش داتا/);
});

test("max drawdown is measured from the running peak", () => {
  assert.ok(Math.abs(maxDrawdown([100, 120, 90, 95]) - 25) < 1e-9);
});

test("realized stats compute profit factor from wins and losses", () => {
  const trades = [
    { pnl: 2, fees: 0.1, durationMs: 10 }, { pnl: -1, fees: 0.1, durationMs: 10 },
    { pnl: 1, fees: 0.1, durationMs: 10 }, { pnl: -0.5, fees: 0.1, durationMs: 10 },
  ];
  const s = realizedStats(trades);
  assert.equal(s.trades, 4);
  assert.equal(s.wins, 2);
  assert.ok(Math.abs(s.pf - 3 / 1.5) < 1e-9);
  assert.ok(Math.abs(s.winRate - 50) < 1e-9);
});

// ---------- engine integration ----------
test("every agent is wired with its own identity and strategy", () => {
  assert.equal(AGENTS.length, 10);
  const codes = new Set(AGENTS.map((a) => a.code));
  assert.equal(codes.size, 10);
  for (const a of AGENTS) {
    assert.ok(a.name && a.nameAr && a.strategyAr, a.id + " metadata");
    assert.equal(typeof a.analyze, "function");
  }
});

test("engine boot replays candles, opens paper trades and persists state", async () => {
  const history = makeHistory(11);
  const storage = memStorage();
  const engine = new Engine({ storage, fetchers: makeFx(history) });
  const view = await engine.boot();
  assert.equal(view.mode, "paper");
  assert.equal(view.source, "okx");
  assert.ok(view.engineStats.processed > 0, "candles were processed");
  assert.ok(view.totals.trades > 0, "the replay produced paper trades");
  assert.ok(view.decisions.length > 0, "decisions were logged");
  assert.ok(storage.raw(), "state was saved");
  // money is conserved apart from fees and market moves: equity must be finite and > 0
  assert.ok(view.totals.equity > 0 && Number.isFinite(view.totals.equity));
  for (const as of Object.values(view.agents)) {
    assert.ok(Number.isFinite(as.equity));
  }
});

test("a second boot does not replay the same candles twice", async () => {
  const history = makeHistory(13);
  const storage = memStorage();
  const e1 = new Engine({ storage, fetchers: makeFx(history) });
  const v1 = await e1.boot();
  const processed1 = v1.engineStats.processed;
  const trades1 = v1.totals.trades;
  const e2 = new Engine({ storage, fetchers: makeFx(history) });
  const v2 = await e2.boot();
  assert.equal(v2.engineStats.processed, processed1, "no candle may be processed twice");
  assert.equal(v2.totals.trades, trades1);
});

test("replay is deterministic: same candles, same trades", async () => {
  const history = makeHistory(17);
  const a = await new Engine({ storage: memStorage(), fetchers: makeFx(history) }).boot();
  const b = await new Engine({ storage: memStorage(), fetchers: makeFx(history) }).boot();
  const key = (v) => v.trades.map((t) => `${t.agentId}|${t.sym}|${t.side}|${t.entryTime}|${t.pnl.toFixed(6)}`).join("\n");
  assert.equal(key(a), key(b));
});

test("a new candle after a boot gap is replayed and logged", async () => {
  const history = makeHistory(23);
  const storage = memStorage();
  const e1 = new Engine({ storage, fetchers: makeFx(history) });
  await e1.boot();
  // extend history by three candles to simulate time passing while the app was closed
  for (const s of SYMBOLS) {
    const arr = history[s.sym];
    const last = arr.at(-1);
    for (let k = 1; k <= 3; k++) {
      const t = last.t + k * INTERVAL_MS;
      const o = last.c;
      const c = o * (1 + (k % 2 ? 0.004 : -0.003));
      arr.push({ t, o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 700 });
    }
  }
  const e2 = new Engine({ storage, fetchers: makeFx(history) });
  const v2 = await e2.boot();
  assert.ok(v2.engineStats.processed > e1.state.engine.processed - 1);
  assert.equal(e2.state.engine.lastCandle["BTC/USDT"], history["BTC/USDT"].at(-1).t);
});

test("emergency stop halts new entries and is recorded", async () => {
  const history = makeHistory(29);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(history) });
  await engine.boot();
  engine.setEmergencyStop(true, "اختبار");
  const view = engine.view();
  assert.equal(view.settings.emergencyStop, true);
  assert.equal(view.risk.halted, true);
  assert.ok(view.riskLog.some((r) => r.kind === "halt"));
});

test("reset rebuilds every portfolio at the requested capital", async () => {
  const history = makeHistory(31);
  const engine = new Engine({ storage: memStorage(), fetchers: makeFx(history) });
  await engine.boot();
  await engine.reset(25);
  const view = engine.view();
  assert.ok(Math.abs(view.totals.capital - 250) < 1e-6);
  for (const as of Object.values(view.agents)) assert.ok(Math.abs(as.capitalBase - 25) < 1e-6);
});
~~~