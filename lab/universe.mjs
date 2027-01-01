// ===== lab/universe.mjs — how a universe is built, in one place =====
// A universe is only as clean as the instruments in it. A stablecoin pair, a staked-asset
// receipt or a commodity tracker has no trend to follow: its price is pinned, so a tight
// stop gives an enormous notional and any tick costs several R. Experiment #3 lost 10.3%
// on three such pairs alone (USDC, BETH, XAUT). Every mechanically built universe goes
// through this file from now on.

// Instruments that are not freely traded assets: exclude before any measurement.
export const SYNTHETIC = new Set([
  // stablecoins and their pairs
  "USDC/USDT", "USDT/USDC", "DAI/USDT", "TUSD/USDT", "FDUSD/USDT", "USDD/USDT", "PYUSD/USDT",
  "EURT/USDT", "USDE/USDT", "RLUSD/USDT", "USD0/USDT", "AEUR/USDT",
  // staked / receipt tokens
  "BETH/USDT", "STETH/USDT", "WSTETH/USDT", "RETH/USDT", "CBETH/USDT", "WBETH/USDT", "EETH/USDT",
  // commodity and index trackers
  "XAUT/USDT", "PAXG/USDT", "XAU/USDT", "XAG/USDT", "XQQQ/USDT", "SPYX/USDT",
  // wrapped majors (they duplicate the underlying and cannot be traded independently)
  "WBTC/USDT", "WETH/USDT",
]);

// Anything that looks like a pegged or wrapped instrument even if it is not listed above.
export function looksSynthetic(sym) {
  if (SYNTHETIC.has(sym)) return true;
  const base = sym.split("/")[0];
  if (/^W(BTC|ETH|SOL|BNB)$/.test(base)) return true;
  if (/^(USD|EUR)[A-Z0-9]{0,6}$/.test(base)) return true;   // stablecoin-like bases
  if (/^(ST|R|CB|WB|E)(ETH|BTC)$/.test(base)) return true;  // staked / receipt prefixes
  return false;
}

export function cleanUniverse(symbols) {
  return symbols.filter((s) => !looksSynthetic(s));
}
