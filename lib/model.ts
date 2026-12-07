// Token Launch Radar — the valuation model (entry-v2).
//
// One sealed DefiLlama snapshot in, one ranked board of pre-token protocols out.
// The model is the radar's own, fitted from the snapshot on every run; no protocol
// name is ever special-cased and nothing is read from the network or the clock.
//
//   implied_value_usd = tvl_usd x category_multiple x growth x momentum x breadth x maturity
//
//   category_multiple  median market-cap / TVL of the protocols in the same category
//                      that already trade a token (fitted from the snapshot; a
//                      category needs 5 traded samples, else the global median is
//                      used), winsorised to [0.02, 3.0].
//   growth             1 + clamp(change_7d, -60, +120) / 100 x 0.35.
//   momentum           1 + clamp(change_7d, -20, +20) / 100 x 0.50.
//   breadth            1 + min(extra chains beyond the first, 10) x 0.02.
//   maturity           0.90 + min(age in days / 1095, 1) x 0.20, age counted from
//                      listed_at to the snapshot's own as_of date.
//
// ADAPTATION NOTE (momentum): the model originally read a separate 1-day TVL
// change for its momentum factor. The sealed snapshot carries no change_1d field
// — only change_7d — so momentum is re-derived from the 7-day change with the
// original tight ±20% clamp and 0.50 weight: it acts as a capped amplifier of the
// week's direction (a protocol up or down the full 20% inside the week gets the
// full momentum tilt), while the growth factor reads the same week through its
// wider clamp. The two factors are documented as such on the dashboard; no
// 1-day figure is invented.
//
// Who is ranked: a protocol that records no token (gecko_id, symbol and mcap_usd
// all null), minus the wrapped/staked products of tokens that already trade, per
// the house definition: categories Bridge, Canonical Bridge, Liquid Staking,
// Liquid Restaking, Restaked BTC and CEX; a whole word wrapped, staked or staking
// in the name; a version-marker name ending; a name beginning with an exchange's
// name. Every watchlist slug is then force-included, whatever the filters said:
// the watchlist is the floor of the board, never a ceiling.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the dashboard exactly as the code runs them. */
export const MODEL = {
  version: 'launch-radar-2',
  formula: 'implied_value_usd = tvl_usd * category_multiple * growth_factor * momentum_factor * breadth_factor * maturity_factor',
  multiple_floor: 0.02,
  multiple_cap: 3.0,
  category_min_samples: 5,
  growth_weight: 0.35,
  growth_floor: -60,
  growth_cap: 120,
  momentum_weight: 0.5,
  momentum_clamp: 20,
  breadth_per_chain: 0.02,
  breadth_max_extra: 10,
  maturity_base: 0.9,
  maturity_range: 0.2,
  maturity_days: 1095,
} as const;

/** One row of board.json: the ranked board's row, with the model's working shown. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  chain_count: number;
  tvl_usd: number;
  change_7d_pct: number | null;
  listed_at: string | null;
  age_days: number;
  category_multiple: number;
  growth_factor: number;
  momentum_factor: number;
  breadth_factor: number;
  maturity_factor: number;
  implied_value_usd: number;
  radar_score: number;
  launch_signal: 'strong' | 'watch' | 'early';
  on_watchlist: boolean;
  token_status: string;
  note: string;
  farm_steps: string[];
}

/** Everything the dashboard renders, written to /output/data.js as window.RADAR. */
export interface RadarData {
  competition: string;
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist_size: number;
  row_count: number;
  model: {
    version: string;
    formula: string;
    global_median_multiple: number;
    momentum_note: string;
  };
  rows: BoardRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** The prototype's median: the upper middle of the sorted values. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0.2;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from listed_at to the snapshot's as_of; 0 when the listing day is unknown. */
export function ageDays(asOf: string, listedAt: string | null): number {
  if (listedAt === null) return 0;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol records no token when all three token fields are null. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
}

/** Categories the house treats as wrapped or staked products of a trading token. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** DefiLlama's version-marker rule: a name ending in a release is another protocol's pool. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped, staked or staking, any case. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Names that begin with an exchange's name. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether the house definition leaves this protocol out as a wrapped/staked/bridged product. */
export function isWrappedOrStakedProduct(p: SnapshotProtocol): boolean {
  if (PRODUCT_CATEGORIES.has(p.category ?? '')) return true;
  if (VERSIONED.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e));
}

/** The category multiples fitted from the snapshot's traded protocols. */
export function fitMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, number> } {
  const ratios: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.symbol === null || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    ratios.push(ratio);
    const c = p.category ?? 'Other';
    const list = perCategory.get(c);
    if (list) list.push(ratio);
    else perCategory.set(c, [ratio]);
  }
  const byCategory = new Map<string, number>();
  for (const [c, list] of perCategory) {
    if (list.length >= MODEL.category_min_samples) byCategory.set(c, median(list));
  }
  return { global: median(ratios), byCategory };
}

/** The five factors and the implied value one protocol gets. */
export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  multiples: { global: number; byCategory: Map<string, number> },
): { implied: number; multiple: number; growth: number; momentum: number; breadth: number; maturity: number; age: number } {
  const multiple = clamp(multiples.byCategory.get(p.category ?? 'Other') ?? multiples.global, MODEL.multiple_floor, MODEL.multiple_cap);
  const change7d = p.change_7d ?? 0;
  const growth = 1 + (clamp(change7d, MODEL.growth_floor, MODEL.growth_cap) / 100) * MODEL.growth_weight;
  const momentum = 1 + (clamp(change7d, -MODEL.momentum_clamp, MODEL.momentum_clamp) / 100) * MODEL.momentum_weight;
  const breadth = 1 + Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_extra) * MODEL.breadth_per_chain;
  const age = ageDays(asOf, p.listed_at);
  const maturity = MODEL.maturity_base + Math.min(age / MODEL.maturity_days, 1) * MODEL.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growth * momentum * breadth * maturity));
  return { implied, multiple, growth, momentum, breadth, maturity, age };
}

/** How much capital a farm position starts with, scaled to the protocol's own TVL. */
function starterCapital(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** The core product action for a category, in a farmer's words. */
function coreAction(category: string, name: string, chain: string, capital: number): string {
  const c = category.toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and leave the position open (about $${capital} of capital, a few dollars of gas, 15 minutes to set up).`;
  if (c.includes('dex') || c.includes('swap')) return `Add $${capital} of liquidity to ${name}'s busiest pool on ${chain} and keep the LP position open (about $${capital} of capital, a few dollars of gas, 15 minutes to set up).`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged trade (about $${capital} of capital, a few dollars of fees, 20 minutes to set up).`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${capital} into ${name}'s main yield vault on ${chain} and keep the shares (about $${capital} of capital, a few dollars of gas, 10 minutes to set up).`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `Deposit $${capital} into a curated ${name} vault on ${chain} and keep the vault shares (about $${capital} of capital, a few dollars of gas, 10 minutes to set up).`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it (about $${capital} of capital, a few dollars of gas, 10 minutes to set up).`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the farm wallet (about $${capital} of capital, a few dollars of gas, 15 minutes to set up).`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active (about $${capital} of premium, no gas beyond the purchase, 10 minutes to set up).`;
  if (c.includes('prediction')) return `Fund the farm wallet with $${capital} and take one small position in a liquid ${name} market (about $${capital} of capital, minimal fees, 10 minutes to set up).`;
  if (c.includes('nft') || c.includes('gaming') || c.includes('game')) return `Buy or stake $${capital} of in-game or NFT assets inside ${name} and play one real session (about $${capital} of capital, a few dollars of gas, 30 minutes to set up).`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open (about $${capital} of capital, a few dollars of gas, 15 minutes to set up).`;
}

/**
 * One protocol's farm plan: concrete steps built from its own record — its name,
 * category, chains, TVL, 7-day change and age — each stating what to do, what it
 * costs and how long it takes. 5 to 7 steps, every one specific to this protocol.
 */
export function farmSteps(p: SnapshotProtocol, age: number): string[] {
  const name = p.name;
  const category = p.category ?? 'Other';
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = starterCapital(p.tvl_usd);
  const tvlM = p.tvl_usd / 1e6;
  const tvlText = tvlM >= 1000 ? `$${(tvlM / 1000).toFixed(2)}B` : `$${tvlM.toFixed(0)}M`;
  const change = p.change_7d;
  const steps: string[] = [
    `Open ${name} on ${chain} and connect a fresh wallet dedicated to this farm, so ${name} activity is easy to track and prove later (no capital, about 5 minutes).`,
    coreAction(category, name, chain, capital),
    `Use ${name}'s core ${category} product at least once a week for 4 or more weeks; consistent real usage counts for more than one large deposit (about $2 of gas a week, 10 minutes a week).`,
    `Grow the position gradually toward a meaningful share of ${name}'s ${tvlText} TVL, adding size only while fees, rates and risks stay acceptable (spread over 2 to 4 weeks).`,
  ];
  if (change !== null && change >= 10) {
    steps.push(`${name}'s TVL is up ${change.toFixed(1)}% in 7 days: prioritise this farm this week while momentum is hot, but re-check rates before adding size (no extra capital, 5 minutes to re-check).`);
  } else if (change !== null && change <= -10) {
    steps.push(`${name}'s TVL is down ${Math.abs(change).toFixed(1)}% in 7 days: keep the starter position only and wait for two calmer weeks before growing it (no extra capital, patience over size).`);
  } else if (change !== null) {
    steps.push(`${name}'s TVL moved ${change >= 0 ? '+' : ''}${change.toFixed(1)}% in 7 days, a steady tape: keep the weekly routine running rather than chasing size (about $2 of gas a week).`);
  }
  if (p.chains.length > 1) {
    const named = p.chains.slice(0, 3).join(', ');
    steps.push(`Repeat light activity on 2 or 3 of the ${p.chains.length} chains ${name} runs on (${named}); multi-chain users are often weighted at a launch (a few dollars of bridge and gas fees, 20 minutes).`);
  }
  steps.push(
    age >= 365
      ? `Join ${name}'s official community and governance channels now; a protocol tracked for ${Math.floor(age / 365)}+ years with no token is exactly the kind whose snapshot can arrive unannounced (no cost, 10 minutes).`
      : `Join ${name}'s official community channels now, so any points programme, snapshot or testnet campaign is not missed (no cost, 10 minutes).`,
  );
  steps.push(`Keep a farm log for ${name}: wallet, dates, amounts and transaction hashes, so the position can be repeated, proven or unwound cleanly (no cost, 5 minutes a week).`);
  return steps.map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= 600);
}

/** The board: every watchlist slug, plus every other qualifying pre-token protocol, ranked by implied value. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const multiples = fitMultiples(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) {
    if (watchlist.has(p.slug)) {
      chosen.set(p.slug, p); // the floor: force-included whatever the filters say
    } else if (recordsNoToken(p) && !isWrappedOrStakedProduct(p)) {
      chosen.set(p.slug, p);
    }
  }
  const scored = [...chosen.values()].map((p) => ({ p, ...scoreProtocol(p, snapshot.as_of, multiples) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const total = scored.length;
  let prev: number | null = null;
  return scored.map((s, i) => {
    let value = s.implied;
    if (prev !== null && value >= prev) value = Math.max(1, prev - 1);
    prev = value;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category ?? 'Other',
      chains: s.p.chains,
      chain_count: s.p.chains.length,
      tvl_usd: s.p.tvl_usd,
      change_7d_pct: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.age,
      category_multiple: round4(s.multiple),
      growth_factor: round4(s.growth),
      momentum_factor: round4(s.momentum),
      breadth_factor: round4(s.breadth),
      maturity_factor: round4(s.maturity),
      implied_value_usd: value,
      radar_score: Math.round(100 * Math.pow(1 - i / Math.max(total, 1), 0.7) * 10) / 10,
      launch_signal: i < 25 ? 'strong' : i < 100 ? 'watch' : 'early',
      on_watchlist: watchlist.has(s.p.slug),
      token_status: 'pre-token',
      note: 'The DefiLlama record carries no token for this protocol (no CoinGecko id, no symbol, no market cap) as of the snapshot date; a token may exist that the record does not carry.',
      farm_steps: farmSteps(s.p, s.age),
    };
  });
}

/** Everything the dashboard needs, from the same board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const multiples = fitMultiples(snapshot);
  const radar: RadarData = {
    competition: 'token-radar-01',
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    row_count: board.length,
    model: {
      version: MODEL.version,
      formula: MODEL.formula,
      global_median_multiple: round4(multiples.global),
      momentum_note:
        'The sealed snapshot carries no 1-day change, so momentum is re-derived from the 7-day change with a tight +/-20% clamp at 0.50 weight: a capped amplifier of the week\'s direction, not an invented daily figure.',
    },
    rows: board,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values, farm steps, slugs. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!snapshotSlugs.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
    if (!r.name) return `${r.slug} has an empty name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters once trimmed`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${byRank[i]!.rank} outranks rank ${byRank[i - 1]!.rank} on implied value`;
  }
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  return null;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The dashboard's dataset as one script at the output root: window.RADAR, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
