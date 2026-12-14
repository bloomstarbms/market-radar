// Tier -> delivery-route registry, asserted at BOOT.
//
// Class-level guard for the second instance of "a tier exists in config but cannot
// reach a reader": DIGEST-tier macro events were computed, classified, and dropped —
// tier assignment without a route. (First instance: net-of-cost multipliers left the
// C tier with no population.) A tier with no reader is a CONFIG bug and must fail
// startup, not be discovered by a human noticing an absence in the channel days later.
//
// The registry is DECLARED, not inferred: adding a tier anywhere (calendar tiers,
// budget tiers) requires adding its consuming route here, which is exactly the moment
// to wire the route for real. Same discipline as the admit() boot self-test.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.js';
import { FACT_TYPES } from './budget.js';
import { verifiedRowProblems } from './unlock-promote.js';

// Resolved at POINT OF USE, not at import. Frozen at module load it could not be
// pointed anywhere, so the corrupt-file branch below was untestable — and an
// untestable branch is how a gate ends up never having been shown to fail.
const calPath = () => join(process.cwd(), 'data', 'macro-calendar.json');

const ROUTES = {
  // macro-calendar event tiers -> who reads them
  macro: {
    FULL: 'pushed: t24h/t60m/t5m/t30m stages (macro.js)',
    STANDARD: 'pushed: t24h/t5m stages (macro.js)',
    DIGEST: 'daily digest via st.digestPool (macro.js -> telemetry.js)',
  },
};

// FACT types must each have a declared route, same discipline as tiers: a fact type
// that no path delivers is the Fix-3 bug in a new costume, and facts are exactly where
// it would hide because they are unscored (no tier to notice its absence).
const FACT_ROUTES = {
  LISTING: 'push at detection + T+30m depth edit',
  ANNOUNCE: 'push at detection',
  PERP: 'push at detection',
  UPBIT: 'push at detection',
  SUSPENSION: 'MUTED by default (config.suspensionNotices): detected, logged to bot.log and state.suspensionLog, counted on the heartbeat, sent nowhere; when on, push at detection (routine vs open-ended distinguished) (cex/announcements.js)',
  DELIST_SCHEDULED: 'push at announcement + T-7d/T-1d reminders',
  UNLOCK: 'MUTED by default (config.unlockNotices): verified and sourced reminders, CoinMarketCal and exchange unlock notices, the cadence/cliff watch DMs and the refresh reminder are logged to bot.log and state.unlockLog, counted on the heartbeat, sent nowhere; the watches, stamping, re-ingest and floor keep running; when on, push at verified-date stages',
  TGE: 'push at detection',
  CPI: 'push via macro stages',
  MACRO: 'push via macro stages',
  DEPEG: 'push at detection',
  RUG: 'push at detection',
  FUNDING: 'MUTED by default (config.fundingNotices): detected, logged to bot.log and state.fundingLog, written to outcomes (suppressed muted:config), counted on the heartbeat, sent nowhere; when on, push at detection (fact: rate + OI, no direction)',
  CASCADE: 'MUTED by default with OI (config.oiNotices; the message is an OI collapse): detected, logged to bot.log and state.oiLog, written to outcomes (suppressed muted:config), counted on the heartbeat, sent nowhere; when on, push at detection (cex/cascade.js)',
  OI: 'MUTED by default (config.oiNotices): detected, logged to bot.log and state.oiLog, written to outcomes (suppressed muted:config), counted on the heartbeat, sent nowhere, kept out of the digest; the hourly sample history keeps accruing; when on, push at detection once the market holds 7d of its own hourly OI samples, digest pool before (perp/hyperliquid.js)',
  FOLLOW: 'ONE daily message at 13:00 UTC (looks at 01:00 and 13:00), fresh accounts only; a second watcher within 7d is listed in it as convergence, no edits (social/builder-follows.js)',
  FLOWS: 'one message per US trading day, edited as late funds report (etf/flows.js)',
  TRADFI: 'push at detection, at most 5 per UTC day (the rest share one digest line), edited when trading opens; never tier-1, no outcomes row (cex/tradfi.js, cex/perp-watch.js)',
};

// Returns { ok, problems[] }. calendarEvents / tiers injectable for tests.
//
// Two failure modes, deliberately distinguished:
//   ACCIDENT — a tier appears with no reader and no declaration => FAIL BOOT.
//   INTENT   — a tier declared { push:false, digest:false, record:true } is
//              recorded-only ON PURPOSE and passes. Without this distinction the
//              only way to express "measured but not messaged" would be to route
//              around the gate, which defeats it.
export function checkTierRoutes({ calendarEvents, tiers, factTypes, tokens } = {}) {
  const problems = [];
  // A GATE MUST NOT PASS BECAUSE IT READ NOTHING (v0.31.7). Both loaders below used
  // to fall back to [] on a parse failure, which made this assertion trivially TRUE
  // on a corrupt file: no events left to route, no tokens left to check, "OK". The
  // bot would then boot with exactly the thing the gate protects entirely absent.
  // ABSENT and UNPARSEABLE are different facts: absent is a legitimate empty state
  // (no calendar yet), unparseable is a defect and must refuse boot.
  let events = calendarEvents;
  if (!events) {
    if (!existsSync(calPath())) events = [];
    else {
      try { events = JSON.parse(readFileSync(calPath(), 'utf8')).events || []; }
      catch (e) {
        events = [];
        problems.push(`macro-calendar.json EXISTS but does not parse (${e.message}) — refusing to treat a corrupt calendar as an empty one`);
      }
    }
  }
  for (const ev of events) {
    if (!(ev.tier in ROUTES.macro)) problems.push(`calendar event '${ev.id}' has tier '${ev.tier}' with NO delivery route`);
  }
  // Every FACT type needs a reader. Injectable so the fixture can prove both directions.
  for (const t of (factTypes ?? [...FACT_TYPES])) {
    if (!FACT_ROUTES[t]) problems.push(`FACT type '${t}' has NO declared delivery route`);
  }
  // RETIRED unlock tokens are a POSITIVE state: a token marked retired (e.g. INJ,
  // fully unlocked Jan 2024) must never carry events[] or monthlyDay. Without this a
  // future session re-adding it from a stale aggregator list silently revives it;
  // with it, the revival fails boot and forces the question.
  let unlockTokens = tokens ?? null;
  if (!unlockTokens) {
    const UNLOCKS = join(process.cwd(), 'unlocks.json');
    if (!existsSync(UNLOCKS)) unlockTokens = [];
    else {
      try { unlockTokens = JSON.parse(readFileSync(UNLOCKS, 'utf8')).tokens || []; }
      catch (e) {
        unlockTokens = [];
        problems.push(`unlocks.json EXISTS but does not parse (${e.message}) — refusing to treat a corrupt schedule as an empty one`);
      }
    }
  }
  for (const t of unlockTokens) {
    if (t?.retired && (t.monthlyDay || (Array.isArray(t.events) && t.events.length)))
      problems.push(`unlock token '${t.sym}' is RETIRED (${t.retired}) but carries ${t.monthlyDay ? 'monthlyDay' : 'events[]'} — a stale list revived it`);
  }
  // PROMOTION CONSTRUCTS, NEVER PATCHES: a verified row carrying an estimated-era
  // field (pctOfMcap et al.) means someone edited the date in place — that is how the
  // first live push shipped a stale '~4.97% of market cap'. Enforced by shape.
  problems.push(...verifiedRowProblems(unlockTokens));
  for (const [tier, decl] of Object.entries(tiers ?? config.tiers ?? {})) {
    if (decl?.push || decl?.digest) continue;        // has a reader
    if (decl?.record === true) continue;             // DECLARED recorded-only — intentional
    problems.push(`budget tier '${tier}' has NO delivery route and is not declared recorded-only`);
  }
  return { ok: problems.length === 0, problems };
}

// CLASSIFIERS-WIRED ASSERTION (v0.23.4).
//
// Third instance of the same class: a classifier that EXISTS but is not routed to a
// path that emits the thing it classifies. DIGEST-tier had no reader; the announcement
// path carried a parallel equity regex that drifted; and the ticker path emitted
// LISTING facts without ever calling an equity/leverage classifier — which is how
// TSLAX, CRCLX and four leveraged tokens reached the channel.
//
// The generalisable check: WHEN YOU ADD A CLASSIFIER, ENUMERATE EVERY PATH THAT EMITS
// THE THING IT CLASSIFIES, AND ASSERT EACH ONE CALLS IT. The tier assertion already
// does this for delivery routes; this does it for classifiers. Declared, not inferred,
// so adding an emitting path forces a decision here — which is the moment to wire it.
const EMITTERS = {
  'sources/cex/listings.js': { emits: 'LISTING (symbol-set diff)', mustCall: ['classifySymbol'] },
  'sources/cex/announcements.js': { emits: 'LISTING/PERP/SUSPENSION/DELIST (titles)', mustCall: ['classifyAnnouncementText'] },
  'sources/perp/hyperliquid.js': { emits: 'PERP (market-list diff)', mustCall: ['classifySymbol'] },
  'sources/cex/perp-watch.js': { emits: 'PERP/TRADFI (instrument-list diff)', mustCall: ['classifySymbol', 'postTradfi'] },
  'sources/cex/tradfi.js': { emits: 'TRADFI', mustCall: ['tradfiProblems'] },
  'sources/social/builder-follows.js': { emits: 'FOLLOW (followings diff)', mustCall: ['followProblems'] },
  'sources/etf/flows.js': { emits: 'FLOWS (daily ETF net flows)', mustCall: ['proseProblems'] },
  'core/dispatcher.js': { emits: 'all pushes', mustCall: ['allowPriceDetector'] },
};

export function checkClassifiersWired({ readFile } = {}) {
  const problems = [];
  const rd = readFile ?? ((rel) => {
    try { return readFileSync(join(process.cwd(), 'src', rel), 'utf8'); } catch { return null; }
  });
  for (const [file, spec] of Object.entries(EMITTERS)) {
    const src = rd(file);
    if (src === null) { problems.push(`emitter '${file}' not readable — cannot verify it classifies what it emits`); continue; }
    for (const fn of spec.mustCall) {
      if (!src.includes(fn)) problems.push(`'${file}' emits ${spec.emits} but never calls ${fn}()`);
    }
  }
  return { ok: problems.length === 0, problems };
}

// TIER-1 VENUES MUST HAVE A LIVE COLLECTOR (v0.33.6). LISTING_TIER1 says "a listing on
// this venue reprices the asset globally — push immediately". Coinbase was in it for
// months while nothing polled Coinbase: a coverage claim with nothing behind it, and the
// claim reads as coverage to anyone reading the list. Declared, not inferred (the same
// discipline as EMITTERS): each tier-1 venue names the file that collects it, a host
// string proving the file reads that venue, the poll function index.js must call, and,
// where the venue is configurable, the config that must include it.
export const VENUE_COLLECTORS = {
  upbit: { file: 'sources/cex/upbit.js', host: 'api-manager.upbit.com', poll: 'pollUpbit' },
  bithumb: { file: 'sources/cex/announcements.js', host: 'api.bithumb.com/v1/notices', poll: 'pollAnnouncements' },
  binance: { file: 'sources/cex/exchanges.js', host: 'api.binance.com', poll: 'pollCex', configured: (cfg) => cfg.cexExchanges.includes('binance') },
  coinbase: { file: 'sources/cex/coinbase.js', host: 'api.exchange.coinbase.com', poll: 'pollCoinbase' },
};
export function checkVenueCollectors({ tier1, readFile, cfg = config, collectors = VENUE_COLLECTORS } = {}) {
  const problems = [];
  const rd = readFile ?? ((rel) => { try { return readFileSync(join(process.cwd(), 'src', rel), 'utf8'); } catch { return null; } });
  const venues = [...(tier1 ?? [])];
  const index = rd('index.js') ?? '';
  for (const v of venues) {
    const c = collectors[v];
    if (!c) { problems.push(`tier-1 venue '${v}' has NO declared collector — a tier-1 listing route with no source behind it`); continue; }
    const src = rd(c.file);
    if (src === null) { problems.push(`tier-1 venue '${v}': collector ${c.file} is not readable`); continue; }
    if (!src.includes(c.host)) problems.push(`tier-1 venue '${v}': ${c.file} never reads ${c.host}`);
    if (!new RegExp(`\\b${c.poll}\\(\\)`).test(index)) problems.push(`tier-1 venue '${v}': index.js never calls ${c.poll}()`);
    if (c.configured && !c.configured(cfg)) problems.push(`tier-1 venue '${v}': collector exists but is switched off in config`);
  }
  return { ok: problems.length === 0, problems, venues };
}

export function assertTierRoutes(opts) {
  const r = checkTierRoutes(opts);
  if (!r.ok) {
    console.error('[OPERATOR][BOOT] unroutable tier(s): ' + r.problems.join(' ; ') + ' — a tier with no reader is a config bug; refusing to start.');
  }
  return r.ok;
}
