import { readFileSync } from 'node:fs';
import { config, VERSION, ROOT, migratedGuard } from './config.js';
import { load, getState, save } from './core/store.js';
import { sweepStaleTmp } from './core/tmp-sweep.js';
import { startBot } from './core/telegram.js';
import { dispatch, recordSuppressedRug, checkPendingListings } from './core/dispatcher.js';
import { dailyDigest, heartbeat, refreshReminder, unlockResumeCheck } from './core/telemetry.js';
import { assertTierRoutes, checkClassifiersWired, checkVenueCollectors } from './core/routes.js';
import { LISTING_TIER1 } from './core/dispatcher.js';
import { checkPaginationGuards } from './core/pagination.js';
import { notePulse } from './core/pulse.js';
import { loadOutcomes, checkOutcomes, statsSummary, recordAlert, backupOutcomes, allOutcomes } from './core/outcomes.js';
import { getPairsForTokens, bestPairPerToken } from './sources/dex/dexscreener.js';
import { checkRevival } from './sources/dex/revival.js';
import { screen as screenContract } from './sources/dex/rugscreen.js';
import { pollCex } from './sources/cex/monitor.js';
import { pollFunding } from './sources/cex/funding.js';
import { pollAnnouncements } from './sources/cex/announcements.js';
import { pollUpbit, startUpbitNoticeWatch } from './sources/cex/upbit.js';
import { startBuilderFollows } from './sources/social/builder-follows.js';
import { startEtfFlows } from './sources/etf/flows.js';
import { pollCoinbase } from './sources/cex/coinbase.js';
import { pollPerpLists } from './sources/cex/perp-watch.js';
import { pollCascade } from './sources/cex/cascade.js';
import { pollHyperliquid } from './sources/perp/hyperliquid.js';
import { checkWhales } from './sources/chain/whale.js';
import { checkConfluence } from './core/confluence.js';
import { watchSymbols, chainFlip, FLIP_SHARE } from './core/cexref.js';
import { pollMacro, verifyCalendar } from './sources/calendar/macro.js';
import { pollEvents } from './sources/calendar/events.js';
import { pollUnlocks } from './sources/calendar/unlocks.js';
import { pollCadence, pollSourceRecheck, pollCliffWatch } from './sources/calendar/cadence-watch.js';
import { startUniverseSweep } from './core/universe.js';
import { classifySymbol } from './core/taxonomy.js';

const ONCE = process.argv.includes('--once');
// --preflight: load state READ-ONLY, run the five boot gates, print the banner, exit
// 0 — no Telegram, no poll, no state write. systemd's ExecStartPre on the VPS runs
// this; a preflight that polled would mark cooldowns the real instance then honours
// (alerts eaten by the check), and one that merely imported this file would start
// the bot. Neither is a check. The gates are the same code the real start runs.
const PREFLIGHT = process.argv.includes('--preflight');
const startedAt = Date.now();
let alertCount = 0;

function loadWatchlist() {
  const wl = JSON.parse(readFileSync(config.watchlistPath, 'utf8'));
  const byChain = {};
  for (const t of wl.tokens) (byChain[t.chainId] ||= []).push(t.address);
  return byChain;
}

const prevH1 = new Map(); // chainId -> { address: DEX 1h } from the previous poll (chainFlip)
async function pollDex() {
  const byChain = loadWatchlist();
  for (const [chainId, addrs] of Object.entries(byChain)) {
    try {
      const pairs = await getPairsForTokens(chainId, addrs);
      const best = bestPairPerToken(pairs);
      watchSymbols(chainId, Object.values(best).map((p) => p.baseToken?.symbol).filter(Boolean));
      // The chain's 1h sign flips since the last poll. Over 60% of the watchlist at once is the feed,
      // not the market (29 Oct 20:36 UTC): CONFLUENCE does not use this chain's DEX 1h this poll, and
      // the per-token figures are logged in full, so the next one is on disk (the log kept only the
      // top three movers per poll, which is all there is of 20:36).
      const curH1 = Object.fromEntries(Object.values(best).map((p) => [p.baseToken.address, p.priceChange?.h1 || 0]));
      const prev = prevH1.get(chainId);
      const flip = chainFlip(prev, curH1);
      prevH1.set(chainId, curH1);
      const h1s = Object.values(curH1);
      console.log(`[dex] ${chainId}: ${Object.keys(best).length}/${addrs.length} tokens found · 1h up ${h1s.filter((h) => h > 0).length} / down ${h1s.filter((h) => h < 0).length}${flip.compared ? ` · sign flipped on ${flip.flipped}/${flip.compared} since last poll` : ''}`);
      if (flip.distrust) console.log(`[dex] ${chainId}: DEX 1h distrusted this poll (sign flipped on ${flip.flipped} of ${flip.compared}, over ${Math.round(100 * FLIP_SHARE)}%); prev -> now: ${Object.values(best).filter((p) => prev?.[p.baseToken.address] && curH1[p.baseToken.address]).map((p) => `${p.baseToken.symbol} ${prev[p.baseToken.address]} -> ${curH1[p.baseToken.address]}`).join(', ')}`);
      notePulse(`dex:${chainId}`);
      if (config.debug) {
        const top = Object.values(best).map(p => ({ s: p.baseToken.symbol, h1: p.priceChange?.h1 || 0, v: p.volume?.h1 || 0 }))
          .sort((a, b) => Math.abs(b.h1) - Math.abs(a.h1)).slice(0, 3);
        for (const t of top) if (t.h1 !== 0 || t.v > 0) console.log(`  [debug] ${chainId} active: ${t.s} ${t.h1 >= 0 ? '+' : ''}${t.h1}% 1h, $${(t.v/1000).toFixed(1)}K vol/1h`);
      }
      for (const pair of Object.values(best)) {
        const alert = checkRevival(pair);
        // Contract-risk screen is BLOCKING and runs before the alert can be scored
        // (spec §3.5). Only paid for on a live candidate, and cached 24h per token,
        // so the cost is a handful of calls a day rather than one per poll.
        if (alert) {
          const rug = await screenContract(pair);
          alert.rug = { status: rug.status, failures: rug.failures };
          if (!rug.pass) {
            // Blocked, but still recorded with forward outcomes. This is the passive
            // calibration set: a hand-picked "known-good thin pool" list would be a
            // survivor sample screened against today's contract state, which is
            // circular. These rows are point-in-time by construction — the verdict is
            // stored as of the alert, and the outcome accrues afterwards. When REVIVAL
            // earns its way back past the floor, the discrimination question is
            // already answerable.
            recordSuppressedRug(alert, rug.status);
            console.log(`  [rug] ${pair.baseToken?.symbol} ${rug.status}: ${rug.failures.join(', ')}`);
          } else if (await dispatch(alert)) alertCount++;
        }
        await checkWhales(pair);
        // Highest-conviction signal: recent exchange withdrawal + live market activity
        if (await checkConfluence(pair, {
          volH1: pair.volume?.h1 || 0,
          volAvgH1: (pair.volume?.h24 || 0) / 24,
          priceH1: pair.priceChange?.h1 || 0,
          h1Distrusted: flip.distrust,
        })) alertCount++;
      }
    } catch (e) {
      console.error(`[dex] ${chainId} poll failed:`, e.message);
    }
  }
}

// Digest and heartbeat live in core/telemetry.js as of v0.20.0 — two DISTINCT daily
// messages (content vs telemetry), both idempotent-across-restart via persisted,
// delivery-gated markers. Do not reintroduce in-memory sent-flags here.
async function pollAll() {
  const settled = await Promise.allSettled([pollDex(), pollCex(), pollFunding(), pollCascade(), pollAnnouncements(), pollMacro(), pollEvents(), pollUnlocks(), pollUpbit(), pollCadence(), pollSourceRecheck(), pollCliffWatch(), pollHyperliquid(), pollCoinbase(), pollPerpLists()]);
  settled.forEach((r, i) => { if (r.status === 'rejected') console.error('[OPERATOR] poller #' + i + ' rejected:', r.reason?.stack || r.reason); });
  await checkPendingListings().catch((e) => console.error('[listing] pending re-check failed:', e.message));
  await checkOutcomes().catch(() => {});
  await heartbeat(startedAt).catch(() => {});
  await refreshReminder().catch((e) => console.error('[refresh-reminder] failed:', e.message));
  await unlockResumeCheck().catch((e) => console.error('[unlocks] resume check failed:', e.message));
  await verifyCalendar().catch(() => {});
  backupOutcomes();
  await dailyDigest().catch((e) => console.error('[digest] failed:', e.message));
}

// One-time migration: drop EXCLUDE-class symbols already accumulated in ADV. Runs
// INSIDE the bot's own process at startup rather than as an external script, because
// a separate process writing state.json would race the bot's saves (the lost-update
// class). Idempotent and self-marking, so restarts are free.
function purgeExcludedFromAdv() {
  const st = getState();
  if (st.advPurgedAt) return;
  const before = Object.keys(st.adv || {}).length;
  let removed = 0;
  for (const sym of Object.keys(st.adv || {})) {
    const base = String(sym).toUpperCase().replace(/(USDT|USDC|USD|BUSD|KRW|BTC|ETH)$/, '');
    if (classifySymbol(base).state === 'EXCLUDE') { delete st.adv[sym]; removed++; }
  }
  st.advPurgedAt = Date.now();
  save();
  console.log(`[boot] ADV purge: removed ${removed} EXCLUDE-class symbols of ${before} (leveraged tokens / xStocks are not universe members)`);
}

function admitSelfTest() {
  // Boot gate: pushes a synthetic candidate through every admit() path. Any undefined
  // reference becomes a STARTUP failure instead of a silent runtime one — the direct
  // countermeasure to "a patch's exit code is not evidence the function changed."
  return import('./core/budget.js').then(async (b) => {
    const st = getState();
    st.universe ??= {};
    st.universe['selftest:SELFTESTUSDT'] = { at: Date.now(), pass: true, status: 'PASS' };
    const mk = (type, sev, ex, sym) => ({ source: 'CEX', type, severity: sev, key: 'st' + Math.random(), title: 'selftest', lines: [], track: { kind: 'cex', exchange: ex, symbol: sym, price: 1 } });
    // HERMETIC: multipliers are INJECTED (FUNDING 0.83 -> MEDIUM scores 48, below the
    // 55 floor) so the gate asserts code paths deterministically. With live
    // multipliers the verdict moved under the gate — a fresh/restored data dir
    // (mult 1.0, FUNDING-MEDIUM = 58) failed boot exactly when recovering from data
    // loss. The gate tests LOGIC; data conditions are the diagnostic below, non-fatal.
    // v0.23.0: the previous cases used FUNDING and UNLOCK, which are now FACT types —
    // they return on the fact path and never reach the scoring branches, so all three
    // assertions failed and the gate correctly refused to boot. Cases rebuilt around
    // types that still make CALLS (PUMP, CONFLUENCE) plus a fact-path case.
    // NOTE: every RISK_TYPES member is now also a FACT_TYPES member, so the RISK
    // bypass branch inside admit() is unreachable — facts return above it. Tier-A
    // bypass is still reachable, and that is what this exercises.
    // HERMETIC against ALL live data the gate touches: multipliers AND the ladder.
    // 21 Aug: the windowing fix let the live ladder DISABLE PUMP for real (correct
    // behaviour), and the self-test's PUMP cases — hermetic against multipliers only —
    // dropped as ladder-disabled and crash-looped the boot on a data state. Any live
    // state a gate reads is a clock that will eventually strike; inject all of it.
    // 30 Oct: and the 24h budget. With 12 B-tier alerts spent the provisional case came back
    // budget-denied and the gate refused every boot until the first slot freed (fixture 86).
    const SYN_MULT = { PUMP: 0.83, CONFLUENCE: 1.2 };
    const hermetic = (fn) => b.withLadder({}, () => b.withMultipliers(SYN_MULT, () => b.withSpent(0, fn)));
    const cases = [
      ['fact-path', b.admit({ source: 'CEX', type: 'SUSPENSION', severity: 'HIGH', key: 'st' + Math.random(), title: 'selftest', lines: [] }),
        (v) => v.allow && v.kind === 'FACT' && v.charge === false && v.score === undefined],
      ['provisional', hermetic(() => b.admit(mk('PUMP', 'HIGH', 'selftest', 'SELFTESTUSDT'))), (v) => v.allow && v.provisional],
      ['below-floor', hermetic(() => b.admit(mk('PUMP', 'MEDIUM', 'selftest', 'NOGATEUSDT'))), (v) => !v.allow && v.reason === 'below-floor'],
      ['tier-A-bypass', hermetic(() => b.admit({ source: 'SIG', type: 'CONFLUENCE', severity: 'HIGH', key: 'st' + Math.random(), title: 'selftest', lines: [] })), (v) => v.allow && v.bypass && v.tier === 'A'],
      ['ladder-disable-path', b.withLadder({ PUMP: 'DISABLED' }, () => b.withMultipliers(SYN_MULT, () => b.admit(mk('PUMP', 'HIGH', 'selftest', 'SELFTESTUSDT')))),
        (v) => !v.allow && v.reason === 'ladder-disabled'],
      ['sys-pass', b.admit({ source: 'SYS', type: 'HEARTBEAT', severity: 'LOW', key: 'st', title: 'selftest', lines: [] }), (v) => v.allow],
    ];
    delete st.universe['selftest:SELFTESTUSDT'];
    // Non-fatal live-data diagnostic: report where the real multipliers put a
    // single-factor MEDIUM today. Logs, never exits — data is weather, not a bug.
    const liveScore = Math.round(b.scoreOf({ type: 'FUNDING', severity: 'MEDIUM' }));
    console.log(`[boot][diag] live-data: FUNDING-MEDIUM scores ${liveScore} with current multipliers (${liveScore >= 55 ? 'C-tier digest' : 'below-floor'}) — informational only`);
    // Every budget entry accounted for by an outcomes row (fixture 88). Data, so it reports, never exits.
    const ba = b.budgetAudit(st.budgetLog, allOutcomes());
    const baIso = (ts) => ts.map((t) => new Date(t).toISOString().slice(5, 19)).join(', ');
    if (ba.unaccounted.length) console.error(`[OPERATOR][boot] budget-link: ${ba.unaccounted.length} of ${ba.entries} budget entries (24h) have no outcomes row: ${baIso(ba.unaccounted)}`);
    else if (ba.preLink.length) console.log(`[boot][diag] budget-link: ${ba.entries - ba.preLink.length} of ${ba.entries} budget entries (24h) accounted for by an outcomes row · ${ba.preLink.length} with none, from before the link (not judged): ${baIso(ba.preLink)}`);
    else console.log(`[boot][diag] budget-link: ${ba.entries} budget entr${ba.entries === 1 ? 'y' : 'ies'} (24h), all accounted for by an outcomes row`);
    const failed = cases.filter(([n, v, ok]) => !ok(v));
    if (failed.length) {
      console.error('[OPERATOR][BOOT] admit() self-test FAILED: ' + failed.map(([n]) => n).join(', ') + ' — refusing to start with a broken dispatch path.');
      process.exit(1);
    }
    console.log(`[boot] admit() self-test: ${cases.length}/${cases.length} paths OK`);
  });
}

async function main() {
  { const g = migratedGuard(ROOT); if (g) { console.error(`[boot] REFUSED: ${g}`); process.exit(4); } }
  load();
  loadOutcomes();
  await admitSelfTest();
  if (!assertTierRoutes()) process.exit(1); // a tier with no reader is a config bug
  console.log('[boot] tier-route assertion: OK (routes.js)');
  const cw = checkClassifiersWired();
  if (!cw.ok) {
    console.error('[OPERATOR][BOOT] classifier not wired: ' + cw.problems.join(' ; ')
      + ' — a path emitting what a classifier classifies must call it; refusing to start.');
    process.exit(1);
  }
  console.log('[boot] classifiers-wired assertion: OK');
  // A paginated reader whose truncation boundary can land inside a scored window
  // produces WRONG VERDICTS silently (fixture 54: a half-counted day flips CONFIRM
  // to DEMOTE). Discovered by marker, not by a list, so a reader added later is
  // covered the moment it exists.
  const pg = checkPaginationGuards();
  if (!pg.ok) {
    console.error('[OPERATOR][BOOT] pagination guard missing: ' + pg.problems.join(' ; ')
      + ' — refusing to start with a reader that can score a half-counted day.');
    process.exit(1);
  }
  console.log(`[boot] pagination-guard assertion: OK (${pg.readers.length} paginated readers, ${pg.readers.filter((r) => r.exempt).length} declared exempt)`);
  const vc = checkVenueCollectors({ tier1: LISTING_TIER1 });
  if (!vc.ok) {
    console.error('[OPERATOR][BOOT] tier-1 venue without a live collector: ' + vc.problems.join(' ; ')
      + ' — a venue the dispatcher treats as tier-1 must be polled; refusing to start.');
    process.exit(1);
  }
  console.log(`[boot] tier-1 venue collectors: OK (${vc.venues.join(', ')})`);
  if (PREFLIGHT) { console.log(`[preflight] v${VERSION}: five gates OK — not starting (no poll, no send, no write)`); process.exit(0); }
  // Leftover *.<pid>.tmp under data/ older than an hour are interrupted saves: deleted, and the operator told.
  { const sw = sweepStaleTmp(getState(), config.dataDir, Date.now());
    if (sw.deleted.length || sw.failed.length) {
      console.error(`[OPERATOR][boot] ${sw.deleted.length} leftover temp file(s) older than 1 h deleted under data/ (interrupted saves): ${sw.deleted.slice(0, 5).join(', ')}${sw.failed.length ? ` · could not delete ${sw.failed.length}: ${sw.failed.join(', ')}` : ''}`);
      save();
    } }
  purgeExcludedFromAdv();
  const whaleMode = (config.etherscanKey ? 'evm ' : '') + (config.heliusKey ? 'solana' : '') || 'OFF (no keys)';
  console.log(`Market Radar v${VERSION} starting · poll ${config.pollIntervalSec}s · minSev ${config.minSeverity} · telegram ${config.telegramToken ? 'ON' : 'OFF (console-only)'} · cex [${config.cexExchanges.join(', ')}] · whale ${whaleMode}`);
  startBot();
  startUniverseSweep();
  await pollAll();
  if (ONCE) { console.log('[once] done'); process.exit(0); }
  setInterval(pollAll, config.pollIntervalSec * 1000);
  // Upbit notices on their own cadence: the one source where seconds of lead time matter.
  startUpbitNoticeWatch();
  // Builder follows: hourly, on its own timer (20 spaced calls must not stall the 60 s loop).
  startBuilderFollows();
  // ETF flows: once per US trading day, on its own timer (~35 spaced calls must not stall the 60 s loop).
  startEtfFlows();
}

main();
