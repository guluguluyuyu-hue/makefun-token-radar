// Token Launch Radar — the valuation model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board covers every slug on the
// snapshot's watchlist (the floor, never a ceiling) and adds every other rankable pre-token
// protocol the snapshot carries, so the radar also surfaces the early protocols below the
// watchlist's $50M floor. A protocol is pre-token when its record carries no token at all
// (no market cap, no CoinGecko id, no symbol). Protocols whose token already trades are kept
// apart as the peer set: they are never ranked, they are the evidence the model prices from.
//
// The implied value of a pre-token protocol is what a token would be worth if it launched
// today and the market priced it the way it already prices comparable live tokens:
//
//   peerMultiple(category)  the median market-cap / TVL ratio of the snapshot's own live-token
//                           protocols, per category, shrunk toward the global median by
//                           sample size:  (n * catMedian + K * globalMedian) / (n + K).
//                           Peer ratios are winsorised to [0.01, 5] first, so one micro-cap
//                           outlier cannot price a whole category. A category with fewer
//                           than 3 live peers falls back to the global median.
//   growthMult              1 + clamp(change_7d, -50, +100) / 100 * 0.45 — a protocol whose
//                           TVL is compounding is worth more than a shrinking one, but one
//                           hot week never more than ~1.45x or less than ~0.78x.
//   maturityMult            0.70 + 0.45 * min(age_days, 1460) / 1460 — the longer a protocol
//                           has run at size with no token, the more of its value a launch
//                           would capture; unknown listing dates are read as 365 days.
//   breadthMult             1 + 0.04 * ln(1 + chains), capped at 1.12 — distribution across
//                           chains is worth a small premium, never the story.
//
//   implied_value_usd = round( tvl_usd * peerMultiple * growthMult * maturityMult * breadthMult )
//
// No protocol name is ever special-cased: the same function prices every row, and every
// multiplier a row received is written into board.json so a reader can re-derive its value.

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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's fixed weights. The multiples themselves are derived from the snapshot. */
export interface ModelWeights {
  shrink_k: number;
  min_peers: number;
  ratio_floor: number;
  ratio_cap: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  maturity_base: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_weight: number;
  breadth_cap: number;
}

export const WEIGHTS: ModelWeights = {
  shrink_k: 6,
  min_peers: 3,
  ratio_floor: 0.01,
  ratio_cap: 5,
  multiple_floor: 0.02,
  multiple_cap: 3,
  growth_weight: 0.45,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  maturity_base: 0.7,
  maturity_range: 0.45,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_weight: 0.04,
  breadth_cap: 1.12,
};

/** The model's version label: the dashboard names it and board.json carries it. */
export const MODEL_VERSION = 'peer-radar-2';

/** How many live-token protocols the dashboard's Live view carries, by market cap. */
export const LIVE_ROWS = 36;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row, with the model's whole working. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_sample: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row: the row plus its farm plan in parts. */
export interface RadarRow extends BoardRow {
  farm_plan: FarmStep[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** One category's peer evidence, as the dashboard's model panel states it. */
export interface PeerStat {
  category: string;
  peers: number;
  median_ratio: number;
  multiple_used: number;
}

/** Everything the dashboard needs: the board, the live set, the peers and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  weights: ModelWeights;
  model_version: string;
  protocols_size: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  peer_global_median: number;
  peer_sample: number;
  peers: PeerStat[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when a date is absent. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers, the list sorted first. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the house's watchlist rule treats as products of another protocol, not launches. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names: a protocol whose name begins with one is that exchange's own product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether a protocol is one the board may rank. The board applies the house's own watchlist
 * product test to every row, not just the rows above the floor: pre-token, not a versioned
 * pool of another protocol, not a wrapped, staked or bridged product of a token that already
 * trades (WBTC is Bitcoin on Ethereum, a canonical bridge is its parent chain's product),
 * not a liquid-staking or restaking product, and not an exchange's own venue or product.
 * The snapshot carries no parentProtocol field, so category and name carry the test, which
 * is exactly how the house's rule is stated. Without this, raw TVL would put wrapped
 * Bitcoin and exchange bridges at the top of a launch radar — the opposite of its job.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The peer evidence: live-token protocols of the snapshot, priced by the market itself. */
export interface PeerModel {
  global_median: number;
  sample: number;
  by_category: Map<string, { peers: number; median_ratio: number; multiple: number }>;
  stats: PeerStat[];
}

/**
 * Derive the pricing multiples from the snapshot's live-token protocols. Every ratio is
 * winsorised, each category's median is shrunk toward the global median by its sample
 * size, and the multiple actually used is clamped to a sane band.
 */
export function buildPeerModel(snapshot: Snapshot, w: ModelWeights = WEIGHTS): PeerModel {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, w.ratio_floor, w.ratio_cap);
    all.push(ratio);
    const cat = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(cat) ?? [];
    list.push(ratio);
    ratiosByCategory.set(cat, list);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, { peers: number; median_ratio: number; multiple: number }>();
  const stats: PeerStat[] = [];
  for (const [category, ratios] of [...ratiosByCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const med = median(ratios);
    const shrunk = ratios.length >= w.min_peers ? (ratios.length * med + w.shrink_k * globalMedian) / (ratios.length + w.shrink_k) : globalMedian;
    const multiple = clamp(shrunk, w.multiple_floor, w.multiple_cap);
    byCategory.set(category, { peers: ratios.length, median_ratio: med, multiple });
    stats.push({ category, peers: ratios.length, median_ratio: round4(med), multiple_used: round4(multiple) });
  }
  stats.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  return { global_median: globalMedian, sample: all.length, by_category: byCategory, stats };
}

/** The multiple one protocol is priced with, and how many live peers stand behind it. */
function multipleFor(p: SnapshotProtocol, peers: PeerModel, w: ModelWeights): { multiple: number; sample: number } {
  const entry = peers.by_category.get(p.category ?? 'Uncategorised');
  if (entry === undefined || entry.peers < w.min_peers) return { multiple: clamp(peers.global_median, w.multiple_floor, w.multiple_cap), sample: entry?.peers ?? 0 };
  return { multiple: entry.multiple, sample: entry.peers };
}

/** One protocol's full pricing: the implied value and every multiplier behind it. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  peers: PeerModel,
  w: ModelWeights = WEIGHTS,
): { implied: number; multiple: number; sample: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const { multiple, sample } = multipleFor(p, peers, w);
  const growthPct = clamp(finite(p.change_7d, 0), w.growth_floor_pct, w.growth_cap_pct);
  const growthMult = 1 + (growthPct / 100) * w.growth_weight;
  const ageForModel = age ?? w.unknown_age_days;
  const maturityMult = w.maturity_base + (clamp(ageForModel, 0, w.maturity_days) / w.maturity_days) * w.maturity_range;
  const breadthMult = Math.min(w.breadth_cap, 1 + w.breadth_weight * Math.log(1 + p.chains.length));
  // The multipliers are published at 4 decimal places (they are what board.json and the
  // dashboard show), and the implied value is computed FROM those published multipliers —
  // so a reader who multiplies a row's own figures together lands on its exact value.
  const pubMultiple = round4(multiple);
  const pubGrowth = round4(growthMult);
  const pubMaturity = round4(maturityMult);
  const pubBreadth = round4(breadthMult);
  const implied = Math.max(1, Math.round(p.tvl_usd * pubMultiple * pubGrowth * pubMaturity * pubBreadth));
  return { implied, multiple: pubMultiple, sample, growthPct, growthMult: pubGrowth, maturityMult: pubMaturity, breadthMult: pubBreadth, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, w: ModelWeights = WEIGHTS): BoardRow[] {
  const peers = buildPeerModel(snapshot, w);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it is ranked, whatever the filters below say.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, at any TVL the snapshot
  // carries (its floor is $5M), so a small protocol with real momentum is not invisible
  // merely for being young. Live-token protocols are never chosen: they are the peers.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const watch = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, ...impliedValue(p, snapshot.as_of, peers, w) }));
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    watchlist: watch.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      peer_multiple: round4(s.multiple),
      peer_sample: s.sample,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  if (p.tvl_usd >= 10_000_000) return 50;
  return 25;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one core action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain}, then borrow a small amount against it so both sides of the market see the wallet.`;
  if (c.includes('dex') || c.includes('aggregator')) return `Route $${capital} of swaps through ${name} on ${chain}, then add the same amount as liquidity to its main pool and keep the position open.`;
  if (c.includes('yield')) return `Deposit $${capital} into ${name}'s main yield vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('bridge') || c.includes('chain')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in one app on the far side instead of bridging straight back.`;
  if (c.includes('staking') || c.includes('restak') || c.includes('pool')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the staking receipt token in the wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position, so the account shows real trading volume.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and take one position in a liquid market, letting it settle rather than selling out early.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares; curated vaults count depositors, not passers-by.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the farming wallet.`;
  if (c.includes('rwa') || c.includes('real world')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it past one full yield period.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for its full term.`;
  if (c.includes('privacy')) return `Deposit $${capital} through ${name}'s shielded pool on ${chain} and make one private transfer to a second wallet you control.`;
  if (c.includes('nft') || c.includes('gaming') || c.includes('game')) return `Spend up to $${capital} inside ${name} on ${chain} on the actions its season or points page counts, spread across several days.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`;
}

/** A second, category-flavoured weekly action so the plan is not one generic loop. */
function weeklyFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp')) return `Adjust the position once a week: repay a slice of the borrow and borrow again, keeping the health factor comfortably above liquidation.`;
  if (c.includes('dex') || c.includes('aggregator')) return `Swap a small amount through ${p.name} once a week on ${chain} and rebalance the pool position if its range has drifted.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Place one small trade a week on ${p.name} so the account's volume is spread across snapshots, not landed in a single day.`;
  if (c.includes('bridge') || c.includes('chain')) return `Bridge a small amount once a week in the other direction through ${p.name}, and keep using the destination chain afterwards.`;
  return `Make one qualifying action each week inside ${p.name} — a deposit, a claim of accrued yield, or a governance vote where it offers one.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age, momentum) — never a hand-written list.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : capital >= 50 ? 4 : 2;
  const trend = p.change_7d === null ? 'unreported' : p.change_7d >= 0 ? `up ${p.change_7d.toFixed(1)}% in 7 days` : `down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days`;
  return [
    {
      text: `Set up a fresh wallet for ${p.name} alone, fund it on ${chain}, and keep its seed phrase offline; one wallet per protocol keeps every farm auditable.`,
      cost: 'under $3 of gas to fund and approve',
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital plus about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p, chain),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days. ${p.name}'s TVL is ${trend}, and a position that survives several weekly snapshots is the kind protocols reward at a launch.`,
      cost: `the $${capital} stays in the position, plus smart-contract risk you accept by farming at all`,
      time: `${hold} days`,
    },
    {
      text: `Check ${p.name}'s own points, rewards or governance page every week and claim only through links that page itself publishes; never pay a third party to claim for you.`,
      cost: 'nothing to check, and never a fee to claim',
      time: '5 minutes a week',
    },
    {
      text: `Log the wallet, dates, amounts and transaction hashes for ${p.name} in a farm diary, and unwind in one step if the protocol announces a snapshot or a token date.`,
      cost: 'nothing but the log, and normal gas to unwind',
      time: '5 minutes, then 10 minutes to unwind',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, w: ModelWeights = WEIGHTS): { board: BoardRow[]; radar: RadarData } {
  const peers = buildPeerModel(snapshot, w);
  const board = buildBoard(snapshot, w);
  const live = liveRows(snapshot);
  const bySlugMap = new Map(board.map((r) => [r.slug, r]));
  const protoBySlug = bySlug(snapshot.protocols);
  const rows: RadarRow[] = board.map((r) => {
    const p = protoBySlug.get(r.slug)!;
    return { ...r, farm_plan: farmSteps(p, r.age_days) };
  });
  void bySlugMap;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    weights: w,
    model_version: MODEL_VERSION,
    protocols_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    peer_global_median: round4(peers.global_median),
    peer_sample: peers.sample,
    peers: peers.stats,
    rows,
    live,
  };
  return { board, radar };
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, farm steps, values. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice on the board';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (typeof r.name !== 'string' || r.name.length === 0) return `${r.slug} has no name`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
