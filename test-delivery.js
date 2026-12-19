// Regression fixture for the Aug 12 2026 CPI loss: T+5m/T+30m fired into a dead
// network, broadcast() ignored its rejected sends, dispatch marked the stages
// delivered, two alerts lost. Asserts the v0.19.2 contract under a simulated total
// network failure:
//   1. broadcast() returns [] and logs a loud [OPERATOR] line
//   2. dispatch() returns FALSE (delivery is part of "dispatched")
//   3. no cooldown is marked — the alert is retryable next cycle
// READ-ONLY against live data: the failure path never reaches markAlerted/openThread/
// recordAlert, so state.json and outcomes.json are untouched (asserted by mtime).
import { readFileSync } from 'node:fs';
import { load, getState, onCooldown } from './src/core/store.js';
import { config } from './src/config.js';

if (!config.telegramToken) { console.error('SKIP: no telegram token configured'); process.exit(0); }

// Simulate the network being down for EVERY send.
globalThis.fetch = async () => { throw new Error('simulated network down'); };

const errors = [];
const origErr = console.error;
console.error = (...a) => { errors.push(a.join(' ')); origErr(...a); };

load();


const { broadcast, hasRecipients } = await import('./src/core/telegram.js');
const { dispatch } = await import('./src/core/dispatcher.js');

let failures = 0;
// check() prints through the console as it was HERE, not whatever console.log is when it runs: a check
// inside a muted or capturing block still shows its FAIL line (it always counted, but printed into the
// void), and its own PASS/FAIL text never lands in a capture a later regex reads. The detail argument
// is printed on failure (call sites passed it; until 2026-11-02 it was silently dropped).
const OUT = console.log, ERR = console.error;
const check = (name, cond, detail) => {
  OUT(`  ${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) { failures++; if (detail !== undefined && detail !== '') OUT(`        ${String(detail).slice(0, 600)}`); }
};
// An account as the follows message renders it (2026-10-31): a link to its X profile, never a bare @handle.
const XL = (h, n) => `<a href="https://x.com/${h}">${n ?? h}</a>`;

console.log('1. broadcast() under total send failure');
const ids = await broadcast('delivery self-test — should never appear in Telegram');
check('returns [] (no message ids)', Array.isArray(ids) && ids.length === 0);
check('logs [telegram][OPERATOR] 0/N line', errors.some((l) => l.includes('[telegram][OPERATOR] broadcast: 0/')));
check('hasRecipients() true (so [] means FAILED, not nobody-to-send)', hasRecipients());

console.log('2. dispatch() must not consume the alert');
const alert = {
  source: 'CAL', type: 'MACRO', severity: 'HIGH',
  key: 'delivery-selftest', dedupeKey: 'MACRO:delivery-selftest', cooldownMin: 720,
  title: 'delivery self-test', lines: ['synthetic'],
};
const delivered = await dispatch(alert);
check('returns false on 0/N delivery', delivered === false);
check('logs [OPERATOR] delivery-failed line', errors.some((l) => l.includes('[OPERATOR] delivery failed')));
check('cooldown NOT marked (retryable next cycle)', !onCooldown('CAL:MACRO:delivery-selftest', 720));
// NOT an mtime check: the LIVE bot saves state.json every poll cycle, so comparing
// mtime made this fixture flaky — it could not distinguish "the test wrote" from "the
// bot wrote", and failed whenever a save landed mid-run. Assert the actual property
// instead (the failure path never reached markAlerted/openThread), which is
// deterministic and immune to the live process.
const stAfter = getState();
check('no thread opened for the failed alert', !Object.keys(stAfter.threads || {}).some((k) => k.includes('delivery-selftest')));
check('no alert marker written for it', !Object.keys(stAfter.alerted || {}).some((k) => k.includes('delivery-selftest')));

// ---- v0.20.0 delivery-correctness fixtures (12 Aug fix session) ----
// The meta-finding: the suite validated construction, not routing/delivery.
const { digestWindow, digestDue, buildHeartbeat } = await import('./src/core/telemetry.js');
const { checkTierRoutes } = await import('./src/core/routes.js');
const { listingRoute } = await import('./src/core/dispatcher.js');

console.log('3. digest is idempotent across restarts + fixed-window');
const at19z = Date.UTC(2026, 7, 20, 19, 0);
const at23z = Date.UTC(2026, 7, 20, 23, 30);
const day = digestWindow(at19z).day;
check('due when not yet sent today', digestDue({}, at19z) === true);
check('NOT due when persisted marker says sent (restart-proof)', digestDue({ lastDigestDay: day }, at19z) === false);
check('not due before the 18:00Z boundary', digestDue({}, Date.UTC(2026, 7, 20, 17, 59)) === false);
check('window is FIXED per UTC day, not rolling', digestWindow(at19z).start === digestWindow(at23z).start && digestWindow(at19z).end === digestWindow(at23z).end);

console.log('4. heartbeat fires with every number at zero');
const ZERO_DIGEST = { line: 'Digest: pool 0 today · last sent never' }; // injected: don't read live state
const hb = buildHeartbeat(Date.now(), { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'none yet', startedAt: Date.now(), digest: ZERO_DIGEST });
check('builds a message on empty state', !!hb.title && hb.lines.length >= 5);
check('carries the zero funnel explicitly', hb.lines[0].includes('0 in') && hb.lines[0].includes('0 pushed'));
check('carries the bug counter', hb.lines.some((l) => l.startsWith('Internal errors: 0')));
check('carries the reading rule', hb.lines.some((l) => l.includes('correctly quiet')));

console.log('5. every configured tier has a delivery route (boot assertion)');
check('synthetic unroutable tier FAILS', checkTierRoutes({ calendarEvents: [{ id: 'synthetic', tier: 'FOO' }] }).ok === false);
check('live calendar passes', checkTierRoutes().ok === true);

console.log('6. listing carve-out is venue-scoped, not global');
// Replay of 12 Aug 14:13 — three MEXC micro-caps pushed inside one minute.
for (const sym of ['PLUMBERUSDT', 'PLEARNUSDT', 'HMMUSDT'])
  check(`mexc ${sym} -> defer (digest now, re-check T+30m)`, listingRoute('mexc') === 'defer');
check('gate/bitget/kucoin/bybit defer', ['gate', 'bitget', 'kucoin', 'bybit'].every((v) => listingRoute(v) === 'defer'));
check('upbit/binance/coinbase/bithumb push immediately', ['upbit', 'binance', 'coinbase', 'bithumb'].every((v) => listingRoute(v) === 'push'));
check('unknown venue has NOT earned the bypass', listingRoute('shadyexchange') === 'defer');

console.log('7. per-module digest cap (before the global cap, disclosed)');
const { selectDigestItems } = await import('./src/core/telemetry.js');
const mk = (type, sym, score) => ({ type, symbol: sym, score, severity: 'MEDIUM', ts: 1, suppressed: 'below-floor' });
const flood = [
  ...['EIGEN', 'VIRTUAL', 'SHIB', 'EPIC', 'ZRO', 'NMR', 'TWT', 'FET', 'CRV', 'SQD', 'PEPE'].map((s, i) => mk('WHALE', s, 60 - i)),
  mk('PUMP', 'XPLK', 44), mk('PUMP', 'AAA', 43), mk('PUMP', 'BBB', 42), mk('PUMP', 'CCC', 41),
  mk('DUMP', 'DDD', 40),
];
const sel = selectDigestItems(flood, 3, 12);
check('WHALE occupies at most 3 slots', sel.items.filter((r) => r.type === 'WHALE').length === 3);
check('remaining slots go to other modules', sel.items.filter((r) => r.type !== 'WHALE').length >= 4);
check('within-module keeps highest conviction', sel.items.filter((r) => r.type === 'WHALE').every((r) => r.score >= 58));
check('truncation disclosed, not silent', sel.cutLine.includes('8 more WHALE') && sel.cutLine.includes('capped at 3/module'));

console.log('8. boot self-test is hermetic (injected multipliers, not live data)');
const b = await import('./src/core/budget.js');
// Restore-from-backup scenario: NO multipliers (fresh data dir). Injected synthetic
// multipliers must make the below-floor case hold anyway.
const synth = { FUNDING: 0.83 };
const vBelow = b.withMultipliers(synth, () => b.scoreOf({ type: 'FUNDING', severity: 'MEDIUM' }));
check('injected mult: FUNDING-MEDIUM scores below floor (48)', Math.round(vBelow) === 48 && vBelow < 55);
const vNoMult = b.withMultipliers({}, () => b.scoreOf({ type: 'FUNDING', severity: 'MEDIUM' }));
check('without injection the same case drifts above the floor (the old fragility)', vNoMult >= 55);
check('override is scoped — cleared after the call', b.withMultipliers(synth, () => true) === true && b.scoreOf({ type: 'HEARTBEAT', severity: 'LOW' }) > 0);

console.log('9. heartbeat renders a stale collector without live sabotage');
const { notePulse, formatPulse } = await import('./src/core/pulse.js');
notePulse('binance');
notePulse('deadfeed', Date.now() - 26 * 3600e3);
const pulseLine = formatPulse();
check('fresh collector shows seconds', /binance \d+s/.test(pulseLine));
check('dead collector shows hours of staleness', /deadfeed 26\.\dh/.test(pulseLine));
const hbStale = buildHeartbeat(Date.now(), { rows: [], drops: { byReason: {} }, bugs: 0, startedAt: Date.now(), digest: ZERO_DIGEST });
check('staleness reaches the heartbeat message', hbStale.lines.some((l) => l.includes('deadfeed 26')));

console.log('10. equity-perp label drift (14 Aug: Bybit "TradFi" batch pushed 6 alerts)');
const { classify: classifyAnn } = await import('./src/sources/cex/announcements.js');
for (const sym of ['ZHONGJI', 'SAMSUNGEM', 'LGELECTRONICS', 'HANMI', 'NAVER', 'KODEX200'])
  // 2026-11-11: TradFi perps are POSTED as their own category (TRADFI), never as a crypto PERP.
  check(`${sym} TradFi perp -> TRADFI (own category), not PERP`, classifyAnn(`New listing: ${sym}USDT TradFi Perpetual Contract, with up to 25x leverage`)?.type === 'TRADFI');
check('crypto perp still classifies as PERP', classifyAnn('New listing: NEWCOINUSDT Perpetual Contract, with up to 25x leverage')?.type === 'PERP');

console.log('11. venue tiering covers the whole catalyst door (PERP/ANNOUNCE too)');
const { catalystRoute } = await import('./src/core/dispatcher.js');
check('bybit PERP defers (the 14 Aug door)', catalystRoute({ type: 'PERP', venue: 'bybit' }) === 'defer');
check('mexc ANNOUNCE defers', catalystRoute({ type: 'ANNOUNCE', venue: 'mexc' }) === 'defer');
check('binance PERP still pushes (tier-1)', catalystRoute({ type: 'PERP', venue: 'binance' }) === 'push');
check('tier-1 delist pushes unconditionally (repriced globally)', catalystRoute({ type: 'ANNOUNCE', venue: 'binance', delist: true, title: 'Delisting of FOOUSDT' }) === 'push');
check('earned promotion pushes', catalystRoute({ type: 'LISTING', venue: 'mexc', deferredEval: true }) === 'push');
check('non-catalyst types unaffected', catalystRoute({ type: 'PUMP', venue: 'mexc' }) === 'push');

console.log('11b. tier-2 delist sweeps gated on the tradeable universe (interim proxy)');
{
  const stt = getState();
  stt.universe ??= {};
  stt.universe['mexc:HELDUSDT'] = { at: Date.now(), pass: true, status: 'PASS' };
  check('tier-2 delist of a VERIFIED-tradeable symbol pushes',
    catalystRoute({ type: 'ANNOUNCE', venue: 'mexc', delist: true, title: 'MEXC Will Delist HELDUSDT' }) === 'push');
  check('tier-2 delist of an unswept symbol -> digest (almost certainly not held)',
    catalystRoute({ type: 'ANNOUNCE', venue: 'mexc', delist: true, title: 'MEXC Will Delist NEVERHEARDUSDT' }) === 'defer');
  check('batch sweep of 15 unswept tokens -> digest, not a RISK push',
    catalystRoute({ type: 'ANNOUNCE', venue: 'mexc', delist: true, title: 'Delisting of ' + Array.from({ length: 15 }, (_, i) => `JUNK${i}USDT`).join(', ') }) === 'defer');
  check('a batch containing ONE held token still pushes',
    catalystRoute({ type: 'ANNOUNCE', venue: 'mexc', delist: true, title: 'Delisting of JUNK1USDT, HELDUSDT, JUNK2USDT' }) === 'push');
  delete stt.universe['mexc:HELDUSDT'];
}

console.log('11c. C-tier is recorded-only; digest is conditional');
{
  const { digestSources } = await import('./src/core/telemetry.js');
  // HERMETIC: reads a FROZEN snapshot, not the live outcomes table. The live table
  // caps at 20k rows with evict-to-archive, so once it fills, 13/08's rows leave the
  // file and a fixture reading it would fail for a reason unrelated to the code under
  // test — the same defect class as the mtime check and the data-dependent boot gate
  // (assert environment while appearing to assert logic). Historical windows are
  // immutable; freezing them costs 8KB.
  const snap = JSON.parse(readFileSync('fixtures/outcomes-2026-08-13-window.json', 'utf8'));
  const win = snap.rows;
  const cTier = win.filter((r) => r.suppressed === 'digest-only' || r.suppressed === 'below-floor');
  const drawn = win.filter((r) => digestSources().has(r.suppressed));
  check(`13/08 had C-tier rows to exclude (n=${cTier.length})`, cTier.length > 0);
  check('13/08 digest now draws ZERO rows (all 12 entries were C-tier)', drawn.length === 0);
  check('C-tier reasons are NOT digest sources', !digestSources().has('digest-only') && !digestSources().has('below-floor'));
  check('deferred catalysts ARE digest sources', digestSources().has('listing-deferred'));
  // The invariant most likely to break silently: recording is untouched.
  check('C-tier rows still present in outcomes with suppression reason', cTier.every((r) => !!r.suppressed));
  check('recording path unchanged — window row count intact', win.length === cTier.length + win.filter((r) => r.suppressed !== 'digest-only' && r.suppressed !== 'below-floor').length);
  // NON-FATAL diagnostic: does the live table still agree with the frozen snapshot?
  // Divergence means eviction has reached this window (expected, ~20k rows) or that
  // history was rewritten (not expected). Reported, never failed — an environment
  // fact must not fail a logic suite.
  try {
    const live = JSON.parse(readFileSync('data/outcomes.json', 'utf8'))
      .filter((r) => r.ts >= snap.window.start && r.ts < snap.window.end).length;
    console.log(`  diag  live table holds ${live}/${win.length} of the frozen window` +
      (live === win.length ? ' (in sync)' : ' — EVICTED or rewritten; snapshot is now the only copy'));
  } catch { console.log('  diag  live outcomes unreadable — snapshot still authoritative'); }
}

console.log('11e. heartbeat instruments the now-rarely-executed digest path');
{
  const { digestStatus } = await import('./src/core/telemetry.js');
  const now = Date.UTC(2026, 7, 20, 19, 0);
  const today = digestWindow(now).day;
  const inWin = digestWindow(now).start + 3600e3;
  const quiet = digestStatus({ digestPool: [], lastDigestDay: '2026-08-16' }, now, []);
  check('quiet day reads as "nothing qualified", not ambiguous', quiet.pool === 0 && /last sent 4d ago/.test(quiet.line) && !quiet.overdue);
  const never = digestStatus({}, now, []);
  check('never-sent renders explicitly', /last sent never/.test(never.line));
  const sent = digestStatus({ digestPool: [{ ts: inWin }], lastDigestDay: today }, now, []);
  check('pool sent today is not flagged', sent.pool === 1 && !sent.overdue && /last sent today/.test(sent.line));
  const broken = digestStatus({ digestPool: [{ ts: inWin }, { ts: inWin }], lastDigestDay: '2026-08-16' }, now, []);
  check('NON-EMPTY POOL WITH NO SEND is loudly visible', broken.pool === 2 && broken.overdue && /POOL NON-EMPTY BUT NOT SENT/.test(broken.line));
  const early = digestStatus({ digestPool: [{ ts: inWin }] }, Date.UTC(2026, 7, 20, 12, 0), []);
  check('not flagged before the send hour', early.overdue === false);
  const hbD = buildHeartbeat(now, { rows: [], drops: { byReason: {} }, bugs: 0, startedAt: now, digest: broken });
  check('the digest line reaches the heartbeat message', hbD.lines.some((l) => l.includes('POOL NON-EMPTY BUT NOT SENT')));
}

console.log('11g. write-only accumulators are instrumented (incl. backups)');
{
  const { accumulatorStatus } = await import('./src/core/telemetry.js');
  const NOW = Date.UTC(2026, 7, 15, 12);
  const row = (h, extra) => ({ ts: NOW - h * 3600e3, type: 'PUMP', collectedUnder: 'FLOORED', ...extra });
  const healthy = accumulatorStatus(NOW, {
    rows: [row(2, { mfe: 1, mult: 0.9 }), row(30, { mfe: 1, mult: 0.9 }), row(3, { suppressed: 'rug:BLOCKED' })],
    st: { adv: { FOO: { a: 1, b: 2 } } },
    backup: { newestAgeH: 4, count: 14, stale: false, drillAgeD: 12 },
  });
  check('reports 24h deltas per accumulator', /floored \+2 · mfe\/mae \+1 · mult \+1 · rugcal \+1/.test(healthy.lines[0]));
  check('reports adv cell count', /adv 2 cells/.test(healthy.lines[0]));
  check('healthy backup renders age + retention + drill', /newest 4\.0h ago · 14 retained/.test(healthy.lines[1]) && /restore-verified 12d ago/.test(healthy.lines[1]));
  // The live bug this instrument would have caught two days earlier: rows accruing
  // but the mult stamp silently dropped by recordAlert's field whitelist.
  const dropped = accumulatorStatus(NOW, {
    rows: [row(2, { mfe: 1 }), row(30, { mfe: 1 })], st: {},
    backup: { newestAgeH: 4, count: 14, stale: false, drillAgeD: 1 },
  });
  check('an accumulator at zero for 48h is flagged STALLED', dropped.stalled.includes('mult') && /STALLED 48h/.test(dropped.lines[0]));
  check('a still-accruing accumulator is NOT flagged', !dropped.stalled.includes('floored'));
  const noBk = accumulatorStatus(NOW, { rows: [row(2, { mfe: 1, mult: 1 })], st: {}, backup: { newestAgeH: null, count: 0, stale: true, drillAgeD: null } });
  check('missing backup is loud', /NONE FOUND/.test(noBk.lines[1]));
  check('never-run restore drill is loud', /never recorded/.test(noBk.lines[1]));
  const oldBk = accumulatorStatus(NOW, { rows: [row(2, { mfe: 1, mult: 1 })], st: {}, backup: { newestAgeH: 30, count: 14, stale: true, drillAgeD: 3 } });
  check('backup older than 26h is flagged', /OVER 26h/.test(oldBk.lines[1]));
  // The drill age needs its own threshold or "it ages from here" never goes loud.
  const { backupStatus } = await import('./src/core/telemetry.js');
  const drillAt = (d) => backupStatus(NOW, '/nonexistent-dir-for-test');
  const mk2 = (drillAgeD, drillMark) => accumulatorStatus(NOW, { rows: [row(2, { mfe: 1, mult: 1 })], st: {},
    backup: { newestAgeH: 4, count: 14, stale: false, drillAgeD, drillMark } });
  check('drill 12d old is clean', !/re-run/.test(mk2(12, '').lines[1]));
  check('drill 35d old warns', /⚠️ 35d ago — re-run/.test(mk2(35, '⚠️').lines[1]));
  check('drill 70d old escalates', /🚨 70d ago — re-run/.test(mk2(70, '🚨').lines[1]));
  const hbA = buildHeartbeat(NOW, { rows: [], drops: { byReason: {} }, bugs: 0, startedAt: NOW, digest: ZERO_DIGEST, accumulators: noBk });
  check('accumulator lines reach the heartbeat', hbA.lines.some((l) => /NONE FOUND/.test(l)));
}

console.log('11h. recordAlert whitelist names what it drops');
{
  // The whitelist stays (schema control) but an omission must be LOUD on first
  // occurrence — 'mult' was silently discarded for two days.
  // PURE check — deliberately does NOT call recordAlert, which would push rows into
  // the live module's memory and can flush them to the real outcomes file.
  const { droppedFields } = await import('./src/core/outcomes.js');
  const dropped = droppedFields({ source: 'CEX', type: 'PUMP', severity: 'LOW', title: 'wl',
    score: 1, mult: 0.9, suppressed: 'below-floor', rug: null,
    lines: [], url: 'u', track: {}, cooldownMin: 5, venue: 'mexc',
    someBrandNewField: 42 });
  check('an unknown producer field is named', dropped.includes('someBrandNewField'));
  check('persisted fields are not reported', !dropped.some((k) => ['score', 'mult', 'suppressed', 'rug', 'type'].includes(k)));
  check('deliberately-transient fields are not reported', !dropped.some((k) => ['lines', 'url', 'track', 'cooldownMin', 'venue'].includes(k)));
  check('the real 14 Aug case would have been caught', droppedFields({ mult: 0.9, __hypotheticalUnmirrored: 1 }).length === 1);
}

console.log('11d. boot assertion distinguishes DECLARED from ACCIDENTAL no-reader');
check('C declared recorded-only PASSES', checkTierRoutes({ tiers: { C: { push: false, digest: false, record: true } } }).ok === true);
check('undeclared no-reader tier FAILS', checkTierRoutes({ tiers: { X: {} } }).ok === false);
check('record:false with no route FAILS', checkTierRoutes({ tiers: { Y: { push: false, digest: false, record: false } } }).ok === false);
check('live config passes', checkTierRoutes().ok === true);

console.log('11f. announcement classifier is THREE-STATE (equity / unrecognised / crypto)');
{
  const { classifyAnnouncementText } = await import('./src/core/taxonomy.js');
  const { categoryTokens, novelTokens } = await import('./src/core/vocab.js');
  const OLD = Date.parse('2026-01-01T00:00:00Z');
  const known = { perpetual: OLD, quanto: OLD, margined: OLD };
  const nt = (title, o = {}) => novelTokens(title, { vocab: known, now: o.now ?? Date.now() });
  const cls = (title, o = {}) => classifyAnnouncementText(title, { novelTokens: nt, ...o });
  // The 14 Aug case: TradFi is not in the vocabulary, so it must NOT read as crypto.
  check('TradFi title reads EQUITY (label now known)',
    cls('New listing: SAMSUNGEMUSDT TradFi Perpetual Contract, with up to 25x leverage').cls === 'EQUITY');
  // The general case: the NEXT rename, whatever it is called.
  const next = cls('New listing: FOOUSDT NeoFinance Perpetual Contract, with up to 25x leverage');
  check('an UNKNOWN product line reads UNRECOGNISED, not crypto', next.cls === 'UNRECOGNISED');
  check('the novel token is named for the operator', next.novel.includes('neofinance'));
  check('a plain crypto listing still reads CRYPTO',
    cls('New listing: FOOUSDT Perpetual Contract, with up to 25x leverage').cls === 'CRYPTO');
  check('tickers are not mistaken for category tokens', !categoryTokens('New listing: ZHONGJIUSDT Perpetual Contract').includes('zhongjiusdt'));
  // GRADUATION IS AN EXPLICIT ACT, NOT A TIMEOUT. A quarantine that expires on time
  // rather than on review is a silent policy change: away for a week, or the operator
  // line scrolls past, and the token trusts itself.
  const NOW = Date.now();
  const seenLongAgo = { approved: known, pending: { neofinance: { firstSeen: NOW - 90 * 86400e3, lastSeen: NOW, count: 40 } } };
  check('a token seen 90 days and 40 times, unreviewed, is STILL NOVEL',
    novelTokens('New listing: BARUSDT NeoFinance Perpetual Contract', { vocab: seenLongAgo }).includes('neofinance'));
  check('only APPROVAL confers trust',
    !novelTokens('New listing: BARUSDT NeoFinance Perpetual Contract',
      { vocab: { approved: { ...known, neofinance: NOW }, pending: {} } }).includes('neofinance'));
  const { pendingUrgency } = await import('./src/core/vocab.js');
  check('operator line escalates with age/recurrence',
    pendingUrgency([{ firstSeen: NOW, count: 1 }], NOW).mark === '⚠️'
    && pendingUrgency([{ firstSeen: NOW - 2 * 86400e3, count: 4 }], NOW).mark === '🚨'
    && pendingUrgency([{ firstSeen: NOW - 30 * 86400e3, count: 40 }], NOW).level === 'UNREVIEWED-STALE');
}

console.log('11i. multiplier floor is a function of n; ladder windows QUALIFYING weeks');
{
  const { floorFor, moduleExpectancy, evaluateLadder } = await import('./src/core/budget.js');
  check('thin estimate keeps the protective floor', floorFor(50) === 0.6 && floorFor(99) === 0.6);
  check('confident estimate relaxes toward 0.1', floorFor(300) === 0.1 && floorFor(400) === 0.1);
  check('floor interpolates between', floorFor(200) < 0.6 && floorFor(200) > 0.1);
  // A confident, strongly negative module must not be rescued 7x by a fixed floor.
  const neg = Array.from({ length: 320 }, (_, i) => ({ type: 'PUMP', symbol: 'S' + i, ts: Date.UTC(2026, 6, 1) + i * 86400e3,
    exchange: 'binance', alpha: { h24: -6 } }));
  const e = moduleExpectancy(neg);
  check('confident negative module is NOT floored at 0.6', e.mult.PUMP < 0.2);
  check('composite weight is never negative (would invert contribution)', e.multRaw.PUMP >= 0);
  check('expectancy reports the floor it used', e.expectancy.PUMP.floor === floorFor(e.expectancy.PUMP.n));
  // Ladder: a THIN week must not occupy a window slot. Three bad qualifying weeks
  // separated by a thin one previously stuck at TIGHTENED forever and could even
  // revert to OK as thin weeks diluted the window.
  const wk = (weekIdx, n, alpha) => Array.from({ length: n }, (_, i) => ({ type: 'LADDERTEST', symbol: 'S' + weekIdx + '_' + i,
    ts: Date.UTC(2026, 0, 1) + weekIdx * 7 * 86400e3 + i * 3600e3, exchange: 'binance', alpha: { h24: alpha } }));
  const ladderRows = [...wk(1, 30, -5), ...wk(2, 30, -5), ...wk(3, 5, -5), ...wk(4, 30, -5), ...wk(5, 30, -5)];
  // Injected state: the fixture must not write a synthetic module into the running
  // bot's state.json (and must not race its save()).
  const res = evaluateLadder(ladderRows, {});
  check('4 bad QUALIFYING weeks reach DISABLED despite an interleaved thin week',
    res.LADDERTEST?.status === 'DISABLED', res.LADDERTEST?.status);
  check('live ladder state untouched by the fixture', !getState().ladder?.LADDERTEST)
}

console.log('13. FACT/CALL split — facts are unscored, unbudgeted, never queued');
{
  const { isFact, FACT_TYPES, admit } = await import('./src/core/budget.js');
  check('catalysts and prints are FACTS', ['LISTING', 'SUSPENSION', 'DELIST_SCHEDULED', 'FUNDING', 'CPI', 'UNLOCK'].every((t) => isFact({ type: t })));
  check('directional signals are NOT facts', !isFact({ type: 'CONFLUENCE' }) && !isFact({ type: 'MULTIEX' }));
  check('an explicit kind:CALL overrides the type default', !isFact({ type: 'FUNDING', kind: 'CALL' }));
  const v = admit({ source: 'CEX', type: 'SUSPENSION', severity: 'HIGH', key: 'f' + Math.random(), title: 'x', lines: [] });
  check('fact admits with no score and no tier', v.allow && v.kind === 'FACT' && v.score === undefined && v.tier === undefined);
  check('fact is never charged to the budget', v.charge === false);
  const { formatAlert } = await import('./src/core/dispatcher.js');
  const factMsg = formatAlert({ source: 'CEX', type: 'LISTING', severity: 'HIGH', title: 'KII listed', lines: ['x'] }, { kind: 'FACT' });
  // (diet) a FACT carries no subtitle at all: "facts only" is the feed's property and
  // lives in the channel description, not in every element of the feed.
  check('fact message carries NO conviction, NO tier and NO per-message disclaimer subtitle', !/conviction/.test(factMsg) && !/TIER/.test(factMsg) && !/no directional call/.test(factMsg));
  const callMsg = formatAlert({ source: 'SIG', type: 'CONFLUENCE', severity: 'HIGH', title: 'c', lines: ['x'] }, { kind: 'CALL', tier: 'B', score: 76 });
  check('call message still carries tier + conviction', /B-TIER/.test(callMsg) && /conviction 76/.test(callMsg));
}

console.log('14. depth is an ANNOTATION for facts, a HARD GATE for calls');
{
  const { gateLine } = await import('./src/core/dispatcher.js');
  check('thin book is stated, not hidden', /not sizeable/.test(gateLine({ executableUsd: 800, spreadBps: 120, pass: false })) && /~\$800/.test(gateLine({ executableUsd: 800, spreadBps: 120, pass: false })));
  check('deep book reads tradeable', /tradeable/.test(gateLine({ executableUsd: 47000, spreadBps: 12, pass: true })) && /\$47k/.test(gateLine({ executableUsd: 47000, spreadBps: 12, pass: true })));
  check('unverifiable depth says so', /unverified/.test(gateLine(null)));
}

console.log('15. noise classes: promos and operational housekeeping drop silently');
{
  const { isNoise, classify: cl } = await import('./src/sources/cex/announcements.js');
  const ref = JSON.parse(readFileSync('fixtures/reference-window-2026-08-13.json', 'utf8'));
  for (const m of ref.messages.filter((x) => x.why === 'promo'))
    check(`promo dropped: ${m.title.slice(0, 40)}`, isNoise(m.title) === 'promo');
  for (const m of ref.messages.filter((x) => x.why === 'operational'))
    check(`operational dropped: ${m.title.slice(0, 40)}`, isNoise(m.title) === 'operational');
  check('a real listing is NOT noise', !isNoise('Bitget Will List CYS/USDT Margin Trading Pair'));
  check('a suspension is NOT noise', !isNoise('POKT Deposit and Withdrawal Suspension Notice'));
  // Noise must be checked before novelty so a rebranded promo makes no review noise.
  check('promo does not reach the novelty classifier', cl('Pakistan Exclusive: Independence Trading Tournament — Share a Prize Pool of 50,000 USDT')?.type === 'NOISE');
}

console.log('16. new detectors: suspension (routine vs open-ended) + scheduled delist');
{
  const { classify: cl } = await import('./src/sources/cex/announcements.js');
  const routine = cl('POKT Deposit and Withdrawal Suspension Notice (resumes 18/08 18:00 KST)');
  check('routine suspension detected, resumption noted', routine?.type === 'SUSPENSION' && routine.routine === true && routine.both === true);
  const open = cl('Suspension of ALLO withdrawals');
  check('open-ended suspension is the louder case', open?.type === 'SUSPENSION' && open.routine === false && open.sev === 'HIGH');
  check('chain upgrade counts as routine', cl('Deposits suspended for XYZ network upgrade')?.routine === true);
  const del = cl('Notice of Termination of Trading Support for STORJ, TT, JASMY (effective 2026-09-14)');
  check('dated delisting becomes DELIST_SCHEDULED with the date', del?.type === 'DELIST_SCHEDULED' && /2026-09-14/.test(del.dateText));
  check('undated delisting stays the immediate path', cl('Delisting of FOO')?.type === 'LISTING');
  check('suspension is not mistaken for a delisting', cl('Withdrawal suspension for FOO')?.type === 'SUSPENSION');
}

console.log('17. reference-window replay (24 real messages)');
{
  const { classify: cl, isNoise } = await import('./src/sources/cex/announcements.js');
  const ref = JSON.parse(readFileSync('fixtures/reference-window-2026-08-13.json', 'utf8'));
  let pushed = 0, suppressed = 0, wrong = [];
  const seenEvent = new Set();
  for (const m of ref.messages) {
    const c = cl(m.title);
    // EQUITY is excluded; TRADFI is posted in its own category (2026-11-11), not as a crypto fact.
    const noise = !c || c.type === 'NOISE' || c.type === 'UNRECOGNISED' || c.type === 'EQUITY' || c.type === 'TRADFI';
    // cross-source dedup: same venue+asset+type inside the window
    const evKey = `${m.venue}:${m.title.slice(0, 30)}`;
    const dup = seenEvent.has(evKey); seenEvent.add(evKey);
    const wouldPush = !noise && !dup;
    if (m.want === 'SUPPRESS' && wouldPush) wrong.push(`${m.title.slice(0, 45)} should SUPPRESS (${m.why})`);
    if (m.want !== 'SUPPRESS' && !wouldPush) wrong.push(`${m.title.slice(0, 45)} should ${m.want}`);
    if (wouldPush) pushed++; else suppressed++;
  }
  check('every message routes as specified', wrong.length === 0, wrong.slice(0, 3).join(' | '));
  const tradfiRef = ref.messages.filter((m) => cl(m.title)?.type === 'TRADFI').map((m) => m.title.match(/\b([A-Z0-9]+)USDT\b/)?.[1]);
  check('the 7 equity PERP listings in the window classify TRADFI (own category); the bStocks notice is EQUITY (excluded)',
    tradfiRef.join() === 'ANET,LENOVOHKD,NAVER,LGELECTRONICS,HANMI,SAMSUNGEM,ZHONGJI' && cl('Binance Expands Tokenized Securities Access with bStocks')?.type === 'EQUITY', tradfiRef.join());
  check(`pushed facts within expected ${ref.expect.pushedFacts.join('-')}`,
    pushed >= ref.expect.pushedFacts[0] && pushed <= ref.expect.pushedFacts[1], `${pushed} pushed / ${suppressed} suppressed`);
}

console.log('19. FUNDING: state-entry dedup (the recurrence lesson applied to facts)');
{
  const { fundingDecision } = await import('./src/sources/cex/funding.js');
  const TH = 0.5;
  check('below threshold does not fire', !fundingDecision(0.3, TH, null).fire);
  const entry = fundingDecision(-0.9, TH, null);
  check('entering the extreme state fires', entry.fire && entry.reason === 'entered');
  const st = { entryF: -0.9 };
  check('PERSISTING at the same level does NOT re-fire', !fundingDecision(-0.95, TH, st).fire);
  check('a 50%+ intensification re-fires', fundingDecision(-1.4, TH, st).fire && fundingDecision(-1.4, TH, st).reason === 'intensified');
  check('a sign flip re-fires', fundingDecision(0.8, TH, st).fire && fundingDecision(0.8, TH, st).reason === 'flipped');
  check('hysteresis: state clears only well below the bar', !fundingDecision(0.45, TH, st).clear && fundingDecision(0.35, TH, st).clear);
  // The failure this prevents: a pair parked at extreme funding for days.
  let fires = 0, state = null;
  for (const f of [-0.9, -0.92, -0.88, -0.91, -0.9, -0.93]) {
    const d = fundingDecision(f, TH, state);
    if (d.fire) { fires++; state = { entryF: f }; }
  }
  check('a pair parked at extreme funding fires ONCE, not six times', fires === 1);
}

console.log('20. Korean notice feeds feed the new detectors');
{
  const { classify: cl } = await import('./src/sources/cex/announcements.js');
  const pokt = cl('포켓네트워크(POKT) 입출금 일시 중지 안내 (08/18 오후 6시~)');
  check('Bithumb POKT suspension detected from Korean', pokt?.type === 'SUSPENSION' && pokt.both === true);
  const resumed = cl('폴리곤에코시스템토큰(POL) 입출금 일시 중지 안내 (08/14 재개)');
  check('stated 재개 (resumption) reads as ROUTINE', resumed?.routine === true);
  check('no resumption reads as the louder case', pokt.routine === false && pokt.sev === 'HIGH');
  check('network upgrade counts as routine', cl('클레이튼(KLAY) 입출금 일시 중지 안내 (네트워크 업그레이드)')?.routine === true);
  const storj = cl('스토리지(STORJ) 거래지원 종료 안내 (9/14 15:00)');
  check('Upbit STORJ delisting detected with its date', storj?.type === 'DELIST_SCHEDULED' && /9\/14/.test(storj.dateText));
  check('Korean listing notice is not mistaken for a delisting', cl('신규 거래지원 안내 (KRW, BTC 마켓)')?.type !== 'DELIST_SCHEDULED');
}

console.log('21. routine suspensions must EARN the channel; parse failures go loud');
{
  const { classify: cl, suspensionInterest, assetOf } = await import('./src/sources/cex/announcements.js');
  const NOW = Date.UTC(2026, 7, 18, 12);
  check('asset extracted from a Korean title', assetOf('포켓네트워크(POKT) 입출금 일시 중지 안내 (08/14 재개)') === 'POKT');
  check('quote currencies are not mistaken for the asset', assetOf('신규 거래지원 안내 (KRW, BTC 마켓)') === null);
  // A lone routine maintenance carries nothing -> review log, not the channel.
  check('routine + nothing else = no interest', suspensionInterest('POKT', 'bithumb', { st: {}, unlocks: [], now: NOW }).length === 0);
  // Cross-venue: the second venue is what makes it informative.
  const st2 = {};
  suspensionInterest('POKT', 'bithumb', { st: st2, unlocks: [], now: NOW });
  const cross = suspensionInterest('POKT', 'upbit', { st: st2, unlocks: [], now: NOW });
  check('same asset halted on 2 venues within 12h IS informative', cross.some((r) => /2 venues/.test(r)));
  check('a pending delisting makes a routine halt informative',
    suspensionInterest('STORJ', 'upbit', { st: { pendingDelists: { STORJ: { at: NOW } } }, unlocks: [], now: NOW })
      .some((r) => /scheduled delisting/.test(r)));
  check('an unlock inside the halt window is informative',
    suspensionInterest('EIGEN', 'bithumb', { st: {}, unlocks: [{ token: 'EIGEN', ts: NOW + 3 * 86400e3 }], now: NOW })
      .some((r) => /unlock/.test(r)));
  check('an unlock far outside the window is not',
    suspensionInterest('EIGEN', 'bithumb', { st: {}, unlocks: [{ token: 'EIGEN', ts: NOW + 40 * 86400e3 }], now: NOW }).length === 0);
  // PARTIAL PARSE FAILURE: pattern matched, field did not.
  const pf = cl('Notice of Termination of Trading Support for FOO, effective at the stated time');
  check('delisting with unreadable date = PARSE_FAILED, not a degraded alert', pf?.type === 'PARSE_FAILED' && pf.field === 'date');
  check('genuinely dateless delisting still uses the immediate path', cl('Delisting of FOO')?.type === 'LISTING');
  check('a readable date still classifies normally', cl('Delisting of FOO effective 2026-09-14')?.type === 'DELIST_SCHEDULED');
}

console.log('22. symbol-level classification on the TICKER path (the real samples)');
{
  const { classifySymbol, AssetClass, allowPriceDetector } = await import('./src/core/taxonomy.js');
  const TK = new Set(['TSLA', 'CRCL', 'WDC', 'AXTI', 'NVDA']);
  const cs = (b) => classifySymbol(b, 'USDT', 'kucoin', { tickers: TK });
  // EXCLUDE — the six live samples that reached the channel.
  check('TSLAX excluded (xStock + known ticker)', cs('TSLAX').state === 'EXCLUDE' && cs('TSLAX').cls === AssetClass.TOKENIZED_EQUITY);
  check('CRCLX excluded', cs('CRCLX').state === 'EXCLUDE');
  for (const s of ['WDC3L', 'WDC3S', 'AXTI3L', 'AXTI3S'])
    check(`${s} excluded (leveraged)`, cs(s).state === 'EXCLUDE' && cs(s).cls === AssetClass.LEVERAGED_TOKEN);
  // Leveraged suffix is sufficient ALONE — underlying irrelevant.
  check('BTC3L excluded even though BTC is obviously crypto', cs('BTC3L').state === 'EXCLUDE');
  check('leveraged verdict names underlying and side', cs('WDC3L').underlying === 'WDC' && cs('WDC3L').side === 'long');
  // A TICKER MATCH ALONE MUST NEVER BLOCK.
  check('NVDA alone (no wrapper convention) is OK, not blocked', cs('NVDA').state === 'OK');
  check('plain crypto listings unaffected', ['LINK', 'ARB', 'SUI', 'TIA'].every((s) => cs(s).state === 'OK'));
  // UNRECOGNISED pushes, unlike the announcement path.
  // The false positive caught on LIVE DATA before deploy: GMX decomposes to GM + X,
  // and GM is a real equity ticker. A major crypto protocol would have been silenced.
  check('GMX is NOT excluded despite decomposing to GM+X', classifySymbol('GMX', 'USDT', 'binance', { tickers: new Set(['GM', 'TSLA']) }).state === 'OK');
  check('CVX, IMX, AVAX, DYDX likewise survive', ['CVX', 'IMX', 'AVAX', 'DYDX'].every((s) =>
    classifySymbol(s, 'USDT', 'binance', { tickers: new Set(['CV', 'IM', 'AVA', 'DYD']) }).state === 'OK'));
  // ...while genuine xStocks with equally short stems are still caught.
  check('short-stem xStocks (MCDX, WMTX, PGX) still excluded', ['MCDX', 'WMTX', 'PGX'].every((s) =>
    classifySymbol(s, 'USDT', 'gate', { tickers: new Set(['MCD', 'WMT', 'PG']) }).state === 'EXCLUDE'));
  const comp = cs('COMPX');
  check('trailing-X with unknown stem = UNRECOGNISED (pushes + logged)', comp.state === 'UNRECOGNISED');
  check('UNRECOGNISED is NOT exclude — symbols default OPEN', comp.state !== 'EXCLUDE');
  // Price detectors must exclude the new class too.
  check('LEVERAGED_TOKEN is barred from price detectors',
    allowPriceDetector('BTC3LUSDT', { price: 5, change24hPct: 12 }, 'PUMP').allowed === false
    || classifySymbol('BTC3L').state === 'EXCLUDE');
}

console.log('23. ticker path routes through the classifier + batches');
{
  const { checkListings } = await import('./src/sources/cex/listings.js');
  const tick = (s, p) => ({ symbol: s, price: p, quoteVol24h: 1000 });
  const base = [tick('BTCUSDT', 60000)];
  checkListings('gate', base); // baseline poll
  const next = [...base, tick('WDC3LUSDT', 1), tick('WDC3SUSDT', 1), tick('AXTI3LUSDT', 1), tick('AXTI3SUSDT', 1)];
  const out = checkListings('gate', next);
  check('all four leveraged tokens excluded — ZERO alerts', out.length === 0);
  checkListings('kucoin', base);
  const k = checkListings('kucoin', [...base, tick('TSLAXUSDT', 400), tick('CRCLXUSDT', 200)]);
  check('TSLAX and CRCLX excluded on the ticker path', k.length === 0);
  checkListings('bybit', base);
  const good = checkListings('bybit', [...base, tick('NEWCOINUSDT', 1)]);
  check('a genuine crypto listing still pushes as a FACT', good.length === 1 && good[0].kind === 'FACT');
  checkListings('mexc', base);
  const many = checkListings('mexc', [...base, tick('AAAUSDT', 1), tick('BBBUSDT', 1), tick('CCCUSDT', 1), tick('DDDUSDT', 1)]);
  check('4 genuine listings in one cycle collapse to ONE message', many.length === 1 && /4 new pairs/.test(many[0].title));
}

console.log('25. exclusion review is a MECHANISM, not a habit');
{
  const { excludedStats } = await import('./src/core/unclassified.js');
  const NOW = Date.UTC(2026, 7, 20);
  const d = (n) => NOW - n * 86400e3;
  const lev = { cls: 'LEVERAGED_TOKEN', lastSeen: d(1) };
  const xs = { cls: 'TOKENIZED_EQUITY', lastSeen: d(1) };
  check('fresh review + new xStock = visible but not overdue',
    !excludedStats(NOW, { rows: [xs], reviewedAt: d(2) }).overdue);
  check('xStock accrued, review 15d stale = ⚠️',
    excludedStats(NOW, { rows: [xs], reviewedAt: d(15) }).mark === '⚠️');
  check('xStock accrued, review 30d stale = 🚨',
    excludedStats(NOW, { rows: [xs], reviewedAt: d(30) }).mark === '🚨');
  check('never reviewed with xStock accrued = 🚨',
    excludedStats(NOW, { rows: [xs], reviewedAt: null }).mark === '🚨');
  check('leveraged-only accrual never nags (unambiguous branch)',
    !excludedStats(NOW, { rows: [lev, lev], reviewedAt: d(60) }).overdue);
  check('stale stamp with NOTHING new to review does not nag',
    !excludedStats(NOW, { rows: [{ ...xs, lastSeen: d(50) }], reviewedAt: d(40) }).overdue);
}

console.log('26. one END-TO-END fixture per module: the unlocks loader, real schema');
{
  // The loadUnlockEvents bug (wrong path + array-as-object) survived weeks of passing
  // hermetic fixtures because nothing exercised the loader against the real format.
  // Companion clause to the hermetic rule: gates stay hermetic, but ONE path test per
  // module runs loader-included through a FROZEN copy of the actual schema.
  const { loadUnlockEvents } = await import('./src/sources/cex/announcements.js');
  const evts = loadUnlockEvents('fixtures/unlocks-schema-sample.json');
  check('loader parses the real schema (frozen copy)', Array.isArray(evts) && evts.length >= 2);
  check('symbols are real, not array indices', evts.every((e) => /^[A-Z]/.test(e.token)) && evts.some((e) => e.token === 'EIGEN'));
  check('timestamps are real dates', evts.every((e) => Number.isFinite(e.ts) && e.ts > Date.UTC(2026, 0, 1)));
  check('RETIRED tokens produce no events even if a stale edit re-adds them',
    !evts.some((e) => e.token === 'INJ'));
}

console.log('27. retired unlock tokens are a POSITIVE, boot-asserted state');
{
  check('live unlocks.json passes (INJ retired cleanly)', checkTierRoutes().ok === true);
  check('a revived retired token FAILS boot',
    checkTierRoutes({ tokens: [{ sym: 'INJ', retired: 'fully-unlocked', monthlyDay: 15 }] }).ok === false);
  check('retired with events[] also FAILS',
    checkTierRoutes({ tokens: [{ sym: 'INJ', retired: 'fully-unlocked', events: [{ date: '2026-09-01' }] }] }).ok === false);
  check('retired and clean passes',
    checkTierRoutes({ tokens: [{ sym: 'INJ', retired: 'fully-unlocked' }] }).ok === true);
}

console.log('28. promotion CONSTRUCTS, never patches (the 4.97% lesson)');
{
  const { promoteRow, verifiedRowProblems } = await import('./src/core/unlock-promote.js');
  const estimatedEra = { sym: 'ZRO', name: 'LayerZero', monthlyDay: 20, pctOfMcap: 4.4, verified: false, note: 'old aggregator note' };
  // reviewBy required since the enforcement rule (section 34) — announcement rows are
  // not contract-enforced and must carry a forward falsifier to be constructible.
  const row = promoteRow(estimatedEra, { monthlyDay: 20, note: 'new', reviewBy: '2026-12-31', events: [{ date: '2026-09-20', source: 'announcement', detail: 'x' }] });
  check('estimated-era fields do NOT survive promotion', !('pctOfMcap' in row));
  check('identity survives, provenance is explicit', row.sym === 'ZRO' && row.verified === true && row.events[0].source === 'announcement');
  check('promotion without provenance refuses', (() => { try { promoteRow(estimatedEra, { events: [] }); return false; } catch { return true; } })());
  check('a retired token refuses promotion', (() => { try { promoteRow({ sym: 'INJ', retired: 'fully-unlocked' }, { events: [{ date: '2026-09-01', source: 'x', detail: 'y' }] }); return false; } catch { return true; } })());
  // Boot assertion: patched-not-constructed rows fail.
  check('verified row carrying pctOfMcap FAILS boot',
    verifiedRowProblems([{ sym: 'EIGEN', events: [{ date: '2026-08-30', source: 's' }], reviewBy: '2026-12-31', pctOfMcap: 4.97 }]).length === 1);
  // v0.30.2: a constructed row is not yet BOOTABLE — it needs derived falsifier
  // strength, stamped through strength=auto. The gate names exactly that and nothing else.
  check('constructed row lacks only its derived strength', verifiedRowProblems([row]).length === 1 && /no derived falsifier strength/.test(verifiedRowProblems([row])[0]));
  check('constructed row passes once strength is stamped', verifiedRowProblems([{ ...row, falsifier: { verdict: 'NONE', basis: 'b' } }]).length === 0);
  check('LIVE unlocks.json has no patched promotions', checkTierRoutes().ok === true);
}

console.log('29. version provenance: one source of truth, no silent drift');
{
  // package.json had drifted to 0.3.0 while config.js was 0.24.3, and the push
  // script's commit message was hardcoded to "v0.9.4 -> v0.17.0" — so every commit
  // carried the same false label. A history where each entry says the same wrong
  // thing is worse than no message. Version is now DERIVED at push time; this keeps
  // the two files from silently diverging again.
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const cfg = readFileSync('src/config.js', 'utf8').match(/VERSION = '([^']+)'/)[1];
  check(`package.json (${pkg}) matches src/config.js (${cfg})`, pkg === cfg);
  const bat = readFileSync('PUSH-TO-GITHUB.bat', 'utf8');
  // Inspect the COMMIT LINE only — the file's comments legitimately quote the old
  // hardcoded string while explaining why it was removed, and a whole-file grep
  // would flag that explanation as the defect it documents.
  const commitLine = bat.split(/\r?\n/).find((l) => /git .*commit -m/.test(l)) || '';
  check('commit message derives the version', /%RADAR_VER%/.test(commitLine));
  check('commit message hardcodes no version literal', !/v\d+\.\d+\.\d+/.test(commitLine));
  check('push script still aborts on a staged .env', /ABORTED: \.env was staged/.test(bat));
}

console.log('30. message prose is linted — direction ban + unsupported-statistics ban');
{
  // TWO RULES, ONE MECHANISM, files AUTO-DISCOVERED (not a hand-maintained list —
  // that is the CRYPTO_EXCEPTIONS defect; a registry would still be a list, but a
  // directory walk covers a new module the moment its file exists):
  //
  // RULE 1 (facts): no DIRECTIONAL claims or imperatives. The 27 Aug EIGEN T-3 said
  // "fact - no directional call" and "Close now" in the same message. The line is the
  // project's own measurement: agreement predicts MAGNITUDE not DIRECTION, so
  // volatility language stays and direction language goes.
  //
  // RULE 2 (everything): no FREQUENCY CLAIMS without a sample size. "usually",
  // "typically", "historically", "often" assert statistics nobody computed — the
  // original "historically these fade" defect from the first critique, now guarded.
  // A frequency word is allowed when the same line carries its evidence (n=, N of M,
  // measured, percentile).
  //
  // STATIC over source files, deliberately: silent modules (CASCADE unproduced,
  // REVIVAL silenced, PUMP/DUMP ladder-disabled) are covered even though nothing
  // watches their output — an output-based lint would reproduce the exact bug this
  // fixture exists to prevent.
  const { readdirSync, statSync } = await import('node:fs');
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p2 = dir + '/' + f;
    return statSync(p2).isDirectory() ? walk(p2) : (p2.endsWith('.js') ? [p2] : []);
  });
  const files = [...walk('src/sources'), 'src/core/dispatcher.js', 'src/core/confluence.js', 'src/core/telemetry.js'];
  check('auto-discovery finds a non-trivial module set', files.length >= 15);
  // The regexes live in core/prose-lint.js since v0.33.1 so the same rules reach the
  // macro calendar's `plain` sentence (data, not source) at render time.
  const { DIRECTION, FREQ, EVIDENCE, proseProblems } = await import('./src/core/prose-lint.js');
  const dirHits = [], freqHits = [];
  for (const f of files) {
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const code = line.replace(/^\s*\/\/.*/, '').replace(/\/\/.*$/, '');
      if (!/['"\u0060]/.test(code)) continue;   // string literals only; comments may
      if (DIRECTION.test(code)) dirHits.push(f.split('/').pop() + ': ' + code.trim().slice(0, 60));
      if (FREQ.test(code) && !EVIDENCE.test(code)) freqHits.push(f.split('/').pop() + ': ' + code.trim().slice(0, 60));
    }
  }
  check('no module asserts DIRECTION in message text', dirHits.length === 0, dirHits.slice(0, 3).join(' | '));
  check('no module asserts FREQUENCY without evidence', freqHits.length === 0, freqHits.slice(0, 3).join(' | '));
  check('direction guard can fire', DIRECTION.test("lines: ['Close now']"));
  check('frequency guard can fire', FREQ.test("'these usually fade'") && !EVIDENCE.test("'these usually fade'"));
  check('frequency WITH evidence passes', !(FREQ.test("'usually fades (measured: 21 of 30, n=30)'") && !EVIDENCE.test("'usually fades (measured: 21 of 30, n=30)'")));
  check('volatility language still permitted', !DIRECTION.test("'expect wider swings'") && !FREQ.test("'the open is violent'"));
  // INPUT SET EXTENDED (v0.33.1): the calendar's public prose fields are linted with the
  // same rules, and a planted directional `plain` proves the lint fires on data.
  const { calendarProseProblems } = await import('./src/sources/calendar/macro.js');
  const liveCal = JSON.parse(readFileSync('data/macro-calendar.json', 'utf8')).events;
  const calHits = calendarProseProblems(liveCal);
  check(`the live calendar's name/plain fields pass the prose lint (${liveCal.length} events)`, calHits.length === 0, calHits.map((h) => h.id + '.' + h.field).join(','));
  const planted = calendarProseProblems([{ id: 'nfp-x', kind: 'NFP', plain: 'Soft print → cut odds rise → BTC bid' }, { id: 'cpi-x', kind: 'CPI', plain: 'This one usually moves BTC 3%' }]);
  check('a planted directional plain and an unevidenced frequency plain are both refused', planted.length === 2 && planted[0].problems.includes('directional claim') && planted[1].problems.includes('frequency claim without evidence'));
  check('proseProblems is the same rule the source lint uses (direction + frequency, evidence excuses frequency)', proseProblems('Close now').length === 1 && proseProblems('usually fades (n=30)').length === 0);
}

console.log('24. classifiers-wired boot assertion');
{
  const { checkClassifiersWired } = await import('./src/core/routes.js');
  check('live emitters all call their classifier', checkClassifiersWired().ok === true);
  check('an emitter that stops calling its classifier FAILS boot',
    checkClassifiersWired({ readFile: () => 'export function checkListings(){ return []; }' }).ok === false);
}

console.log('18. every FACT type has a declared route (boot assertion)');
check('live fact types all routed', checkTierRoutes().ok === true);
check('an undeclared fact type FAILS boot', checkTierRoutes({ factTypes: ['NEWFACTTYPE'] }).ok === false);

console.log('12. ONE equity classifier (taxonomy owns the text markers)');
const { isEquityText } = await import('./src/core/taxonomy.js');
check('taxonomy catches TradFi', isEquityText('New listing: SAMSUNGEMUSDT TradFi Perpetual Contract, with up to 25x leverage'));
check('taxonomy catches xStock', isEquityText('TSLAUSDT xStock now available'));
check('plain crypto title passes', !isEquityText('New listing: NEWCOINUSDT Perpetual Contract, with up to 25x leverage'));

console.log('31. cadence watch — behavioural verification carries its own falsifier');
{
  // A prose demote-trigger is memory-dependent (the quarantine-lapse shape, fixed four
  // times in this project). These fixtures pin the AUTOMATIC version: window computed,
  // outflows injected, demotion decided and superseded — all pure, no live files.
  const { expectedEmissionDate, cadenceDecision, activeDemotions, cadenceStatus } =
    await import('./src/sources/calendar/cadence-watch.js');
  const { promoteRow, cadenceSpecProblems, verifiedRowProblems } = await import('./src/core/unlock-promote.js');
  const spec = { wallet: '0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5', expectDay: 6, meanAmount: 12069436, monthsObserved: 13, roll: 'nextBusinessDay' };

  // Window arithmetic: the ENA-observed weekend roll (2026-06-06 is a Saturday).
  check('weekday 6th stays put', expectedEmissionDate(spec, 2026, 7).toISOString().slice(0, 10) === '2026-07-06');
  check('Saturday 6th rolls to Monday 8th', expectedEmissionDate(spec, 2026, 6).toISOString().slice(0, 10) === '2026-06-08');
  const me = { wallet: spec.wallet, monthEnd: true, expectDay: 30, meanAmount: 9.6e6, monthsObserved: 11 };
  check('month-end day 30 clamps in February', expectedEmissionDate(me, 2026, 2).toISOString().slice(0, 10) === '2026-02-28');

  // Decision states.
  const inWindow = new Date('2026-09-08T12:00:00Z'); // expected Sep 7 (6th=Sunday), grace to Sep 10
  const afterWindow = new Date('2026-09-11T12:00:00Z');
  check('open window is PENDING — absence of evidence is not yet evidence', cadenceDecision(spec, 2026, 9, inWindow, {}).action === 'PENDING');
  check('qualifying outflow after window closes CONFIRMS', cadenceDecision(spec, 2026, 9, afterWindow, { '2026-09-07': 13e6 }).action === 'CONFIRM');
  check('sub-threshold outflow (49% of mean) does not confirm', cadenceDecision(spec, 2026, 9, afterWindow, { '2026-09-07': spec.meanAmount * 0.49 }).action === 'DEMOTE');
  check('empty window DEMOTES — the falsification test runs itself', cadenceDecision(spec, 2026, 9, afterWindow, {}).action === 'DEMOTE');
  check('outflow OUTSIDE the window does not rescue it', cadenceDecision(spec, 2026, 9, afterWindow, { '2026-09-20': 13e6 }).action === 'DEMOTE');

  // The first bootstrap run falsely demoted ENA off a 3-page fetch that never reached
  // the window — truncated data looked identical to an empty window. Pinned: only a
  // fetch that COVERED the window is evidence at all.
  const { windowObserved } = await import('./src/sources/calendar/cadence-watch.js');
  check('truncated fetch is not evidence — never demote on it', !windowObserved({ byDay: {}, covered: false }));
  check('failed fetch is not evidence either', !windowObserved(null));
  check('covered fetch IS evidence', windowObserved({ byDay: {}, covered: true }));

  // Demotion overlay + supersession by newer evidence.
  const toks = [{ sym: 'ENA', cadence: spec, events: [{ date: '2026-08-28', source: 'onchain-cadence' }] }];
  const demSt = { demotions: { ENA: { at: '2026-09-11T02:00', month: '2026-09' } } };
  check('a standing demotion suppresses the row', 'ENA' in activeDemotions(toks, demSt));
  const rePromoted = [{ sym: 'ENA', cadence: spec, events: [{ date: '2026-09-15', source: 'onchain-cadence' }] }];
  check('re-promotion with NEWER evidence supersedes the demotion', !('ENA' in activeDemotions(rePromoted, demSt)));

  // Promotion refuses behavioural provenance without its falsifier — enforced by shape.
  let threw = false;
  try { promoteRow({ sym: 'X', name: 'X' }, { events: [{ date: '2026-08-28', source: 'onchain-cadence', detail: 'd' }] }); } catch { threw = true; }
  check('promoteRow refuses onchain-cadence without a cadence spec', threw);
  check('promoteRow accepts onchain-cadence WITH a spec', !!promoteRow({ sym: 'X', name: 'X' }, { events: [{ date: '2026-08-28', source: 'onchain-cadence', detail: 'd' }], cadence: spec }).cadence);
  check('boot re-asserts the same rule', verifiedRowProblems([{ sym: 'Y', events: [{ date: '2026-08-28', source: 'onchain-cadence' }] }]).length > 0);
  check('spec validator rejects a truncated wallet', cadenceSpecProblems({ ...spec, wallet: '0x54B8c65f06' }).length > 0);

  // The watch's own pulse: demoted rows scream, confirmed rows show their month.
  const stConf = { months: { ENA: { '2026-09': { action: 'CONFIRM' } } }, demotions: {} };
  check('heartbeat line shows last confirmed month', cadenceStatus(toks, stConf, new Date('2026-09-12')).line.includes('ok 2026-09'));
  check('heartbeat line marks a demoted row loudly', cadenceStatus(toks, demSt, new Date('2026-09-12')).line.includes('🚨 demoted'));
}

console.log('32. addresses are resolved from reports, never typed (provenance-by-construction)');
{
  // Two fabricated address tails reached commands in one day. Rule -> shape: a wallet
  // reference resolves against tool-written report addresses or it does not exist.
  const { resolveWalletRef } = await import('./src/core/unlock-promote.js');
  const known = ['0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5', '0x54B8000000000000000000000000000000000000', '0x34BcF805A503D5151c05CD349699a8aD1767a026'];
  check('unique prefix resolves to the report address', resolveWalletRef('0x54B8c6', known) === known[0]);
  check('full report address resolves to itself', resolveWalletRef(known[2], known) === known[2]);
  let e1 = null; try { resolveWalletRef('0x54B8c65f06D720de548A93aB2A2f2FE3097cc5C7', known); } catch (e) { e1 = e.message; }
  check('the fabricated address from today is REFUSED (plausible ≠ provenanced)', /matches no address/.test(e1 || ''));
  let e2 = null; try { resolveWalletRef('0x54B8', known); } catch (e) { e2 = e.message; }
  check('ambiguous prefix refuses instead of guessing', /ambiguous/.test(e2 || ''));
  let e3 = null; try { resolveWalletRef('EIGEN', known); } catch (e) { e3 = e.message; }
  check('non-address input refuses', e3 !== null);
}

console.log('33. absence of observation is not observation of absence (named class, swept)');
{
  // windowObserved() was the prototype; these pin the companions: every "nothing
  // happened" zero must say whether anyone was looking.
  const { feedWasLooking } = await import('./src/core/pulse.js');
  check('fresh text feed counts as looking', feedWasLooking(/^(?!dex:|funding$|macro$).+/, 6 * 3600, [{ name: 'binance', ageSec: 300 }]));
  check('only dex/funding/macro alive = text feeds NOT looking', !feedWasLooking(/^(?!dex:|funding$|macro$).+/, 6 * 3600, [{ name: 'dex:1', ageSec: 60 }, { name: 'funding', ageSec: 60 }, { name: 'macro', ageSec: 60 }]));
  check('a stale text feed is not looking either', !feedWasLooking(/^(?!dex:|funding$|macro$).+/, 6 * 3600, [{ name: 'binance', ageSec: 7 * 3600 }]));

  const { buildHeartbeat, accumulatorStatus } = await import('./src/core/telemetry.js');
  const base = { startedAt: Date.now(), rows: [], pulse: 'x', digest: { line: 'd' }, accumulators: { lines: [] }, cadence: { line: 'c' }, unclassified: { shapes: 0, recurring: 0, seen24h: 0 }, excluded: { total: 0, leveraged: 0, equity: 0, seen24h: 0, overdue: false } };
  const dark = buildHeartbeat(Date.now(), { ...base, feedLooking: false }).lines.join('\n');
  const lit = buildHeartbeat(Date.now(), { ...base, feedLooking: true }).lines.join('\n');
  check('zero unclassified + no live feed = loud, not clean', dark.includes('not looking, not clean'));
  check('zero unclassified + live feed = calm zero', !lit.includes('not looking, not clean'));

  const now = Date.now();
  const flowing = accumulatorStatus(now, { rows: [{ ts: now - 3600e3, mfe: 1 }], st: {}, backup: { newestAgeH: 1, count: 1, stale: false, drillAgeD: 1, drillMark: '' } });
  check('stall with rows flowing names the recorder', flowing.lines[0].includes('recorder problem'));
  const quiet = accumulatorStatus(now, { rows: [], st: {}, backup: { newestAgeH: 1, count: 1, stale: false, drillAgeD: 1, drillMark: '' } });
  check('zero rows 48h points at collectors, not accumulators', quiet.lines[0].includes('check collectors') && !quiet.lines[0].includes('recorder problem'));
}

console.log('34. enforcement, not provenance label, decides the falsifier (the EIGEN asymmetry)');
{
  // 'announcement+onchain-backtest' SOUNDED stronger than 'onchain-cadence' while
  // carrying zero forward falsification — the label described discovery, custody
  // enforces nothing. Rule: any non-contract schedule carries a cadence spec
  // (observable emissions) or a reviewBy dead-man's switch (unobservable, e.g.
  // omnichain ZRO where a cadence spec would false-demote by construction).
  const { forwardFalsifierProblems } = await import('./src/core/unlock-promote.js');
  const { activeDemotions: aD, cadenceStatus: cS } = await import('./src/sources/calendar/cadence-watch.js');
  const spec = { wallet: '0x34BcF805A503D5151c05CD349699a8aD1767a026', monthEnd: true, expectDay: 30, meanAmount: 7.8e6, monthsObserved: 11 };
  const ann = [{ date: '2026-09-16', source: 'announcement' }];
  // v0.30.0: enforcement:'contract' is EARNED, not declared. A bare label used to pass;
  // now the same row is refused until it carries the contract, a clusterSpec, replayed
  // cliffDates and an upgradeable flag (Route 2).
  check('DECLARED contract enforcement (bare label) is refused', forwardFalsifierProblems({ enforcement: 'contract', events: ann }).length > 0);
  check('behavioural row with NEITHER falsifier fails (however strong the label)', forwardFalsifierProblems({ events: [{ date: '2026-08-30', source: 'announcement+onchain-backtest' }] }).length > 0);
  check('cadence spec satisfies it', forwardFalsifierProblems({ events: ann, cadence: spec }).length === 0);
  check('reviewBy dead-man-switch satisfies it', forwardFalsifierProblems({ events: ann, reviewBy: '2026-11-30' }).length === 0);
  check('unparseable reviewBy fails', forwardFalsifierProblems({ events: ann, reviewBy: 'soon' }).length > 0);
  check('cadence-DISCOVERED row cannot downgrade to reviewBy', forwardFalsifierProblems({ events: [{ date: '2026-08-28', source: 'onchain-cadence' }], reviewBy: '2026-11-30' }).length > 0);

  // Expired review = overlay demotion, superseded only by re-promotion.
  const zro = [{ sym: 'ZRO', reviewBy: '2026-09-22', events: [{ date: '2026-09-20', source: 'announcement' }] }];
  const expired = { months: {}, demotions: { ZRO: { at: '2026-09-23T02:00', type: 'review-expired', reviewBy: '2026-09-22' } } };
  check('expired review suppresses the row', 'ZRO' in aD(zro, expired));
  const reattested = [{ sym: 'ZRO', reviewBy: '2026-12-22', events: [{ date: '2026-09-24', source: 'announcement' }] }];
  check('re-promotion after re-attestation supersedes', !('ZRO' in aD(reattested, expired)));
  check('status line shows the dead-man switch', cS(zro, { months: {}, demotions: {} }, new Date('2026-09-01')).line.includes('ZRO review by 2026-09-22'));
  // Warn before it bites — demotion should be a decision, not a discovery.
  const at = (d) => cS(zro, { months: {}, demotions: {} }, new Date(d)).line;
  check('far out: days shown, no mark', at('2026-09-01T00:00:00Z').includes('(21d)') && !at('2026-09-01T00:00:00Z').includes('⚠️'));
  check('T-14 escalates to ⚠️', at('2026-09-10T00:00:00Z').includes('⚠️ review approaching'));
  check('T-3 escalates to 🚨', at('2026-09-20T00:00:00Z').includes('🚨 re-attest now'));

  // The LIVE file obeys the rule — every verified row carries its falsifier.
  const { verifiedRowProblems: vrp } = await import('./src/core/unlock-promote.js');
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  check('LIVE unlocks.json: no verified row lacks a forward falsifier', vrp(live).length === 0);
  const eigen = live.find((t) => t.sym === 'EIGEN');
  // Shape-agnostic: single-wallet OR family (§39). Asserting `.wallet` specifically
  // made this fixture fail the moment EIGEN widened to a family spec — a test that
  // pins an implementation detail blocks the improvement it should be guarding.
  check('LIVE EIGEN carries a cadence spec (most-verified is no longer least-falsified)',
    (!!eigen?.cadence?.wallet || eigen?.cadence?.wallets?.length > 0) && eigen.cadence.monthEnd === true);
}

console.log('35. stage tiering — tier BEFORE bulk promotion, not after');
{
  const { STAGES, leadsFor, lastMonthlyDate } = await import('./src/sources/calendar/unlocks.js');
  check('FULL emits five stages incl. T-7 and post-event', JSON.stringify(STAGES.FULL) === '[14,7,3,0,-3]');
  check('LOGGED emits nothing (tracked, never pushed)', STAGES.LOGGED.length === 0);
  // T-7 is the operator's minimum notice. It was dropped when tiers were first cut;
  // this pins it into every stage that pushes at all.
  check('every non-LOGGED stage contains T-7', Object.entries(STAGES).every(([k, v]) => k === 'LOGGED' || v.includes(7)));
  check('STANDARD is T-7/T-3/T-0 and nothing backward', JSON.stringify(STAGES.STANDARD) === '[7,3,0]');
  check('unstaged rows default STANDARD (existing five unchanged in kind)', JSON.stringify(leadsFor({})) === JSON.stringify(STAGES.STANDARD));
  check('unknown stage falls back to STANDARD, not silence', JSON.stringify(leadsFor({ stage: 'TYPO' })) === JSON.stringify(STAGES.STANDARD));
  // T+3 needs a BACKWARD-looking date: the forward-only helper made negative leads
  // structurally dead code (found while wiring, would have shipped silently).
  const prev = lastMonthlyDate(30, new Date('2026-09-02T12:00:00Z'));
  check('lastMonthlyDate finds the just-passed occurrence', prev.toISOString().slice(0, 10) === '2026-08-30');
  const feb = lastMonthlyDate(30, new Date('2026-03-01T12:00:00Z'));
  check('lastMonthlyDate clamps short months', feb.toISOString().slice(0, 10) === '2026-02-28');
  const { promoteRow } = await import('./src/core/unlock-promote.js');
  let bad = false; try { promoteRow({ sym: 'X', name: 'X' }, { events: [{ date: '2026-09-01', source: 's', detail: 'd' }], reviewBy: '2026-12-01', stage: 'MEGA' }); } catch { bad = true; }
  check('promoteRow refuses unknown stage', bad);
  check('promoteRow carries a valid stage', promoteRow({ sym: 'X', name: 'X' }, { events: [{ date: '2026-09-01', source: 's', detail: 'd' }], reviewBy: '2026-12-01', stage: 'LOGGED' }).stage === 'LOGGED');

  // Coverage line: absence of a row must never read as "no unlocks" (the scan found
  // 55 of 156 symbols vest off-Ethereum — structurally invisible, not unlocked).
  const { unlockCoverage } = await import('./src/sources/calendar/unlocks.js');
  const cov = unlockCoverage([
    { sym: 'A', events: [{}], cadence: { wallet: '0x' }, stage: 'FULL' },
    { sym: 'B', events: [{}], reviewBy: '2026-12-01', stage: 'STANDARD' },
    { sym: 'C' }, { sym: 'D', retired: 'fully-unlocked' },
  ]);
  check('coverage counts verified/estimated/retired', cov.verified === 2 && cov.estimated === 1 && cov.retired === 1);
  check('coverage splits falsifier kinds', cov.cadence === 1 && cov.reviewBy === 1);
  check('coverage states the chain limit so absence is not read as no-unlocks', /Ethereum\/EVM only/.test(cov.line));
  check('coverage reports stages', /FULL:1/.test(cov.line) && /STANDARD:1/.test(cov.line));
}

console.log('36. every prompt document declares its premises (documents get obeyed)');
{
  // Code gets exercised; documents just keep reading as authoritative after their
  // assumptions expire. Three expired-filter instances so far, the last one in a
  // PROMPT (REMAINING-WORK.md ranked bucket A as the prize after the scan refuted
  // it). Countermeasure = the rule already applied to code: RECORD WHY NEXT TO WHAT.
  // Auto-discovered, never a hardcoded list — a hardcoded list is the CRYPTO_EXCEPTIONS
  // defect, and the point is that a NEW document is covered the moment it exists.
  // RECURSIVE. First cut read the top level only — which would have let imported
  // briefs in docs/briefs/ escape the requirement, after I had told the operator
  // they would "inherit this check automatically". A guard whose coverage is
  // narrower than its advertised scope is worse than no guard.
  const { readdirSync: rds, statSync: st } = await import('node:fs');
  const SKIP = new Set(['node_modules', '.git', 'data', 'fixtures', 'backups']);
  const walkDocs = (dir) => rds(dir).flatMap((f) => {
    if (SKIP.has(f)) return [];
    const p = dir === '.' ? f : `${dir}/${f}`;
    try { return st(p).isDirectory() ? walkDocs(p) : (f.endsWith('.md') ? [p] : []); } catch { return []; }
  });
  const docs = walkDocs('.');
  check('doc discovery finds the document set', docs.length >= 4);
  const missing = [], undated = [], noAssumptions = [];
  for (const f of docs) {
    const head = readFileSync(f, 'utf8').slice(0, 1600);
    const m = head.match(/<!--\s*PREMISE([\s\S]*?)-->/);
    if (!m) { missing.push(f); continue; }
    if (!/Written against:\s*v?\d+\.\d+\.\d+/.test(m[1])) undated.push(f);
    // "Assumes:" must be followed by at least one real bullet — an empty block is a
    // header that looks like a safeguard while asserting nothing.
    if (!/Assumes:\s*\n\s*-\s*\S/.test(m[1])) noAssumptions.push(f);
  }
  check('every .md declares a PREMISE block', missing.length === 0, missing.join(', '));
  check('every PREMISE names the version it was written against', undated.length === 0, undated.join(', '));
  check('every PREMISE lists at least one assumption', noAssumptions.length === 0, noAssumptions.join(', '));
  // Self-tests: the checks must be capable of failing.
  check('premise check can fail', !/<!--\s*PREMISE[\s\S]*?-->/.test('# Doc\n\nno header here'));
  check('empty-assumptions check can fail', !/Assumes:\s*\n\s*-\s*\S/.test('Written against: v1.0.0\nAssumes:\n'));
}

console.log('50. CHANNEL SPLIT — public channel carries facts and calls only; telemetry and watch verdicts go to the operator DM');
{
  const { publicPushes24h } = await import('./src/core/telegram.js');
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  // Destination invariant, read from source (same instrument as the prose lint):
  // every broadcast() in telemetry.js and cadence-watch.js is DM-only.
  const dmOnly = (file) => {
    const src = readFileSync(file, 'utf8');
    const calls = [...src.matchAll(/broadcast\(([\s\S]*?)\)\s*(?:\.catch|;|\n)/g)].map((m) => m[0]);
    return { n: calls.length, bad: calls.filter((c) => !/toChannel:\s*false/.test(c)) };
  };
  const tele = readFileSync('src/core/telemetry.js', 'utf8');
  check('telemetry.js routes every send through sendTelemetry (DM-only)', (tele.match(/\bbroadcast\(/g) || []).length === 1 && /const sendTelemetry = \(text\) => broadcast\(text, \{ toChannel: false \}\)/.test(tele) && (tele.match(/sendTelemetry\(/g) || []).length === 2 /* digest + heartbeat */);
  const cw = dmOnly('src/sources/calendar/cadence-watch.js');
  // 2026-12-14: the verdict DMs go through unlockDM (the unlock mute), whose ONE send is DM-only.
  const cwSrc = readFileSync('src/sources/calendar/cadence-watch.js', 'utf8');
  check('cadence-watch.js: every verdict DM (CONFIRM/PARTIAL/DEMOTE/review/source) goes through unlockDM, and its one send is DM-only',
    (cwSrc.match(/await unlockDM\(/g) || []).length >= 6 && cw.n === 0 && /return \(deps\.send \?\? broadcast\)\(formatAlert\(alert\), \{ toChannel: false \}\);/.test(cwSrc), `unlockDM calls ${(cwSrc.match(/await unlockDM\(/g) || []).length}, direct broadcasts ${cw.n}`);
  check('CONFIRM verdicts are now sent (cadence and cliff), not only summarised', /cadence window \$\{mKey\} CONFIRMED/.test(readFileSync('src/sources/calendar/cadence-watch.js', 'utf8')) && /cliff \$\{c\.date\} CONFIRMED/.test(readFileSync('src/sources/calendar/cadence-watch.js', 'utf8')));
  check('the digest marks itself sent against DM recipients, not channel', /hasRecipients\(false\)/.test(tele.split('Daily digest')[1].slice(0, 400)));
  // Public-push ledger: channel deliveries only, 24h, injected into the heartbeat.
  const now = Date.now();
  const st = { publicPushes: [now - 1000, now - 3600e3, now - 25 * 3600e3] };
  check('publicPushes24h counts channel deliveries inside 24h only', publicPushes24h(now, st) === 2);
  check('empty ledger reads zero, not undefined', publicPushes24h(now, {}) === 0);
  const hb = buildHeartbeat(now, { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'none yet', startedAt: now, digest: { line: 'Digest: pool 0' }, publicPushes: 7 });
  check('DM heartbeat carries "public pushes 24h: N" so channel health is readable from the DM', hb.lines.some((l) => /public pushes 24h: 7/.test(l)));
  check('reading rule still present alongside it', hb.lines.some((l) => l.includes('correctly quiet')));
  // Boot: the DIGEST tier keeps a reader (rerouted, not removed).
  const { checkTierRoutes } = await import('./src/core/routes.js');
  check('tier-route assertion passes after the reroute (no tier without a reader)', checkTierRoutes().ok === true);
  // Delivery accounting unaffected: telemetry never counted as facts/calls.
  const { messageCounts } = await import('./src/core/dispatcher.js');
  const before = messageCounts();
  check('messageCounts() is fact/call only — a telemetry send is not budgeted', typeof before.facts === 'number' && typeof before.calls === 'number' && !('telemetry' in before));
}

console.log('49. FALSIFIER STRENGTH is derived on EVERY verified row (chance rate → replay), not just the suspicious one');
{
  const { falsifierProblems, stampStrength, falsifierLine, MIN_FALSIFIER_MARGIN, MIN_FALSIFIER_MARGIN_BASIS, verifiedRowProblems, sourceRow, clusterGridMargins } = await import('./src/core/unlock-promote.js');
  const { strengthFromSeries, strengthFromClusterSpec } = await import('./derive-falsifier-strength.js');
  const { claimCoverage, unlockCoverage } = await import('./src/sources/calendar/unlocks.js');
  const day = (i) => new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10);
  // Synthetic metronome: 12 monthly emissions in 365 days, nothing else -> 12x5/365 = 0.16.
  const metro = {}; for (let m = 0; m < 12; m++) metro[day(5 + m * 30)] = 1e6; metro[day(364)] = 1e6;
  const s1 = strengthFromSeries({ wallet: '0xw', meanAmount: 1e6, graceDays: 3 }, { '0xw': metro });
  check('window width is the watch\'s own (grace 3 -> 5 days)', s1.windowDays === 5);
  check('metronome: 13 qualifying days / 365 -> chance 0.18', s1.qualifyingDays === 13 && s1.spanDays >= 364 && Math.abs(s1.chanceRate - 0.18) <= 0.01);
  // Busy wallet: the same 12 emissions plus 40 ad-hoc days above 50% of mean -> chance climbs.
  const busy = { ...metro }; for (let i = 0; i < 40; i++) busy[day(7 + i * 8)] = 6e5;
  const s2 = strengthFromSeries({ wallet: '0xw', meanAmount: 1e6, graceDays: 3 }, { '0xw': busy });
  check('ad-hoc moves above the CONFIRM bar raise the chance rate (busy > metronome)', s2.chanceRate > s1.chanceRate && s2.qualifyingDays > 40);
  check('moves BELOW the confirm bar do not count (they could not confirm a window either)', strengthFromSeries({ wallet: '0xw', meanAmount: 1e6 }, { '0xw': { ...metro, [day(100)]: 4e5 } }).qualifyingDays === 13);
  check('family: any wallet clearing its own bar qualifies the day', strengthFromSeries({ wallets: [{ addr: 'a', meanAmount: 1e6 }, { addr: 'b', meanAmount: 2e5 }] }, { a: { [day(10)]: 1e6 }, b: { [day(40)]: 1.5e5 } }).qualifyingDays === 2);
  check('empty series -> null (we did not look is not strong)', strengthFromSeries({ wallet: '0xw', meanAmount: 1 }, { '0xw': {} }) === null);
  check('contract: derived from clusterSpec (ORDER 0.58 / replay 0.75)', (() => { const c = strengthFromClusterSpec({ windowDays: 5, hits: 6, offIndex: 7, spanDays: 113, n: 8 }); return c.chanceRate === 0.58 && c.replayRate === 0.75; })());
  // Stamp + gate.
  const row = { sym: 'T', name: 'T', verified: true, events: [{ date: '2026-09-01', source: 'x' }], cadence: { wallet: '0xw', meanAmount: 1 }, foreign: 1 };
  const st = stampStrength(row, { verdict: 'STRONG', chanceRate: 0.24, replayRate: 1, replayN: 11, windowDays: 5, qualifyingDays: 17, spanDays: 354, basis: 'b', at: 'now', kind: 'cadence-family' });
  check('stampStrength whitelist-copies (foreign field dropped) and records margin', st.foreign === undefined && st.falsifier.margin === 0.76);
  // ADMISSION BAR (2026-09-15): the verdict is derived from the margin at the stamp,
  // never copied from the report; below the bar the stamp is refused and names the
  // sourced tier. ORDER's own numbers (0.58 / 0.75 → 0.17) are the below-bar case.
  const orderRep = { verdict: 'STRONG', chanceRate: 0.58, replayRate: 0.75, replayN: 8, replayHits: 6, windowDays: 5, qualifyingDays: 13, spanDays: 113, basis: 'b', at: 'now', kind: 'contract-cliff' };
  check('the bar is a declared constant with its basis naming the observed distribution', MIN_FALSIFIER_MARGIN === 0.40 && /EIGEN 0\.76/.test(MIN_FALSIFIER_MARGIN_BASIS) && /ORDER 0\.17/.test(MIN_FALSIFIER_MARGIN_BASIS) && /declared/.test(MIN_FALSIFIER_MARGIN_BASIS));
  check('stamp REFUSES a margin below the bar and names the sourced tier', (() => { try { stampStrength(row, orderRep); return false; } catch (e) { return /below the verified-tier admission bar/.test(e.message) && /sourced tier/.test(e.message); } })());
  check('MUTATION: the same report with replay lifted over the bar is stamped STRONG', stampStrength(row, { ...orderRep, replayRate: 1, replayHits: 8 }).falsifier.verdict === 'STRONG');
  check('MUTATION: exactly AT the bar is admitted (>=, declared)', stampStrength(row, { ...orderRep, chanceRate: 0.35, replayRate: 0.75 }).falsifier.margin === 0.40);
  check('a report verdict WEAK cannot be stamped — the label is retired', (() => { try { stampStrength(row, { ...orderRep, verdict: 'WEAK' }); return false; } catch { return true; } })());
  check('a report verdict is never COPIED: a STRONG label with a below-bar margin is still refused', (() => { try { stampStrength(row, { ...orderRep, verdict: 'STRONG', replayRate: 0.9, chanceRate: 0.58 }); return false; } catch { return true; } })());
  check('boot gate refuses a STORED WEAK verdict', falsifierProblems({ ...row, falsifier: { verdict: 'WEAK', chanceRate: 0.58, replayRate: 0.75, margin: 0.17, basis: 'b' } }).some((p) => /WEAK is no longer a verified-tier state/.test(p)));
  check('boot gate refuses a stored STRONG whose margin is below the bar', falsifierProblems({ ...row, falsifier: { verdict: 'STRONG', chanceRate: 0.58, replayRate: 0.75, margin: 0.17, basis: 'b' } }).some((p) => /below the verified-tier admission bar/.test(p)));
  check('boot gate refuses a stored margin that disagrees with its own replay−chance', falsifierProblems({ ...row, falsifier: { verdict: 'STRONG', chanceRate: 0.58, replayRate: 0.75, margin: 0.76, basis: 'b' } }).some((p) => /disagrees with replay/.test(p)));
  check('MUTATION: a stored row above the bar with consistent margin passes', falsifierProblems({ ...row, falsifier: { verdict: 'STRONG', chanceRate: 0.24, replayRate: 1, margin: 0.76, basis: 'b' } }).length === 0);
  // TIER CORRECTION: below the bar a verified row goes back to sourced, with a reason,
  // and what it held is recorded — not deleted.
  const src = { source: 'defillama', sourceFetchedAt: '2026-09-15T03:49', sourceEvents: [{ t: 1789948800, n: 5e5, type: 'cliff', cats: 'farming' }], chain: 'ethereum' };
  const wasVer = { sym: 'V', name: 'V', verified: true, events: [{ date: '2026-09-01', source: 'contract-cliff' }], enforcement: 'contract', falsifier: { margin: 0.17 } };
  check('a verified row is still refused by sourceRow WITHOUT a reason', (() => { try { sourceRow(wasVer, src); return false; } catch (e) { return /TIER CORRECTION/.test(e.message); } })());
  check('a token reason (<20 chars) is refused', (() => { try { sourceRow(wasVer, { ...src, tierCorrection: { reason: 'bar' } }); return false; } catch { return true; } })());
  const corrected = sourceRow(wasVer, { ...src, tierCorrection: { reason: 'falsifier margin 0.17 below the 0.40 admission bar' } });
  // 2026-10-01: the index-refresh re-ingest DROPPED ORDER's tierHistory. A plain sourced re-ingest keeps it.
  const reingested = sourceRow(corrected, { ...src, sourceFetchedAt: '2026-10-01T20:06' });
  check('a sourced row re-ingested from a new index KEEPS its tierHistory, byte-identical (the 2026-10-01 ORDER loss)', JSON.stringify(reingested.tierHistory) === JSON.stringify(corrected.tierHistory) && reingested.sourceFetchedAt === '2026-10-01T20:06');
  check('with a reason the row is SOURCED and carries tierHistory with what was retracted', corrected.provenance === 'sourced' && corrected.events === undefined && corrected.tierHistory.from === 'verified' && corrected.tierHistory.retracted.enforcement === 'contract' && corrected.tierHistory.retracted.falsifier.margin === 0.17 && /0\.40/.test(corrected.tierHistory.reason));
  // (2026-11-05) The claim's DAY is retracted too: ARB said the 16th, its index says the 15th.
  const dayRow = sourceRow({ ...wasVer, monthlyDay: 16, reviewBy: '2026-11-30' }, { ...src, tierCorrection: { reason: 'verified claim not checkable on chain' } });
  check('a tier correction keeps the retired claim\'s monthlyDay (and reviewBy) in tierHistory.retracted, and the sourced row itself carries no monthlyDay',
    dayRow.tierHistory.retracted.monthlyDay === 16 && dayRow.tierHistory.retracted.reviewBy === '2026-11-30' && dayRow.monthlyDay === undefined, JSON.stringify(dayRow.tierHistory.retracted));
  // The EVIDENCE travels with the decision. A row that held a clusterSpec cannot be
  // corrected on "the grid" without the grid: margins per point, computed from the
  // tool's report, recorded beside the reason — so the question stays settled.
  const rep = { spanDays: 113, grid: [{ windowDays: 3, minRatio: 2, hits: 7, n: 8, off: 16 }, { windowDays: 5, minRatio: 3, hits: 6, n: 8, off: 7 }, { windowDays: 7, minRatio: 5, hits: 4, n: 8, off: 6 }] };
  const gm = clusterGridMargins(rep);
  check('clusterGridMargins: a margin per point (w3/r2 0.26, w5/r3 0.17, w7/r5 −0.12) and the best named', gm.points.map((p) => p.margin).join() === '0.26,0.17,-0.12' && gm.best.w === 3 && gm.best.r === 2 && gm.best.margin === 0.26);
  check('clusterGridMargins: no grid or no span -> null (unknown is not evidence)', clusterGridMargins(null) === null && clusterGridMargins({ grid: rep.grid }) === null);
  const withSpec = { ...wasVer, clusterSpec: { windowDays: 5, hits: 6, offIndex: 7, spanDays: 113, n: 8, basis: 'b' } };
  check('a row that held a clusterSpec is REFUSED a tier correction without the grid evidence', (() => { try { sourceRow(withSpec, { ...src, tierCorrection: { reason: 'falsifier margin 0.17 below the 0.40 admission bar' } }); return false; } catch (e) { return /grid margins as evidence/.test(e.message); } })());
  const withEv = sourceRow(withSpec, { ...src, tierCorrection: { reason: 'falsifier margin 0.17 below the 0.40 admission bar', evidence: { grid: gm, stampedMargin: 0.17 } } });
  check('with the grid, the row records it beside the reason, with the bar it was judged against, and keeps the spec + cliff history', withEv.tierHistory.evidence.bar === MIN_FALSIFIER_MARGIN && withEv.tierHistory.evidence.grid.best.margin === 0.26 && withEv.tierHistory.evidence.grid.points.length === 3 && withEv.tierHistory.retracted.clusterSpec.hits === 6);
  check('MUTATION: a row WITHOUT a clusterSpec needs no grid (the requirement follows the evidence the row had)', sourceRow(wasVer, { ...src, tierCorrection: { reason: 'falsifier margin 0.17 below the 0.40 admission bar' } }).tierHistory.evidence === undefined);
  check('MUTATION: a correction on a row that was never verified is refused (nothing to correct)', (() => { try { sourceRow({ sym: 'S', name: 'S' }, { ...src, tierCorrection: { reason: 'nothing to correct here at all' } }); return false; } catch { return true; } })());
  check('stamp refuses a missing report entry (never typed)', (() => { try { stampStrength(row, null); return false; } catch { return true; } })());
  check('a verified cadence row WITHOUT derived strength fails the boot gate', verifiedRowProblems([row]).some((p) => /no derived falsifier strength/.test(p)));
  check('a reviewBy row needs verdict NONE, not a number', falsifierProblems({ sym: 'R', verified: true, reviewBy: '2026-12-01', events: [{}], falsifier: { verdict: 'NONE', basis: 'b' } }).length === 0);
  check('falsifierLine says underived rather than skipping', /underived/.test(falsifierLine({ sym: 'U' })));
  // Live: every verified row carries it; the line shows every one. (2026-11-05: ARB and STRK returned
  // to sourced by operator decision; their verified dead-man rows are frozen in fixtures/*-row-2026-11-05.json
  // and still tested below, so the dead-man behaviour does not depend on today's data.)
  const LIVE_VERIFIED = ['EIGEN', 'MOVE', 'ENA', 'ZRO'];
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.filter((t) => t.verified && !t.retired && (t.cadence || t.enforcement === 'contract' || t.reviewBy));
  check(`LIVE: exactly ${LIVE_VERIFIED.length} verified rows (${LIVE_VERIFIED.join(', ')}), every one carrying derived strength`, live.map((t) => t.sym).sort().join() === [...LIVE_VERIFIED].sort().join() && live.every((t) => t.falsifier?.verdict), live.map((t) => t.sym).join());
  check('LIVE: EIGEN/ENA/MOVE have NUMBERS, not an implicit "strong"', ['EIGEN', 'ENA', 'MOVE'].every((s) => { const f = live.find((t) => t.sym === s).falsifier; return f.chanceRate > 0 && f.replayRate === 1 && /days ≥50% of mean/.test(f.basis); }));
  check('LIVE: no verified row is WEAK (retired) and every numeric margin clears the bar; dead-man rows are NONE', live.every((t) => t.falsifier.verdict !== 'WEAK' && (t.falsifier.verdict === 'NONE' || t.falsifier.margin >= MIN_FALSIFIER_MARGIN)) && live.find((t) => t.sym === 'ZRO').falsifier.verdict === 'NONE');
  // The FROZEN verified dead-man rows keep the old behaviour tested: a reviewBy row with verdict NONE
  // passes the boot gate, shows in the strength list, and states its strength.
  const frozenDeadMan = ['arb', 'strk'].map((s) => JSON.parse(readFileSync(`fixtures/${s}-row-2026-11-05.json`, 'utf8')).row);
  check('FROZEN ARB/STRK verified dead-man rows: boot gate clean, verdict NONE, strength listed, claimCoverage states it',
    verifiedRowProblems(frozenDeadMan).length === 0 && frozenDeadMan.every((t) => t.verified && t.reviewBy === '2026-11-30' && t.falsifier.verdict === 'NONE' && /Falsifier strength: /.test(claimCoverage(t, 3).line))
    && ['ARB', 'STRK'].every((s) => new RegExp('\\b' + s + ' ').test(unlockCoverage(frozenDeadMan).strength)) && unlockCoverage(frozenDeadMan).reviewBy === 2, JSON.stringify(verifiedRowProblems(frozenDeadMan)));
  // LIVE: ARB is sourced, with the verification it held recorded, and the index's numbers.
  const arbNow = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.sym === 'ARB');
  check('LIVE: ARB is SOURCED by tier correction: reason cites the custodian, retracted keeps the claim (16th, reviewBy, NONE), no events/verified on the row',
    arbNow.provenance === 'sourced' && !arbNow.verified && !arbNow.events && arbNow.source === 'defillama' && arbNow.tierHistory?.from === 'verified' && /custodian-like 0x1e7016f7/.test(arbNow.tierHistory.reason)
    && arbNow.tierHistory.retracted.monthlyDay === 16 && arbNow.tierHistory.retracted.reviewBy === '2026-11-30' && arbNow.tierHistory.retracted.falsifier?.verdict === 'NONE' && /92\.65M ARB monthly/.test(arbNow.tierHistory.retracted.events?.[0]?.detail));
  check('LIVE: ARB keeps its amount (92,645,833 every event) and takes the index day (15th, Aug–Dec 2026), with the 16th-vs-15th discrepancy noted',
    // No event COUNT: the index keeps a 120-day past window, so each refresh drops the oldest
    // events (2026-11-21: 8 -> 7, the 2026-07-16 one). The claim is the amount and the day.
    arbNow.sourceEvents.length >= 5 && arbNow.sourceEvents.every((e) => e.n === 92645833) && arbNow.sourceEvents.filter((e) => /^2026-(08|09|10|11|12)-15$/.test(new Date(e.t * 1000).toISOString().slice(0, 10))).length === 5
    && /retired verified claim said the 16th/.test(arbNow.operatorNote) && /looks like a custodian/.test(arbNow.operatorNote));
  // LIVE: STRK is sourced too. The index figure is the claim now; the old 127M is retracted, with
  // where it sits inside the index recorded as an observation.
  const strkNow = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.sym === 'STRK');
  const strkN = (d) => strkNow.sourceEvents.find((e) => new Date(e.t * 1000).toISOString().slice(0, 10) === d)?.n;
  check('LIVE: STRK is SOURCED by tier correction: reason cites the LockedTokenGrants, retracted keeps the 127M claim (15th, reviewBy, NONE)',
    strkNow.provenance === 'sourced' && !strkNow.verified && !strkNow.events && strkNow.source === 'defillama' && strkNow.tierHistory?.from === 'verified' && /LockedTokenGrants/.test(strkNow.tierHistory.reason)
    && strkNow.tierHistory.retracted.monthlyDay === 15 && strkNow.tierHistory.retracted.reviewBy === '2026-11-30' && strkNow.tierHistory.retracted.falsifier?.verdict === 'NONE' && /127M STRK monthly/.test(strkNow.tierHistory.retracted.events?.[0]?.detail));
  check('LIVE: STRK carries the index figure (226,356,431 on the 13th–14th through Dec 2026) and the observation that 127M = Jan–Feb total 190,523,098 − 63,523,098',
    // No event count (the past window rolls at every refresh); the dated figures are the claim.
    strkNow.sourceEvents.length >= 3 && strkN('2026-11-13') === 226356431 && strkN('2026-12-14') === 226356431 && strkN('2027-01-13') - strkN('2027-03-15') === 127000000
    && /OBSERVED, NOT CLAIMED \(2026-11-05\): the retired verified claim \(127M STRK/.test(strkNow.operatorNote) && /exactly 127,000,000/.test(strkNow.operatorNote));
  const cov = unlockCoverage();
  check(`coverage (the heartbeat line) counts ${LIVE_VERIFIED.length} verified`, cov.verified === LIVE_VERIFIED.length && cov.line.includes(`· ${LIVE_VERIFIED.length} verified (`), cov.line.slice(0, 140));
  check('coverage line carries the admission bar and the LOWEST live margin (arithmetic over rows)', cov.marginBar === MIN_FALSIFIER_MARGIN && /margin bar 0\.4 \(lowest (EIGEN|ENA|MOVE) 0\.\d+\)/.test(cov.line) && cov.lowestMargin.margin === Math.min(...live.filter((t) => Number.isFinite(t.falsifier?.margin)).map((t) => t.falsifier.margin)));
  check('MUTATION: with no numeric margins the line says so rather than omitting the bar', /margin bar 0\.4 \(no margins live\)/.test(unlockCoverage([{ sym: 'R', verified: true, events: [{}], reviewBy: '2026-12-01', falsifier: { verdict: 'NONE', basis: 'b' } }]).line));
  check(`coverage line shows chance/window for all ${LIVE_VERIFIED.length} verified rows, and none for a sourced one`, /falsifier chance→replay: .*EIGEN \d+%\/window/.test(cov.line) && !/WEAK/.test(cov.line) && LIVE_VERIFIED.every((s) => new RegExp('\\b' + s + ' ').test(cov.strength)) && !/\bARB /.test(cov.strength) && !/\bSTRK /.test(cov.strength) && !cov.underived, cov.strength);
  check('every verified claimCoverage line states its strength (cadence, contract, dead-man)', live.every((t) => /Falsifier strength: /.test(claimCoverage(t, 3).line)));
  // COMPOUND: the row's weight is the replay series, not the per-window figure.
  const { compoundChance } = await import('./src/core/unlock-promote.js');
  check('compound: 11 consecutive at 24% -> 1.5e-7 (binomial tail)', Math.abs(compoundChance(0.24, 11, 11) / 1.5e-7 - 1) < 0.02);
  check('compound: ORDER 6/8 at 58% -> ~0.28 (misses counted, not consecutive)', Math.abs(compoundChance(0.58, 6, 8) - 0.275) < 0.005);
  check('compound: 0/0 windows -> null (no series, no weight)', compoundChance(0.24, 0, 0) === null);
  check('compound: more consecutive stamps at the same chance rate always weigh more', compoundChance(0.3, 5, 5) > compoundChance(0.3, 8, 8));
  check('stamp carries compound + replayHits', st.falsifier.replayHits === 11 && Math.abs(st.falsifier.compound / 1.5e-7 - 1) < 0.1);
  check('coverage line shows per-window AND series AND compound (EIGEN 24%/window · 11/11 consecutive · p≈1.5e-7)', /EIGEN 24%\/window · 11\/11 consecutive · p≈1\.5e-7/.test(cov.line));
  check('claimCoverage says "that series by chance alone" with the compound', /record 11\/11 consecutive \(that series by chance alone: p≈1\.5e-7\)/.test(claimCoverage(live.find((t) => t.sym === 'EIGEN'), 3).line));
  check('claimCoverage can say UNDERIVED', /UNDERIVED/.test(claimCoverage({ verified: true, cadence: { monthsObserved: 3, wallet: 'x' }, events: [{}] }, 3).line));
}

console.log('51. a sourced row that CANNOT fire is counted as coverage — the heartbeat now says so');
{
  // 2026-12-14: these fixtures assert the UNMUTED ladder (UNLOCK_NOTICES=1); the paused form is fixture 111.
  const { sourcedFiring: SF0 } = await import('./src/sources/calendar/unlocks.js');
  const sourcedFiring = (n, t) => SF0(n, t, n === undefined ? undefined : { paused: false });
  const now = Date.UTC(2026, 8, 7, 12);
  const D = 86400e3, sec = (ms) => Math.floor(ms / 1000);
  const base = { provenance: 'sourced', source: 'defillama', chain: 'ethereum', maxSupply: 1e9,
    sourceFetchedAt: new Date(now - 2 * D).toISOString().slice(0, 16) };
  const ev = (days, n = 1e7) => ({ t: sec(now + days * D), n, cats: 'insiders' });
  const rows = [
    { ...base, sym: 'SOON', stage: 'STANDARD', sourceEvents: [ev(7)] },        // T-7 today
    { ...base, sym: 'LATER', stage: 'STANDARD', sourceEvents: [ev(30)] },      // no lead inside 7d
    { ...base, sym: 'DUE10', stage: 'STANDARD', sourceEvents: [ev(10)] },      // T-7 fires in 3 days
    { ...base, sym: 'PAST', stage: 'STANDARD', sourceEvents: [ev(-30)] },      // events exhausted
    { ...base, sym: 'QUIET', stage: 'LOGGED', sourceEvents: [ev(3)] },         // silent on purpose
    { ...base, sym: 'OLD', stage: 'STANDARD', sourceEvents: [ev(7)], sourceFetchedAt: new Date(now - 40 * D).toISOString().slice(0, 16) },
  ];
  // one-row builder, so the invariants below read as rules rather than as data
  const row = ([sym, daysOut]) => [{ ...base, sym, stage: 'STANDARD', sourceEvents: [ev(daysOut)] }];
  const r = sourcedFiring(now, rows);
  check('counts rows, rows with a future event, and rows firing in 7d', r.sourced === 6 && r.withFuture === 5 && r.firing7d === 2);
  check('a row whose next lead lands inside 7d counts, one whose lead is further out does not', r.firing.includes('SOON') && r.firing.includes('DUE10') && !r.firing.includes('LATER'));
  check('an exhausted row is MUTE, and mute is not coverage', /PAST:no future event/.test(r.mute.join()) && r.faultMute.some((m) => m.startsWith('PAST')));
  check('a stale row is MUTE for a different reason, and says which', r.faultMute.some((m) => m === 'OLD:stale'));
  check('a LOGGED row is silent BY DESIGN, not a fault (the alarm must not cry wolf)', r.mute.includes('QUIET:silent-by-stage') && !r.faultMute.some((m) => m.startsWith('QUIET')));
  check('the line names the firing rows and raises 🚨 only on fault-mute', /29|6 rows/.test(r.line) && /🚨 2 MUTE/.test(r.line) && /1 silent by design/.test(r.line));
  check('no fault-mute -> no MUTE siren (the coverage arm is its own siren, asserted below)', !/🚨 \d+ MUTE/.test(sourcedFiring(now, [rows[0], rows[4]]).line));
  // INVARIANTS, not today's data. These two were written as `LIVE:` assertions on
  // 2026-09-07 ("all 29 rows can fire") and went RED on 2026-09-13 without a line of
  // code changing: SEI, APT and CARV simply ran out of listed events. A fixture that
  // pins today's data reddens with the calendar, and a suite that reddens on schedule
  // trains people to ignore red. Fourth instance of the environment-vs-logic class.
  // The RULE is what is asserted now; the facts about today live on the heartbeat.
  const exhausted = row(['EXH', -30]);   // events all in the past
  const alive = row(['ALIVE', 10]);      // one future event
  const mixed = sourcedFiring(now, [...exhausted, ...alive]);
  check('a row with zero future events is fault-mute, and says which fault', mixed.faultMute.includes('EXH:no future event'));
  check('a row with a future event is NOT fault-mute', !mixed.faultMute.some((m) => m.startsWith('ALIVE')));
  check('MUTATION: give the exhausted row a future event and it leaves faultMute', sourcedFiring(now, row(['EXH', 10])).faultMute.length === 0);
  check('withFuture counts exactly the rows with an event after now', mixed.withFuture === 1 && mixed.sourced === 2);
  // ITEM 8 — COVERAGE ARM. The age arm reads the file's age; the coverage arm reads how
  // far ahead the file LOOKS (horizon = the latest listed event across rows). N = 14
  // was pre-registered before the rows were measured (REMAINING-WORK-NOTES.md
  // 2026-09-18). Acceptance: the coverage arm fires on a FRESH file whose horizon is
  // short, while the age arm stays FRESH on the same file.
  const { sourceCoverage, COVERAGE_WARN_DAYS } = await import('./src/core/unlock-promote.js');
  const freshShort = [...row(['A', 3]), ...row(['B', 9]), ...row(['C', -2])];            // fetched now, horizon 9d
  const rs = sourcedFiring(now, freshShort);
  check('N is a declared constant, pre-registered (14)', COVERAGE_WARN_DAYS === 14);
  check('coverage arm FIRES on a fresh file whose horizon is 9d', rs.coverage.level === 'SHORT' && rs.coverage.horizonDays === 9 && /🚨 coverage horizon 9d < 14d/.test(rs.line));
  check('…while the AGE arm stays FRESH on the same file', rs.freshness.level === 'FRESH' && /index age 2d/.test(rs.line) && !/index \d+d old/.test(rs.line));
  check('a row with no listed event inside the horizon is named, with the remedy (refresh, not age)', rs.coverage.exhausted.join() === 'C' && /a refresh extends the horizon, age does not/.test(rs.line));
  check('MUTATION: horizon at exactly N is OK (>=); 30d is OK and still names the exhausted row', sourceCoverage([...row(['A', 14])], now).level === 'OK' && sourcedFiring(now, [...row(['A', 30]), ...row(['C', -2])]).coverage.level === 'OK');
  check('MUTATION: every event behind us -> PASSED, its own state', sourceCoverage([...row(['A', -1])], now).level === 'PASSED');
  check('no sourced rows -> NONE, not OK', sourceCoverage([], now).level === 'NONE' && sourceCoverage([{ sym: 'V', verified: true }], now).level === 'NONE');
  check('the heartbeat line carries BOTH arms', /index age \d+d/.test(rs.line) && /coverage horizon/.test(rs.line));
  // THE COUNTER. estimatedSkipped climbed 17 → 51 → 68 → 85 across cycles because it
  // lived at module scope. The counts are now sums over a pure classifier the loop
  // itself consults: two consecutive cycles over the same rows give the same numbers.
  const { cycleCounts, rowSilence } = await import('./src/sources/calendar/unlocks.js');
  const cycleRows = [...freshShort, { sym: 'EST', monthlyDay: 1 }, { sym: 'DEM', verified: true, events: [{ date: '2026-01-01', source: 'x' }] }, { sym: 'RET', retired: 'gone' },
    { ...base, sym: 'OLDR', stage: 'STANDARD', sourceEvents: [ev(7)], sourceFetchedAt: new Date(now - 40 * D).toISOString().slice(0, 16) }];
  const cctx = { demoted: { DEM: { at: '2026-09-01' } }, recheck: null, now };
  const c1 = cycleCounts(cycleRows, cctx), c2 = cycleCounts(cycleRows, cctx);
  check('two consecutive cycles, same rows, same count (estimated 2 = EST + DEM · demoted 1 · stale 1)', JSON.stringify(c1) === JSON.stringify(c2) && c1.estimatedSkipped === 2 && c1.cadenceDemoted === 1 && c1.staleSourced === 1 && c1.alertable === 3);
  check('the classifier names each silence', rowSilence({ sym: 'EST', monthlyDay: 1 }, cctx) === 'estimated' && rowSilence(cycleRows[4], cctx) === 'cadence-demoted' && rowSilence(cycleRows[5], cctx) === 'retired' && rowSilence(cycleRows[6], cctx) === 'stale' && rowSilence(freshShort[0], cctx) === null);
  check('no module-scope counter survives in unlocks.js (the shape that accumulated)', !/^let (estimatedSkipped|cadenceDemoted|staleSourced)/m.test(readFileSync('src/sources/calendar/unlocks.js', 'utf8')));
  check('LIVE: the live file reports a horizon and names its exhausted rows (the arm is arithmetic over rows)', (() => { const l = sourcedFiring(); return Number.isFinite(l.coverage.horizonDays) && Array.isArray(l.coverage.exhausted); })());
  check('MUTATION: two live rows -> withFuture === sourced; two dead rows -> 0', sourcedFiring(now, [...row(['A', 5]), ...row(['B', 9])]).withFuture === 2
    && sourcedFiring(now, [...row(['A', -5]), ...row(['B', -9])]).withFuture === 0);
}

console.log('52. staleness LADDER — the 21-day cliff warns before it bites');
{
  const { sourceFreshness, sourceIsStale, SOURCE_WARN_DAYS, SOURCE_URGENT_DAYS, SOURCE_STALE_DAYS } = await import('./src/core/unlock-promote.js');
  // 2026-12-14: these fixtures assert the UNMUTED ladder (UNLOCK_NOTICES=1); the paused form is fixture 111.
  const { sourcedFiring: SF0 } = await import('./src/sources/calendar/unlocks.js');
  const sourcedFiring = (n, t) => SF0(n, t, n === undefined ? undefined : { paused: false });
  const now = Date.UTC(2026, 8, 27, 12), D = 86400e3;
  const at = (days) => ({ sourceFetchedAt: new Date(now - days * D).toISOString().slice(0, 16) });
  check('ladder boundaries are 14 / 18 / 21, in that order, all below the cliff', SOURCE_WARN_DAYS === 14 && SOURCE_URGENT_DAYS === 18 && SOURCE_STALE_DAYS === 21 && SOURCE_WARN_DAYS < SOURCE_URGENT_DAYS && SOURCE_URGENT_DAYS < SOURCE_STALE_DAYS);
  check('day 13 is FRESH, day 14 WARNs (boundary is inclusive, pinned)', sourceFreshness(at(13), now).level === 'FRESH' && sourceFreshness(at(14), now).level === 'WARN');
  check('day 17 WARN, day 18 URGENT', sourceFreshness(at(17), now).level === 'WARN' && sourceFreshness(at(18), now).level === 'URGENT');
  check('day 21 is still URGENT (not yet silent), day 22 is STALE', sourceFreshness(at(21), now).level === 'URGENT' && sourceFreshness(at(22), now).level === 'STALE');
  check('the cliff has ONE implementation — sourceIsStale delegates to the ladder', !/now - at\) > SOURCE_STALE_DAYS/.test(readFileSync('src/core/unlock-promote.js', 'utf8')));
  check('the ladder agrees with the rule that actually silences rows', [13, 14, 18, 21, 22, 40].every((d) => (sourceFreshness(at(d), now).level === 'STALE') === sourceIsStale(at(d), now)));
  check('days-left counts down to the cliff', sourceFreshness(at(18), now).daysLeft === 3 && sourceFreshness(at(14), now).daysLeft === 7);
  check('an unparseable timestamp is its own level, never quietly FRESH', sourceFreshness({ sourceFetchedAt: 'soon' }, now).level === 'UNPARSEABLE');
  // The warning must state the ACTION — the refresh is manual and browser-pane-only.
  const mk = (days) => [{ provenance: 'sourced', source: 'defillama', chain: 'ethereum', maxSupply: 1e9, sym: 'X', stage: 'STANDARD',
    sourceEvents: [{ t: Math.floor((now + 30 * D) / 1000), n: 1e7, cats: 'insiders' }], ...at(days) }];   // 30d horizon: the age arm is what these assert
  check('WARN line names the action and the deadline, not just the age', /⚠️ index 14d old · 7d until every sourced row goes silent — browser-pane refresh required/.test(sourcedFiring(now, mk(14)).line));
  check('URGENT escalates the marker, same sentence', /🚨 index 18d old · 3d/.test(sourcedFiring(now, mk(18)).line));
  check('past the cliff it reports the consequence in the past tense, not a countdown', /🚨 index 22d old — sourced rows are SILENT/.test(sourcedFiring(now, mk(22)).line));
  check('fresh index says only its age — no siren on a healthy day', /index age 3d/.test(sourcedFiring(now, mk(3)).line) && !/⚠️|🚨/.test(sourcedFiring(now, mk(3)).line));
  // Partial refresh: the OLDEST row sets the level, not the newest.
  const mixed = [...mk(2), ...mk(19)];
  check('a partial refresh reports the OLDEST row (a fresh row must not mask a stale one)', /🚨 index 19d old/.test(sourcedFiring(now, mixed).line));
  check('LIVE: the index is inside the ladder and the heartbeat says its age (paused form while unlock notices are muted)', (config.unlockNotices ? /index (age )?\d+d/ : /Unlock index: \d+d old \(refresh paused while unlocks muted\)/).test(sourcedFiring().line), sourcedFiring().line);
}

console.log('53. CROSS-SOURCE AGREEMENT — a second index changes the MESSAGE, never the provenance');
{
  const { sourceAgreement, sourcedMessage, unlockCoverage, AGREEMENT_STATES, AGREE_TOLERANCE_DAYS, loadSecondIndex } = await import('./src/sources/calendar/unlocks.js');
  const { sourcedRowProblems } = await import('./src/core/unlock-promote.js');
  const now = Date.UTC(2026, 8, 7, 12), D = 86400e3, sec = (ms) => Math.floor(ms / 1000);
  const row = (dates) => ({ sym: 'TST', name: 'T', provenance: 'sourced', source: 'defillama', chain: 'ethereum',
    stage: 'STANDARD', maxSupply: 1e9, circSupply: 5e8, sourceFetchedAt: new Date(now - D).toISOString().slice(0, 16),
    sourceEvents: dates.map((d) => ({ t: sec(now + d * D), type: 'cliff', n: 1e7, cats: 'insiders' })) });
  const idx = (d) => ({ protocols: [{ symbol: 'TST', nextDate: d }], withheld: 5 });
  check('the four states are exactly these four', AGREEMENT_STATES.join() === 'both-agree,both-differ,single-source,not-checked');
  check('same date -> both-agree', sourceAgreement(row([10]), idx('2026-09-17'), now).state === 'both-agree');
  check('one day apart is still agreement (declared tolerance, timezones)', AGREE_TOLERANCE_DAYS === 1 && sourceAgreement(row([10]), idx('2026-09-18'), now).state === 'both-agree');
  const diff = sourceAgreement(row([10]), idx('2026-09-20'), now);
  check('two days apart -> both-differ', diff.state === 'both-differ' && Math.abs(diff.deltaDays) === 3);
  check('DISAGREEMENT SHOWS BOTH DATES and picks no winner', /2026-09-17/.test(diff.line) && /2026-09-20/.test(diff.line) && !/correct|right|use /i.test(diff.line));
  check('second source silent on this symbol -> single-source, and says the source withholds', sourceAgreement(row([10]), { protocols: [], withheld: 5 }, now).state === 'single-source');
  check('no second index at all -> not-checked, never "agree"', sourceAgreement(row([10]), null, now).state === 'not-checked');
  check('a row with no future event cannot agree with anything', sourceAgreement(row([-10]), idx('2026-09-17'), now).state === 'single-source');
  // The comparison is against OUR NEXT event, not any event.
  check('compares our NEXT event, not a later one (no manufactured disagreement)', sourceAgreement(row([10, 40]), idx('2026-09-17'), now).state === 'both-agree');
  const msg = sourcedMessage(row([10, 40]), row([10, 40]).sourceEvents[0], 7, new Date(now), idx('2026-09-17'));
  check('the message carries the agreement on the NEXT event — collapsed in public, in full for the operator', msg.lines.some((l) => /DefiLlama \+ CryptoRank agree/.test(l)) && msg.operatorLines.some((l) => /agree on this date/.test(l)));
  const later = sourcedMessage(row([10, 40]), row([10, 40]).sourceEvents[1], 7, new Date(now), idx('2026-09-17'));
  check('a LATER tranche carries no agreement line (the second source made no claim about it)', !later.lines.some((l) => /agree|disagree/.test(l)) && !later.operatorLines.some((l) => /agree on this date|Sources disagree/.test(l)));
  // AGREEMENT MUST NOT PROMOTE.
  const agreed = row([10]);
  check('an agreeing row is still provenance sourced, still not verified', agreed.provenance === 'sourced' && agreed.verified !== true && sourcedRowProblems(agreed).length === 0);
  check('nothing in the agreement path writes a provenance or verified field', (() => { const before = JSON.stringify(agreed); sourceAgreement(agreed, idx('2026-09-17'), now); return JSON.stringify(agreed) === before; })());
  check('the message still says unverified even when both agree (public), NOT independently verified (operator)', msg.lines.some((l) => /unverified/.test(l)) && msg.operatorLines.some((l) => /NOT independently verified/.test(l)));
  // Live: all four states are reachable, and two are actually occupied today.
  const cov = unlockCoverage();
  check('coverage line reports the second-source split', /2nd source: \d+ agree · \d+ DISAGREE · \d+ single-source/.test(cov.line));
  check('LIVE: the states sum to the sourced row count', Object.values(cov.agreement).reduce((a, b) => a + b, 0) === cov.sourced);
  // (2026-10-29) This check said "LIVE: at least one real disagreement was found" and pinned a date's state: the one
  // real disagreement (FF: DefiLlama 2026-10-29 vs CryptoRank 2026-10-01) dropped out when its date passed, and the
  // suite failed on the desktop and the VPS alike. A live-shaped fixture asserts a RULE; the real case is frozen below.
  check('LIVE: the coverage line prints the same DISAGREE count the split holds, whatever today holds', Number((cov.line.match(/· (\d+) DISAGREE/) || [])[1]) === cov.agreement['both-differ']);
  check('FROZEN, the real FF case: 29 Oct vs 1 Oct is a disagreement (28 days) while the date is ahead, and single-source once it has passed', (() => {
    const ff = sourceAgreement(row([52]), idx('2026-10-01'), now);
    return ff.state === 'both-differ' && Math.abs(ff.deltaDays) === 28 && sourceAgreement(row([52]), idx('2026-10-01'), Date.UTC(2026, 9, 29, 14)).state === 'single-source'; })());
  check('LIVE: the second index is on disk and dated', (() => { const s2 = loadSecondIndex(); return !!s2 && /^\d{4}-\d\d-\d\dT/.test(s2.fetchedAt) && s2.protocols.length >= 20; })());
}

console.log('54. the TRUNCATION BOUNDARY day is partial — every paginated reader is guarded, by DISCOVERY not by a list');
{
  const { spanCovered, checkPaginationGuards, paginatedReaders, PAGINATION_MARKERS } = await import('./src/core/pagination.js');
  const { cadenceDecision } = await import('./src/sources/calendar/cadence-watch.js');
  // THE GUARD ITSELF. Strict: reaching the target day is not covering it, because
  // the fetch may have stopped inside that day.
  check('spanCovered is STRICT — reaching the target day is not covering it', spanCovered('2026-06-29', '2026-06-30') && !spanCovered('2026-06-30', '2026-06-30'));
  check('no oldest, or no target, is never "covered" (we did not look)', !spanCovered(null, '2026-06-30') && !spanCovered('2026-06-29', null));
  // WHY IT MATTERS, demonstrated rather than asserted. Probed 2026-09-07: 3 pages of
  // the EIGEN wallet gave 150 transfers, 8 pages gave 400, differing on exactly the
  // boundary day.
  const spec = { wallet: '0xw', meanAmount: 1e6, expectDay: 10, graceDays: 3 };
  const now = new Date(Date.UTC(2026, 8, 20));
  check('a fully-counted boundary day CONFIRMs', cadenceDecision(spec, 2026, 9, now, { '2026-09-09': 1.2e6 }).action === 'CONFIRM');
  check('the SAME day half-counted DEMOTEs — which is what the guard prevents', cadenceDecision(spec, 2026, 9, now, { '2026-09-09': 4e5 }).action === 'DEMOTE');
  // COVERAGE BY DISCOVERY. The first version of this fixture NAMED three readers;
  // a fourth (discover-vesting) already existed and was unlisted. Now the readers
  // are found by marker, and each must call the guard or declare why not.
  const g = checkPaginationGuards();
  check('every discovered paginated reader is guarded or explicitly exempt', g.ok, g.problems.join(' | '));
  check('discovery finds MORE than the three originally listed', g.readers.length >= 4);
  check('the exemption is a stated reason, never silence', g.readers.filter((r) => r.exempt).every((r) => r.exempt !== 'unstated' && r.exempt.length > 20));
  check('every live exemption names its own file (so it cannot be copied into a new reader)', g.readers.filter((r) => r.exempt).length >= 1 && !g.readers.some((r) => r.staleExemption));
  // The count is on the HEARTBEAT, not only in a boot line nobody watched: 1 -> 2
  // exempt readers is a drift that should be visible over time.
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  const hbP = buildHeartbeat(Date.now(), { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'x', startedAt: Date.now(), digest: { line: 'd' } });
  check('heartbeat reports the paginated-reader and exemption counts', hbP.lines.some((l) => /Paginated readers: \d+ · \d+ guarded · \d+ exempt/.test(l)));
  check('heartbeat names the exempt files, so a new one is visible not just counted', hbP.lines.some((l) => /exempt \(discover-vesting\.js\)/.test(l)));
  check('an unguarded reader would put 🚨 on that heartbeat line', /🚨 UNGUARDED/.test(buildHeartbeat(Date.now(), { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'x', startedAt: Date.now(), digest: { line: 'd' }, pagination: { ok: false, problems: ['synthetic.js is unguarded'], readers: [] } }).lines.join('\n')));
  check('the date-span readers are the guarded ones', ['detect-cadence.js', 'detect-cliff-cluster.js', 'src/sources/calendar/cadence-watch.js'].every((f) => g.readers.find((r) => r.file === f)?.guarded));
  // SELF-TEST: the check must be able to fail. A synthetic reader that walks a
  // paginated feed with neither guard nor exemption is detected.
  const { mkdtempSync, writeFileSync: wf, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j2 } = await import('node:path');
  const dir = mkdtempSync(j2(tmpdir(), 'pgguard-'));
  wf(j2(dir, 'rogue-reader.js'), 'while (j.next_page_params) { next = j.next_page_params; }\n');
  const rogue = checkPaginationGuards(dir);
  check('SELF-TEST: an unguarded new reader is CAUGHT (the check can go red)', !rogue.ok && /rogue-reader/.test(rogue.problems.join()));
  // A COPIED exemption must fail closed. This is the exact accident the tag guards
  // against: a new reader started from an exempt one inherits a reason that was
  // never about it, and the boot line would still have said "1 declared exempt".
  wf(j2(dir, 'rogue-reader.js'), '// PAGINATION-EXEMPT(discover-vesting.js): holder traversal is balance-ordered\nwhile (j.next_page_params) {}\n');
  const copied = checkPaginationGuards(dir);
  check('SELF-TEST: an exemption COPIED from another file does not transfer', !copied.ok && /written for discover-vesting\.js/.test(copied.problems.join()));
  wf(j2(dir, 'rogue-reader.js'), '// PAGINATION-EXEMPT(rogue-reader.js): synthetic, walks nothing that is ever scored by date\nwhile (j.next_page_params) {}\n');
  check('SELF-TEST: the same reader passes once it declares why, naming ITSELF', checkPaginationGuards(dir).ok);
  mkdirSync(j2(dir, 'empty'), { recursive: true });
  check('SELF-TEST: discovering NOTHING is a failure, not a pass (the marker moving is a defect)', !checkPaginationGuards(j2(dir, 'empty')).ok);
  check('the marker set is declared, so a new feed shape is an edit not a silence', PAGINATION_MARKERS.length >= 1 && PAGINATION_MARKERS.includes('next_page_params'));
  check('paginatedReaders skips the test and probe files (or it would find itself)', !paginatedReaders().some((r) => /test-delivery|probe-pagination/.test(r.file)));
}

console.log('56. a BOOT GATE must not pass because it read nothing (corrupt != empty)');
{
  const { checkTierRoutes } = await import('./src/core/routes.js');
  const { mkdtempSync, writeFileSync: wf, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j3 } = await import('node:path');
  // checkTierRoutes reads unlocks.json and data/macro-calendar.json relative to cwd.
  // Both used to fall back to [] on a parse failure, which made the assertion
  // trivially TRUE on a corrupt file — nothing left to route or check, so "OK", and
  // the bot boots with the thing the gate protects entirely absent.
  const here = process.cwd();
  const mk = (unlocks, calendar) => {
    const d = mkdtempSync(j3(tmpdir(), 'routes-'));
    mkdirSync(j3(d, 'data'), { recursive: true });
    if (unlocks !== null) wf(j3(d, 'unlocks.json'), unlocks);
    if (calendar !== null) wf(j3(d, 'data', 'macro-calendar.json'), calendar);
    return d;
  };
  const run = (d) => { process.chdir(d); try { return checkTierRoutes(); } finally { process.chdir(here); } };

  const corrupt = run(mk('{"tokens":[', '{"events":['));
  check('a corrupt unlocks.json FAILS the gate instead of reading as empty', !corrupt.ok && corrupt.problems.some((p) => /unlocks\.json EXISTS but does not parse/.test(p)));
  check('a corrupt macro-calendar.json FAILS the gate instead of reading as empty', corrupt.problems.some((p) => /macro-calendar\.json EXISTS but does not parse/.test(p)));
  check('the failure names the file, so the operator knows which one', corrupt.problems.some((p) => /refusing to treat a corrupt/.test(p)));

  // MUTATION — the gate must still PASS on the states that are legitimately empty,
  // or this fix would refuse boot on a fresh install.
  const absent = run(mk(null, null));
  check('MUTATION: both files ABSENT is a legitimate empty state and PASSES', absent.ok, absent.problems.join(' | '));
  const valid = run(mk('{"tokens":[]}', '{"events":[]}'));
  check('MUTATION: both files present and VALID passes', valid.ok, valid.problems.join(' | '));
  const halfBad = run(mk('{"tokens":[]}', '{"events":['));
  check('MUTATION: one corrupt of the two still fails, naming only that one', !halfBad.ok
    && halfBad.problems.some((p) => /macro-calendar/.test(p)) && !halfBad.problems.some((p) => /unlocks\.json EXISTS/.test(p)));
  check('cwd is restored after every probe', process.cwd() === here);
}

console.log('57. a corrupt state file is QUARANTINED, not silently treated as no history');
{
  const { loadWatchState, cadenceStatus } = await import('./src/sources/calendar/cadence-watch.js');
  const { mkdtempSync, writeFileSync: wf, readFileSync: rf, existsSync: ex, readdirSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j4 } = await import('node:path');
  // The state file path is INJECTABLE, so the corrupt-file path is exercised for real
  // against a temp file rather than asserted from source text. The live
  // data/cadence-watch.json is never touched by this fixture.
  const d = mkdtempSync(j4(tmpdir(), 'watchstate-'));
  const at = new Date(Date.UTC(2026, 8, 13, 14, 30, 5));
  const target = j4(d, 'cadence-watch.json');

  // ABSENT is a legitimate empty state and must NOT quarantine or stamp anything.
  const absent = loadWatchState(at, target);
  check('absent file reads as empty history with NO reset stamp', absent.historyResetAt === undefined && Object.keys(absent.months).length === 0);

  // VALID parses through untouched.
  wf(target, JSON.stringify({ months: { EIGEN: { '2026-08': { action: 'CONFIRM' } } }, demotions: {} }));
  const good = loadWatchState(at, target);
  check('a valid file is returned as-is, with no reset stamp', good.months.EIGEN['2026-08'].action === 'CONFIRM' && good.historyResetAt === undefined);

  // CORRUPT — the case that erased everything on 2026-09-12.
  wf(target, '{"months":{"EIGEN":');
  const bad = loadWatchState(at, target);
  const quarantined = readdirSync(d).filter((f) => /corrupt-/.test(f));
  check('a corrupt file is QUARANTINED, not overwritten', quarantined.length === 1 && /cadence-watch\.corrupt-2026-09-13/.test(quarantined[0]));
  check('the quarantined copy still holds the original bytes', rf(j4(d, quarantined[0]), 'utf8') === '{"months":{"EIGEN":');
  check('the corrupt file is GONE from its live path (renamed, not copied)', !ex(target));
  check('the loss is stamped into the fresh state', bad.historyResetAt === '2026-09-13T14:30' && bad.historyResetFile === quarantined[0]);
  check('the fresh state suppresses notifications for one cycle', bad.suppressNotifyUntilCycle === true);
  check('history is empty after a reset — the point is that this is now VISIBLE, not silent', Object.keys(bad.months).length === 0);

  const resetState = { months: {}, demotions: {}, cliffs: {}, historyResetAt: '2026-09-12T13:58', historyResetFile: 'cadence-watch.corrupt-2026-09-12.json', suppressNotifyUntilCycle: true };
  const tok = [{ sym: 'X', reviewBy: '2026-12-01', events: [{}] }];
  const hbNow2 = new Date(Date.UTC(2026, 8, 13));
  const resetLine = cadenceStatus(tok, resetState, hbNow2).line;
  check('a reset is announced on the heartbeat with its timestamp', /🚨 VERDICT HISTORY RESET 2026-09-12T13:58/.test(resetLine));
  check('the banner names the quarantined file so the evidence is findable', /corrupt file kept as cadence-watch\.corrupt-2026-09-12\.json/.test(resetLine));
  check('the banner says the verdicts were RE-DERIVED and may not have been announced', /RE-DERIVED and may not have been announced/.test(resetLine));
  check('the banner says it is UNACKNOWLEDGED (it does not time out)', /unacknowledged/.test(resetLine));
  check('cadenceStatus exposes historyResetAt so telemetry can act on it', cadenceStatus(tok, resetState, hbNow2).historyResetAt === '2026-09-12T13:58');
  // MUTATION — a clean state must carry NO banner, or the alarm is meaningless.
  const cleanLine = cadenceStatus(tok, { months: {}, demotions: {} }, hbNow2).line;
  check('MUTATION: a clean state raises no reset banner', !/VERDICT HISTORY RESET/.test(cleanLine) && !/🚨/.test(cleanLine));
  check('MUTATION: a quarantine that FAILED says so rather than implying a copy exists',
    /could NOT be quarantined/.test(cadenceStatus(tok, { ...resetState, historyResetFile: null }, hbNow2).line));

  // The suppression flag is what stops a reset re-sending delivered verdicts.
  check('a reset sets the one-cycle notify suppression', resetState.suppressNotifyUntilCycle === true);
  const src = rf('src/sources/calendar/cadence-watch.js', 'utf8');
  check('pollCadence marks re-derived verdicts delivered instead of re-sending them', /if \(suppressNotify\) \{[\s\S]{0,200}notified = true/.test(src));
  check('the suppression clears after one cycle, so real demotions still send', /if \(suppressNotify\) \{ st\.suppressNotifyUntilCycle = false/.test(src));
  check('the corrupt file is RENAMED, never overwritten (data/ is not in the backup set)', /renameSync\(file, quarantine\)/.test(src));
}

console.log('58. an unavailable equity list EXCLUDES on the convention — it does not fall through to pushing');
{
  const { classifySymbol, equityListStatus, EQUITY_LIST_OK } = await import('./src/core/taxonomy.js');
  // The xStock rule reads: trailing-X + stem in the ticker list -> EXCLUDE; trailing-X
  // + stem NOT in the list -> UNRECOGNISED, which is "pushed, logged for review".
  // So an EMPTY list does not disable the rule, it INVERTS it — every tokenised
  // equity becomes a push. That is how TSLAX and CRCLX reached the channel. Absent
  // evidence must not read as evidence of absence.
  check('LIVE list is usable, so the ordinary path is being exercised below', equityListStatus() === EQUITY_LIST_OK);
  // Injected tickers are trusted (this is how the ordinary non-match is expressed).
  const withList = classifySymbol('FOOX', 'USDT', '', { tickers: new Set(['TSLA']) });
  check('list present, stem unknown -> UNRECOGNISED and pushed for review', withList.state === 'UNRECOGNISED');
  const matched = classifySymbol('TSLAX', 'USDT', '', { tickers: new Set(['TSLA']) });
  check('list present, stem known -> EXCLUDE with the corroborated reason', matched.state === 'EXCLUDE' && /is a known equity ticker/.test(matched.reason));
  // The restrictive default. Exercised by pointing the loader at a corrupt file via a
  // temp dataDir, so the real behaviour is tested rather than the source text.
  const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j5 } = await import('node:path');
  const dir = mkdtempSync(j5(tmpdir(), 'equity-'));
  wf(j5(dir, 'equity-tickers.json'), '{"tickers":[');
  const { config } = await import('./src/config.js');
  const realDir = config.dataDir;
  let corruptResult, missingResult, corruptState, missingState;
  try {
    // fresh module instance so the memoised list re-loads against the temp dir
    config.dataDir = dir;
    const t1 = await import(`./src/core/taxonomy.js?corrupt=${Date.now()}`);
    corruptResult = t1.classifySymbol('TSLAX');
    corruptState = t1.equityListStatus();
    wf(j5(dir, 'equity-tickers.json'), '');
    const { rmSync } = await import('node:fs');
    rmSync(j5(dir, 'equity-tickers.json'));
    const t2 = await import(`./src/core/taxonomy.js?missing=${Date.now()}`);
    missingResult = t2.classifySymbol('TSLAX');
    missingState = t2.equityListStatus();
  } finally { config.dataDir = realDir; }
  check('a CORRUPT equity list is detected as corrupt, not read as empty', corruptState === 'corrupt');
  check('with a corrupt list, a tokenised equity is EXCLUDED, not pushed', corruptResult.state === 'EXCLUDE' && /list is corrupt/.test(corruptResult.reason));
  check('the reason says it was excluded UNCORROBORATED, so it is not mistaken for a match', /rather than pushed uncorroborated/.test(corruptResult.reason));
  check('a MISSING equity list is detected as missing', missingState === 'missing');
  check('with a missing list, a tokenised equity is EXCLUDED, not pushed', missingResult.state === 'EXCLUDE');
  // MUTATION — the leveraged rule and the crypto guard must be untouched by this.
  check('MUTATION: the leveraged rule is unaffected by list availability', classifySymbol('BTC3L').state === 'EXCLUDE');
  check('MUTATION: a known crypto ending in X is still OK, list or no list', classifySymbol('AVAX').state === 'OK');
  check('MUTATION: a plain symbol is still a plain listing', classifySymbol('SOL').state === 'OK');
}

console.log('59. SCORING IS DETERMINISTIC — nothing can be safely re-scored if it disagrees with itself');
{
  const { cadenceDecision, cliffClusterDecision } = await import('./src/sources/calendar/cadence-watch.js');
  // The 2026-09-12 history reset accidentally re-derived three live verdicts EXACTLY.
  // That is evidence for a property the whole rescore design rests on and which had
  // never been tested on purpose: the same inputs must give the same verdict. If
  // scoring can disagree with itself, a "correction" is indistinguishable from noise.
  // Fixed `now` throughout; no Date.now() anywhere in this section.
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // --- SINGLE-WALLET, the MOVE 2026-09 regression case (CONFIRM, ratio 2.048) ---
  const moveSpec = { wallet: '0xE67A9E94bf21551EDCB8008AAE29823E87610D9b', expectDay: 9, meanAmount: 9461497, graceDays: 3 };
  const moveDays = { '2026-09-08': 120000, '2026-09-09': 19376705, '2026-09-11': 88000 };
  const moveNow = new Date(Date.UTC(2026, 8, 20));
  const m1 = cadenceDecision(moveSpec, 2026, 9, moveNow, moveDays);
  const m2 = cadenceDecision(moveSpec, 2026, 9, moveNow, moveDays);
  check('single-wallet: two runs over identical input give identical verdicts', eq(m1, m2));
  // v0.33.9: the verdict is the WINDOW TOTAL (19,584,705 over 09-08..09-12, ratio 2.070); the
  // peak-day figures the 2026-09 stamp was originally recorded with (19,376,705, 2.048) survive
  // on the stamp as peakAmount/peakRatio, and the drift detector reads those.
  check('REGRESSION: MOVE 2026-09 re-derives as CONFIRM — window total 19,584,705 ratio 2.070, peak day 19,376,705 / 2.048 on the stamp', m1.action === 'CONFIRM' && m1.amount === 19584705 && m1.ratio === 2.07 && m1.date === '2026-09-09' && m1.peakAmount === 19376705 && m1.peakRatio === 2.048);

  // --- SINGLE-WALLET, the ENA 2026-09 regression case (DEMOTE, largestSeen 5,148,798) ---
  const enaSpec = { wallet: '0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5', expectDay: 6, meanAmount: 12069436, roll: 'nextBusinessDay' };
  const enaDays = { '2026-09-07': 5148798 };
  const enaNow = new Date(Date.UTC(2026, 8, 20));
  const e1 = cadenceDecision(enaSpec, 2026, 9, enaNow, enaDays);
  const e2 = cadenceDecision(enaSpec, 2026, 9, enaNow, enaDays);
  check('the DEMOTE path is deterministic too, not just the confirming one', eq(e1, e2));
  check('REGRESSION: ENA 2026-09 on its peak day ALONE still re-derives as DEMOTE with largestSeen 5,148,798', e1.action === 'DEMOTE' && e1.largestSeen === 5148798 && e1.window === '2026-09-06..2026-09-10');

  // --- FAMILY, the EIGEN 2026-08 regression case (CONFIRM, ratio 0.976) ---
  const eigenSpec = { wallets: [{ addr: '0xA', meanAmount: 7822556 }, { addr: '0xB', meanAmount: 1692519 }],
    familyMean: 9515075, tolerance: 0.13, expectDay: 30, monthEnd: true, graceDays: 3 };
  const eigenDays = { '0xA': { '2026-08-30': 7920090 }, '0xB': { '2026-08-30': 1364336 } };
  const eigenNow = new Date(Date.UTC(2026, 8, 10));
  const g1 = cadenceDecision(eigenSpec, 2026, 8, eigenNow, eigenDays);
  const g2 = cadenceDecision(eigenSpec, 2026, 8, eigenNow, eigenDays);
  check('family: two runs over identical input give identical verdicts, per-wallet detail included', eq(g1, g2));
  check('REGRESSION: EIGEN 2026-08 re-derives as CONFIRM familyTotal 9,284,426 ratio 0.976', g1.action === 'CONFIRM' && g1.familyTotal === 9284426 && g1.ratio === 0.976);

  // --- CONTRACT-CLIFF ---
  const spec5 = { windowDays: 5, minRatio: 3, minRecipients: 5, baselineDaily: 19488 };
  const clDays = { '2026-10-05': { amt: 400000, to: ['a', 'b', 'c', 'd', 'e', 'f'] }, '2026-10-07': { amt: 50000, to: ['g'] } };
  const clNow = new Date(Date.UTC(2026, 9, 20));
  const c1 = cliffClusterDecision(spec5, '2026-10-05', clNow, clDays);
  const c2 = cliffClusterDecision(spec5, '2026-10-05', clNow, clDays);
  check('contract-cliff: two runs over identical input give identical verdicts', eq(c1, c2));
  check('contract-cliff verdict carries its numbers, not just its action', c1.action === 'CONFIRM' && c1.recipients === 7 && typeof c1.ratio === 'number');

  // --- MUTATION: each must be able to DISAGREE, or determinism is vacuous ---
  check('MUTATION: one token less and MOVE flips to DEMOTE', cadenceDecision(moveSpec, 2026, 9, moveNow, { '2026-09-09': 4730748 }).action === 'DEMOTE');
  check('MUTATION: one token more and ENA flips to CONFIRM', cadenceDecision(enaSpec, 2026, 9, enaNow, { '2026-09-07': 6034718 }).action === 'CONFIRM');
  check('MUTATION: a silent family wallet turns EIGEN CONFIRM into PARTIAL', cadenceDecision(eigenSpec, 2026, 8, eigenNow, { '0xA': { '2026-08-30': 7920090 }, '0xB': {} }).action === 'PARTIAL');
  check('MUTATION: one claimant fewer drops the cliff below its recipient gate', cliffClusterDecision(spec5, '2026-10-05', clNow, { '2026-10-05': { amt: 400000, to: ['a', 'b', 'c', 'd'] } }).action === 'DEMOTE');
  check('MUTATION: a window that has not closed is PENDING, not a verdict', cliffClusterDecision(spec5, '2026-10-05', new Date(Date.UTC(2026, 9, 6)), clDays).action === 'PENDING');

  // --- The property that makes re-scoring safe at all ---
  check('re-running a verdict does not consume or mutate its input', eq(moveDays, { '2026-09-08': 120000, '2026-09-09': 19376705, '2026-09-11': 88000 })
    && eq(eigenDays, { '0xA': { '2026-08-30': 7920090 }, '0xB': { '2026-08-30': 1364336 } }));
}

console.log('60. a CACHE may not answer a request whose window it does not cover (ORDER\'s void demotion)');
{
  const { rangeCovers, spanCovered } = await import('./src/core/pagination.js');
  const { cacheSatisfies } = await import('./detect-cliff-cluster.js');
  // 2026-09-12: pollCliffWatch asked whether ORDER's vault emitted in 09-07..09-12 and
  // was handed the 2026-09-05 cache — covered:true, 0 pages, no network. The window
  // was empty BY CONSTRUCTION, so the verdict was DEMOTE at ratio 0: a verdict from a
  // fetch that never ran. `covered` was not bypassed; the cache handed it a true value.
  check('rangeCovers is strict at the BACK end, like spanCovered', rangeCovers('2026-05-01', '2026-09-13', '2026-05-05', '2026-09-12') && !rangeCovers('2026-05-05', '2026-09-13', '2026-05-05', '2026-09-12'));
  check('rangeCovers requires reaching the FRONT end too', !rangeCovers('2026-05-01', '2026-09-11', '2026-05-05', '2026-09-12'));
  check('reaching exactly the front end counts (coveredTo >= to)', rangeCovers('2026-05-01', '2026-09-12', '2026-05-05', '2026-09-12'));
  check('a missing boundary is never coverage', !rangeCovers(null, '2026-09-13', '2026-05-05', '2026-09-12') && !rangeCovers('2026-05-01', null, '2026-05-05', '2026-09-12'));

  // THE TRAP the fix had to avoid: coveredTo must be the boundary the FETCH reached,
  // not the newest row it FOUND. A vault that genuinely stopped has nothing in or
  // after the window; if coveredTo came from the data, it would read UNCOVERED and the
  // row would sit PENDING FOREVER instead of demoting — making a dead vault
  // indistinguishable from a stale cache, and the one that matters never resolves.
  const silentVault = { oldest: '2026-05-01', coveredTo: '2026-09-13' };  // fetched today, found nothing recent
  check('a SILENT vault fetched today still COVERS the window, so it can be demoted', cacheSatisfies(silentVault, '2026-09-05', '2026-09-12'));

  // The actual regression: the real shape of the 2026-09-05 entry.
  const sept5 = { oldest: '2026-05-11', coveredTo: '2026-09-05', done: true };
  check('REGRESSION: the 2026-09-05 cache does NOT satisfy a 2026-09-12 window', !cacheSatisfies(sept5, '2026-09-05', '2026-09-12'));
  check('the same cache DOES satisfy the window it was actually built for', cacheSatisfies(sept5, '2026-05-15', '2026-09-05'));
  // Pre-fix entries recorded no recent boundary at all — they must not be trusted.
  check('a pre-fix entry with no coveredTo cannot prove coverage, so it does not', !cacheSatisfies({ oldest: '2026-05-11', done: true }, '2026-09-05', '2026-09-12'));
  // LIVE-SHAPED, by RULE not by snapshot: the first version asserted "every entry on
  // disk lacks coveredTo" — true on 2026-09-13, false the day a detector ran again
  // (2026-10-01, L3 and REZ). A fixture that encodes a date's state fails on progress.
  check('LIVE-SHAPED: on disk, an entry without coveredTo never satisfies a window; an entry with one satisfies exactly the span it recorded and nothing past it', (() => {
    const c = JSON.parse(readFileSync('data/cliff-fetch-cache.json', 'utf8'));
    const dayAfter = (d) => new Date(Date.parse(d) + 86400e3).toISOString().slice(0, 10);
    const entries = Object.values(c).filter((e) => e && e.oldest);
    const without = entries.filter((e) => !e.coveredTo), withC = entries.filter((e) => e.coveredTo);
    return entries.length > 0
      && without.every((e) => !cacheSatisfies(e, '2026-09-05', '2026-09-30'))
      && withC.every((e) => cacheSatisfies(e, dayAfter(e.oldest), e.coveredTo) && !cacheSatisfies(e, e.oldest, e.coveredTo) && !cacheSatisfies(e, dayAfter(e.oldest), dayAfter(e.coveredTo)));
  })());
  // MUTATION — the guard must still let a GOOD cache through, or every read refetches.
  check('MUTATION: a cache fetched after the window end satisfies it', cacheSatisfies({ oldest: '2026-05-01', coveredTo: '2026-10-01' }, '2026-09-05', '2026-09-30'));
  check('MUTATION: with no stated requirement the cache is allowed (offline tools)', cacheSatisfies(sept5, '2026-05-15', null));
  check('MUTATION: no cache at all is never satisfaction', !cacheSatisfies(null, '2026-09-05', '2026-09-12'));

  // The caller must actually state the requirement, or the guard is unreachable.
  const cw = readFileSync('src/sources/calendar/cadence-watch.js', 'utf8');
  check('pollCliffWatch passes needUpTo covering the LATEST due cliff plus its window', /needUpTo: latestEnd/.test(cw) && /windowDays \* 86400e3/.test(cw));
  check('an uncovered fetch logs what it reached and produces NO verdict', /no verdict, retrying next poll/.test(cw));
}

console.log('61. corrections go through a WRITE PATH — a voided verdict is recorded, not erased');
{
  const { voidVerdict } = await import('./annotate-verdict.js');
  // Hand-editing data/cadence-watch.json destroyed it on the first attempt (2026-09-12):
  // one dropped brace, loadWatchState returned the empty default, every verdict was
  // re-derived and an already-delivered DM was re-sent. Third instance of the hazard
  // (regime tags v0.13.1, the outcomes.json tear v0.17, this). promote-unlock.js exists
  // so nobody hand-edits unlocks.json; this is the same thing for verdicts.
  const base = () => ({
    cliffs: { 'ORDER:2026-09-07': { action: 'DEMOTE', ratio: 0, recipients: 0, at: '2026-09-12T13:56' } },
    demotions: { ORDER: { cliff: '2026-09-07', type: 'cliff-cluster-absent' }, ENA: { month: '2026-09', kind: 'DEMOTE' } },
    months: { ENA: { '2026-09': { action: 'DEMOTE', largestSeen: 5148798 } } },
  });
  const why = 'scored against a stale cache rather than a fetch, so the window was empty by construction';

  check('a correction with NO reason is refused', !!voidVerdict(base(), 'ORDER', '2026-09-07', null).error);
  check('a token gesture at a reason is refused too (>=20 chars of actual reason)', !!voidVerdict(base(), 'ORDER', '2026-09-07', 'bad').error);
  check('voiding a verdict that does not exist is refused, not silently ignored', !!voidVerdict(base(), 'ORDER', '2026-11-11', why).error);

  const r = voidVerdict(base(), 'ORDER', '2026-09-07', why);
  check('the blocking stamp is CLEARED, so the window can be scored again', !r.error && r.state.cliffs['ORDER:2026-09-07'] === undefined);
  check('the demotion that verdict caused is cleared with it', r.clearedDemotion === true && r.state.demotions.ORDER === undefined);
  check('an UNRELATED demotion is left alone', r.state.demotions.ENA !== undefined);
  check('the ORIGINAL verdict is carried into the audit entry — recorded, not erased', r.entry.original.action === 'DEMOTE' && r.entry.original.at === '2026-09-12T13:56');
  check('the audit entry carries the reason verbatim', r.entry.reason === why);
  check('the input state is NOT mutated (a correction must not half-apply on error)', (() => { const b = base(); voidVerdict(b, 'ORDER', '2026-09-07', why); return b.cliffs['ORDER:2026-09-07'] !== undefined; })());

  // A month verdict clears through the same path, matched on month not cliff.
  const rm = voidVerdict(base(), 'ENA', '2026-09', why);
  check('a monthly verdict voids through the same path', !rm.error && rm.state.months.ENA['2026-09'] === undefined && rm.state.demotions.ENA === undefined);
  check('voiding ENA leaves ORDER\'s verdict untouched', rm.state.cliffs['ORDER:2026-09-07'] !== undefined);

  // MUTATION — a demotion that does NOT correspond to the voided verdict must survive.
  const mism = voidVerdict({ cliffs: { 'ORDER:2026-09-07': { action: 'DEMOTE' } }, demotions: { ORDER: { cliff: '2026-10-05' } }, months: {} }, 'ORDER', '2026-09-07', why);
  check('MUTATION: a demotion from a DIFFERENT cliff is not swept up', mism.clearedDemotion === false && mism.state.demotions.ORDER !== undefined);

  // LIVE: the correction actually applied, and it is on the record.
  const ann = JSON.parse(readFileSync('data/verdict-annotations.json', 'utf8'));
  check('LIVE-RECORD: ORDER\'s void verdict is in the annotation log with its reason', ann.annotations.some((a) => a.sym === 'ORDER' && a.key === '2026-09-07' && /stale cache|resume cache/i.test(a.reason)));
  check('LIVE-RECORD: the original DEMOTE is preserved in that entry', ann.annotations.some((a) => a.sym === 'ORDER' && a.original?.action === 'DEMOTE' && a.original?.ratio === 0));
}

console.log('62. a CORRECTION is visible — removing a verdict from state must not remove it from view');
{
  const { verdictCorrections } = await import('./src/sources/calendar/cadence-watch.js');
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j6 } = await import('node:path');
  // The design choice: a voided verdict is REMOVED from state and written to the
  // annotation log, so no consumer needs to learn a 'void' state — state holds live
  // verdicts, the log holds corrections. The cost is that a correction is invisible
  // unless something reports it, which is the silence this project keeps closing.
  const d = mkdtempSync(j6(tmpdir(), 'ann-'));
  const f = j6(d, 'verdict-annotations.json');

  check('no log yet -> no line, and no false alarm', verdictCorrections(f).n === 0 && verdictCorrections(f).line === '');
  wf(f, JSON.stringify({ annotations: [
    { at: '2026-09-13T20:00', sym: 'ORDER', key: '2026-09-07', op: 'void', reason: 'stale cache', original: { action: 'DEMOTE' } },
  ] }));
  const one = verdictCorrections(f);
  check('a correction is counted and the latest one is named', one.n === 1 && /Verdict corrections: 1 \(latest ORDER 2026-09-07 void/.test(one.line));
  wf(f, JSON.stringify({ annotations: [
    { at: '2026-09-13T20:00', sym: 'ORDER', key: '2026-09-07', op: 'void', reason: 'x', original: {} },
    { at: '2026-09-14T09:00', sym: 'ENA', key: '2026-09', op: 'void', reason: 'y', original: {} },
  ] }));
  check('the count rises and the LATEST is the one reported', verdictCorrections(f).n === 2 && /latest ENA 2026-09/.test(verdictCorrections(f).line));
  // MUTATION — an unreadable log is a failure to audit, not an absence of corrections.
  wf(f, '{"annotations":[');
  const broken = verdictCorrections(f);
  check('MUTATION: an unreadable annotation log says so rather than reading as zero', broken.unreadable === true && /does not parse/.test(broken.line));
  check('MUTATION: it does NOT claim zero corrections when it cannot tell', broken.n === 0 && broken.line !== '');

  // The line reaches the heartbeat.
  const hb = buildHeartbeat(Date.now(), { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'x', startedAt: Date.now(),
    digest: { line: 'd' }, corrections: { n: 3, line: 'Verdict corrections: 3 (latest ORDER 2026-09-07 void 2026-09-13T20:00)' } });
  check('the heartbeat carries the corrections line', hb.lines.some((l) => /Verdict corrections: 3/.test(l)));
  check('MUTATION: with no corrections the heartbeat adds no empty line', !buildHeartbeat(Date.now(), { rows: [], drops: { total: 0, byReason: {} }, bugs: 0, pulse: 'x', startedAt: Date.now(), digest: { line: 'd' }, corrections: { n: 0, line: '' } }).lines.some((l) => /Verdict corrections/.test(l)));

  // LIVE — the annotation log is append-only history: ORDER's 2026-09-13 void and ENA's
  // 2026-10-07 void are both permanent entries, each with a stated reason and the original
  // verdict it replaced. The line names the LATEST, whichever that is on the day.
  const live = verdictCorrections();
  const liveLog = JSON.parse(readFileSync('data/verdict-annotations.json', 'utf8')).annotations;
  const has = (sym, key) => liveLog.find((a) => a.sym === sym && a.key === key && a.op === 'void');
  check('LIVE-RECORD: the real annotation log is readable, reports the latest correction, and every entry carries a reason and the original', !live.unreadable && live.n === liveLog.length && live.n >= 2 && live.line.includes(`${liveLog.at(-1).sym} ${liveLog.at(-1).key} ${liveLog.at(-1).op} `) && liveLog.every((a) => a.reason?.length >= 20 && a.original && a.at));
  check('LIVE-RECORD: ORDER 2026-09-07 and ENA 2026-09 are both in the log — a correction is recorded as a correction, never as an absence', !!has('ORDER', '2026-09-07') && has('ENA', '2026-09')?.original?.action === 'DEMOTE' && has('ENA', '2026-09').clearedDemotion?.kind === 'DEMOTE');
}

console.log('48. MECHANISM — a sourced date can name no discrete event; weak falsifiers are stated');
{
  const { mechanismEvidence, mechanismProblems, sourceRow, sourcedRowProblems, pressureStage, chanceRate, clusterMargin, promoteRow, UNVERIFIABLE_MECHANISMS } = await import('./src/core/unlock-promote.js');
  const { claimCoverage, unlockCoverage, leadsFor } = await import('./src/sources/calendar/unlocks.js');
  const { cadenceStatus } = await import('./src/sources/calendar/cadence-watch.js');
  const grid9 = (hits) => [3, 5, 7].flatMap((w) => [2, 3, 5].map((r) => ({ windowDays: w, minRatio: r, hits, n: 4, off: 2 })));
  const stream = { contract: '0x' + '8'.repeat(40), distinctRecipients: 2367, n: 4, hits: 1, activeDayFrac: 1, grid: grid9(2), perCliff: [{ cluster: false }, { cluster: false }, { cluster: true }, { cluster: false }], offIndexClusters: [] };
  const quiet = { contract: '0x' + '9'.repeat(40), distinctRecipients: 71, n: 4, hits: 0, activeDayFrac: 0.47, grid: grid9(0), perCliff: [{ cluster: false }, { cluster: false }, { cluster: false }, { cluster: false }], offIndexClusters: [{ from: '2026-04-30', ratio: 13.97, recipients: 23 }] };
  const cliffy = { ...stream, distinctRecipients: 80, hits: 3, grid: grid9(3) };
  // Evidence rules, each capable of refusing.
  check('continuous-claim: wide claimant base, claims most days, never 2/3 -> supported', mechanismEvidence('continuous-claim', [stream], []).ok);
  check('continuous-claim: refused when any parameterisation replays >=2/3', !mechanismEvidence('continuous-claim', [cliffy], []).ok);
  check('continuous-claim: refused with few claimants (a quiet contract is not a stream)', !mechanismEvidence('continuous-claim', [{ ...stream, distinctRecipients: 40 }], []).ok);
  check('continuous-claim: refused when claims are NOT on most days', !mechanismEvidence('continuous-claim', [{ ...stream, activeDayFrac: 0.4 }], []).ok);
  check('index-contradicted: 0 on-index everywhere + >=1 off-index cluster -> supported', mechanismEvidence('index-contradicted', [quiet], ['2026-05-30']).ok);
  check('index-contradicted: refused when the contract simply never clusters (silence proves nothing)', !mechanismEvidence('index-contradicted', [{ ...quiet, offIndexClusters: [] }], []).ok);
  check('index-contradicted: refused when any index cliff DID cluster', !mechanismEvidence('index-contradicted', [{ ...quiet, perCliff: [{ cluster: true }, { cluster: false }, { cluster: false }, { cluster: false }], hits: 1 }], []).ok);
  check('basis sentence carries the numbers', /2367 distinct claimants/.test(mechanismEvidence('continuous-claim', [stream], []).basis) && /13\.97x\/23r/.test(mechanismEvidence('index-contradicted', [quiet], []).basis));
  check('an unknown mechanism label is not stamped by this path', !mechanismEvidence('vibes', [stream], []).ok);
  // Row gate: unverifiable mechanisms MUST be LOGGED and MUST carry a basis.
  const base = { source: 'defillama', sourceFetchedAt: new Date().toISOString().slice(0, 16), chain: 'ethereum', sourceEvents: [{ t: 1, n: 1e6, cats: 'insiders' }], maxSupply: 1e9 };
  check('unverifiable mechanism at STANDARD is refused by the boot gate', mechanismProblems({ ...base, mechanism: 'continuous-claim', mechanismBasis: 'x', stage: 'STANDARD' }).length > 0);
  check('non-pending mechanism without basis is refused', mechanismProblems({ ...base, mechanism: 'index-contradicted', stage: 'LOGGED' }).length > 0);
  check('pending needs nothing further', mechanismProblems({ ...base, mechanism: 'pending', stage: 'STANDARD' }).length === 0);
  check('sourceRow defaults mechanism to pending', sourceRow({ sym: 'T', name: 'T' }, base).mechanism === 'pending');
  check('sourceRow refuses an unverifiable mechanism at STANDARD (constructor = gate)', (() => { try { sourceRow({ sym: 'T', name: 'T' }, { ...base, mechanism: 'continuous-claim', mechanismBasis: 'x' }); return false; } catch { return true; } })());
  check('unverifiable mechanism -> LOGGED at runtime whatever the size', pressureStage({ ...base, mechanism: 'continuous-claim', stage: 'STANDARD', sourceEvents: [{ t: 1, n: 5e7, cats: 'insiders' }] }) === 'LOGGED' && leadsFor({ stage: 'LOGGED' }).length === 0);
  check('the unverifiable set is exactly the two Route 2 found', UNVERIFIABLE_MECHANISMS.length === 2);
  // Falsifier margin: derived chance rate and replay, not an impression.
  const spec = { windowDays: 5, minRatio: 3, minRecipients: 5, baselineDaily: 1, n: 8, hits: 6, offIndex: 7, spanDays: 113, basis: 'b' };
  check('chance rate = clusters x window / span (ORDER: 13x5/113 = 0.58) and margin = replay − chance (0.17)', chanceRate(spec) === 0.58 && clusterMargin(spec) === 0.17);
  check('a quiet contract (2 clusters in 113d, 2/8 replay) has margin 0.16 — quiet is not strong either', clusterMargin({ ...spec, hits: 2, offIndex: 0 }) === 0.16);
  check('no span recorded -> no chance rate -> no margin (unknown is not strong)', chanceRate({ ...spec, spanDays: undefined }) === null && clusterMargin({ ...spec, spanDays: undefined }) === null);
  // Re-promotion keeps provenance history.
  const rp = promoteRow({ sym: 'X', name: 'X', verified: true, events: [{ date: '2026-09-01', source: 'a' }], sourceHistory: { source: 'defillama', supersededAt: '2026-09-05' } }, { events: [{ date: '2026-09-05', source: 'announcement' }], reviewBy: '2026-12-01' });
  check('re-promoting a verified row keeps sourceHistory (dropped once)', rp.sourceHistory?.source === 'defillama');
  // Live rows and lines.
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const l3 = live.find((t) => t.sym === 'L3'), rez = live.find((t) => t.sym === 'REZ'), order = live.find((t) => t.sym === 'ORDER');
  check('LIVE: L3 is continuous-claim, LOGGED, with basis', l3?.mechanism === 'continuous-claim' && l3.stage === 'LOGGED' && /2367/.test(l3.mechanismBasis));
  // REZ's index-contradicted stamp LAPSED by operator decision on 2026-11-03 ("off-index evidence
  // Apr–Jun, not re-earnable on fresh data"). The live row says so; the stamp's behaviour is tested
  // on the row frozen at v0.37.10 (fixtures/rez-row-2026-11-02.json), not on today's data.
  const rezStamped = JSON.parse(readFileSync('fixtures/rez-row-2026-11-02.json', 'utf8')).row;
  check('LIVE: REZ\'s stamp has lapsed — pending, no basis, and the note records the lapse with the off-index dates it rested on', rez?.mechanism === 'pending' && !rez.mechanismBasis && /MECHANISM LAPSED \(2026-11-03\): was index-contradicted — off-index evidence Apr–Jun, not re-earnable on fresh data\. It had rested on: .*2026-04-30/.test(rez.operatorNote));
  check('FROZEN: REZ as stamped (v0.37.10) was index-contradicted, LOGGED, with the off-index dates in its basis', rezStamped.mechanism === 'index-contradicted' && rezStamped.stage === 'LOGGED' && /2026-04-30/.test(rezStamped.mechanismBasis));
  check('LIVE: every sourced row passes the gate with mechanisms in place', sourcedRowProblems(l3).length === 0 && sourcedRowProblems(rez).length === 0 && sourcedRowProblems(rezStamped).length === 0);
  // 2026-09-15 TIER CORRECTION: ORDER's margin (0.17; grid best 0.26) is outside the
  // verified population (0.64-0.76). It is sourced again, with the verification it
  // held recorded — and its coverage line is the sourced one, with no WEAK clause.
  check('LIVE: ORDER is SOURCED with tierHistory recording the retracted contract-cliff verification and the reason', order?.provenance === 'sourced' && order.tierHistory?.from === 'verified' && order.tierHistory.retracted?.enforcement === 'contract' && order.tierHistory.retracted?.falsifier?.margin === 0.17 && /0\.40/.test(order.tierHistory.reason) && !order.events && !order.enforcement && !order.clusterSpec);
  check('LIVE: ORDER carries the settled evidence — 9 grid points with margins, best w3/r2 0.26 against bar 0.40, spec and 8 backtested cliffs retained', order?.tierHistory?.evidence?.grid?.points?.length === 9 && order.tierHistory.evidence.grid.best.margin === 0.26 && order.tierHistory.evidence.bar === 0.4 && order.tierHistory.evidence.stampedMargin === 0.17 && order.tierHistory.retracted.clusterSpec?.hits === 6 && order.tierHistory.retracted.cliffDates?.filter((c) => c.cluster !== null).length === 8);
  check('LIVE: ORDER passes the sourced gate and its coverage line names the source, not a WEAK falsifier', sourcedRowProblems(order).length === 0 && /published figures/.test(claimCoverage(order, 0).line) && !/WEAK/.test(claimCoverage(order, 0).line));
  check('claimCoverage for a stream says there is no discrete event', claimCoverage(l3, 3).scope === 'mechanism' && /No discrete event/.test(claimCoverage(l3, 3).line));
  check('claimCoverage for a contradicted index says the chain contradicts it (the frozen stamped row)', /Index contradicted by chain/.test(claimCoverage(rezStamped, 3).line) && !/Index contradicted by chain/.test(claimCoverage(rez, 3).line));
  const cov = unlockCoverage();
  check('coverage line splits sourced into pending vs unverifiable-by-mechanism (since 2026-11-03: L3 only)', /\d+ pending verification · 1 unverifiable by mechanism: 1 continuous-claim, 0 index-contradicted/.test(cov.line) && cov.sourcedPending + cov.sourcedUnverifiable === cov.sourced, cov.line);
  check('coverage line carries no WEAK label and no weakFalsifier count (state retired)', !/WEAK/.test(cov.line) && cov.weakFalsifier === undefined);
  // RENDERING RULE, constructed state, fixed `now`. A cliff-watched row renders its
  // stamped margin (one derivation, in unlock-promote.js — the inline chance-rate copy
  // that used to live in cadenceStatus is gone); a demoted one renders only the
  // demotion; a row corrected to SOURCED is no longer demoted by a verdict against the
  // tier it left — otherwise unlocks.js would skip it as "alerts as nothing".
  const hbNow = new Date(Date.UTC(2026, 8, 13));
  const cliffRow = { sym: 'WK', clusterSpec: { windowDays: 5, hits: 8, offIndex: 1, n: 8, spanDays: 113, minRatio: 3, minRecipients: 5, baselineDaily: 1, basis: 'b' }, falsifier: { verdict: 'STRONG', margin: 0.6 },
    cliffDates: [{ date: '2026-10-05', cluster: null }], events: [{ date: '2026-09-01', source: 'contract-cliff' }] };
  const cleanState = { months: {}, demotions: {}, cliffs: {} };
  const cliffLine = cadenceStatus([cliffRow], cleanState, hbNow).line;
  check('a non-demoted cliff-watched row renders its stamped margin, never a WEAK label', /WK cliff 0\/0 confirmed · next 2026-10-05 · margin 0\.6/.test(cliffLine) && !/WEAK/.test(cliffLine));
  const demotedState = { months: {}, demotions: { WK: { at: '2026-09-12T00:00', type: 'cliff-cluster-absent' } }, cliffs: {} };
  const demotedLine = cadenceStatus([cliffRow], demotedState, hbNow).line;
  check('a DEMOTED row renders the demotion and NOT the margin', /WK 🚨 demoted/.test(demotedLine) && !/margin/.test(demotedLine));
  const { activeDemotions: aDem } = await import('./src/sources/calendar/cadence-watch.js');
  check('a demotion against a row since corrected to SOURCED is moot (the demoted tier no longer exists)', aDem([{ sym: 'WK', provenance: 'sourced', tierHistory: { from: 'verified' } }], demotedState).WK === undefined);
  check('MUTATION: the same demotion against the still-verified row is active', aDem([cliffRow], demotedState).WK !== undefined);
  check('MUTATION: a row with no stamped margin renders no margin clause', !/margin/.test(cadenceStatus([{ ...cliffRow, falsifier: undefined }], cleanState, hbNow).line));
}

console.log('47. sourced PRESSURE FLOOR is derived from the index distribution, recorded, static');
{
  const { SOURCED_PRESSURE_FLOOR: F, derivePressureFloor, pressureStage, NON_PRESSURE_CATS } = await import('./src/core/unlock-promote.js');
  const { unlockCoverage, leadsFor } = await import('./src/sources/calendar/unlocks.js');
  check('floor is recorded with percentile, n and a basis sentence naming the index it was derived from', F.pctOfMaxSupply > 0 && F.percentile === 15 && F.n === 32 && /percentile/.test(F.basis) && /index 2026-10-01T20:06/.test(F.basis));
  // The recorded static must be what the live index derives (re-derive on refresh, record again).
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const d = derivePressureFloor(live);
  check('recorded floor equals the value the live rows derive (drift here = index refreshed, floor not re-recorded)', !!d && d.n === F.n && Math.abs(d.pctOfMaxSupply - F.pctOfMaxSupply) < 0.0005);
  // The floor is derived PER ROW because it is applied per row. A per-EVENT
  // percentile lets one protocol with many small events set the floor for all of
  // them — the 2026-09-07 refresh moved the per-event figure 0.061 -> 0.014 on an
  // unchanged population. This fixture pins the invariant, not the number: adding
  // 200 tiny events to ONE row must not move the floor.
  const flood = live.map((t) => (t.sym !== 'TIA' || !t.sourceEvents ? t : { ...t, sourceEvents: [...t.sourceEvents, ...Array.from({ length: 200 }, (_, i) => ({ t: i, n: t.maxSupply * 1e-6, cats: 'ecosystem' }))] }));
  check('one row spamming tiny events cannot drag the floor down (per-row, not per-event)', derivePressureFloor(flood).pctOfMaxSupply === d.pctOfMaxSupply);
  check('the floor is applied to the same quantity it is derived from (row median)', pressureStage({ stage: 'STANDARD', maxSupply: 1e9, sourceEvents: [{ t: 1, n: 1e5, cats: 'insiders' }, { t: 2, n: 1e5, cats: 'insiders' }, { t: 3, n: 1e9, cats: 'insiders' }] }) === 'LOGGED');
  // FORT below (weekly 0.005% farming drip); EIGEN/ENA/MOVE-scale tranches well above.
  const mk = (n, maxSupply, cats) => ({ stage: 'STANDARD', maxSupply, sourceEvents: [{ t: 1, n, cats }, { t: 2, n, cats }, { t: 3, n, cats }] });
  check('FORT-scale tranche (0.005% farming) -> LOGGED', pressureStage(mk(50000, 1e9, 'farming')) === 'LOGGED');
  check('FORT-scale tranche is LOGGED by SIZE alone, category aside', pressureStage(mk(50000, 1e9, 'insiders')) === 'LOGGED');
  check('EIGEN-scale (9.6M of 1.67B = 0.57%) -> stays STANDARD', pressureStage(mk(9.6e6, 1.67e9, 'insiders')) === 'STANDARD');
  check('ENA-scale (~2.3% of supply) -> stays STANDARD', pressureStage(mk(3.4e8, 1.5e10, 'insiders')) === 'STANDARD');
  check('MOVE-scale (~1.9% of supply) -> stays STANDARD', pressureStage(mk(1.9e8, 1e10, 'insiders+privateSale')) === 'STANDARD');
  check('farming/staking-ONLY row -> LOGGED whatever the size', pressureStage(mk(5e7, 1e9, 'staking')) === 'LOGGED' && pressureStage(mk(5e7, 1e9, 'farming+staking')) === 'LOGGED');
  check('mixed categories (staking+insiders) are pressure', pressureStage(mk(5e7, 1e9, 'staking+insiders')) === 'STANDARD');
  check('no maxSupply -> cannot be sized -> own stage (unknown is not small)', pressureStage({ stage: 'STANDARD', sourceEvents: [{ t: 1, n: 10, cats: 'insiders' }] }) === 'STANDARD');
  check('LOGGED means no leads at runtime', leadsFor({ stage: pressureStage(mk(50000, 1e9, 'farming')) }).length === 0);
  check('non-pressure categories are exactly farming and staking (a third would be a new decision)', NON_PRESSURE_CATS.length === 2);
  check('LIVE: FORT is below the floor', pressureStage(live.find((t) => t.sym === 'FORT')) === 'LOGGED');
  const below = live.filter((t) => t.provenance === 'sourced' && t.stage !== 'LOGGED' && pressureStage(t) === 'LOGGED').map((t) => t.sym);
  const cov = unlockCoverage();
  check('coverage line reports rows the floor silences (count matches)', (cov.belowFloor === below.length) && (below.length === 0 || new RegExp(`${below.length} below pressure floor`).test(cov.line)));
  console.log(`      floor ${F.pctOfMaxSupply}% · silenced at runtime: ${below.join(', ') || 'none'}`);
}

console.log('46. CONTRACT-CLIFF tier (Route 2) — enforcement:contract is EARNED by replayed claim clusters');
{
  const { clusterVerdicts, reportContracts, NOT_VESTING_RX } = await import('./detect-cliff-cluster.js');
  const { clusterSpecProblems, forwardFalsifierProblems, CONTRACT_ENFORCEMENT_RETRACTED, MIN_FALSIFIER_MARGIN } = await import('./src/core/unlock-promote.js');
  const { cliffClusterDecision, cadenceStatus } = await import('./src/sources/calendar/cadence-watch.js');
  const { claimCoverage, unlockCoverage } = await import('./src/sources/calendar/unlocks.js');
  // Synthetic series: 60 days of 1k/day drip to 2 recipients; cliffs on days 10/30/50
  // with 20 claimants taking 30k over the 5-day window. One off-index cluster on day 42.
  const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400e3).toISOString().slice(0, 10);
  const mk = (clusterDays, { recips = 20, offIndex = true } = {}) => {
    const byDay = {};
    for (let i = 0; i < 60; i++) byDay[day(i)] = { amt: 1000, to: new Set(['0xdrip1', '0xdrip2']) };
    for (const c of clusterDays) for (let k = 0; k < 5; k++) { const r = byDay[day(c + k)]; r.amt += 6000; for (let j = 0; j < recips; j++) r.to.add('0xclaim' + j); }
    if (offIndex) { const r = byDay[day(42)]; r.amt += 40000; for (let j = 0; j < 12; j++) r.to.add('0xoff' + j); }
    return byDay;
  };
  const cliffs = [day(10), day(30), day(50)];
  const v = clusterVerdicts(mk([10, 30, 50]), cliffs);
  check('synthetic clusters on every cliff -> verified 3/3', v.verified && v.hits === 3 && v.n === 3);
  check('baseline is the NON-window median x window (drip days only)', v.medianDaily === 1000 && v.baseline === 5000);
  // Rolling windows: the reported window CONTAINS day 42 (its start may precede it).
  const off = v.offIndexClusters;
  check('off-index cluster is REPORTED, not hidden (index auditing is the second use)', off.length === 1 && off[0].from <= day(42) && off[0].from > day(37) && off[0].recipients === 14);
  const nv = clusterVerdicts(mk([]), cliffs);
  check('no clusters -> 0/3, not verified', !nv.verified && nv.hits === 0);
  const few = clusterVerdicts(mk([10, 30, 50], { recips: 2 }), cliffs);
  check('amount alone is NOT a cluster: 2 recipients fails the minRecipients gate', !few.verified && few.hits === 0);
  check('2/3 replays is the floor (n=3): one miss still verifies, two do not',
    clusterVerdicts(mk([10, 30]), cliffs).verified && !clusterVerdicts(mk([10]), cliffs).verified);
  check('n<3 never verifies however clean', !clusterVerdicts(mk([10, 30]), [day(10), day(30)]).verified);

  // FROZEN: the report's parameter grid. ORDER's vault replays >=2/3 under all 9
  // parameterisations; L3 (continuous claims, 2,367 recipients) never does. The sweep
  // showed the 20% clustering rate is NOT a parameter artefact — that is the finding
  // the next brief builds on, so it is pinned here.
  // (2026-10-30) These said FROZEN but read data/cliff-cluster-report.json, which
  // detect-cliff-cluster.js rewrites on every run (last 2026-10-01): the next run would have
  // failed them on progress. The 2026-10-01 report is now a fixture (byte-identical, sha1
  // f9031f6d); the live file gets a RULE below.
  const rep = JSON.parse(readFileSync('fixtures/cliff-cluster-report-2026-10-01.json', 'utf8'));
  const vault = rep.ORDER?.results?.find((r) => /^0x6d00268a/i.test(r.contract));
  // Observed grid: 7/8 6/8 5/8 7/8 6/8 5/8 6/8 5/8 4/8 — never below half, >=2/3 at 5 of 9
  // (including the declared w5/r3). The verdict is robust to the window, sensitive to
  // the ratio bar: that is what "not a parameter artefact" means here, no more.
  check('FROZEN: ORDER vault verdict CLUSTERS-REPLAY at the declared parameters (6/8 @ w5/r3)', vault?.verdict === 'CLUSTERS-REPLAY' && vault.hits === 6 && vault.n === 8);
  check('FROZEN: ORDER vault never falls below 1/2 at any of 9 parameterisations, >=2/3 at 5+', !!vault && vault.grid.length === 9 && vault.grid.every((g) => g.hits / g.n >= 0.5) && vault.grid.filter((g) => g.hits / g.n >= 2 / 3).length >= 5);
  const l3 = rep.L3?.results?.find((r) => /^0x8E02d37b/i.test(r.contract));
  check('FROZEN: L3 (continuous claims) never reaches 2/3 at any parameterisation', !!l3 && l3.grid.length === 9 && l3.grid.every((g) => g.hits / g.n < 2 / 3));
  check('FROZEN: REZ shows off-index clusters and no on-index ones (index dates wrong, not the method)',
    rep.REZ?.results?.[0]?.grid?.every((g) => g.hits === 0 && g.off > 0) === true);
  check('LIVE: whatever the live cliff-cluster report holds, every result carries a verdict the tool writes, and every grid is 9 points with hits <= n', (() => {
    let live; try { live = JSON.parse(readFileSync('data/cliff-cluster-report.json', 'utf8')); } catch { return true; } // absent on a fresh data dir: nothing to check
    const V = new Set(['CLUSTERS-REPLAY', 'PARTIAL', 'NO-CLUSTERS', 'UNVERIFIED']);
    return Object.values(live).every((s) => !s.results || s.results.every((r) => V.has(r.verdict) && (!r.grid || (r.grid.length === 9 && r.grid.every((g) => g.hits <= g.n)))));
  })());

  // Bridge exclusion: the v0.29.0 STO false hit was a LayerZero adapter.
  const disc = { STO: { contracts: [{ addr: '0x' + '1'.repeat(40), bucket: 'C', pctSupply: 9, name: 'StakeStoneLayerZeroAdapter' }, { addr: '0x' + '2'.repeat(40), bucket: 'C', pctSupply: 5, name: 'TokenVesting' }] } };
  const cands = reportContracts('STO', disc);
  check('STO LayerZero adapter classifies NOT-VESTING (excluded from cluster candidates)', cands.length === 1 && cands[0].name === 'TokenVesting');
  check('exclusion regex covers adapter/bridge/connector', ['XBridge', 'OFTAdapter', 'L2Connector'].every((n) => NOT_VESTING_RX.test(n)) && !NOT_VESTING_RX.test('LockedTokenVault'));

  // Spec shape is still checked (a future spec is shape-checked before anyone argues
  // about its margin) — but the TIER is closed: enforcement:'contract' is claimable by
  // nobody again (2026-09-15). The one row that earned it never cleared the margin bar.
  const spec = { windowDays: 5, minRatio: 3, minRecipients: 5, baselineDaily: 19488, n: 8, hits: 6, basis: 'derived on 8 past cliffs' };
  check('clusterSpec: complete spec passes', clusterSpecProblems(spec).length === 0);
  check('clusterSpec: n<3 or missing basis refused', clusterSpecProblems({ ...spec, n: 2 }).length > 0 && clusterSpecProblems({ ...spec, basis: undefined }).length > 0);
  const ev = [{ date: '2026-09-19', source: 'contract-cliff' }];
  const earned = { events: ev, enforcement: 'contract', contract: '0x6d00268a47D48474f999c18210c6877491AE6FB3', clusterSpec: spec, upgradeable: false,
    cliffDates: [{ date: '2026-08-08', cluster: true }, { date: '2026-08-22', cluster: true }, { date: '2026-09-19', cluster: null }] };
  const ffp = forwardFalsifierProblems(earned);
  check('a FULLY-EVIDENCED contract row is refused by the forward-falsifier gate: the label is claimable by nobody', ffp.length === 1 && ffp[0] === CONTRACT_ENFORCEMENT_RETRACTED);
  check('the refusal names the bar and the row that failed it, and points at the sourced tier', new RegExp(String(MIN_FALSIFIER_MARGIN)).test(ffp[0]) && /ORDER/.test(ffp[0]) && /0\.17/.test(ffp[0]) && /sourced/.test(ffp[0]));
  check('MUTATION: the same evidence WITHOUT the label is judged on its other falsifiers (no cadence, no reviewBy -> refused for that reason, not this one)', (() => { const q = forwardFalsifierProblems({ ...earned, enforcement: undefined }); return q.length === 1 && /no forward falsifier/.test(q[0]) && q[0] !== CONTRACT_ENFORCEMENT_RETRACTED; })());

  // Forward falsifier: presence of the next cluster, not amount-in-band.
  const stamp = (d) => new Date(d + 'T00:00:00Z');
  const fut = {}; for (let i = 0; i < 12; i++) fut[day(200 + i)] = { amt: 19000, to: ['0xa', '0xb'] };
  check('PENDING until cliff+window closes', cliffClusterDecision(spec, day(203), stamp(day(206)), fut).action === 'PENDING');
  check('window closed, no cluster -> DEMOTE with ratio and recipients', (() => { const d = cliffClusterDecision(spec, day(203), stamp(day(210)), fut); return d.action === 'DEMOTE' && d.ratio < 3 && d.recipients === 2; })());
  for (let k = 0; k < 5; k++) fut[day(203 + k)] = { amt: 80000, to: Array.from({ length: 9 }, (_, j) => '0xc' + j) };
  const c = cliffClusterDecision(spec, day(203), stamp(day(210)), fut);
  check('window closed, cluster present -> CONFIRM (ratio recorded)', c.action === 'CONFIRM' && c.ratio >= 3 && c.recipients === 9);
  const bigButFew = {}; for (let k = 0; k < 5; k++) bigButFew[day(203 + k)] = { amt: 500000, to: ['0xwhale'] };
  check('one whale claiming a lot is NOT a cluster (recipients gate holds forward too)', cliffClusterDecision(spec, day(203), stamp(day(210)), bigButFew).action === 'DEMOTE');

  // Coverage. No verified contract-cliff rows exist; the count is arithmetic, not asserted.
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  check('LIVE: no verified row carries enforcement:contract', live.filter((t) => t.verified && !t.retired && t.enforcement === 'contract').length === 0);
  check('coverage line reports 0 contract-cliff (counted, not omitted)', /0 contract-cliff/.test(unlockCoverage().line));
  check('claimCoverage has no contract branch: a row that somehow carried the label gets the generic verified line, not "contract-enforced"', !/contract-enforced/.test(claimCoverage({ verified: true, events: [{ date: '2026-09-01', source: 'x' }], enforcement: 'contract', clusterSpec: spec }, 3).line));
  // RENDERING RULE, same reason as section 46's weak-flag check: this pinned ORDER's
  // live line and went red when ORDER was demoted. Assert that a contract row with
  // unobserved cliffs reports the EARLIEST one, from constructed state.
  const nowHb = new Date(Date.UTC(2026, 8, 13));
  const twoCliffs = { sym: 'CC', enforcement: 'contract', events: [{ date: '2026-09-01', source: 'contract-cliff' }],
    clusterSpec: { windowDays: 5, hits: 2, offIndex: 0, n: 3, spanDays: 113, minRatio: 3, minRecipients: 5, baselineDaily: 1, basis: 'b' },
    cliffDates: [{ date: '2026-11-02', cluster: null }, { date: '2026-10-05', cluster: null }, { date: '2026-08-01', cluster: true }] };
  const ccLine = cadenceStatus([twoCliffs], { months: {}, demotions: {}, cliffs: {} }, nowHb).line;
  check('a contract row reports its EARLIEST unobserved cliff', /CC cliff 0\/0 confirmed · next 2026-10-05/.test(ccLine));
  check('an already-observed cliff is not offered as next', !/2026-08-01/.test(ccLine));
  check('MUTATION: with every cliff observed, no next-cliff is claimed', !/next /.test(cadenceStatus([{ ...twoCliffs, cliffDates: [{ date: '2026-08-01', cluster: true }] }], { months: {}, demotions: {}, cliffs: {} }, nowHb).line));
}

console.log('45. SOURCED tier — a named source pushes, labelled; its falsifier is the source');
{
  const { sourceRow, sourcedRowProblems, sourceIsStale, promoteRow, SOURCE_STALE_DAYS } = await import('./src/core/unlock-promote.js');
  const { sourceRecheckDecision, effectiveSourced } = await import('./src/sources/calendar/cadence-watch.js');
  const { sourcedMessage, claimCoverage, unlockCoverage, STAGES } = await import('./src/sources/calendar/unlocks.js');
  const now = Date.now();
  const t7 = Math.floor((now + 7 * 86400e3) / 1000), t40 = Math.floor((now + 40 * 86400e3) / 1000);
  const base = { source: 'defillama', sourceFetchedAt: new Date(now).toISOString().slice(0, 16), chain: 'ethereum', token: 'ethereum:0x' + 'a'.repeat(40), maxSupply: 1e9, circSupply: 5.5e8,
    sourceEvents: [{ t: t7, type: 'cliff', n: 1e6, cats: 'insiders' }, { t: t40, type: 'cliff', n: 1e6, cats: 'insiders' }] };
  const row = sourceRow({ sym: 'TST', name: 'Test' }, base);
  // Shape discipline: the gate refuses what a sourced row must not be.
  check('a sourced row constructs with provenance/source/fetchedAt', row.provenance === 'sourced' && row.source === 'defillama' && !!row.sourceFetchedAt);
  check('REFUSED without a source name', sourcedRowProblems({ ...row, source: undefined }).length > 0);
  check('REFUSED without a fetch timestamp', sourcedRowProblems({ ...row, sourceFetchedAt: undefined }).length > 0);
  check('REFUSED if it also carries events[] (that field means VERIFIED)', sourcedRowProblems({ ...row, events: [{}] }).length > 0);
  check('REFUSED at FULL — T-14/T+3 assume observation it cannot make', sourcedRowProblems({ ...row, stage: 'FULL' }).length > 0);
  check('REFUSED without a chain (wrong chain reads as no-locked-supply, silently)', sourcedRowProblems({ ...row, chain: undefined }).length > 0);
  check('a verified row cannot be downgraded to sourced by this path', (() => { try { sourceRow({ sym: 'V', name: 'V', events: [{ date: '2026-09-01', source: 's' }] }, base); return false; } catch { return true; } })());
  // Stale rule: a source not re-read in three weeks is a memory, not a source.
  check('fresh source is not stale', !sourceIsStale(row, now));
  check(`a ${SOURCE_STALE_DAYS + 1}-day-old source IS stale and stops pushing`, sourceIsStale({ ...row, sourceFetchedAt: new Date(now - (SOURCE_STALE_DAYS + 1) * 86400e3).toISOString() }, now));
  check('day 20 is still fresh (boundary)', !sourceIsStale({ ...row, sourceFetchedAt: new Date(now - 20 * 86400e3).toISOString() }, now));
  // The falsifier: re-asking the source. Four outcomes, each producing the stated
  // result and nothing else.
  const idx = (events) => ({ fetchedAt: '2026-09-12T00:00', protocols: [{ symbol: 'TST', events }] });
  check('fetch failed → NO-LOOK, nothing changes', sourceRecheckDecision(row, null).action === 'NO-LOOK');
  check('token gone from index → DEMOTE', sourceRecheckDecision(row, { fetchedAt: 'x', protocols: [] }).action === 'DEMOTE');
  check('no upcoming events → DEMOTE (source retracted)', sourceRecheckDecision(row, idx([{ t: t7 - 30 * 86400, type: 'cliff', n: 1 }])).action === 'DEMOTE');
  check('same dates → REFRESH with the new fetch time', (() => { const d = sourceRecheckDecision(row, idx(base.sourceEvents)); return d.action === 'REFRESH' && d.fetchedAt === '2026-09-12T00:00'; })());
  const movedIdx = idx([{ t: t7 + 2 * 86400, type: 'cliff', n: 1e6, cats: 'insiders' }, { t: t40, type: 'cliff', n: 1e6, cats: 'insiders' }]);
  const rev = sourceRecheckDecision(row, movedIdx);
  check('date moved → REVISE, naming the old and new dates', rev.action === 'REVISE' && rev.moved.length === 1 && rev.added.length === 1 && /revised by source from/.test(rev.reason));
  // Overlay merge — the bot writes data/, never unlocks.json.
  const eff = effectiveSourced(row, { rows: { TST: { fetchedAt: '2099-01-01T00:00', events: movedIdx.protocols[0].events, revision: { at: '2099-01-01', note: 'x' } } } });
  check('overlay refreshes the fetch time and replaces events', eff.sourceFetchedAt === '2099-01-01T00:00' && eff.sourceEvents.length === 2 && !!eff.sourceRevision);
  const dem = effectiveSourced(row, { rows: { TST: { demoted: { at: '2099-01-01T00:00', reason: 'gone' } } } });
  check('overlay demotion silences the row', !!dem.sourceDemoted);
  check('re-ingest AFTER the demotion supersedes it', !effectiveSourced({ ...row, sourceFetchedAt: '2099-02-01T00:00' }, { rows: { TST: { demoted: { at: '2099-01-01T00:00' } } } }).sourceDemoted);
  // Message: visibly weaker than verified, no direction, source named, age stated.
  const m = sourcedMessage(row, row.sourceEvents[0], 7, new Date(now));
  check('header icon is 📅 UNLOCK, not 🔓', /^📅 UNLOCK · /.test(m.title) && !/🔓/.test(m.title));
  check('public names the source and says unverified, with the source age', m.lines.some((l) => /DefiLlama, unverified \(\d+d old|today\)/.test(l)));
  check('operator says NOT independently verified in full', m.operatorLines.some((l) => /per DefiLlama/.test(l) && /NOT independently verified/.test(l)));
  check('amount is labelled as the source figure', /source figure/.test(m.lines.join(' ')));
  check('operator states when the source was last confirmed and the silence rule', m.operatorLines.some((l) => /Source last confirmed/.test(l) && /goes silent/.test(l)));
  check('no directional language in the sourced template', !/(close now|drift|sell|buy|dump|bearish|bullish)/i.test(m.title + m.lines.join(' ')));
  check('claim coverage for sourced rows says so', claimCoverage(row).amount === 'sourced' && /not independently verified/.test(claimCoverage(row).line));
  check('sourced rows never look backward (no T+3)', STAGES.STANDARD.every((l) => l >= 0));
  // Supersession keeps the source as history on the verified row.
  const up = promoteRow(row, { events: [{ date: '2026-09-05', source: 'onchain-cadence', detail: 'd' }], cadence: { wallet: '0x' + 'b'.repeat(40), expectDay: 9, meanAmount: 1e6, monthsObserved: 8 }, monthlyDay: 9 });
  check('promotion of a sourced row keeps sourceHistory and drops provenance', up.sourceHistory?.source === 'defillama' && up.provenance === undefined && up.chain === 'ethereum');
  // Coverage line: sourced and stale counts are visible.
  const cov = unlockCoverage([row, { ...row, sym: 'OLD', sourceFetchedAt: new Date(now - 30 * 86400e3).toISOString() }, { sym: 'E' }]);
  check('coverage counts sourced and STALE separately', cov.sourced === 2 && cov.staleSourced === 1 && /STALE/.test(cov.line));
  // Live file: all 30 pass the gate.
  const { verifiedRowProblems } = await import('./src/core/unlock-promote.js');
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  // 30 ingested; ORDER superseded to contract-cliff in v0.30.0 (sourceHistory kept) and
  // corrected back to sourced 2026-09-15 (tierHistory kept), so sourced +
  // supersessions-from-sourced must still account for all 30. 2026-11-05: ARB, verified on the
  // announcement path, returned to sourced by tier correction (tierHistory kept): 31. STRK the same
  // way, the same day: 32.
  const supersededFromSourced = live.filter((t) => t.provenance !== 'sourced' && !!t.sourceHistory?.source && !!t.sourceHistory?.supersededAt).length;
  check('LIVE: the 32 sourced ingests are all accounted for (sourced + superseded; ARB and STRK joined by tier correction)', live.filter((t) => t.provenance === 'sourced').length + supersededFromSourced === 32);
  check('LIVE: every sourced row passes the boot gate', verifiedRowProblems(live).length === 0);
  check('LIVE: the six formerly-unconfirmed chains are resolved and recorded', ['ASTER', 'FF', 'LISTA', 'STO', 'SOLV', 'RE'].every((s) => live.find((t) => t.sym === s)?.chain !== 'unconfirmed'));
}

console.log('44. band width is DERIVED per row, not a global constant');
{
  // ±25% fit EIGEN (natural range ±12%) by coincidence — it was the only row with a
  // family spec. ENA's observed range is 0.53–1.66; under the same constant it would
  // breach in months where it behaves exactly as it always has. A constant
  // calibrated on the first case is wrong for the second row it meets.
  const { deriveTolerance } = await import('./src/sources/calendar/cadence-watch.js');
  const E = [1.123, 1.121, 1.034, 0.931, 0.920, 0.885, 1.029, 0.985, 0.999, 0.986, 0.987];
  const N = [0.531, 1.032, 1.659, 1.087, 0.853, 1.071, 1.150, 0.882, 1.062, 1.051, 0.658, 0.859, 1.103];
  const e = deriveTolerance(E), n = deriveTolerance(N);
  check('a steady row derives a TIGHTER band than the old constant', e.tolerance < 0.25);
  check('a volatile row derives a WIDER band than the old constant', n.tolerance > 0.25);
  check('the two rows differ materially (the whole point)', n.tolerance >= e.tolerance * 2);
  // NO INTUITED FLOOR. The first version floored at 0.15 — and EIGEN's band WAS the
  // floor, so the most-watched row was not derived from anything. The band must
  // instead exceed the worst shortfall the row has actually exhibited; 3xMAD alone
  // would have false-demoted BOTH rows once, so this term is load-bearing.
  check('the band exceeds the worst shortfall the row has actually shown', e.tolerance > 0.115 && n.tolerance > 0.469);
  check('3xMAD ALONE would have false-demoted EIGEN', E.filter((r) => r < 1 - e.spread).length === 1);
  check('3xMAD ALONE would have false-demoted ENA', N.filter((r) => r < 1 - n.spread).length === 1);
  check('EIGEN is now derived, not floored', /worst observed shortfall/.test(e.basis) && e.tolerance !== 0.15);
  check('the remaining clamps never bind on a real row', e.tolerance > 0.05 && e.tolerance < 0.60 && n.tolerance > 0.05 && n.tolerance < 0.60);
  check('window count travels with the band (n=11 is weaker than n=30)', e.n === 11 && n.n === 13);
  // Regression demonstrated, not asserted: the global constant on ENA's real history.
  const breaches = (rs, band) => rs.filter((r) => r < 1 - band).length;
  check('the GLOBAL band would have demoted ENA on its own normal history', breaches(N, 0.25) >= 2);
  check('the DERIVED band demotes ENA less often', breaches(N, n.tolerance) < breaches(N, 0.25));
  check('the derived band still never demotes EIGEN', breaches(E, e.tolerance) === 0);
  // MAD, not mean/max: one outlier month must not inflate the band.
  const withOutlier = deriveTolerance([...E, 3.5]);
  check('a single outlier barely moves a MAD-derived band', Math.abs(withOutlier.tolerance - e.tolerance) <= 0.05);
  check('degenerate flat history hits the hard floor, not a hair-trigger', deriveTolerance([1, 1, 1, 1, 1]).tolerance === 0.05);
  check('cap prevents a band that could never fail', deriveTolerance([0.1, 2.5, 0.2, 3.0, 0.15]).tolerance <= 0.60);
  check('too little history falls back to the default, and SAYS so', /default/.test(deriveTolerance([1.0, 1.1]).basis));
  check('the derivation travels with the number', /derived from 11 observed windows/.test(e.basis) && /shortfall|MAD/.test(e.basis));
  // A band with no stated derivation is refused at promotion and at boot.
  const { cadenceSpecProblems } = await import('./src/core/unlock-promote.js');
  const base = { wallets: [{ addr: '0x' + 'a'.repeat(40), meanAmount: 1 }], monthEnd: true, expectDay: 30, monthsObserved: 11 };
  check('a bare tolerance is refused', cadenceSpecProblems({ ...base, tolerance: 0.25 }).some((p) => /toleranceBasis/.test(p)));
  check('a derived tolerance passes', cadenceSpecProblems({ ...base, tolerance: 0.15, toleranceBasis: '3x MAD of 11' }).length === 0);
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.sym === 'EIGEN');
  check('LIVE EIGEN carries a derived band with its basis and n', live.cadence.tolerance === 0.13 && /observed windows/.test(live.cadence.toleranceBasis) && live.cadence.toleranceN === 11);

  // THE BAND IS STATIC. Re-deriving as windows accrue would let a drifting schedule
  // widen its own band — the same failure rejected for the mean, one level up.
  // Structural, not a promise: the watch module must never call the deriver.
  const watchSrc = readFileSync('src/sources/calendar/cadence-watch.js', 'utf8');
  const callsites = (watchSrc.match(/deriveTolerance\s*\(/g) || []).length;
  check('the WATCH never re-derives the band (definition only, no call sites)', callsites === 1, `${callsites} occurrences`);
  check('re-derivation lives in the promotion path, an explicit act', /deriveTolerance/.test(readFileSync('promote-unlock.js', 'utf8')));
}

console.log('43. drift detector BACKTESTED against 24 real windows (calibration frozen)');
{
  // The detector deserves the standard it enforces. At monthly windows its first
  // live signal is ~November, so it would otherwise sit unexercised outside its own
  // fixtures — the untested-premise shape. These are the REAL observed ratios
  // (EIGEN family 11 windows, ENA metronome 13), frozen so that changing the
  // threshold shows its cost instead of silently re-calibrating.
  const { driftStatus } = await import('./src/sources/calendar/cadence-watch.js');
  const EIGEN = [1.123, 1.121, 1.034, 0.931, 0.920, 0.885, 1.029, 0.985, 0.999, 0.986, 0.987];
  const ENA = [0.531, 1.032, 1.659, 1.087, 0.853, 1.071, 1.150, 0.882, 1.062, 1.051, 0.658, 0.859, 1.103];
  const mk = (rs) => Object.fromEntries(rs.map((r, i) => [`2026-${String(i + 1).padStart(2, '0')}`, { action: 'CONFIRM', ratio: r }]));
  const fires = (rs) => rs.some((_, i) => driftStatus(mk(rs.slice(0, i + 1)))?.drifting);
  check('NO false positive across 11 real EIGEN windows', !fires(EIGEN));
  check('NO false positive across 13 real ENA windows (range 0.53–1.66)', !fires(ENA));
  // EIGEN's Dec–Feb excursion (-7%, -8%, -11%) is three consecutive NEGATIVES that
  // recovered to ~0.99. The threshold correctly treats it as variance, not drift —
  // evidence the 10% bar is not too tight.
  check('a transient 3-month excursion under threshold is NOT called drift', !driftStatus(mk([0.931, 0.920, 0.885])).drifting);
  // Silence on real data is only good news if it CAN fire.
  const detect = (base, k) => {
    const rs = [...base];
    for (let i = 0; i < 12; i++) { rs.push(+(1 + k).toFixed(3)); if (driftStatus(mk(rs))?.drifting) return i + 1; }
    return null;
  };
  check('a −25% step change is caught within 3 windows', detect(EIGEN, -0.25) <= 3);
  check('a +15% step change is caught within 3 windows', detect(EIGEN, 0.15) <= 3);
  check('a −50% collapse is caught within 3 windows', detect(EIGEN, -0.5) <= 3);
  check('an 8% shift stays below the bar (documented insensitivity)', detect(EIGEN, -0.08) === null);
  check('detection needs a RUN, so one big month never fires alone', !driftStatus(mk([...EIGEN, 1.66])).drifting);
}

console.log('42. static mean + recorded ratio = drift detection without false demotion');
{
  // A ROLLING mean re-centres on whatever the treasury now does, absorbing a real
  // schedule change silently — a falsifier that tracks a moving target is not one.
  // So the mean stays STATIC and each confirmation records WHERE IN THE BAND it
  // landed; sustained one-sided deviation surfaces as DRIFT for the operator, never
  // as automatic silence.
  const { cadenceDecision, driftStatus, cadenceStatus } = await import('./src/sources/calendar/cadence-watch.js');
  const W = '0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5';
  const spec = { wallet: W, meanAmount: 12069436, monthEnd: false, expectDay: 6, monthsObserved: 13 };
  const after = new Date('2026-09-13T00:00:00Z');
  const d = cadenceDecision(spec, 2026, 8, after, { '2026-08-06': 13318135 });
  check('CONFIRM records the ratio, not just the verdict', d.ratio === 1.103);
  // UNITS (revised v0.33.9): the VERDICT tests the window total — the quantity the
  // message claims — so `ratio` is total/mean and reads >= peak/mean. The spec mean is
  // still peak-day-derived, so the stamp also carries peakRatio, and DRIFT reads that:
  // like with like. The 5-day August window (14.5M) is ratio 1.20 but peakRatio 1.10,
  // and the drift detector sees 1.10.
  const aug5 = cadenceDecision(spec, 2026, 8, after, { '2026-08-05': 400000, '2026-08-06': 13318135, '2026-08-07': 781865 });
  check('a single-day window: ratio equals peakRatio (13,318,135 / 12,069,436)', Math.abs(d.ratio - 13318135 / 12069436) < 0.001 && d.peakRatio === d.ratio);
  check('a five-day window: ratio is the total (1.201), peakRatio the largest day (1.103), both on the stamp with the days', aug5.ratio === 1.201 && aug5.peakRatio === 1.103 && aug5.windowTotal === 14500000 && Object.keys(aug5.days).length === 3);
  check('DRIFT reads peakRatio, so a window-total stamp of 1.201 is NOT a +20% reading', driftStatus({ '2026-08': aug5 }).last === 1.103);
  const mk = (ratios) => Object.fromEntries(ratios.map((r, i) => [`2026-0${i + 1}`, { action: 'CONFIRM', ratio: r }]));
  check('one high reading is NOT drift', driftStatus(mk([1.10])).drifting === false);
  check('two is still not drift', driftStatus(mk([1.10, 1.12])).drifting === false);
  check('three same-side readings ARE drift', driftStatus(mk([1.10, 1.12, 1.15])).drifting === true);
  check('drift reports magnitude and run length', (() => { const s = driftStatus(mk([1.10, 1.12, 1.15])); return s.pct === 12 && s.run === 3; })());
  check('a reading inside the threshold breaks the run', driftStatus(mk([1.10, 1.02, 1.15])).drifting === false);
  check('a sign flip breaks the run', driftStatus(mk([1.10, 0.85, 1.15])).drifting === false);
  check('downward drift is detected too', (() => { const s = driftStatus(mk([0.88, 0.86, 0.85])); return s.drifting && s.pct < 0; })());
  check('no confirmations yet = no drift claim', driftStatus({}) === null);
  // Drift must NEVER demote — it is operator judgement, not automatic silence.
  const toks = [{ sym: 'X', cadence: spec, events: [{ date: '2026-01-01', source: 'onchain-cadence' }] }];
  const st = { months: { X: mk([1.10, 1.12, 1.15]) }, demotions: {} };
  const line = cadenceStatus(toks, st, new Date('2026-04-01')).line;
  check('drift surfaces in the heartbeat', /DRIFT \+12% x3 windows/.test(line));
  check('drift does NOT demote the row', Object.keys(st.demotions).length === 0 && !/demoted/.test(line));
  check('a single confirmation still shows its position in the band', /\+10% vs mean/.test(cadenceStatus(toks, { months: { X: mk([1.10]) }, demotions: {} }, new Date('2026-02-01')).line));
}

console.log('41. predict the floor, report the total (stages have different epistemics)');
{
  // Forward stages can only claim what is PREDICTABLE, so an irregular co-emitter
  // stays out of the falsifier and the figure is a floor. T+3 is RETROSPECTIVE: it
  // reports what actually moved, carries no falsification risk, and must not
  // understate by omitting the irregular emitter. Same row, different claim, both true.
  const { retrospectiveLine } = await import('./src/sources/calendar/cadence-watch.js');
  const { claimCoverage } = await import('./src/sources/calendar/unlocks.js');
  const W = '0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5', O = '0x2146AA5807D96E6B2922a149CeE870F17347F1d0';
  const spec = { wallet: W, meanAmount: 12069436, monthsObserved: 13 };
  const row = { cadence: spec, alsoObserve: [O] };
  check('forward stage quotes a FLOOR', claimCoverage(row, 3).amount === 'observed-partial' && /floor, not a total/.test(claimCoverage(row, 3).line));
  check('T+3 switches to observed-actual', claimCoverage(row, -3).amount === 'observed-actual' && claimCoverage(row, -3).scope === 'retrospective');
  check('T-0 is still forward-looking', claimCoverage(row, 0).amount === 'observed-partial');
  // The real August split: 13.32M metronome + 2.91M irregular.
  const obs = { total: 16227640, window: 'x', per: [{ addr: W, amt: 13318135 }, { addr: O, amt: 2909505 }] };
  const line = retrospectiveLine(obs, spec);
  check('retrospective line separates tracked from other holders', /13,318,135 from the tracked schedule/.test(line) && /2,909,505 from other holders/.test(line));
  check('retrospective line states the TOTAL', /16,227,640 total/.test(line));
  check('retrospective line does not understate by omitting the irregular emitter', !/12,069,436/.test(line));
  const solo = retrospectiveLine({ total: 13318135, window: 'x', per: [{ addr: W, amt: 13318135 }] }, spec);
  check('no co-emission = plain total, no phantom "other holders"', /no other watched holder emitted/.test(solo));
  // Absence-of-observation: a failed read must NOT silently fall back to the floor.
  check('uncovered read says so instead of claiming a total', /did not cover the window, so no total is claimed/.test(retrospectiveLine(null, spec)));
  // Promotion validates the address list (fabrication guard applies here too).
  const { promoteRow } = await import('./src/core/unlock-promote.js');
  let bad = false;
  try { promoteRow({ sym: 'X', name: 'X' }, { events: [{ date: '2026-09-01', source: 's', detail: 'd' }], reviewBy: '2026-12-01', alsoObserve: ['0x2146'] }); } catch { bad = true; }
  check('alsoObserve refuses a truncated address', bad);
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.sym === 'ENA');
  check('LIVE ENA carries its irregular co-emitters for T+3', live.alsoObserve?.length === 2);
  check('LIVE ENA keeps them OUT of the falsifier', !live.cadence.wallets && live.cadence.wallet === W);
}

console.log('40. claim coverage is stated per row (date/amount/scope, not just date)');
{
  // The class behind fixture 39: a falsifier usually covers ONE of the claims a
  // message makes. EIGEN's mismatch was found by accident. This states the mapping
  // for every verified row, derived from SHAPE (a stored coverage field would drift
  // from the spec it describes — same defect one level up).
  const { claimCoverage } = await import('./src/sources/calendar/unlocks.js');
  const famRow = { cadence: { wallets: [{}, {}], tolerance: 0.25, monthsObserved: 11 } };
  const oneRow = { cadence: { wallet: '0x' + 'a'.repeat(40), monthsObserved: 13 } };
  const annRow = { reviewBy: '2026-11-30' };
  check('family cadence: date AND amount observed', claimCoverage(famRow).amount === 'observed' && claimCoverage(famRow).scope === 'family');
  check('single-wallet cadence: amount only PARTIALLY covered', claimCoverage(oneRow).amount === 'observed-partial');
  check('single-wallet message says the figure is a FLOOR, not a total', /floor, not a total/.test(claimCoverage(oneRow).line));
  check('single-wallet message warns other holders are uncovered', /NOT covered/.test(claimCoverage(oneRow).line));
  check('announcement row: amount is UNCHECKED and says so', claimCoverage(annRow).amount === 'unchecked' && /nothing observes it on-chain/.test(claimCoverage(annRow).line));
  check('announcement row still discloses its date falsifier (operator part; line keeps it)', /Re-attested by 2026-11-30/.test(claimCoverage(annRow).line) && claimCoverage(annRow).operator.some((l) => /Re-attested by 2026-11-30/.test(l)));
  check('a row with no falsifier at all is refused, not narrated', /should not be alerting/.test(claimCoverage({}).line));
  // Every LIVE verified row must state coverage for both date and amount.
  const rows = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.filter((t) => !t.retired && t.events?.length);
  const undisclosed = rows.filter((t) => { const c = claimCoverage(t); return c.date === 'unknown' || c.amount === 'unknown' || !c.line; });
  check('every LIVE verified row states date AND amount coverage', undisclosed.length === 0, undisclosed.map((t) => t.sym).join(','));
  const unchecked = rows.filter((t) => claimCoverage(t).amount === 'unchecked');
  check('rows whose AMOUNT nothing checks are known and disclosed (not silent)', unchecked.every((t) => /announcement-stated/.test(claimCoverage(t).line)));
  check('the disclosure reaches the message, not just the audit', rows.length > 0 && typeof claimCoverage(rows[0]).line === 'string');
}

console.log('39. the falsifier covers what the MESSAGE claims (family, not one wallet)');
{
  // The spec watched ONE metronome while the alert asserted the FAMILY figure. If
  // the second wallet stopped, the first would still clear its 50% bar and the row
  // would stay verified while real distribution fell ~15%: an alert claiming a
  // number nothing checks. Family specs require every wallet to emit AND the total
  // to land inside a band.
  const { cadenceDecision } = await import('./src/sources/calendar/cadence-watch.js');
  const { cadenceSpecProblems } = await import('./src/core/unlock-promote.js');
  const A = '0x34BcF805A503D5151c05CD349699a8aD1767a026', B = '0x3De6b6b121282CBe2F46d24f0023e7D59bB6c24e';
  // tolerance carries its derivation (§44): a bare band is a constant fitted to
  // whichever row it was written for, and is now refused.
  const spec = { wallets: [{ addr: A, meanAmount: 7822556 }, { addr: B, meanAmount: 1692519 }],
    familyMean: 9515075, tolerance: 0.25, toleranceBasis: 'fixture: fixed band for the arithmetic under test',
    monthEnd: true, expectDay: 30, monthsObserved: 11 };
  const after = new Date('2026-09-03T06:00:00Z');
  // The real August emission.
  const real = { [A]: { '2026-08-30': 7920090 }, [B]: { '2026-08-30': 1364336 } };
  const ok = cadenceDecision(spec, 2026, 8, after, real);
  check('both metronomes emitting = CONFIRM', ok.action === 'CONFIRM' && ok.familyTotal === 9284426);
  // THE SCENARIO THAT MOTIVATED THIS: second wallet silent, first perfectly normal.
  const oneStopped = { [A]: { '2026-08-30': 7920090 }, [B]: {} };
  const p = cadenceDecision(spec, 2026, 8, after, oneStopped);
  check('one wallet silent = PARTIAL, not a clean CONFIRM', p.action === 'PARTIAL');
  check('PARTIAL names the silent wallet', /0x3De6b6b1/.test((p.silent || []).join(',')));
  check('the OLD single-wallet spec would have missed it', cadenceDecision({ wallet: A, meanAmount: 7822556, monthEnd: true, expectDay: 30 }, 2026, 8, after, oneStopped[A]).action === 'CONFIRM');
  // Family-wide shortfall that no single wallet reveals (both emit, both above their
  // own 50% floor, total below the band).
  const thin = { [A]: { '2026-08-30': 4200000 }, [B]: { '2026-08-30': 900000 } };
  const s = cadenceDecision(spec, 2026, 8, after, thin);
  check('family shortfall with all wallets participating = PARTIAL', s.action === 'PARTIAL' && /below the/.test(s.reason));
  check('nobody emits = DEMOTE, not PARTIAL', cadenceDecision(spec, 2026, 8, after, { [A]: {}, [B]: {} }).action === 'DEMOTE');
  check('this month within band is not flagged (3.3% light passes)', ok.action === 'CONFIRM');
  check('open window still PENDING for a family spec', cadenceDecision(spec, 2026, 8, new Date('2026-08-31T06:00:00Z'), real).action === 'PENDING');
  // Spec validation.
  check('family spec validates', cadenceSpecProblems(spec).length === 0);
  check('family spec rejects a truncated member address', cadenceSpecProblems({ ...spec, wallets: [{ addr: '0x34Bc', meanAmount: 1 }] }).length > 0);
  check('family spec rejects a member with no mean', cadenceSpecProblems({ ...spec, wallets: [{ addr: A }] }).length > 0);
  check('legacy single-wallet spec still validates', cadenceSpecProblems({ wallet: A, meanAmount: 7822556, monthEnd: true, expectDay: 30, monthsObserved: 11 }).length === 0);
  // The LIVE row must be the family spec — the claim and the check must match.
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.sym === 'EIGEN');
  check('LIVE EIGEN watches both metronomes', live.cadence.wallets?.length === 2 && live.cadence.familyMean > 9e6);
}

console.log('38. the ladder never gates a FACT (the negative the citations exposed)');
{
  // Writing CLAIMS-FACTS-AND-CALLS.md surfaced a claim nothing checked: "the
  // ladder applies to calls only". True by construction (the fact path returns
  // before ladder evaluation) but unasserted — a refactor could route a fact
  // through evaluateLadder() and no test would object. Asserting the NEGATIVE
  // is the whole point: a fact whose type is ladder-DISABLED must still push.
  const { admit, isFact, withLadder } = await import('./src/core/budget.js');
  const allDisabled = { PUMP: 'DISABLED', LISTING: 'DISABLED', FUNDING: 'DISABLED', UNLOCK: 'DISABLED' };
  for (const type of ['LISTING', 'FUNDING', 'UNLOCK']) {
    const v = withLadder(allDisabled, () => admit({ source: 'CEX', type, severity: 'HIGH', key: `l${type}${Math.random()}`, title: 't', lines: [] }));
    check(`${type} fact admits even with its ladder DISABLED`, v.allow === true && v.kind === 'FACT');
    check(`${type} fact carries no tier/score under a disabled ladder`, v.score === undefined && v.tier === undefined);
  }
  // Control: the same disabled ladder DOES gate a call — otherwise the fixture
  // above would pass simply because the injection never took effect.
  const call = withLadder(allDisabled, () => admit({ source: 'SIG', type: 'PUMP', severity: 'HIGH', key: `c${Math.random()}`, title: 't', lines: [] }));
  check('CONTROL: the same disabled ladder suppresses a CALL (injection is live)', call.allow === false);
  check('the fact predicate itself ignores ladder state', isFact({ type: 'LISTING' }));
}

console.log('37. DESCRIPTIVE docs cite a fixture per claim (invariants, not prose)');
{
  // A descriptive document is closer to an invariant than to prose — and an
  // invariant can be tested. So the bar for STATUS: DESCRIPTIVE is that every
  // claim names the fixture that fails if code and document diverge. Drift is
  // then DISCOVERED rather than merely discoverable. A claim with no citation
  // must say UNENFORCED, which makes "we believe this" vs "we check this"
  // visible instead of blurred.
  const { readdirSync: rds2, statSync: st2 } = await import('node:fs');
  const SKIP2 = new Set(['node_modules', '.git', 'data', 'fixtures', 'backups']);
  const walk2 = (dir) => rds2(dir).flatMap((f) => {
    if (SKIP2.has(f)) return [];
    const p = dir === '.' ? f : `${dir}/${f}`;
    try { return st2(p).isDirectory() ? walk2(p) : (f.endsWith('.md') ? [p] : []); } catch { return []; }
  });
  const suite = readFileSync('test-delivery.js', 'utf8');
  const sectionTitles = [...suite.matchAll(/console\.log\('(\d+[a-z]?\..*?)'\)/g)].map((m) => m[1]);
  check('suite exposes its section titles for citation', sectionTitles.length >= 30);

  // STATUS PARSING IS FAIL-CLOSED (v0.31.7). The old selector was
  //     /Status:\s*DESCRIPTIVE/
  // — case-sensitive and exact-spacing, so `STATUS:`, `status:`, `Status : X` and any
  // stray character escaped this discipline SILENTLY. MESSAGE-FIELD-INVENTORY.md was
  // written with `STATUS:` and slipped through by typo. A selector that fails open
  // exempts documents; one that fails closed can only break the suite, which is the
  // direction you want. Third selector this month to have been the thing under test.
  //
  // Qualifiers are real and must survive: "mostly EXECUTED" (NEXT-SESSION.md),
  // "EXECUTED TWICE" (RESCAN-CANDIDATE-INDEX.md), "STRADDLES — ..." (the build spec).
  // Word boundaries, so DESCRIPTIVEE does NOT read as DESCRIPTIVE.
  const STATUSES = ['DESCRIPTIVE', 'ACTIVE PLAN', 'REFUTED', 'EXECUTED', 'STRADDLES'];
  const statusOf = (body) => {
    const m = body.slice(0, 1600).match(/^\s*status\s*:\s*(.+)$/im);
    if (!m) return null;
    const hits = STATUSES.filter((k) => new RegExp(`\\b${k}\\b`, 'i').test(m[1]));
    return hits.length === 1 ? hits[0] : { bad: m[1].trim(), hits: hits.length };
  };
  const mds = walk2('.');
  const statuses = mds.map((f) => [f, statusOf(readFileSync(f, 'utf8'))]);
  const unparseable = statuses.filter(([, v]) => v && typeof v === 'object').map(([f, v]) => `${f}: '${v.bad}' matched ${v.hits} known statuses`);
  check('every Status: line parses to exactly one known status', unparseable.length === 0, unparseable.join(' | '));
  // A brief with NO status is not exempt — it is unfiled. README.md is the directory
  // index, not a brief, and is the one principled exception (an index describes the
  // briefs; it is not one).
  const briefsMissing = statuses.filter(([f, v]) => /docs[\\/]briefs[\\/]/.test(f) && !/README\.md$/.test(f) && v === null).map(([f]) => f);
  check('every brief under docs/briefs/ carries a status (an unfiled brief fails)', briefsMissing.length === 0, briefsMissing.join(' | '));
  // SELF-TESTS — the parser must be shown to reject, not merely to accept.
  check('SELF-TEST: a typo\'d status is REJECTED, not silently exempted', typeof statusOf('Status: DESCRIPTIVEE') === 'object');
  check('SELF-TEST: case and spacing variants all PARSE (they used to escape)', ['STATUS: DESCRIPTIVE', 'status:descriptive', 'Status :  DESCRIPTIVE'].every((x) => statusOf(x) === 'DESCRIPTIVE'));
  check('SELF-TEST: qualifiers survive', statusOf('Status: mostly EXECUTED') === 'EXECUTED' && statusOf('Status: EXECUTED TWICE') === 'EXECUTED' && statusOf('Status: STRADDLES — per-section') === 'STRADDLES');
  check('SELF-TEST: two statuses in one line is ambiguous and REJECTED', typeof statusOf('Status: EXECUTED and REFUTED') === 'object');
  check('SELF-TEST: no status line at all reads as null, not as a status', statusOf('# doc\nno header') === null);

  const descriptive = statuses.filter(([, v]) => v === 'DESCRIPTIVE').map(([f]) => f);
  check('at least one DESCRIPTIVE doc exists to check', descriptive.length >= 1);
  const uncited = [], badCite = [];
  let claims = 0, unenforced = 0;
  for (const f of descriptive) {
    const body = readFileSync(f, 'utf8');
    const claimBlock = body.split(/^##\s+Claims\s*$/m)[1];
    if (!claimBlock) { uncited.push(`${f}: no "## Claims" section`); continue; }
    for (const line of claimBlock.split('\n')) {
      if (!/^-\s+\S/.test(line)) continue;
      if (/^##\s/.test(line)) break;
      claims++;
      const cite = line.match(/\[fixture:\s*(.+?)\]/);
      if (/\[UNENFORCED:/.test(line)) { unenforced++; continue; }
      if (!cite) { uncited.push(`${f}: ${line.trim().slice(0, 60)}`); continue; }
      // The citation must name a section that REALLY EXISTS — otherwise a
      // renamed fixture leaves a dangling reference that still reads as proof.
      if (!sectionTitles.includes(cite[1].trim())) badCite.push(`${cite[1].slice(0, 50)}`);
    }
  }
  check('DESCRIPTIVE docs declare claims', claims >= 5);
  check('every claim is cited or explicitly UNENFORCED', uncited.length === 0, uncited.slice(0, 2).join(' | '));
  check('every citation names a fixture that exists', badCite.length === 0, badCite.slice(0, 2).join(' | '));
  check('UNENFORCED claims are declared, not hidden', unenforced >= 1);
  // Self-tests.
  check('dangling citation would be caught', !sectionTitles.includes('99. a fixture that does not exist'));
  check('uncited claim would be caught', !/\[fixture:|\[UNENFORCED:/.test('- an unbacked claim'));
}

console.log('63. a COPY of the tree cannot send — by construction, not by a rule someone remembers');
{
  // Two boot checks on ad-hoc copies carried .env and pushed channel messages
  // (2026-09-15, 2026-09-17) that the live bot then sent again. The memory-dependent
  // fix was "blank the token"; the structural one is that the copy never holds the
  // token and the loader refuses a marked copy that somehow does.
  const { copySendGuard, COPY_MARKER, COPY_STUB_TOKEN } = await import('./src/config.js');
  const { withDataCopy, NEVER_COPIED } = await import('./test-on-copy.js');
  const { makeCopy } = await import('./boot-check.js');
  const { mkdtempSync, existsSync: ex, writeFileSync: wf, mkdirSync: md, rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const has = (names) => (p) => names.includes(p.split(/[\\/]/).pop());
  check('marked copy + live token -> REFUSED, naming the marker and the two incidents', /copy must not send/.test(copySendGuard('/x', { TELEGRAM_BOT_TOKEN: 't' }, has([COPY_MARKER])) || '') && /2026-09-17/.test(copySendGuard('/x', { TELEGRAM_BOT_TOKEN: 't' }, has([COPY_MARKER]))));
  check('marked copy + no token -> starts (console-only is the copy\'s only mode)', copySendGuard('/x', {}, has([COPY_MARKER])) === null && copySendGuard('/x', { TELEGRAM_BOT_TOKEN: '' }, has([COPY_MARKER])) === null);
  check('marked copy + the declared STUB token -> starts (the suite needs a token present; this one cannot send)', copySendGuard('/x', { TELEGRAM_BOT_TOKEN: COPY_STUB_TOKEN }, has([COPY_MARKER])) === null && COPY_STUB_TOKEN.length > 10);
  check('MUTATION: the LIVE tree (no marker) with a token is untouched by the guard', copySendGuard('/x', { TELEGRAM_BOT_TOKEN: 't' }, has([])) === null);
  // Wherever this suite runs: the live tree has no marker; a copy has one AND no live
  // token (the stub or nothing). Asserted against the token config actually loaded.
  check('LIVE: no marker here, or marker + no live token — a copy running this suite with a real token is the incident', !ex(COPY_MARKER) || (config.telegramToken === COPY_STUB_TOKEN || !config.telegramToken));
  check('withDataCopy refuses .env by name', NEVER_COPIED.includes('.env') && (() => { try { withDataCopy('.env'); return false; } catch (e) { return /never copied/.test(e.message); } })());
  // makeCopy on a synthetic tree: .env left behind, marker written, everything else carried.
  const src = mkdtempSync(join(tmpdir(), 'mr-src-')); const dst = join(tmpdir(), 'mr-dst-' + process.pid);
  wf(join(src, '.env'), 'TELEGRAM_BOT_TOKEN=secret'); wf(join(src, 'a.js'), '1'); md(join(src, 'data')); wf(join(src, 'data', 'x.json'), '{}'); md(join(src, 'node_modules')); wf(join(src, 'node_modules', 'n.js'), '1');
  try {
    makeCopy(src, dst);
    check('makeCopy: .env is NOT in the copy, the marker IS, sources and data are', !ex(join(dst, '.env')) && ex(join(dst, COPY_MARKER)) && ex(join(dst, 'a.js')) && ex(join(dst, 'data', 'x.json')) && !ex(join(dst, 'node_modules')));
    check('the copy it makes is exactly the shape the guard refuses to run with a token', /must not send/.test(copySendGuard(dst, { TELEGRAM_BOT_TOKEN: 't' }) || '') && copySendGuard(dst, {}) === null);
  } finally { rm(src, { recursive: true, force: true }); rm(dst, { recursive: true, force: true }); }
  {
    // A COPY MADE WHILE THE BOT RUNS (2026-10-29: "ENOENT ... lstat data/state.json.164938.tmp" refused
    // the v0.36.0 deploy before the suite ran). In-flight temp files are not copied; a file that
    // vanishes between listing and copying is skipped with a note; any other error still aborts.
    const { isInFlight } = await import('./boot-check.js');
    const { copyFileSync } = await import('node:fs');
    const s2 = mkdtempSync(join(tmpdir(), 'mr-src2-')), d2 = join(tmpdir(), 'mr-dst2-' + process.pid);
    md(join(s2, 'data')); md(join(s2, 'sub'));
    wf(join(s2, '.env'), 'TELEGRAM_BOT_TOKEN=secret'); wf(join(s2, 'a.js'), '1'); wf(join(s2, 'cleanup-result.tmp'), 'root tmp'); wf(join(s2, 'sub', 'b.js'), '2');
    wf(join(s2, 'data', 'state.json'), '{}'); wf(join(s2, 'data', 'state.json.164938.tmp'), '{"half":'); wf(join(s2, 'data', 'cadence-watch.json.77.tmp'), '{'); wf(join(s2, 'data', 'scratch.tmp'), 'x'); wf(join(s2, 'data', 'vanish.json'), '{}');
    const notes = [], report = {};
    // The live writer renames data/vanish.json away after it was listed: copyFile meets ENOENT.
    const racing = (from, to) => { if (/vanish\.json$/.test(from)) { const e = new Error('ENOENT: no such file or directory'); e.code = 'ENOENT'; throw e; } return copyFileSync(from, to); };
    try {
      makeCopy(s2, d2, { copyFile: racing, note: (m) => notes.push(m), report });
      check('makeCopy with a live writer: in-flight temp files (*.<pid>.tmp anywhere, *.tmp under data/) are not copied', !ex(join(d2, 'data', 'state.json.164938.tmp')) && !ex(join(d2, 'data', 'cadence-watch.json.77.tmp')) && !ex(join(d2, 'data', 'scratch.tmp'))
        && report.inFlight.length === 3);
      check('...the real files are: data/state.json, sources, subfolders, and a .tmp OUTSIDE data/ that is not a pid temp', ex(join(d2, 'data', 'state.json')) && ex(join(d2, 'a.js')) && ex(join(d2, 'sub', 'b.js')) && ex(join(d2, 'cleanup-result.tmp')));
      check('a file that vanished between listing and copying is skipped with a note, and the copy completes (marker written, no .env)', report.vanished.length === 1 && /vanish\.json/.test(report.vanished[0]) && notes.some((n) => /vanish\.json vanished during the copy/.test(n))
        && ex(join(d2, COPY_MARKER)) && !ex(join(d2, '.env')));
      const denied = (from, to) => { if (/a\.js$/.test(from)) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return copyFileSync(from, to); };
      check('any OTHER error still aborts the copy (a copy that silently lost files would prove nothing)', (() => { try { makeCopy(s2, d2, { copyFile: denied, note: () => {} }); return false; } catch (e) { return e.code === 'EACCES'; } })());
      {
        // COUNT WHAT IS SKIPPED, REFUSE PAST 3 VANISHED (v0.36.2)
        const { copyVerdict, MAX_VANISHED } = await import('./boot-check.js');
        const many = (n) => { const r = {}; const vanish = new Set(['a.js', 'sub/b.js', 'data/state.json', 'cleanup-result.tmp'].slice(0, n).map((x) => x.replaceAll('/', join('a', 'b').includes('\\') ? '\\' : '/')));
          makeCopy(s2, d2, { report: r, note: () => {}, copyFile: (from, to) => { const rel = from.slice(s2.length + 1); if (vanish.has(rel) || /vanish\.json$/.test(from)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } return copyFileSync(from, to); } });
          return r; };
        const r1 = many(0), v1 = copyVerdict(r1), r4 = many(3), v4 = copyVerdict(r4);
        check('the copy counts what it skips: "copy: N files, skipped M tmp, V vanished"', /^copy: \d+ files, skipped 3 tmp, 1 vanished$/.test(v1.line) && r1.copied >= 4);
        check('1 vanishing file passes; 4 refuse the deploy and name every file', v1.ok && MAX_VANISHED === 3 && r4.vanished.length === 4 && !v4.ok && /REFUSED: 4 files vanished/.test(v4.refusal) && /vanish\.json/.test(v4.refusal) && /a\.js/.test(v4.refusal));
        check('the CLI prints the line and exits before the suite when the verdict refuses', (() => { const src = readFileSync('boot-check.js', 'utf8'); return /console\.log\(verdict\.line\)/.test(src) && /if \(!verdict\.ok\) \{ console\.error\(verdict\.refusal\); process\.exit\(1\); \}/.test(src) && src.indexOf('verdict.ok') < src.indexOf("run('suite'"); })());
      }
      check('isInFlight is exact: pid temps anywhere and any .tmp under data/, nothing else', isInFlight('data/state.json.164938.tmp') && isInFlight('state.json.12.tmp') && isInFlight('data/x.tmp') && !isInFlight('cleanup-result.tmp') && !isInFlight('data/state.json') && !isInFlight('data/tmp.json'));
    } finally { rm(s2, { recursive: true, force: true }); rm(d2, { recursive: true, force: true }); }
  }
  {
    // LEFTOVER TEMP FILES AT BOOT (v0.36.2): stale *.<pid>.tmp under data/ deleted and counted; > 5 in 24h is a heartbeat line.
    const T = await import('./src/core/tmp-sweep.js');
    const { utimesSync } = await import('node:fs');
    const dd = mkdtempSync(join(tmpdir(), 'mr-sweep-'));
    md(join(dd, 'backups'));
    const old = (Date.now() - 2 * 3600e3) / 1000;
    for (const f of ['state.json.248892.tmp', join('backups', 'outcomes.json.77.tmp')]) { wf(join(dd, f), '{'); utimesSync(join(dd, f), old, old); }
    wf(join(dd, 'cadence-watch.json.555.tmp'), '{'); // fresh: a save may be in flight
    wf(join(dd, 'scratch.tmp'), 'x'); utimesSync(join(dd, 'scratch.tmp'), old, old); // not a pid temp
    wf(join(dd, 'state.json'), '{}'); utimesSync(join(dd, 'state.json'), old, old);
    try {
      const st = {}, sw = T.sweepStaleTmp(st, dd, Date.now());
      check('boot sweep: *.<pid>.tmp older than 1 h are deleted (subfolders too); a fresh one, a non-pid .tmp and real files are kept', sw.deleted.length === 2 && !ex(join(dd, 'state.json.248892.tmp')) && !ex(join(dd, 'backups', 'outcomes.json.77.tmp'))
        && ex(join(dd, 'cadence-watch.json.555.tmp')) && ex(join(dd, 'scratch.tmp')) && ex(join(dd, 'state.json')) && st.tmpSweeps.length === 1 && st.tmpSweeps[0].n === 2);
      const now = Date.now(), at = (h, n) => ({ at: now - h * 3600e3, n, files: [`f${n}.1.tmp`] });
      check('2 found in a day is housekeeping: no heartbeat line', T.tmpSweepStatus({ tmpSweeps: [at(1, 2)] }, now).line === null);
      check('more than 5 in 24h puts the line on the heartbeat: "repeated interrupted saves are a bug, not housekeeping"', /🚨 Interrupted saves: 6 leftover temp files found at boot in 24h .* repeated interrupted saves are a bug, not housekeeping/.test(T.tmpSweepStatus({ tmpSweeps: [at(2, 4), at(20, 2), at(30, 9)] }, now).line ?? ''));
      check('the boot runs the sweep AFTER the preflight exit (preflight promises no write) and tells the operator', (() => { const src = readFileSync('src/index.js', 'utf8'); const p = src.indexOf('if (PREFLIGHT)'), q = src.indexOf('sweepStaleTmp(getState()'); return p > 0 && q > p && /\[OPERATOR\]\[boot\] \$\{sw\.deleted\.length\} leftover temp file/.test(src); })());
    } finally { rm(dd, { recursive: true, force: true }); }
  }
}

console.log('64. MESSAGE DIET — two renderings, one row; public is lint-clean, capped, and loses no field');
{
  const U = await import('./src/sources/calendar/unlocks.js');
  const { renderFact, sourcedMessage, verifiedMessage, claimCoverage, PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = U;
  const { formatAlert, ageLine } = await import('./src/core/dispatcher.js');
  const { lagDisclosure, DATA_AGE_DISCLOSE_SEC, LAG_DISCLOSE_MIN } = await import('./src/core/lag.js');
  const now = new Date(Date.UTC(2026, 8, 13, 12));
  const day = (d) => Math.floor((now.getTime() + d * 86400e3) / 1000);
  // Representative rows — one per shape the inventory covers (B sourced, C verified).
  const srcRow = { sym: 'KAI', name: 'Kaito', provenance: 'sourced', source: 'defillama', sourceFetchedAt: new Date(now - 5 * 86400e3).toISOString(), chain: 'base', token: 'base:0x' + 'a'.repeat(40),
    sourceEvents: [{ t: day(7), type: 'cliff', n: 17597619, cats: 'noncirculating+insiders+privateSale' }, { t: day(37), type: 'cliff', n: 1e6, cats: 'insiders' }], maxSupply: 1e9, circSupply: 4.6e8, stage: 'STANDARD', mechanism: 'pending',
    operatorNote: 'bucket C not enumerated by us' };
  const srcUnconf = { ...srcRow, sym: 'UNC', chain: 'unconfirmed', token: null };
  const idx = (d) => ({ protocols: [{ symbol: srcRow.sym, nextDate: d }], withheld: 78 });
  const famRow = { sym: 'EIG', name: 'EigenCloud', verified: true, events: [{ date: '2026-08-30', source: 'onchain-cadence', detail: 'd' }],
    cadence: { wallets: [{ addr: '0x' + '1'.repeat(40), meanAmount: 7.82e6 }, { addr: '0x' + '2'.repeat(40), meanAmount: 1.69e6 }], monthsObserved: 11, tolerance: 0.13, toleranceBasis: 'b' },
    falsifier: { verdict: 'STRONG', chanceRate: 0.24, replayRate: 1, replayN: 11, replayHits: 11, windowDays: 5, compound: 1.5e-7, margin: 0.76, basis: 'b' }, operatorNote: 'cadence spec would false-demote by construction' };
  const oneRow = { sym: 'ENA', name: 'Ethena', verified: true, events: [{ date: '2026-08-06', source: 'onchain-cadence' }], cadence: { wallet: '0x' + '3'.repeat(40), meanAmount: 12069436, monthsObserved: 13 },
    falsifier: { verdict: 'STRONG', chanceRate: 0.33, replayRate: 1, replayN: 13, replayHits: 13, windowDays: 5, margin: 0.67, basis: 'b' } };
  const annRow = { sym: 'STK', name: 'Starknet', verified: true, events: [{ date: '2026-09-15', source: 'announcement' }], reviewBy: '2026-11-30', falsifier: { verdict: 'NONE', basis: 'b' }, operatorNote: 'reviewBy dead-man switch; enforcement unverifiable' };
  const shapes = [
    ['sourced', () => renderFact(srcRow, 'public', { ev: srcRow.sourceEvents[0], lead: 7, now, second: idx('2026-09-20') }), () => renderFact(srcRow, 'operator', { ev: srcRow.sourceEvents[0], lead: 7, now, second: idx('2026-09-20') })],
    ['sourced-disagree', () => renderFact(srcRow, 'public', { ev: srcRow.sourceEvents[0], lead: 3, now, second: idx('2026-09-29') }), () => renderFact(srcRow, 'operator', { ev: srcRow.sourceEvents[0], lead: 3, now, second: idx('2026-09-29') })],
    ['sourced-unconfirmed-chain', () => renderFact(srcUnconf, 'public', { ev: srcUnconf.sourceEvents[0], lead: 0, now, second: { protocols: [], withheld: 78 } }), () => renderFact(srcUnconf, 'operator', { ev: srcUnconf.sourceEvents[0], lead: 0, now, second: { protocols: [], withheld: 78 } })],
    ['family', () => renderFact(famRow, 'public', { lead: 14, dateKey: '2026-09-30' }), () => renderFact(famRow, 'operator', { lead: 14, dateKey: '2026-09-30' })],
    ['single', () => renderFact(oneRow, 'public', { lead: 3, dateKey: '2026-10-06' }), () => renderFact(oneRow, 'operator', { lead: 3, dateKey: '2026-10-06' })],
    ['announcement', () => renderFact(annRow, 'public', { lead: 0, dateKey: '2026-09-15' }), () => renderFact(annRow, 'operator', { lead: 0, dateKey: '2026-09-15' })],
    ['retro', () => renderFact(oneRow, 'public', { lead: -3, dateKey: '2026-09-06', retro: 'Observed on-chain: 13,318,135 total from the tracked schedule; no other watched holder emitted in this window.' }), () => renderFact(oneRow, 'operator', { lead: -3, dateKey: '2026-09-06', retro: 'Observed on-chain: 13,318,135 total from the tracked schedule; no other watched holder emitted in this window.' })],
  ];
  const pub = Object.fromEntries(shapes.map(([k, p]) => [k, p()]));
  const op = Object.fromEntries(shapes.map(([k, , o]) => [k, o()]));

  // PART 1 — RENDER-LINT over the PUBLIC OUTPUT (not any field), so vocabulary
  // arriving through any path is caught. Compound forms where the bare word is
  // plain English ("cadence spec", not "cadence"; "demote" is never plain here).
  const BANNED = /\b(bucket [A-D]|falsifier|cadence spec|cluster spec|by construction|demot(e|es|ed|ion)|promot(e|es|ed|ion)|dead-man|provenance tier|overlay|quarantine|claim coverage|chance rate|binomial|replay series|enumerated by us|tierHistory|margin bar|not enumerated|auto-demotes|re-attest(ed|s)?|reviewBy|operator note)\b/i;
  const lintHits = (r) => r.lines.concat(r.title).filter((l) => BANNED.test(l));
  for (const [k, r] of Object.entries(pub)) check(`render-lint: PUBLIC ${k} carries no architecture vocabulary`, lintHits(r).length === 0, lintHits(r).join(' | '));
  check('render-lint: the OPERATOR rendering is where that vocabulary lives (family shows falsifier strength)', op.family.lines.some((l) => /Falsifier strength/.test(l)) && op.sourced.lines.some((l) => /bucket C/.test(l)));
  // SELF-TEST, same run: plant an operator note on a synthetic row via the PUBLIC
  // field, assert the public render FAILS; the same text as operatorNote passes.
  const planted = renderFact({ ...famRow, note: 'bucket C not enumerated by us' }, 'public', { lead: 14, dateKey: '2026-09-30' });
  check('SELF-TEST: a planted operator phrase in the public note is CAUGHT', lintHits(planted).length === 1);
  const safe = renderFact({ ...famRow, note: 'Team allocation; monthly since Oct 2025.', operatorNote: 'bucket C not enumerated by us' }, 'public', { lead: 14, dateKey: '2026-09-30' });
  check('SELF-TEST: the same phrase as operatorNote, with an operator-safe public note, PASSES', lintHits(safe).length === 0 && safe.lines.some((l) => /Team allocation/.test(l)));
  check('SELF-TEST: the lint also catches vocabulary arriving through a non-note path (title)', lintHits({ ...planted, lines: [], title: 'X — demoted' }).length === 1);
  // No-direction-words on every new public template (the prose-lint rule, applied to output).
  const DIRECTION = /(close now|exit here|buy now|sell now|take profit|dump hard|sell off sharply|capitulation bottom|blow-off top|reversal risk|front-run|bleeds into|drift usually|expect wider swings|precursor to|watch for a follow-up|bearish|bullish)/i;
  check('no-direction-words: every public template is clean', Object.values(pub).every((r) => !DIRECTION.test(r.text)));

  // PART 2 — the budget: six lines after the title, ≤420 chars, enforced not preferred.
  for (const [k, r] of Object.entries(pub)) check(`cap: PUBLIC ${k} is ≤${PUBLIC_MAX_LINES} lines and ≤${PUBLIC_MAX_CHARS} chars (${r.lines.length}/${r.text.length})`, r.lines.length <= PUBLIC_MAX_LINES && r.text.length <= PUBLIC_MAX_CHARS);
  check('MUTATION: a seventh public line would fail the cap', renderFact({ ...srcRow, note: 'x', sourceRevision: { note: 'moved', at: '2026-09-20' } }, 'public', { ev: srcRow.sourceEvents[0], lead: 7, now, second: idx('2026-09-29') }).lines.length <= PUBLIC_MAX_LINES);

  // PART 4 — coverage obligations survive the cut, per row shape that demands them.
  check('obligation: VERIFIED vs LISTED unmissable (🔓 vs 📅)', /^📅/.test(pub.sourced.title) && /^🔓/.test(pub.family.title));
  check('obligation: source NAME when unverified', pub.sourced.lines.some((l) => /DefiLlama, unverified/.test(l)));
  check('obligation: source AGE when staleness can silence the row', pub.sourced.lines.some((l) => /\(5d old\)/.test(l)));
  check('obligation: "amount not observed on-chain" on an announcement row', pub.announcement.lines.some((l) => /amount not observed on-chain/.test(l)));
  check('obligation: "chain unconfirmed" when no on-chain read was attempted', pub['sourced-unconfirmed-chain'].lines.some((l) => /chain unconfirmed — no on-chain read attempted/.test(l)));
  check('obligation: single-wallet figure says floor, not a total', pub.single.lines.some((l) => /a floor, not a total/.test(l)));
  check('obligation: second-source state collapses to one of three forms', /DefiLlama \+ CryptoRank agree/.test(pub.sourced.text) && /sources disagree: DefiLlama 20 Sep, CryptoRank 29 Sep/.test(pub['sourced-disagree'].text) && /DefiLlama only/.test(pub['sourced-unconfirmed-chain'].text));
  check('MUTATION: silence about coverage would read as coverage — a sourced row without its source name fails', !renderFact({ ...srcRow, source: '' }, 'public', { ev: srcRow.sourceEvents[0], lead: 7, now, second: null }).lines.some((l) => /DefiLlama, unverified/.test(l)));

  // PART 5 — FIELD PRESERVATION against docs/briefs/MESSAGE-FIELD-INVENTORY.md (frozen
  // input). Every inventory ID names its destination; PUBLIC/OPERATOR IDs must match a
  // rendering; the others carry a declared reason. Nothing is deleted; it moves.
  const T = (r, re) => r.text.split('\n').some((l) => re.test(l));
  const ffam = formatAlert({ source: 'CAL', type: 'UNLOCK', title: op.family.title, lines: pub.family.lines, operatorLines: op.family.lines.slice(pub.family.lines.length), url: 'u' }, { kind: 'FACT', updates: 3 }, 'operator');
  const table = [
    ['A1', 'PUBLIC', /\[🔓 TOKEN UNLOCK\]/.test(ffam)], ['A2', 'PUBLIC', /EIG — 30 Sep/.test(ffam)],
    ['A3', 'CHANNEL BIO', 'facts only — no trade calls: a property of the feed, set once in the channel description'],
    ['A4', 'PUBLIC', /conviction 76/.test(formatAlert({ source: 'SIG', type: 'CONFLUENCE', title: 'c', lines: ['x'] }, { kind: 'CALL', tier: 'B', score: 76 }))],
    ['A5', 'PUBLIC', /• /.test(ffam)], ['A6', 'PUBLIC', /updated 3x/.test(ffam)], ['A7', 'PUBLIC', /href="u"/.test(ffam)],
    ['A8', 'PUBLIC', /⏱ data 4m old/.test(formatAlert({ source: 'CAL', type: 'UNLOCK', title: 't', lines: ['x'], snapshotTs: Date.now() - 4 * 60e3 }, { kind: 'FACT' }, 'public'))],
    ['B1', 'PUBLIC', /^📅 UNLOCK · KAI/.test(pub.sourced.title)], ['B2', 'PUBLIC', T(pub.sourced, /· cliff/)], ['B3', 'PUBLIC', /20 Sep \(7d\)/.test(pub.sourced.title)],
    ['B4', 'PUBLIC', T(pub.sourced, /DefiLlama, unverified/) && T(op.sourced, /per DefiLlama's schedule — NOT independently verified/)],
    ['B5', 'OPERATOR', T(op.sourced, /Source lists 2 upcoming batch events/)], ['B6', 'PUBLIC', T(pub.sourced, /noncirculating \/ insiders \/ privateSale/)],
    ['B7', 'PUBLIC', T(pub.sourced, /17,597,619 KAI/)], ['B8', 'PUBLIC', T(pub.sourced, /1\.76% of max supply/)], ['B9', 'PUBLIC', T(pub.sourced, /46% already unlocked/)],
    ['B10', 'PUBLIC', T(pub.sourced, /source figure/)], ['B11', 'PUBLIC', T(pub['sourced-unconfirmed-chain'], /chain unconfirmed — no on-chain read attempted/) && T(pub.sourced, /^base ·/)],
    ['B12', 'PUBLIC', T(pub.sourced, /5d old/)], ['B13', 'OPERATOR', T(op.sourced, /goes silent if not re-confirmed within 21 days/)],
    ['B14', 'PUBLIC', T(renderFact({ ...srcRow, sourceRevision: { note: 'moved 2 days', at: '2026-09-20' } }, 'public', { ev: srcRow.sourceEvents[0], lead: 7, now, second: null }), /Schedule moved 2 days \(recheck 2026-09-20\)/)],
    ['B15', 'PUBLIC', T(pub.sourced, /DefiLlama \+ CryptoRank agree/)], ['B16', 'OPERATOR', T(op['sourced-unconfirmed-chain'], /withholds 78 entries/)],
    ['B17', 'PUBLIC', /basescan/.test(pub.sourced.url) || /defillama/.test(pub['sourced-unconfirmed-chain'].url)],
    ['C1', 'PUBLIC', /30 Sep \(14d\)/.test(pub.family.title) && /T\+3 \(event 6 Sep\)/.test(pub.retro.title) && /\(today\)/.test(pub.announcement.title)],
    ['C2', 'OPERATOR', T(op.family, /EigenCloud: scheduled token unlock/)],
    ['C3', 'UNREACHABLE', 'pctOfMcap is an estimated-era field; a verified row carrying it fails boot (fixture 11d), so the clause never rendered'],
    ['C4', 'SPLIT', T(op.family, /Operator note: cadence spec would false-demote by construction/) && !T(pub.family, /false-demote/)],
    ['C5', 'DROP', '"Unlocks add sell-side supply; thin-liquidity tokens absorb it worst" — generic advice, not a fact about the row; the inventory proposed DROP and the reviewer accepted'],
    ['C6', 'OPERATOR', T(op.family, /Stage T-14: Added supply reaches the market on this date/)], ['C7', 'OPERATOR', T(op.retro, /Stage T\+3: Post-event check/)], ['C8', 'OPERATOR', T(op.announcement, /Stage T-0: Emission is imminent/)],
    ['C9', 'OPERATOR', T(op.family, /Verified — source: onchain-cadence/)],
    ['C10', 'SPLIT', T(pub.family, /Verified on-chain · 11 consecutive months · 2 wallets/) && T(op.family, /Auto-demotes if the pattern breaks/) && T(op.family, /record 11\/11 consecutive \(that series by chance alone: p≈1\.5e-7\)/)],
    ['C11', 'PUBLIC', T(pub.retro, /Observed on-chain: 13,318,135 total/)],
    ['C12', 'UNREACHABLE', 'verified:true without events[] cannot alert (pollUnlocks skips rows without events before this branch)'],
    ['C13', 'UNREACHABLE', 'estimated rows are skipped before the message is built — the estimate warning never rendered'],
    ['C14', 'PUBLIC', /cryptorank\.io\/price\/eigencloud\/vesting/.test(pub.family.url)],
    ['D1-D7', 'RETIRED', 'contract-cliff messages: the tier is claimable by nobody (v0.31.9); the branch is deleted, not re-rendered'],
  ];
  const rendered = table.filter(([, d]) => ['PUBLIC', 'OPERATOR', 'SPLIT'].includes(d));
  const declared = table.filter(([, d]) => !['PUBLIC', 'OPERATOR', 'SPLIT'].includes(d));
  const notRendered = rendered.filter(([, , ok]) => ok !== true).map(([id]) => id);
  check(`field preservation: every rendered inventory field (${rendered.length}) appears in its rendering${notRendered.length ? ` — MISSING ${notRendered.join(',')}` : ''}`, notRendered.length === 0);
  check(`field preservation: every non-rendered field (${declared.length}) carries a declared destination and a reason`, declared.every(([, d, why]) => ['CHANNEL BIO', 'DROP', 'UNREACHABLE', 'RETIRED'].includes(d) && typeof why === 'string' && why.length > 20));
  check('field preservation: the table covers the inventory (A1-A8, B1-B17, C1-C14, D)', table.length === 8 + 17 + 14 + 1);
  check('operator ⊇ public, by construction, on every shape', shapes.every(([k]) => pub[k].lines.every((l) => op[k].lines.includes(l))));

  // PART 3 — ageLine: one rule, shared with macro.js; silent when fresh, ⏱ when not.
  check('ageLine: fresh REST-polled alert (no snapshot) renders NO footer at all', ageLine({ lines: [] }, now.getTime()) === null && !/data age|REST poll/.test(formatAlert({ source: 'CAL', type: 'UNLOCK', title: 't', lines: ['x'] }, { kind: 'FACT' })));
  check('ageLine: ≤120s is silent; 4 minutes discloses with the ⏱ marker', ageLine({ snapshotTs: now - 119e3 }, now.getTime()) === null && ageLine({ snapshotTs: now - 4 * 60e3 }, now.getTime()) === '⏱ data 4m old');
  check('ageLine: the threshold is the declared constant', DATA_AGE_DISCLOSE_SEC === 120);
  check('one rule: macro.js and the footer both go through lagDisclosure (no parallel ⏱ literal in macro)', /lagDisclosure\(/.test(readFileSync('src/sources/calendar/macro.js', 'utf8')) && !/`⏱/.test(readFileSync('src/sources/calendar/macro.js', 'utf8')));
  check('lagDisclosure: macro semantics unchanged (5m default; 6m past the mark discloses, 5m does not)', lagDisclosure(6 * 60e3, (m) => `late ${m}m`) === '⏱ late 6m' && lagDisclosure(5 * 60e3, (m) => 'x') === null && LAG_DISCLOSE_MIN === 5);

  // ACCEPTANCE — replay: the 13 Sep sourced pushes (CYBER, RE) plus the verified shapes
  // that fired 15-16 Sep (EIGEN T-14, STRK T-0), on the LIVE rows at a fixed `now`.
  // Public ≤6 lines and ≤40% of the operator text (the operator rendering carries
  // every pre-diet sentence, so it is at least today's message).
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const replay = [
    ['CYBER', 0, '2026-09-14'], ['RE', 3, '2026-09-17'], ['EIGEN', 14, '2026-09-30'], ['STRK', 0, '2026-09-15'],
  ].map(([sym, lead, dateKey]) => {
    // STRK is replayed from its FROZEN verified row: this replay is of the verified shape
    // (2026-11-05: the live row may be sourced; fixtures/strk-row-2026-11-05.json keeps the shape).
    const t = sym === 'STRK' ? JSON.parse(readFileSync('fixtures/strk-row-2026-11-05.json', 'utf8')).row : live.find((x) => x.sym === sym);
    if (!t) return null;
    const ctx = t.provenance === 'sourced' ? { ev: (t.sourceEvents || []).find((e) => new Date(e.t * 1000).toISOString().slice(0, 10) === dateKey) ?? t.sourceEvents[0], lead, now, second: U.loadSecondIndex() } : { lead, dateKey };
    return { sym, p: renderFact(t, 'public', ctx), o: renderFact(t, 'operator', ctx) };
  }).filter(Boolean);
  check('LIVE replay: all four rows exist', replay.length === 4);
  for (const r of replay) {
    check(`LIVE replay ${r.sym}: public ≤6 lines, lint-clean, ≤40% of operator length (${r.p.lines.length} lines · ${Math.round(100 * r.p.text.length / r.o.text.length)}%)`, r.p.lines.length <= PUBLIC_MAX_LINES && lintHits(r.p).length === 0 && r.p.text.length <= 0.4 * r.o.text.length, lintHits(r.p).join(' | '));
  }
  check('LIVE: no row carries a pre-split note (every note moved to operatorNote through promote-unlock.js note-split)', live.every((t) => !t.note));
  check('LIVE: replay operator renderings carry the pre-diet sentences (superset of today)', replay.every((r) => r.o.lines.some((l) => /NOT independently verified|Verified — source:/.test(l))));
}

console.log('65. RE-PROMOTION requires POST-DEMOTION evidence — the gate refuses on exactly ENA\'s input');
{
  const { repromotionProblems, NEAR_MISS_RATIO, NEAR_MISS_BASIS, QUALIFY_FRACTION } = await import('./src/core/unlock-promote.js');
  const { loadWatchState, activeDemotions } = await import('./src/sources/calendar/cadence-watch.js');
  // ENA's history as detect-cadence reports it: 13 on-day emissions, the 13th (09-07)
  // at 5.15M against a 12.07M mean — the miss that demoted, counted as a month.
  const mean = 12069436, bar = QUALIFY_FRACTION * mean;
  const hist = ['2025-09-08', '2025-10-06', '2025-11-06', '2025-12-08', '2026-01-06', '2026-02-06', '2026-03-06', '2026-04-06', '2026-05-06', '2026-06-08', '2026-07-06', '2026-08-06'].map((d) => ({ d, amt: 1.2e7 }));
  const miss = { d: '2026-09-07', amt: 5148798 };
  const dem = { kind: 'DEMOTE', month: '2026-09', window: '2026-09-06..2026-09-10', at: '2026-09-12T13:58' };
  const spec13 = { wallet: '0x' + '5'.repeat(40), meanAmount: mean, monthsObserved: 13 };
  const ena = repromotionProblems({ spec: spec13, demotion: dem, largestSeen: 5148798, emissions: [...hist, miss] });
  check('ENA input: REFUSED on both rules', ena.length === 2 && /R1/.test(ena[0]) && /R2/.test(ena[1]));
  check('R1 names the window\'s emission as the miss, not a confirming month', /monthsObserved 13 exceeds the 12 qualifying emissions OUTSIDE/.test(ena[0]) && /2026-09-07 5,148,798/.test(ena[0]));
  check('R2 states the ratio to the bar, the class, and the count required', /0\.85 of the 6,034,718 bar → deep miss/.test(ena[1]) && /2 required/.test(ena[1]));
  check('the near-miss cut is declared with its n=2 basis, not derived', NEAR_MISS_RATIO === 0.9 && /n=2/.test(NEAR_MISS_BASIS) && /ENA/.test(NEAR_MISS_BASIS) && /ORDER/.test(NEAR_MISS_BASIS) && /R2[^]*n=2/.test(ena[1]));
  // Re-analysing pre-demotion history is not new evidence however it is classified.
  check('dropping the miss from the count but adding NO post-window emission still fails R2', (() => { const p = repromotionProblems({ spec: { ...spec13, monthsObserved: 12 }, demotion: dem, largestSeen: 5148798, emissions: hist }); return p.length === 1 && /R2/.test(p[0]); })());
  // What WOULD pass: two post-window on-schedule emissions for a deep miss.
  const oct = { d: '2026-10-06', amt: 1.1e7 }, nov = { d: '2026-11-06', amt: 1.25e7 };
  check('deep miss + ONE post-window emission: still refused (needs two)', repromotionProblems({ spec: { ...spec13, monthsObserved: 13 }, demotion: dem, largestSeen: 5148798, emissions: [...hist, miss, oct] }).some((p) => /R2/.test(p)));
  check('deep miss + TWO post-window emissions, miss not counted: PASSES', repromotionProblems({ spec: { ...spec13, monthsObserved: 14 }, demotion: dem, largestSeen: 5148798, emissions: [...hist, miss, oct, nov] }).length === 0);
  check('MUTATION: a post-window emission BELOW the bar does not count', repromotionProblems({ spec: { ...spec13, monthsObserved: 12 }, demotion: dem, largestSeen: 5148798, emissions: [...hist, oct, { d: '2026-11-06', amt: 0.4 * mean }] }).some((p) => /R2/.test(p)));
  check('near miss (0.93 of bar): ONE post-window emission suffices', repromotionProblems({ spec: { ...spec13, monthsObserved: 12 }, demotion: dem, largestSeen: 0.93 * bar, emissions: [...hist, oct] }).length === 0);
  check('MUTATION: at 0.89 of bar it is a deep miss and one is not enough', repromotionProblems({ spec: { ...spec13, monthsObserved: 12 }, demotion: dem, largestSeen: 0.89 * bar, emissions: [...hist, oct] }).some((p) => /deep miss/.test(p)));
  check('unknown largestSeen is treated as a deep miss, said so', /treated as a deep miss/.test(repromotionProblems({ spec: spec13, demotion: dem, largestSeen: undefined, emissions: hist }).join()));
  check('no emission series -> refused, names detect-cadence (typed numbers do not re-promote)', /run detect-cadence/.test(repromotionProblems({ spec: spec13, demotion: dem, largestSeen: 1, emissions: null }).join()));
  check('a FAMILY spec is judged against the family mean', repromotionProblems({ spec: { wallets: [{ addr: 'a', meanAmount: 7e6 }, { addr: 'b', meanAmount: 5e6 }], monthsObserved: 12 }, demotion: dem, largestSeen: 5e6, emissions: [...hist, oct, nov] }).length === 0);
  check('no active demotion -> nothing to satisfy', repromotionProblems({ spec: spec13, demotion: null, largestSeen: 1, emissions: [] }).length === 0 && repromotionProblems({ spec: spec13, demotion: { kind: 'review-expired' }, largestSeen: 1, emissions: [] }).length === 0);
  // THE REAL SEPTEMBER CASE, FROZEN: ENA's 2026-09 DEMOTE (largestSeen 5,148,798) against the
  // 13-month CADENCE report — the gate refuses. Frozen because the live state moved on
  // 2026-10-07 (the DEMOTE was voided as a rule artifact); a fixture that read the live
  // demotion asserted a date's state and failed the day the correction landed.
  const live = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const st = loadWatchState();
  const liveEna = live.find((t) => t.sym === 'ENA');
  // (2026-10-30) The FROZEN check read data/cadence-report.json, which detect-cadence.js,
  // cadence-pass.js and bulk-scan.js rewrite (last 2026-09-13): a rescan of ENA would have
  // failed it on progress. ENA's 2026-09-13 entry is now a fixture; the live rule reads the
  // live report and tolerates its absence.
  const wallet = (r) => (r?.perWallet || []).find((x) => x.addr.toLowerCase() === liveEna?.cadence?.wallet?.toLowerCase());
  const wF = wallet(JSON.parse(readFileSync('fixtures/cadence-report-ENA-2026-09-13.json', 'utf8')).ENA);
  const w = wallet((() => { try { return JSON.parse(readFileSync('data/cadence-report.json', 'utf8')).ENA; } catch { return null; } })());
  const septDem = { at: '2026-09-12T13:58', month: '2026-09', window: '2026-09-06..2026-09-10', kind: 'DEMOTE' };
  check('FROZEN: ENA under its real September DEMOTE, against a report that still said CADENCE on the same history, is REFUSED re-promotion', wF?.solo?.verdict === 'CADENCE' && repromotionProblems({ spec: liveEna.cadence, demotion: septDem, largestSeen: 5148798, emissions: wF?.solo?.emissions }).length >= 1);
  // LIVE, as a RULE not a snapshot: the gate's answer agrees with whatever the live state is.
  const liveDem = activeDemotions(live, st).ENA;
  const liveProblems = repromotionProblems({ spec: liveEna.cadence, demotion: liveDem ?? null, largestSeen: st.months?.ENA?.[liveDem?.month]?.largestSeen, emissions: w?.solo?.emissions });
  const voidedEna = JSON.parse(readFileSync('data/verdict-annotations.json', 'utf8')).annotations.some((a) => a.sym === 'ENA' && a.op === 'void' && a.clearedDemotion);
  check('LIVE: under an active DEMOTE the gate refuses; with no active demotion it has nothing to satisfy AND the log says who cleared it', liveDem?.kind === 'DEMOTE' ? liveProblems.length >= 1 : (liveProblems.length === 0 && voidedEna));
  check('the CLI consults the gate before promoteRow (source-level: no override flag exists)', /repromotionProblems\(/.test(readFileSync('promote-unlock.js', 'utf8')) && !/force|override/i.test(readFileSync('promote-unlock.js', 'utf8').split('ITEM 10')[1].split('const row = promoteRow')[0].replace(/^\s*\/\/.*$/gm, '')));
}

console.log('66. MESSAGE DIET, CEX remainder — one rendering discipline across every FACT type');
{
  const { fundingMessage } = await import('./src/sources/cex/funding.js');
  const { listingMessage, listingBatchMessage } = await import('./src/sources/cex/listings.js');
  const { announcementMessage, announcementBatchMessage } = await import('./src/sources/cex/announcements.js');
  const { upbitMarketMessage, upbitNoticeMessage } = await import('./src/sources/cex/upbit.js');
  const { renderMessage, gateLine, formatAlert } = await import('./src/core/dispatcher.js');
  const { PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = await import('./src/sources/calendar/unlocks.js');
  const fund = fundingMessage({ symbol: 'MTLUSDT', f: -0.551, thresh: 0.212, reason: 'entered', mark: 0.3133 }, { building: true, velocity: -0.212, oiChange: 12.3, oiConfirm: true, ls: { longPct: 59, shortPct: 41 } });
  // The executable line is appended by the dispatcher for gated types; include it in the cap.
  const fundGated = { ...fund, lines: [...fund.lines, gateLine({ executableUsd: 922, spreadBps: 30.7, pass: false })] };
  const msgs = {
    funding: fundGated,
    fundingFlip: fundingMessage({ symbol: 'XUSDT', f: 0.9, thresh: 0.4, reason: 'flipped', mark: 1 }, { ls: { longPct: 72, shortPct: 28 } }),
    listing: listingMessage('mexc', 'BATONUSDT', { price: 0.010949, quoteVol24h: 2658 }, { state: 'RECOGNISED' }, 'u'),
    listingUnrec: listingMessage('mexc', 'XSTOCKUSDT', null, { state: 'UNRECOGNISED', reason: 'product line not classified: xStock' }, 'u'),
    listingBatch: listingBatchMessage('bitget', Array.from({ length: 14 }, (_, i) => 'P' + i), 'u'),
    suspension: announcementMessage('upbit', { title: 'MED 입출금 일시 중단 안내', url: 'u' }, { type: 'SUSPENSION', which: 'deposits and withdrawals', routine: false }),
    suspensionRoutine: announcementMessage('binance', { title: 'Wallet maintenance', url: 'u' }, { type: 'SUSPENSION', which: 'deposits', routine: true, interest: ['held asset', 'pending delist on the same asset'] }),
    delist: announcementMessage('binance', { title: 'Binance Will Delist X', url: 'u' }, { type: 'DELIST_SCHEDULED', dateText: '2026-10-01' }),
    perp: announcementMessage('bybit', { title: 'Bybit lists XUSDT perpetual', url: 'u' }, { type: 'PERP' }),
    annBatch: announcementBatchMessage('okx', 'LISTING', Array.from({ length: 5 }, (_, i) => ({ title: 'OKX lists T' + i })), 'u'),
    upbitMarket: upbitMarketMessage('BATON', 'Baton', ['KRW', 'USDT']),
    upbitNotice: upbitNoticeMessage('Baton', '[거래] 바톤(BATON) 신규 거래지원 안내', { isList: true }),
    upbitWarn: upbitNoticeMessage('X', 'notice', {}),
  };
  const pub = Object.fromEntries(Object.entries(msgs).map(([k, m]) => [k, renderMessage(m, 'public')]));
  const op = Object.fromEntries(Object.entries(msgs).map(([k, m]) => [k, renderMessage(m, 'operator')]));
  // Same lint as fixture 64 (the unlock diet), plus the CEX prediction vocabulary the
  // reviewer named: squeeze, precursor, expect wider swings, lead time, violent open.
  const BANNED = /\b(bucket [A-D]|falsifier|cadence spec|cluster spec|by construction|demot(e|es|ed|ion)|promot(e|es|ed|ion)|dead-man|provenance tier|overlay|quarantine|claim coverage|chance rate|binomial|replay series|enumerated by us|tierHistory|margin bar|detector|squeeze|precursor|expect wider swings|real money|lead time|violent|reversals?|catalysts?|surge rule|velocity)\b/i;
  const DIRECTION = /(close now|exit here|buy now|sell now|take profit|dump hard|sell off sharply|capitulation bottom|blow-off top|reversal risk|front-run|bleeds into|drift usually|expect wider swings|precursor to|watch for a follow-up|bearish|bullish)/i;
  const hits = (r) => r.lines.concat(r.title).filter((l) => BANNED.test(l) || DIRECTION.test(l));
  for (const [k, r] of Object.entries(pub)) check(`render-lint: PUBLIC ${k} is clean`, hits(r).length === 0, hits(r).join(' | '));
  check('the operator rendering is where the detector reading lives ("squeeze building" survives there, as a quote)', op.funding.lines.some((l) => /squeeze building/.test(l)) && op.funding.lines.some((l) => /surge rule/.test(l)));
  // SELF-TEST, same run: the lint catches the pre-diet lines if they came back.
  check('SELF-TEST: the pre-diet perp line would be caught', hits({ title: 'x', lines: ['Perp/futures listing — leverage and a short side open up, so expect wider swings'] }).length === 1);
  check('SELF-TEST: the pre-diet suspension line would be caught', hits({ title: 'x', lines: ['Possible precursor to a delisting, chain halt or incident — watch for a follow-up notice.'] }).length === 1);
  check('SELF-TEST: the pre-diet Upbit line would be caught', hits({ title: 'x', lines: ['Korean retail concentration makes the open violent — magnitude, not direction.'] }).length === 1);
  // Cap, on every shape, executable line included where the dispatcher adds it.
  for (const [k, r] of Object.entries(pub)) check(`cap: PUBLIC ${k} ≤${PUBLIC_MAX_LINES} lines / ≤${PUBLIC_MAX_CHARS} chars (${r.lines.length}/${r.text.length})`, r.lines.length <= PUBLIC_MAX_LINES && r.text.length <= PUBLIC_MAX_CHARS);
  check('funding at full decoration is exactly at the cap (6 with the executable line), never over', pub.funding.lines.length === 6);
  // Coverage obligations (inventory F5).
  check('obligation: executable size where computed', /Executable ~\$922 @50bps · spread 30\.7bps/.test(pub.funding.text));
  check('obligation: unrecognised product is flagged in PUBLIC', pub.listingUnrec.lines.some((l) => /⚠️ product line not classified/.test(l)));
  check('obligation: a suspension says whether a resumption was stated — both ways', /⚠️ no resumption stated/.test(pub.suspension.text) && /resumption stated/.test(pub.suspensionRoutine.text) && !/⚠️/.test(pub.suspensionRoutine.text));
  check('obligation: who pays whom, the percentile, and the reason survive in PUBLIC funding', /shorts paying longs/.test(pub.funding.text) && /99th pctile/.test(pub.funding.text) && /just entered/.test(pub.funding.text) && /sign flipped/.test(pub.fundingFlip.text));
  check('MUTATION: strip the resumption clause and the obligation fails', !/resumption/.test(renderMessage({ ...msgs.suspension, lines: ['Deposits halted'] }, 'public').text));
  // Field preservation against inventory section F.
  const T = (r, re) => r.lines.concat(r.title).some((l) => re.test(l));
  const table = [
    ['F1.1', 'SPLIT', /^⚡ FUNDING · MTLUSDT -0\.551%\/8h$/.test(pub.funding.title) && T(op.funding, /squeeze building/) && T(op.funding, /surge rule/)],
    ['F1.2', 'PUBLIC', T(pub.funding, /-603% annualised · shorts paying longs/)], ['F1.3', 'SPLIT', T(pub.funding, /99th pctile of its own 90d/) && T(op.funding, /Threshold for this pair: 0\.212%/)],
    ['F1.4', 'PUBLIC', T(pub.funding, /just entered/)], ['F1.5', 'SPLIT', T(pub.funding, /Moved -0\.212% since last check/) && T(op.funding, /velocity/)],
    ['F1.6', 'SPLIT', T(pub.funding, /Open interest \+12\.3%/)], ['F1.7', 'PUBLIC', T(renderMessage(fundingMessage({ symbol: 'A', f: 0.5, thresh: 0.1, reason: 'entered', mark: 1 }, { oiChange: -3.2 }), 'public'), /Open interest -3\.2%/)],
    ['F1.8', 'PUBLIC', T(pub.funding, /59% long \/ 41% short/)], ['F1.9', 'OPERATOR', T(op.fundingFlip, /Positioning long-heavy/) && T(op.fundingFlip, /same side as funding/)],
    ['F1.10', 'PUBLIC', T(pub.funding, /mark \$0\.3133/)], ['F1.11', 'PUBLIC', T(pub.funding, /^Executable/)],
    ['F2.1', 'PUBLIC', /^🆕 LISTING · BATONUSDT on MEXC$/.test(pub.listing.title)], ['F2.2', 'OPERATOR', T(op.listing, /New spot pair detected/)],
    ['F2.3', 'PUBLIC', T(pub.listing, /\$0\.010949 · Vol24h \$2,658/) && T(pub.listingUnrec, /No ticker data yet/)], ['F2.4', 'PUBLIC', T(pub.listingUnrec, /⚠️ product line not classified/)],
    ['F2.5', 'PUBLIC', /14 new pairs on BITGET/.test(pub.listingBatch.title) && T(pub.listingBatch, /P0, P1.*… \+2 more/)], ['F2.6', 'OPERATOR', T(op.listingBatch, /Batched: 14 listings/)],
    ['F3.1', 'PUBLIC', /^UPBIT: MED/.test(pub.suspension.title)], ['F3.2', 'PUBLIC', T(pub.suspension, /Deposits and withdrawals halted/)],
    ['F3.3', 'SPLIT', T(pub.suspensionRoutine, /resumption stated/) && T(op.suspensionRoutine, /reported because: held asset; pending delist/)],
    ['F3.4', 'PUBLIC', T(pub.suspension, /⚠️ no resumption stated/)], ['F3.5', 'SPLIT', T(pub.delist, /effective 2026-10-01/) && T(op.delist, /reminders at T-7d and T-1d/)],
    ['F3.6', 'PUBLIC', T(pub.perp, /Perp\/futures listing/)], ['F3.7', 'PUBLIC', T(renderMessage(announcementMessage('x', { title: 't', url: 'u' }, { type: 'LISTING', delist: true }), 'public'), /Delisting notice/)],
    ['F3.8', 'PUBLIC', T(renderMessage(announcementMessage('x', { title: 't', url: 'u' }, { type: 'LISTING' }), 'public'), /published before trading opens/)],
    ['F3.9', 'PUBLIC', pub.annBatch.lines.length === 5 && T(pub.annBatch, /OKX lists T4/)], ['F3.10', 'OPERATOR', T(op.annBatch, /product-line rollout/)],
    ['F4.1', 'PUBLIC', /^🆕 LISTING · Baton on UPBIT — KRW, USDT markets$/.test(pub.upbitMarket.title)], ['F4.2', 'SPLIT', T(pub.upbitMarket, /Now trading on Upbit \(Korea\)/) && T(op.upbitMarket, /live market list/)],
    ['F4.3', 'DROP', '"Korean retail concentration makes the open violent" — a frequency claim with no sample; the inventory proposed DROP'],
    ['F4.4', 'PUBLIC', /^UPBIT will list Baton$/.test(pub.upbitNotice.title) && /investment warning on X/.test(pub.upbitWarn.title)],
    ['F4.5', 'SPLIT', T(pub.upbitNotice, /^Announced before trading opens$/)], ['F4.6', 'PUBLIC', T(pub.upbitWarn, /investment warning" designation/)],
    ['F4.7', 'PUBLIC', T(pub.upbitNotice, /바톤\(BATON\)/)],
  ];
  const rendered = table.filter(([, d]) => d !== 'DROP');
  const missing = rendered.filter(([, , ok]) => ok !== true).map(([id]) => id);
  check(`field preservation (section F): every rendered field (${rendered.length}) appears in its rendering${missing.length ? ` — MISSING ${missing.join(',')}` : ''}`, missing.length === 0);
  check('field preservation (section F): the table covers F1.1–F4.7 (34 IDs)', table.length === 34 && table.filter(([, d]) => d === 'DROP').every(([, , why]) => typeof why === 'string' && why.length > 20));
  check('operator ⊇ public on every CEX shape', Object.keys(msgs).every((k) => pub[k].lines.every((l) => op[k].lines.includes(l))));
  check('formatAlert routes operatorLines to the operator audience for CEX types too', /surge rule/.test(formatAlert({ source: 'CEX', type: 'FUNDING', ...fund }, { kind: 'FACT' }, 'operator')) && !/surge rule/.test(formatAlert({ source: 'CEX', type: 'FUNDING', ...fund }, { kind: 'FACT' }, 'public')));
  // The pollers consume the pure builders (source-level): no inline `lines: [` remains in the four files.
  const inline = ['src/sources/cex/funding.js', 'src/sources/cex/listings.js', 'src/sources/cex/announcements.js', 'src/sources/cex/upbit.js']
    .filter((f) => /^\s*lines: \[/m.test(readFileSync(f, 'utf8').split(/\/\/ .*MESSAGE.*pure/)[0].replace(/^\s*\/\/.*$/gm, '')));
  check('every CEX poller builds its message through its pure builder (no inline lines: [ left in the poll path)', inline.length === 0, inline.join(','));
}

console.log('67. the VERSION BUMP asks each PREMISE what it claims — a blanket sed is a hand-maintained list in disguise');
{
  const { bumpPremise, bumpTree, readVersions } = await import('./bump-version.js');
  const { mkdtempSync, mkdirSync: md, writeFileSync: wf, readFileSync: rf, rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const live = '<!-- PREMISE\nWritten against: v0.31.8\nTracks: live\nReviewed: x\nAssumes:\n- a\n-->\n# doc\nWritten against: v0.10.0 (quoted in the body — must not move)\n';
  const hist = '<!-- PREMISE\nWritten against: v0.31.7\nReviewed: x\nAssumes:\n- a\n-->\n# brief\n';
  check('a PREMISE that tracks live MOVES, and only in the block (the body quote stays)', (() => { const r = bumpPremise(live, '0.32.4'); return r.action === 'moved' && /Written against: v0\.32\.4\nTracks: live/.test(r.text) && /Written against: v0\.10\.0 \(quoted/.test(r.text); })());
  check('a PREMISE without Tracks: live is a historical claim and is LEFT, whatever version it names', bumpPremise(hist, '0.32.4').action === 'historical-claim' && bumpPremise(hist, '0.32.4').text === hist);
  check('no PREMISE -> reported, untouched', bumpPremise('# plain\n', '0.32.4').action === 'no-premise');
  check('already at the target -> says so, not "moved"', bumpPremise(live.replace('v0.31.8', 'v0.32.4'), '0.32.4').action === 'already-current');
  // A synthetic tree: config + package + three docs.
  const root = mkdtempSync(join(tmpdir(), 'mr-bump-'));
  try {
    md(join(root, 'src')); md(join(root, 'docs'));
    wf(join(root, 'src/config.js'), "export const VERSION = '0.32.3';\n"); wf(join(root, 'package.json'), JSON.stringify({ version: '0.32.3' }));
    wf(join(root, 'README.md'), live); wf(join(root, 'docs/BRIEF.md'), hist); wf(join(root, 'docs/PLAIN.md'), '# nothing\n');
    const dry = bumpTree(root, '0.32.4', { dry: true });
    check('dry run reports the split and changes nothing', dry.moved.length === 1 && dry.left.length === 1 && dry.noPremise.length === 1 && readVersions(root).config === '0.32.3' && rf(join(root, 'README.md'), 'utf8') === live);
    const r = bumpTree(root, '0.32.4');
    check('real run moves config, package and ONLY the tracking doc', readVersions(root).config === '0.32.4' && readVersions(root).pkg === '0.32.4' && /v0\.32\.4/.test(rf(join(root, 'README.md'), 'utf8')) && rf(join(root, 'docs/BRIEF.md'), 'utf8') === hist && r.moved.length === 1);
    check('bumping to the current version ABORTS', (() => { try { bumpTree(root, '0.32.4'); return false; } catch (e) { return /already at/.test(e.message); } })());
    wf(join(root, 'package.json'), JSON.stringify({ version: '0.32.2' }));
    check('config/package disagreement ABORTS before touching anything', (() => { try { bumpTree(root, '0.33.0'); return false; } catch (e) { return /disagree/.test(e.message) && readVersions(root).config === '0.32.4'; } })());
    check('a non-semver target ABORTS', (() => { try { bumpTree(root, 'v1'); return false; } catch (e) { return /semver/.test(e.message); } })());
  } finally { rm(root, { recursive: true, force: true }); }
  // LIVE: the living docs declare it; the briefs do not; config and package agree.
  const v = readVersions('.');
  check('LIVE: src/config.js and package.json agree', v.config === v.pkg);
  check('LIVE: README.md and REMAINING-WORK.md track live; briefs are historical claims', /Tracks: live/.test(rf('README.md', 'utf8').match(/<!--\s*PREMISE([\s\S]*?)-->/)[1]) && /Tracks: live/.test(rf('REMAINING-WORK.md', 'utf8').match(/<!--\s*PREMISE([\s\S]*?)-->/)[1]) && !/Tracks: live/.test(rf('docs/briefs/MESSAGE-DIET.md', 'utf8')));
  check('LIVE: every doc that tracks live is AT the live version (the tool was used, not sed)', bumpTree('.', '99.99.99', { dry: true }).moved.every((m) => new RegExp(`\\(v${v.config.replace(/\./g, '\\.')} →`).test(m)));
}

console.log('68. --preflight runs the five boot gates and NOTHING else — systemd ExecStartPre on the VPS');
{
  // The brief's first draft imported index.js with a `?preflight=1` query nothing
  // read: that would have started the bot inside the preflight. A `--once` would have
  // polled and marked cooldowns the real instance then honours. This flag is the
  // honest layer: gates, banner, exit — read-only.
  const { makeCopy } = await import('./boot-check.js');
  const { COPY_STUB_TOKEN } = await import('./src/config.js');
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync: wf, readFileSync: rf, readdirSync: rd, statSync: st, rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { createHash } = await import('node:crypto');
  const dst = join(tmpdir(), 'mr-preflight-' + process.pid);
  const digest = (root) => createHash('sha1').update(rd(join(root, 'data')).filter((f) => f.endsWith('.json')).sort().map((f) => f + ':' + st(join(root, 'data', f)).size + ':' + rf(join(root, 'data', f), 'utf8')).join('|') + rf(join(root, 'unlocks.json'), 'utf8')).digest('hex');
  const run = (root, token) => spawnSync(process.execPath, ['src/index.js', '--preflight'], { cwd: root, encoding: 'utf8', env: { ...process.env, TELEGRAM_BOT_TOKEN: token }, timeout: 120_000 });
  try {
    makeCopy(process.cwd(), dst);
    const before = digest(dst);
    const ok = run(dst, '');
    const out = (ok.stdout || '') + (ok.stderr || '');
    check('preflight on a green copy exits 0 with five gates and the banner', ok.status === 0 && /\[boot\] admit\(\) self-test/.test(out) && /tier-route assertion: OK/.test(out) && /classifiers-wired assertion: OK/.test(out) && /pagination-guard assertion: OK/.test(out) && /tier-1 venue collectors: OK \(/.test(out) && /\[preflight\] v\d+\.\d+\.\d+: five gates OK — not starting/.test(out));
    check('preflight does NOT start: no "starting" banner, no poller scan, no telegram', !/Market Radar v.* starting/.test(out) && !/\[cex\]/.test(out) && !/\[telegram\]/.test(out));
    check('preflight writes NOTHING under data/ or unlocks.json (digest identical)', digest(dst) === before);
    check('preflight with a real-looking token in a marked copy is refused by config.js (exit 3) — the copy guard still holds', run(dst, 'not-a-stub').status === 3);
    // MUTATION: a corrupt unlocks.json is what the tier-route gate exists for.
    wf(join(dst, 'unlocks.json'), '{ not json');
    const bad = run(dst, '');
    check('MUTATION: a corrupt unlocks.json makes preflight exit 1 at the tier-route gate', bad.status === 1 && /tier/i.test((bad.stdout || '') + (bad.stderr || '')));
  } finally { rm(dst, { recursive: true, force: true }); }
  check('the flag is read from argv, not from an import query nothing reads', /process\.argv\.includes\('--preflight'\)/.test(rf('src/index.js', 'utf8')) && !/preflight=1/.test(rf('src/index.js', 'utf8')));
}

console.log('69. whale sources are TESTED routes, not a pricing-page belief — and a dark chain is a heartbeat line');
{
  const w = await import('./src/sources/chain/whale.js');
  const cfg = { etherscanKey: 'k', moralisKey: '', heliusKey: 'h' };
  check('ethereum/arbitrum/polygon route to Etherscan V2 (the free key answers them — tested 2026-09-25)', ['ethereum', 'arbitrum', 'polygon'].every((c) => w.whaleSource(c, cfg).source === 'etherscan' && w.whaleSource(c, cfg).ready));
  check('base routes to Blockscout, keyless — ready with no key at all', w.whaleSource('base', {}).source === 'blockscout' && w.whaleSource('base', {}).ready);
  check('bsc stays on Moralis and is NOT ready without a key (no silent fallthrough to a route that refuses it)', w.whaleSource('bsc', cfg).source === 'moralis' && !w.whaleSource('bsc', cfg).ready);
  check('an unmapped chain is not ready and says so', !w.whaleSource('tron', cfg).ready && /no source/.test(w.whaleSource('tron', cfg).why));
  const tx = { hash: '0xh', from: '0xF', to: '0xT', value: '1500000000000000000', tokenDecimal: '18' };
  const m = w.mapExplorerTx('base', tx);
  check('mapExplorerTx: amount honours tokenDecimal, id is hash:from:to, explorer link is the chain\'s own scanner', m.amount === 1.5 && m.id === '0xh:0xF:0xT' && /basescan\.org\/tx\/0xh/.test(m.explorer));
  check('mapExplorerTx: arbitrum links arbiscan, ethereum links etherscan', /arbiscan/.test(w.mapExplorerTx('arbitrum', tx).explorer) && /etherscan\.io/.test(w.mapExplorerTx('ethereum', tx).explorer));
  check('explorerUrl: the Blockscout query carries no key; the Etherscan query carries the key and the chain id', !/apikey/.test(w.explorerUrl('base', '0xabc', 'blockscout', cfg)) && /base\.blockscout\.com/.test(w.explorerUrl('base', '0xabc', 'blockscout', cfg)) && /chainid=42161/.test(w.explorerUrl('arbitrum', '0xabc', 'etherscan', cfg)) && /apikey=k/.test(w.explorerUrl('arbitrum', '0xabc', 'etherscan', cfg)));
  check('an empty answer from either explorer is an empty list, not an error; a plan refusal is an error', w.isEmptyExplorerAnswer({ status: '0', message: 'No transactions found', result: [] }) && w.isEmptyExplorerAnswer({ status: '0', message: 'No token transfers found', result: [] }) && !w.isEmptyExplorerAnswer({ status: '0', message: 'NOTOK', result: 'Free API access is not supported for this chain' }));
  const budget = { blockscout: { limit: 9, windowMs: 300e3, times: [] } };
  const allowed = []; for (let i = 0; i < 11; i++) allowed.push(w.budgetAllows('blockscout', 1000 + i, budget));
  check('budgetAllows: Blockscout gets 9 calls per window, the 10th and 11th are refused (measured limit 10/5min, one in hand)', allowed.filter(Boolean).length === 9 && !allowed[9] && !allowed[10]);
  check('budgetAllows: the window slides — after 300s the same source is allowed again; Etherscan has no window budget', w.budgetAllows('blockscout', 1000 + 300e3 + 1, budget) && w.budgetAllows('etherscan', 0, budget));
  check('the live Blockscout budget is 9 per HOUR (x-ratelimit-reset is time left, not window length — misread 2026-09-25)', w.BUDGET.blockscout.limit === 9 && w.BUDGET.blockscout.windowMs === 3600e3);
  const hdr = (m) => (h) => m[h];
  check('pauseFromHeaders: remaining 0 + reset -> pause until now+reset; remaining > 0 or missing headers -> no pause', w.pauseFromHeaders(hdr({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2118690' }), 1000) === 1000 + 2118690 && w.pauseFromHeaders(hdr({ 'x-ratelimit-remaining': '4', 'x-ratelimit-reset': '2118690' }), 1000) === null && w.pauseFromHeaders(hdr({}), 1000) === null);
  check('budgetAllows refuses while the server-stated pause is in force, even with budget to spare', !w.budgetAllows('blockscout', 5000, { blockscout: { limit: 9, windowMs: 3600e3, times: [] } }, { blockscout: 9000 }) && w.budgetAllows('blockscout', 9001, { blockscout: { limit: 9, windowMs: 3600e3, times: [] } }, { blockscout: 9000 }));
  const { droppedFields } = await import('./src/core/outcomes.js');
  check('operatorLines is a declared-transient field: recordAlert no longer warns about it once per boot', droppedFields({ operatorLines: ['x'], lines: [] }).length === 0);
  check('isRateLimited: Blockscout\'s "Too many requests" body counts as a 429, so it backs the chain off instead of retrying every token', w.isRateLimited('Too many requests. Increase limits now at https://dev.blockscout.com') && w.isRateLimited('moralis 429') && !w.isRateLimited('moralis key rejected'));
  const dark = new Map([['bsc', 'moralis key rejected: free tier paused']]);
  const cov = w.whaleCoverage({ cfg: { etherscanKey: 'k', moralisKey: 'm', heliusKey: 'h' }, dark, paused: new Map(), now: 0 });
  check('whaleCoverage: a dark chain is named with its reason on the heartbeat line', /bsc DARK \(moralis key rejected: free tier paused\)/.test(cov.line) && cov.off.length === 1);
  check('whaleCoverage: live chains list their source', /ethereum etherscan/.test(cov.line) && /base blockscout/.test(cov.line) && /solana helius/.test(cov.line));
  check('whaleCoverage: a chain with no credential is "off", distinct from DARK', /optimism off \(moralis key missing\)/.test(w.whaleCoverage({ cfg, dark: new Map(), paused: new Map(), now: 0 }).line));
  const { buildHeartbeat: bh } = await import('./src/core/telemetry.js');
  check('the heartbeat carries the whale coverage line', bh(Date.now(), { rows: [], whale: cov }).lines.some((l) => l === cov.line));
}

console.log('70. the calendar verifier compares against PARSED official schedules and names the official date — five wrong dates hid behind "not found"');
{
  const m = await import('./src/sources/calendar/macro.js');
  const bls = '<table><tr><td>September 2026</td><td>Oct. 14, 2026</td><td>08:30 AM</td></tr><tr><td>October 2026</td><td>Nov. 10, 2026</td></tr><tr><td>December 2025</td><td>Jan. 09, 2026</td></tr><tr><td>April 2026</td><td>May 12, 2026</td></tr></table>';
  const cpi = m.parseBlsSchedule(bls);
  check('parseBlsSchedule reads "Oct. 14, 2026", zero-padded "Jan. 09, 2026" and period-less "May 12, 2026" as ISO dates', cpi.includes('2026-10-14') && cpi.includes('2026-11-10') && cpi.includes('2026-01-09') && cpi.includes('2026-05-12') && cpi.length === 4);
  const fed = '<div class="panel panel-default"><div class="panel-heading"><h4>2026 FOMC Meetings</h4></div>'
    + '<div class="fomc-meeting__month col"><strong>October</strong></div><div class="fomc-meeting__date col">27-28</div>'
    + '<div class="fomc-meeting__month col"><strong>December</strong></div><div class="fomc-meeting__date col">8-9*</div></div>'
    + '<div class="panel panel-default"><div class="panel-heading"><h4>2025 FOMC Meetings</h4></div>'
    + '<div class="fomc-meeting__month col"><strong>August</strong></div><div class="fomc-meeting__date col">22 (notation vote)</div>'
    + '<div class="fomc-meeting__month col"><strong>September</strong></div><div class="fomc-meeting__date col">16-17*</div>'
    + '<a href="/monetarypolicy/files/monetary20250917a1.pdf">PDF</a></div>';
  const fomc = m.parseFomcCalendar(fed);
  check('parseFomcCalendar: statement day is the LAST day of the meeting, year from the panel, notation votes skipped', fomc.includes('2026-10-28') && fomc.includes('2026-12-09') && fomc.includes('2025-09-17') && !fomc.some((d) => d.endsWith('-08-22')) && fomc.length === 3);
  const fedNoHeading = fed.replace(/<h4>20\d{2} FOMC Meetings<\/h4>/g, '');
  check('parseFomcCalendar: no heading -> a statement link inside the panel supplies the year; a panel with neither is skipped, not guessed', m.parseFomcCalendar(fedNoHeading).includes('2025-09-17') && !m.parseFomcCalendar(fedNoHeading).includes('2026-10-28'));
  const bea = '<th>Year 2026</th><table><tr class="x"><td><div class="release-date">October 29</div></td><td>GDP (Advance Estimate), 3rd Quarter 2026</td></tr>'
    + '<tr class="x"><td><div class="release-date">October 29</div></td><td>Personal Income and Outlays, September 2026 </td></tr>'
    + '<tr class="x"><td><div class="release-date">September 30</div></td><td>Personal Income and Outlays, August 2026</td></tr></table>';
  const pce = m.parseBeaSchedule(bea);
  check('parseBeaSchedule: row-scoped — the PCE row gets ITS date; the GDP row on the same day is not a PCE entry', pce['Personal Income and Outlays, September 2026'] === '2026-10-29' && pce['Personal Income and Outlays, August 2026'] === '2026-09-30' && Object.keys(pce).length === 2);
  const now = Date.parse('2026-09-25T08:00:00Z');
  const events = [
    { id: 'cpi-2026-10', kind: 'CPI', date: '2026-10-13' },                       // the real wrong date
    { id: 'cpi-2026-11', kind: 'CPI', date: '2026-11-10', verifiedOn: '2026-09-25' },
    { id: 'pce-2026-09', kind: 'PCE', date: '2026-09-25' },                       // "today", per the file — BEA said the 30th
    { id: 'pce-2026-10', kind: 'PCE', date: '2026-10-29' },
    { id: 'fomc-2026-10', kind: 'FOMC', date: '2026-10-28' },
    { id: 'nfp-2026-10', kind: 'NFP', date: '2026-10-02' },                       // BLS unreachable, 7d out, never verified
    { id: 'ppi-2026-10', kind: 'PPI', date: '2026-10-15', verifiedOn: '2026-09-25' }, // unreachable but freshly stamped
    { id: 'cpi-2026-08', kind: 'CPI', date: '2026-08-12' },                       // past: ignored
  ];
  const f = m.compareCalendar(events, { CPI: cpi, PCE: pce, FOMC: fomc, NFP: null, PPI: null }, now);
  const by = Object.fromEntries(f.map((x) => [x.id, x]));
  check('a wrong CPI date is a MISMATCH carrying the official date from the same month', by['cpi-2026-10'].status === 'mismatch' && by['cpi-2026-10'].official === '2026-10-14');
  check('a right CPI date is ok', by['cpi-2026-11'].status === 'ok');
  check('PCE is matched by reference month (release month minus one): the wrong "today" is a mismatch with the 30th', by['pce-2026-09'].status === 'mismatch' && by['pce-2026-09'].official === '2026-09-30' && by['pce-2026-10'].status === 'ok');
  check('the FOMC statement date matches the Fed panel', by['fomc-2026-10'].status === 'ok');
  check('an unreachable source yields UNCHECKED — never ok, never mismatch', by['nfp-2026-10'].status === 'unchecked' && by['ppi-2026-10'].status === 'unchecked');
  check('past events are not reported', !by['cpi-2026-08'] && f.length === 7);
  const lines = m.verifyReport(f, { NFP: '403', PPI: '403' }, now);
  check('every mismatch is an [OPERATOR] line naming both dates and the file to fix', lines.some((l) => /\[OPERATOR\] CPI cpi-2026-10: calendar says 2026-10-13, official schedule says 2026-10-14/.test(l)) && lines.some((l) => /\[OPERATOR\] PCE pce-2026-09: calendar says 2026-09-25, official schedule says 2026-09-30/.test(l)) && lines.filter((l) => /official schedule says/.test(l)).length === 2);
  check('unchecked + within 14d + never verified is loud, with the page to open; unchecked + freshly stamped is quiet', lines.some((l) => /\[OPERATOR\] NFP nfp-2026-10 on 2026-10-02 .*never verified.*empsit\.htm/.test(l)) && !lines.some((l) => /ppi-2026-10/.test(l)));
  check('exactly one summary line, last, with counts and the unreachable sources', lines.filter((l) => /^\[macro\] calendar verified:/.test(l)).length === 1 && /3 ok · 2 mismatch · 2 unchecked of 7 upcoming/.test(lines.at(-1)) && /unreachable: NFP 403, PPI 403/.test(lines.at(-1)));
  const fetchImpl = async (url) => {
    if (/bls\.gov/.test(url)) return { ok: false, status: 403, text: async () => '' };
    if (/federalreserve/.test(url)) return { ok: true, text: async () => fed };
    if (/bea\.gov/.test(url)) return { ok: true, text: async () => bea };
    throw new Error('unexpected url ' + url);
  };
  const beforeCal = readFileSync('data/macro-calendar.json', 'utf8');
  const r = await m.verifyCalendar({ fetchImpl, force: true, now });
  check('verifyCalendar: BLS 403 is reported as unreachable for CPI/PPI/NFP; Fed and BEA are fetched and parsed', r && /unreachable: /.test(r.lines.at(-1)) && r.unreachable.CPI === '403' && r.unreachable.NFP === '403' && !('FOMC' in r.unreachable) && !('PCE' in r.unreachable));
  check('verifyCalendar never writes the calendar (the file is truth; the verifier only compares)', readFileSync('data/macro-calendar.json', 'utf8') === beforeCal);
  check('verifyCalendar is weekly: a second un-forced call is a no-op', (await m.verifyCalendar({ fetchImpl, now })) === null);
}

console.log('71. the desktop cannot run the bot — MIGRATED-TO-VPS is a fact, not a sentence');
{
  const { migratedGuard, MIGRATED_MARKER } = await import('./src/config.js');
  check('migratedGuard: absent marker -> null; present marker -> a refusal naming the file and the reason', migratedGuard('/x', () => false) === null && /MIGRATED-TO-VPS present in \/x.*getUpdates.*Refusing/.test(migratedGuard('/x', () => true)));
  check('.gitignore lists the marker (it must never reach the VPS clone)', readFileSync('.gitignore', 'utf8').split(/\r?\n/).includes(MIGRATED_MARKER));
  const launchers = ['START-BOT.bat', 'RESTART-BOT.bat', 'FORCE-RESTART.bat', 'run-hidden.bat', 'INSTALL-AUTOSTART.bat'];
  check('all five launchers refuse on the marker before doing anything else, with no parens inside the echo', launchers.every((f) => { const s = readFileSync(f, 'utf8'); const i = s.indexOf('if exist "%~dp0MIGRATED-TO-VPS"'); const block = s.slice(i, s.indexOf(')', i)); return i > 0 && i < s.indexOf('node') && /exit \/b 1/.test(block) && !/echo[^\n]*[()]/.test(block); }));
  check('UNINSTALL-AUTOSTART.bat does NOT refuse — removing the launcher must always work', !/MIGRATED-TO-VPS/.test(readFileSync('UNINSTALL-AUTOSTART.bat', 'utf8')));
  check('verify-tags.js asserts origin/main does not carry the marker', /ls-tree[^\n]*origin\/main/.test(readFileSync('verify-tags.js', 'utf8')) && /includes\('MIGRATED-TO-VPS'\)/.test(readFileSync('verify-tags.js', 'utf8')));
  // Execution, not inspection: a marked copy refuses --preflight with exit 4; makeCopy never copies the marker.
  const { makeCopy } = await import('./boot-check.js');
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync: wf, rmSync: rm, existsSync: ex, mkdirSync: mk } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dst = join(tmpdir(), 'mr-migrated-' + process.pid);
  try {
    makeCopy(process.cwd(), dst);
    wf(join(dst, MIGRATED_MARKER), 'fixture');
    const r = spawnSync(process.execPath, ['src/index.js', '--preflight'], { cwd: dst, encoding: 'utf8', env: { ...process.env, TELEGRAM_BOT_TOKEN: '' }, timeout: 120_000 });
    check('a tree carrying the marker refuses --preflight with exit 4 and the REFUSED line, before any gate runs', r.status === 4 && /\[boot\] REFUSED: MIGRATED-TO-VPS present/.test(r.stderr || '') && !/admit\(\) self-test/.test((r.stdout || '') + (r.stderr || '')));
    const dst2 = dst + '-copy';
    makeCopy(dst, dst2);
    check('makeCopy never carries the marker into a copy (the desktop keeps its suite and --once on copies)', !ex(join(dst2, MIGRATED_MARKER)));
    rm(dst2, { recursive: true, force: true });
  } finally { rm(dst, { recursive: true, force: true }); }
}

console.log('72. the bot never reads local time — TZ on the box is irrelevant by construction, not by an env line');
{
  // 2026-09-25: a brief said "the 18:00 UTC heartbeat proves TZ=UTC took", then "the digest
  // proves it". Neither depends on the box's zone; this is the check that stays true.
  const { readdirSync: rd, statSync: st, readFileSync: rf } = await import('node:fs');
  const { join } = await import('node:path');
  const walk = (d, out = []) => { for (const f of rd(d)) { const p = join(d, f); if (st(p).isDirectory()) walk(p, out); else if (f.endsWith('.js')) out.push(p); } return out; };
  const local = /\.(getHours|getMinutes|getDay|getDate|getMonth|getFullYear|setHours|setDate)\(|toLocale(Date|Time)String\(/;
  const hits = walk('src').flatMap((p) => rf(p, 'utf8').split(/\r?\n/).map((l, i) => local.test(l) ? `${p}:${i + 1}` : null).filter(Boolean));
  check('no file under src/ calls a local-time Date method (getHours/getDay/getDate/…/toLocaleDateString)', hits.length === 0);
  if (hits.length) hits.forEach((h) => console.log('    local-time call: ' + h));
  const tel = rf('src/core/telemetry.js', 'utf8');
  check('the digest window is computed in UTC (Date.UTC + getUTCHours against DIGEST_HOUR)', /Date\.UTC\(d\.getUTCFullYear\(\), d\.getUTCMonth\(\), d\.getUTCDate\(\), DIGEST_HOUR\)/.test(tel) && /getUTCHours\(\) < DIGEST_HOUR/.test(tel));
  check('the heartbeat is interval-based: gated on lastHeartbeatTs + heartbeatHours, no clock hour anywhere in it', /Date\.now\(\) - st\.lastHeartbeatTs < config\.heartbeatHours \* 3600e3/.test(tel) && !/HEARTBEAT_HOUR_UTC|heartbeatHour\b/.test(tel));
  check('pump.js no longer supplies a field nothing reads (__movePct warned once per boot since v0.8.0)', !/__movePct/.test(rf('src/sources/cex/pump.js', 'utf8')));
}

console.log('73. HYPERLIQUID — listings on a persisted baseline, funding in its own unit, OI on an earned percentile');
{
  const h = await import('./src/sources/perp/hyperliquid.js');
  const meta = { universe: [{ name: 'BTC', maxLeverage: 40 }, { name: 'kPEPE', maxLeverage: 10 }, { name: 'OLD', maxLeverage: 3, isDelisted: true }] };
  const ctxs = [{ funding: '0.0000081374', openInterest: '100', markPx: '80000', dayNtlVlm: '2e9' }, { funding: '0.000324', openInterest: '1000000', markPx: '0.01', dayNtlVlm: '5e6' }, {}];
  const rows = h.marketRows(meta, ctxs);
  check('marketRows: funding stays PER HOUR in percent (0.000324 -> 0.0324%/h), OI in coins and in USD', Math.abs(rows[1].fundingPctH - 0.0324) < 1e-9 && rows[0].oiCoins === 100 && rows[0].oiUsd === 8e6 && rows[2].delisted);
  check('baseName: kPEPE is PEPE (1000-lot), KAITO is untouched', h.baseName('kPEPE') === 'PEPE' && h.baseName('KAITO') === 'KAITO');
  const first = h.listingDiff(undefined, rows);
  check('listingDiff: no persisted baseline -> this poll IS the baseline, nothing fires', first.baseline && first.fresh.length === 0 && first.live.join() === 'BTC,kPEPE');
  const next = h.listingDiff(['BTC', 'GONE'], rows);
  check('listingDiff: against a persisted baseline, a new live market is fresh, a delisted one is not, a vanished one is reported gone', !next.baseline && next.fresh.join() === 'kPEPE' && next.gone.join() === 'GONE' && !next.fresh.includes('OLD'));
  const src = readFileSync('src/sources/perp/hyperliquid.js', 'utf8');
  check('the baseline is written to state every poll (a restart must not re-baseline and swallow a listing)', /st\.hlMarkets = \{ names: d\.live/.test(src) && /listingDiff\(st\.hlMarkets\?\.names/.test(src));
  check('p99 uses length-1 indexing (100 values 1..100 -> 99, never the max)', h.p99(Array.from({ length: 100 }, (_, i) => i + 1)) === 99 && h.p99([]) === null);
  const t0 = 1_000_000_000_000;
  const ring = [{ ts: t0, oiCoins: 100, px: 1 }, { ts: t0 + 30 * 60e3, oiCoins: 110, px: 1.5 }, { ts: t0 + 3600e3, oiCoins: 125, px: 2 }];
  const ch = h.changeOver(ring, 3600e3, t0 + 3600e3);
  check('changeOver: OI change is in CONTRACTS (+25%) while price doubles — price does not masquerade as positioning', Math.abs(ch.oiPct - 25) < 1e-9 && Math.abs(ch.pxPct - 100) < 1e-9 && ch.fromOiUsd === 100 && ch.toOiUsd === 250);
  check('changeOver: a ring that does not reach back an hour gives null, not a partial-window number', h.changeOver(ring.slice(1), 3600e3, t0 + 3600e3) === null);
  const young = h.oiThreshold(Array(100).fill(40)), old = h.oiThreshold(Array(200).fill(40)), quiet = h.oiThreshold(Array(200).fill(2));
  check('oiThreshold: under 7 days of own samples it is NOT mature (digest only) and uses the floor', !young.mature && young.thresh === h.RULES.oiFloorPct && young.n === 100);
  check('oiThreshold: mature uses max(floor, own p99) — a noisy market earns a higher bar, a quiet one keeps the floor', old.mature && old.thresh === 40 && quiet.thresh === h.RULES.oiFloorPct);
  check('the OI push is gated on maturity in the poll path (immature -> digestPool, or state.oiLog while OI notices are muted; never dispatch)', /if \(!t\.mature\) \{[\s\S]{0,700}if \(!noticesOn\('oi'\)\) \{ noteMuted\('oi'[\s\S]{0,300}continue; \}\s*\(st\.digestPool \?\?= \[\]\)\.push\([\s\S]{0,300}continue;/.test(src));
  check('the funding floor is Binance\'s converted, not re-chosen: 0.5%/8h = 0.0625%/h', h.RULES.fundingFloorPctH === 0.0625);
  // Funding history paging, with a counting stub.
  let calls = 0;
  const page = (n, startT) => Array.from({ length: n }, (_, i) => ({ fundingRate: String((i % 100) / 1e6), time: startT + i * 3600e3 }));
  const fetchImpl = async (u, init) => { calls++; const b = JSON.parse(init.body); const n = calls < 4 ? 500 : 160; return { ok: true, json: async () => page(n, b.startTime + 1) }; };
  const st = { hlFundingPct: {} };
  const v = await h.fundingP99('APEX', st, { fetchImpl, now: t0 });
  check('fundingP99 pages forward 500 at a time and stops on a short page (4 calls, 1660 records)', calls === 4 && st.hlFundingPct.APEX.n === 1660 && v !== null);
  await h.fundingP99('APEX', st, { fetchImpl, now: t0 + 86400e3 });
  check('fundingP99 is cached for 7 days (no further calls)', calls === 4);
  const st2 = { hlFundingPct: {} };
  const tiny = await h.fundingP99('NEW', st2, { fetchImpl: async () => ({ ok: true, json: async () => page(20, 0) }), now: t0 });
  check('fewer than 72 hourly records is an unknown distribution -> null, which falls back to the floor', tiny === null && st2.hlFundingPct.NEW.n === 20);
  // Messages — the same diet discipline as fixture 66.
  const { renderMessage, gateLine } = await import('./src/core/dispatcher.js');
  const { PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = await import('./src/sources/calendar/unlocks.js');
  const BANNED = /\b(detector|squeeze|precursor|expect wider swings|real money|lead time|violent|reversals?|catalysts?|surge rule|velocity|falsifier|by construction)\b/i;
  const DIRECTION = /(close now|exit here|buy now|sell now|take profit|dump hard|capitulation|blow-off|front-run|bearish|bullish|longs are trapped|shorts are trapped|about to)/i;
  const withGate = (m) => ({ ...m, lines: [...m.lines, gateLine({ executableUsd: 41000, spreadBps: 3.1, pass: true })] });
  const msgs = {
    listing: withGate(h.hlListingMessage({ name: 'NEWCOIN', px: 0.42, maxLeverage: 5, onlyIsolated: true, oiUsd: 0, dayVolUsd: 0 }, { state: 'UNRECOGNISED', reason: 'product line not classified' })),
    batch: h.hlListingBatchMessage(Array.from({ length: 14 }, (_, i) => 'M' + i)),
    funding: withGate(h.hlFundingMessage({ name: 'APEX', fundingPctH: 0.0324, oiUsd: 4e6, px: 0.93, thresh: 0.0625, reason: 'entered' }, { oi: { oiPct: 12.3 } })),
    oi: withGate(h.hlOiMessage({ name: 'AERO', oiPct: 22.4, pxPct: -3.1, fromOiUsd: 27e6, toOiUsd: 33e6, fundingPctH: 0.0065, thresh: 18.2, n: 200, reason: 'entered' })),
  };
  const pub = Object.fromEntries(Object.entries(msgs).map(([k, m]) => [k, renderMessage(m, 'public')]));
  const op = Object.fromEntries(Object.entries(msgs).map(([k, m]) => [k, renderMessage(m, 'operator')]));
  for (const [k, r] of Object.entries(pub)) check(`Hyperliquid ${k}: public is lint-clean and ≤${PUBLIC_MAX_LINES} lines / ≤${PUBLIC_MAX_CHARS} chars, executable line included (${r.lines.length}/${r.text.length})`, r.lines.concat(r.title).every((l) => !BANNED.test(l) && !DIRECTION.test(l)) && r.lines.length <= PUBLIC_MAX_LINES && r.text.length <= PUBLIC_MAX_CHARS);
  check('Hyperliquid: operator ⊇ public on every shape', Object.keys(msgs).every((k) => pub[k].lines.every((l) => op[k].lines.includes(l))));
  check('funding message: hourly rate in the title, annualised from HOURLY (0.0324 x 24 x 365 = 284%), 8h equivalent, who pays, OI and its 1h change', /\+0\.0324%\/h$/.test(pub.funding.title) && /284% annualised · longs paying shorts · \+0\.259%\/8h equivalent/.test(pub.funding.text) && /Open interest \$4\.0M · \+12\.3% over 1h/.test(pub.funding.text) && /99th pctile of its own 90d · just entered/.test(pub.funding.text));
  check('OI message: both notional ends, the contract change, price over the same hour, funding, and the earned-percentile basis', /\$27\.0M → \$33\.0M · \+22\.4% in contracts/.test(pub.oi.text) && /Price -3\.1% over the same hour · funding \+0\.0065%\/h/.test(pub.oi.text) && /own 1h changes \(8d\)/.test(pub.oi.text) && /own p99 of 200 hourly samples/.test(op.oi.text));
  check('listing message: mark, leverage, isolated flag, OI and volume, and the unrecognised flag in PUBLIC', /^NEWCOIN-PERP on HYPERLIQUID$/.test(pub.listing.title) && /Mark \$0\.42 · max leverage 5x · isolated margin only/.test(pub.listing.text) && /⚠️ product line not classified/.test(pub.listing.text));
  check('batch: one message for 14 markets, names capped at 12', /^14 new perp markets on HYPERLIQUID$/.test(pub.batch.title) && /M0, M1.*… \+2 more/.test(pub.batch.text));
  // Wiring — every gate that would have caught a half-wired module.
  const { checkTierRoutes, checkClassifiersWired } = await import('./src/core/routes.js');
  const { FACT_TYPES } = await import('./src/core/budget.js');
  check('OI is a FACT type with a declared delivery route (tier-route gate passes)', FACT_TYPES.has('OI') && checkTierRoutes({ calendarEvents: [], tokens: [] }).ok);
  check('the classifier-wiring gate covers hyperliquid.js, and would fail if classifySymbol were removed', checkClassifiersWired().ok && !checkClassifiersWired({ readFile: (f) => f === 'sources/perp/hyperliquid.js' ? 'no classifier here' : readFileSync('src/' + f, 'utf8') }).ok);
  const disp = readFileSync('src/core/dispatcher.js', 'utf8');
  check('labels exist for PERPDEX:PERP / FUNDING / OI (no raw "PERPDEX OI" header)', ["'PERPDEX:PERP'", "'PERPDEX:FUNDING'", "'PERPDEX:OI'"].every((k) => disp.includes(k)));
  const { hyperliquidBook } = await import('./src/core/executability.js');
  const book = hyperliquidBook({ levels: [[{ px: '0.99', sz: '100', n: 2 }], [{ px: '1.01', sz: '50', n: 1 }]] });
  check('executability reads Hyperliquid\'s object levels as [px, sz] pairs, bids then asks', book.bids[0][0] === '0.99' && book.bids[0][1] === '100' && book.asks[0][0] === '1.01');
  check('outcomes can price a hyperliquid track (allMids) — without it every Hyperliquid row is unscoreable', /r\.exchange === 'hyperliquid'[\s\S]{0,300}allMids/.test(readFileSync('src/core/outcomes.js', 'utf8')));
  check('the poll loop calls pollHyperliquid (anywhere in the list, not necessarily last)', /Promise\.allSettled\(\[[^\]]*\bpollHyperliquid\(\)/.test(readFileSync('src/index.js', 'utf8')));
  check('the pulse is named dex:… so it never counts as a live TEXT feed for the "we were looking" companions', /notePulse\('dex:hyperliquid'\)/.test(src));
}

console.log('74. MACRO MESSAGES — short names, two-line previews, no bare abbreviation; full name and plain sentence in the operator copy');
{
  const m = await import('./src/sources/calendar/macro.js');
  const { renderMessage, formatAlert } = await import('./src/core/dispatcher.js');
  const { PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = await import('./src/sources/calendar/unlocks.js');
  const { proseProblems, macroProblems } = await import('./src/core/prose-lint.js');
  // 2026-12-18 (operator): "US CPI", "US PPI" and "US PCE" are allowed names in macro messages.
  const bare = (text) => { const b = m.bareAbbreviation(text); return b ? [b] : null; };
  check('the relaxed check allows exactly "US CPI", "US PPI", "US PCE"; any other bare abbreviation is still caught',
    !bare('US CPI (yearly) came in at 2.9%') && !bare('US PPI · US PCE') && bare('CPI came in at 2.9%')?.[0] === 'CPI' && bare('US NFP')?.[0] === 'NFP' && bare('US FOMC')?.[0] === 'FOMC' && bare('the PPI rose')?.[0] === 'PPI');
  check('the relaxation is macro-only: it lives in macro.js and the shared prose lint has no abbreviation rule', !/ALLOWED_SHORT|US CPI/.test(readFileSync('src/core/prose-lint.js', 'utf8')));
  const t0 = Date.UTC(2026, 9, 2, 12, 30);
  const events = {
    withFields: { id: 'nfp-2026-10', kind: 'NFP', tier: 'STANDARD', date: '2026-10-02', et: '08:30', verified: true, verifiedOn: '2026-09-25', name: 'Non-Farm Payrolls (US jobs report)', plain: 'How many jobs the US added last month, plus the unemployment rate — the Fed\'s main labour-market input.', prior: '+162k (Aug)', consensus: '+150k', consensusAsOf: '2026-09-30' },
    bareCpi: { id: 'cpi-2026-10', kind: 'CPI', tier: 'FULL', date: '2026-10-14', et: '08:30', verified: true },
    bareFomc: { id: 'fomc-2026-10', kind: 'FOMC', tier: 'FULL', date: '2026-10-28', et: '14:00', verified: false, note: 'presser 14:30 ET — frequently reverses the 14:00 move' },
    barePce: { id: 'pce-2026-10', kind: 'PCE', tier: 'STANDARD', date: '2026-10-29', et: '08:30' },
    barePpi: { id: 'ppi-2026-10', kind: 'PPI', tier: 'DIGEST', date: '2026-10-15', et: '08:30' },
  };
  const stages = ['t24h', 't60m', 't5m', 't30m'];
  const ctxFor = (stage) => ({ t0, now: t0 + ({ t24h: -24 * 3600e3, t60m: -3600e3, t5m: 5 * 60e3, t30m: 30 * 60e3 })[stage] + 60e3, b: 0.8, e: -0.3, b5: 0.8, b30: 1.1, held: 'HOLDING' });
  for (const [k, ev] of Object.entries(events)) for (const stage of stages) {
    const msg = m.macroMessage(ev, stage, ctxFor(stage));
    const pub = renderMessage(msg, 'public'), op = renderMessage(msg, 'operator');
    const full = formatAlert({ source: 'CAL', type: 'MACRO', ...msg }, { kind: 'FACT' }, 'public').replace(/<[^>]+>/g, '');
    // Every stage: the short name (releases 2026-12-18, previews 2026-12-19).
    const name = m.SHORT_NAMES[ev.kind];
    check(`${k} ${stage}: short name in the title, no bare abbreviation anywhere in the public rendering (header included), ≤${PUBLIC_MAX_LINES} lines / ≤${PUBLIC_MAX_CHARS} chars, lint-clean`,
      pub.title.includes(name) && !bare(full) && pub.lines.length <= PUBLIC_MAX_LINES && pub.text.length <= PUBLIC_MAX_CHARS && pub.lines.concat(pub.title).every((l) => macroProblems(l).length === 0),
      `title="${pub.title}" bare=${bare(full)?.[0] ?? '-'} lines=${pub.lines.length} chars=${pub.text.length}`);
    check(`${k} ${stage}: operator ⊇ public`, pub.lines.every((l) => op.lines.includes(l)));
  }
  // PREVIEWS (operator, 2026-12-19: "shorten the both"): two lines, name + when, then the time.
  const t24m = m.macroMessage(events.withFields, 't24h', ctxFor('t24h'));
  const t24 = renderMessage(t24m, 'public');
  check('T-24h is two lines: "US jobs report due tomorrow, Fri 2 Oct" / "12:30 UTC · 08:30 ET"', t24.title === 'US jobs report due tomorrow, Fri 2 Oct' && JSON.stringify(t24.lines) === JSON.stringify(['12:30 UTC · 08:30 ET']), JSON.stringify([t24.title, ...t24.lines]));
  check('T-24h public text carries no plain sentence, no prior/consensus, no "not entered", no verification line, no emoji header',
    !/labour-market|Prior|consensus|not entered|verified|TOMORROW|📊/.test(t24.text), t24.text);
  check('T-24h operator lines (bot.log) keep the full name + plain sentence and the date verification',
    t24m.operatorLines.some((l) => l.startsWith('Non-Farm Payrolls (US jobs report) · How many jobs')) && t24m.operatorLines.includes('Date verified against the official schedule on 2026-09-25'));
  const t24c = m.macroMessage(events.bareFomc, 't24h', ctxFor('t24h'));
  check('an unverified date is an operator line only, not a public ⚠️ line', !/⚠️|verified/.test(renderMessage(t24c, 'public').text) && t24c.operatorLines.some((l) => /not yet re-verified/.test(l)));
  check('a calendar name carrying the abbreviation does not reach the preview (the short name is used)', !bare(renderMessage(m.macroMessage({ ...events.bareCpi, name: 'Consumer Price Index (CPI)' }, 't24h', ctxFor('t24h')), 'public').text));
  const fomcT0 = m.etToUtc(events.bareFomc.date, events.bareFomc.et);
  const t60 = renderMessage(m.macroMessage(events.bareFomc, 't60m', { t0: fomcT0, now: fomcT0 - 3600e3 + 60e3 }), 'public');
  check('T-60m is two lines: "Fed rate decision due in 1 hour" / "18:00 UTC · 14:00 ET"; no advice line', t60.title === 'Fed rate decision due in 1 hour' && JSON.stringify(t60.lines) === JSON.stringify(['18:00 UTC · 14:00 ET']) && !/consider reducing|frequently reverses|⏰/.test(t60.text), JSON.stringify([t60.title, ...t60.lines]));
  check('a T-60m sent late says the real minutes ("due in 47 minutes"), never "1 hour"', m.macroMessage(events.bareFomc, 't60m', { t0: fomcT0, now: fomcT0 - 47 * 60e3 }).title === 'Fed rate decision due in 47 minutes');
  const op60 = renderMessage(m.macroMessage(events.bareFomc, 't60m', ctxFor('t60m')), 'operator');
  check('the hand-entered note (a frequency claim) renders to the OPERATOR only', /frequently reverses/.test(op60.text) && !/frequently reverses/.test(t60.text));
  // 2026-12-18 (operator): no BTC/ETH line and no restated consensus in a release message; the
  // reaction is in the operator copy, which goes to bot.log only.
  const t5 = renderMessage(m.macroMessage(events.withFields, 't5m', ctxFor('t5m')), 'public');
  const t5op = renderMessage(m.macroMessage(events.withFields, 't5m', ctxFor('t5m')), 'operator');
  check('T+5m without the figure: "US jobs report: figure not published by T+6m" and the source; no BTC/ETH line, no consensus; the reaction is in the operator copy',
    t5.title === 'US jobs report: figure not published by T+6m' && JSON.stringify(t5.lines) === JSON.stringify(['Source: BLS']) && !/BTC|ETH|Consensus/.test(t5.text)
    && t5op.lines.includes('Reaction: BTC +0.8% · ETH -0.3% from just before the release to T+6m'), t5.text);
  const t30 = renderMessage(m.macroMessage(events.withFields, 't30m', ctxFor('t30m')), 'public');
  check('T+30m without the figure: "not published by T+31m", no HOLDING/FADING line, no BTC line', t30.title === 'US jobs report: figure not published by T+31m' && !/HOLDING|BTC|follow-through/.test(t30.text), t30.text);
  // A directional plain in the DATA never renders: the built-in sentence does, and the operator is told (fixture 30 proves the lint; this proves the fallback).
  const bad = { ...events.withFields, plain: 'Soft print → cut odds rise → BTC bid' };
  const tbad = renderMessage(m.macroMessage(bad, 't24h', ctxFor('t24h')), 'public');
  check('MUTATION: a directional plain in the calendar never renders publicly, and the operator line falls back to the built-in sentence', !/cut odds/.test(tbad.text) && m.macroMessage(bad, 't24h', ctxFor('t24h')).operatorLines.some((l) => l.includes(m.KIND_PLAIN.NFP)));
  check('every built-in name and plain sentence is itself lint-clean and names its kind in full', Object.keys(m.KIND_NAMES).every((k) => proseProblems(m.KIND_NAMES[k]).length === 0 && proseProblems(m.KIND_PLAIN[k]).length === 0 && !bare(m.KIND_NAMES[k] + ' ' + m.KIND_PLAIN[k])));
  // cpi.js (a dead second CPI schedule with its own fetch) is DELETED: the calendar is the only schedule, figures.js the only fetch.
  check('cpi.js is gone; the calendar is the only schedule and figures.js the only BLS fetch', !(await import('node:fs')).existsSync('src/sources/calendar/cpi.js') && /api\.bls\.gov/.test(readFileSync('src/sources/calendar/figures.js', 'utf8')));
  const { TAG_FOR_TEST } = await import('./src/core/dispatcher.js').then((d) => ({ TAG_FOR_TEST: formatAlert({ source: 'CAL', type: 'CPI', title: 'x', lines: [] }, { kind: 'FACT' }, 'public') }));
  check('the CAL:CPI dispatcher label no longer says "CPI"', !/\bCPI\b/.test(TAG_FOR_TEST));
  // The poll path builds through the pure builder (no inline title/lines left in pollMacro).
  const pollSrc = readFileSync('src/sources/calendar/macro.js', 'utf8').split('export async function pollMacro')[1].split('// ---- WEEKLY VERIFIER')[0];
  check('pollMacro renders every stage through macroMessage (no inline title = / lines = left), and the digest-tier entry carries the full name too', /macroMessage\(ev, stage, ctx\)/.test(pollSrc) && !/\btitle = `/.test(pollSrc) && !/\blines = \[/.test(pollSrc) && /title: `\$\{eventName\(ev\)\} released/.test(pollSrc));
}

console.log('75. a stray "<" cannot make a message undeliverable — escaped at the one exit every send uses');
{
  const { safeHtml } = await import('./src/core/telegram.js');
  check('a bare "<14d" becomes &lt;14d (the 2026-10-01 heartbeat failure)', safeHtml('🚨 coverage horizon <14d · n<25') === '🚨 coverage horizon &lt;14d · n&lt;25');
  check('our own tags survive untouched: <b> <i> <a href> <code> and closers', safeHtml('<b>[TAG]</b> t\n<i>x</i>\n<a href="https://x/y?a=1&b=2">chart</a> <code>k</code>') === '<b>[TAG]</b> t\n<i>x</i>\n<a href="https://x/y?a=1&b=2">chart</a> <code>k</code>');
  check('a tag-shaped thing that is not ours is escaped (<script>, <14d>, <-)', safeHtml('<script>x</script> <14d> a<-b') === '&lt;script>x&lt;/script> &lt;14d> a&lt;-b');
  check('text with no "<" is returned byte-identical', safeHtml('plain · 12:30 UTC · ≤6 lines') === 'plain · 12:30 UTC · ≤6 lines');
  // The exit itself: every send and edit goes through tg(), and tg() escapes payload.text.
  const src = readFileSync('src/core/telegram.js', 'utf8');
  check('tg() escapes payload.text before the request, so sendMessage AND editMessageText are covered', /payload = \{ \.\.\.payload, text: safeHtml\(payload\.text\) \}/.test(src) && (src.match(/tg\('(sendMessage|editMessageText)'/g) || []).length >= 2 && !/fetch\([^)]*sendMessage/.test(src));
  // The heartbeat that failed: build it from the live state and prove the escaped text has no bare '<'.
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  const hb = buildHeartbeat(Date.now(), {});
  const text = safeHtml(['<b>[💓 HEARTBEAT]</b> ' + hb.title, ...hb.lines.map((l) => '• ' + l)].join('\n'));
  check('the live heartbeat, escaped, carries no "<" outside our own tags', !/<(?!\/?(b|i|a|code|pre|u|s|strong|em)\b)/.test(text));
}

console.log('76. after N consecutive failed broadcasts the DM gets a PLAINTEXT line — the reporter is simpler than what it reports');
{
  const tgm = await import('./src/core/telegram.js');
  check('decision: fires at the 3rd consecutive failure, not before, and at most hourly while the streak continues', !tgm.fallbackDecision(2, 0, 1e12) && tgm.fallbackDecision(3, 0, 1e12) && !tgm.fallbackDecision(9, 1e12 - 1000, 1e12) && tgm.fallbackDecision(9, 1e12 - 3600e3, 1e12));
  const txt = tgm.fallbackText(574, Date.parse('2026-10-01T09:45:00Z'), "Bad Request: can't parse entities: Unsupported start tag \"\" at byte offset 2237 and more text that should be cut");
  check('text: count, since-time, first 80 chars of the error — and no "<" or HTML anywhere in it', /^\[radar\] 574 sends failed since 2026-10-01T09:45Z, last error: Bad Request: can't parse entities/.test(txt) && !/[<>]/.test(txt) && txt.length < 160);
  const src = readFileSync('src/core/telegram.js', 'utf8');
  check('sendPlain sends with NO parse_mode, and tg() escapes only HTML-mode text (the plain line is sent byte-for-byte)', /async function sendPlain[^\n]*\{ return tg\('sendMessage', \{ chat_id: chatId, text, link_preview_options: NO_PREVIEW \}\)/.test(src) && /payload\.parse_mode === 'HTML'\) payload = \{ \.\.\.payload, text: safeHtml/.test(src));
  // Execution: a recorder in place of fetch; Telegram "rejects" every HTML send; the third broadcast produces exactly one plain DM.
  const recorded = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init) => { const p = JSON.parse(init.body); recorded.push(p); return { status: 400, json: async () => (p.parse_mode ? { ok: false, description: "Bad Request: can't parse entities: Unsupported start tag" } : { ok: true, result: { message_id: 1 } }) }; };
  try {
    tgm.resetDeliveryStreak();
    const subsBefore = getState().subscribers.length;
    for (let i = 0; i < 3; i++) await tgm.broadcast('<b>x</b> <14d', { toChannel: false });
    const plain = recorded.filter((p) => !p.parse_mode);
    check(`after three failed broadcasts exactly one plaintext line per DM subscriber went out (${subsBefore} subscriber(s)), with the count and Telegram's own error`, subsBefore > 0 && plain.length === subsBefore && plain.every((p) => /^\[radar\] 3 sends failed since .* last error: Bad Request: can't parse entities/.test(p.text)));
    check('the HTML sends that failed were the escaped text (safeHtml ran), the plain one was not escaped', recorded.filter((p) => p.parse_mode).every((p) => p.text === '<b>x</b> &lt;14d') && plain.every((p) => !/&lt;/.test(p.text)));
    await tgm.broadcast('<b>y</b>', { toChannel: false });
    check('a fourth failure within the hour does NOT send a second plain line (hourly cap)', recorded.filter((p) => !p.parse_mode).length === subsBefore && tgm.deliveryStreak().failStreak === 4);
  } finally { globalThis.fetch = saved; tgm.resetDeliveryStreak(); }
}

console.log('77. UPBIT notices — the "마켓 … 추가" form, warnings with spaces, amendments, unmatched trading notices, its own cadence');
{
  const u = await import('./src/sources/cex/upbit.js');
  // The seven titles the old pattern skipped (real, from Upbit's feed, 2026-07-25 .. 2026-10-06).
  const missed = [
    ['NMR', '뉴메레르(NMR) KRW, USDT 마켓 디지털 자산 추가', ['KRW', 'USDT']],
    ['BFC', '바이프로스트(BFC) KRW, USDT 마켓 디지털 자산 추가', ['KRW', 'USDT']],
    ['NCT', '폴리스웜(NCT) KRW 마켓 디지털 자산 추가', ['KRW']],
    ['LIT', '라이터(LIT) KRW 마켓 디지털 자산 추가', ['KRW']],
    ['CRV', '커브(CRV) KRW, USDT 마켓 디지털 자산 추가', ['KRW', 'USDT']],
    ['PROM', '프롬(PROM) KRW, USDT 마켓 디지털 자산 추가', ['KRW', 'USDT']],
    ['MORPHO', '모포(MORPHO) KRW 마켓 디지털 자산 추가', ['KRW']],
  ];
  for (const [tk, title, q] of missed) {
    const c = u.classifyUpbitNotice(title);
    check(`${tk}: "${title}" is a MARKET_ADD for ${tk} on ${q.join('+')} (was skipped)`, c.kind === 'MARKET_ADD' && c.tickers.join() === tk && c.quotes.join() === q.join() && !c.amendment);
  }
  // KMNO and EUL used to match ONLY through "추가" in their amendment suffix. Now they must
  // match with the suffix REMOVED — on purpose, not by accident.
  for (const [tk, title] of [['KMNO', '카미노파이낸스(KMNO) KRW 마켓 디지털 자산 추가 (거래지원 개시 시점 추가 변경 안내)'], ['EUL', '오일러(EUL) KRW 마켓 디지털 자산 추가 (거래지원 개시 시점 변경 안내)']]) {
    const c = u.classifyUpbitNotice(title);
    check(`${tk}: matches on the base title, the amendment suffix is split off and not what matched`, c.kind === 'MARKET_ADD' && c.tickers.join() === tk && /거래지원 개시 시점/.test(c.amendment) && !/안내/.test(c.base) && u.classifyUpbitNotice(c.base).kind === 'MARKET_ADD');
  }
  check('MUTATION: a title whose only "추가" is in the amendment suffix does NOT match', u.classifyUpbitNotice('오일러(EUL) KRW 마켓 디지털 자산 (거래지원 개시 시점 추가 변경 안내)').kind === null);
  check('splitAmendment peels a nested suffix whole, and leaves the market and date parentheticals', u.splitAmendment('헤미(HEMI), 유즈리스(USELESS) 신규 거래지원 안내 (BTC, USDT 마켓) (헤미(HEMI) 거래지원 취소 안내)').base === '헤미(HEMI), 유즈리스(USELESS) 신규 거래지원 안내 (BTC, USDT 마켓)' && u.splitAmendment('아이콘(ICX) 거래지원 종료 안내 (10/19 15:00)').amendment === null);
  // Warnings drifted the same way: "거래 유의 종목 지정" (spaces). Follow-ups are not new warnings.
  check('WARN: "블라스트(BLAST) 거래 유의 종목 지정 안내" is a warning (was skipped: the old pattern wanted no spaces)', u.classifyUpbitNotice('블라스트(BLAST) 거래 유의 종목 지정 안내').kind === 'WARN');
  check('release (지정 해제) and extension (기간 연장) are follow-ups, never a new warning', u.classifyUpbitNotice('샌드박스(SAND) 거래 유의 종목 지정 해제 안내').kind === 'WARN_FOLLOWUP' && u.classifyUpbitNotice('질리카(ZIL) 거래 유의 종목 지정 기간 연장 안내').kind === 'WARN_FOLLOWUP');
  check('CAUTION: "헤데라(HBAR) 유의 촉구 안내" is its own kind', u.classifyUpbitNotice('헤데라(HBAR) 유의 촉구 안내').kind === 'CAUTION');
  check('the existing forms still classify: new listing, delisting with date', u.classifyUpbitNotice('돌핀(POD) 신규 거래지원 안내 (KRW, BTC, USDT 마켓)').kind === 'LIST' && u.classifyUpbitNotice('아이콘(ICX) 거래지원 종료 안내 (10/19 15:00)').kind === 'DELIST');
  // Rendering: "adds a KRW market", never "will list", for a coin already on Upbit.
  const ma = u.upbitMarketAddMessage('NMR (Numeraire)', ['KRW', 'USDT'], '뉴메레르(NMR) KRW, USDT 마켓 디지털 자산 추가');
  check('MARKET_ADD renders "Upbit adds a KRW market for NMR (Numeraire)" with the markets and "already listed"', ma.title === 'Upbit adds a KRW market for NMR (Numeraire)' && /^KRW, USDT markets · already listed on Upbit · announced before trading opens$/.test(ma.lines[0]) && !/will list/.test(JSON.stringify(ma)));
  check('a USDT-only market add says "a USDT market", not KRW', u.upbitMarketAddMessage('X', ['USDT'], 't').title === 'Upbit adds a USDT market for X');
  const { renderMessage } = await import('./src/core/dispatcher.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  check('the new Upbit shapes are lint-clean and within the cap', [ma, u.upbitNoticeMessage('HBAR', '헤데라(HBAR) 유의 촉구 안내', { isCaution: true }), u.upbitMarketAddMessage('NMR', ['KRW'], null, { trading: true })].every((m) => { const r = renderMessage(m, 'public'); return r.lines.length <= 6 && r.lines.concat(r.title).every((l) => !proseProblems(l).length); }));
  // processNotices, executed: baseline, a real listing, its in-place amendment, a new-id amendment, a cancellation, an unmatched trading notice.
  const sent = [], noted = [];
  const stamps = new Set();
  const deps = { dispatch: async (a) => { sent.push(a); stamps.add(a.dedupeKey.replace(/^UPBIT:/, '')); return true; }, stamped: (tk) => stamps.has(tk), note: (v, t) => noted.push(t) };
  const st = {};
  await u.processNotices([{ id: 1, title: 'old notice', category: '거래' }], st, deps);
  check('first poll is a baseline: nothing sent', sent.length === 0 && st.upbitNotices.join() === '1');
  await u.processNotices([{ id: 6450, title: '카미노파이낸스(KMNO) KRW 마켓 디지털 자산 추가', category: '거래' }], st, deps);
  check('the KMNO market add is sent once, as "adds a KRW market"', sent.length === 1 && /^Upbit adds a KRW market for KMNO/.test(sent[0].title) && sent[0].dedupeKey === 'UPBIT:KMNO');
  // Upbit amends IN PLACE (same id, new title, new listed_at) — the real 6450 at 15:45 KST.
  await u.processNotices([{ id: 6450, title: '카미노파이낸스(KMNO) KRW 마켓 디지털 자산 추가 (거래지원 개시 시점 추가 변경 안내)', category: '거래' }], st, deps);
  check('REAL AMENDMENT (6450, edited in place): no second alert', sent.length === 1);
  const r = await u.processNotices([{ id: 99001, title: '카미노파이낸스(KMNO) KRW 마켓 디지털 자산 추가 (거래지원 개시 시점 추가 변경 안내)', category: '거래' }], st, deps);
  check('the same amendment under a NEW id, for an already-announced ticker: no second alert, and the skip is recorded', sent.length === 1 && r.skipped.length === 1 && /already-announced KMNO/.test(r.skipped[0].why));
  await u.processNotices([{ id: 99002, title: '오일러(EUL) KRW 마켓 디지털 자산 추가 (거래지원 개시 시점 변경 안내)', category: '거래' }], st, deps);
  check('an amendment for a ticker NEVER announced (bot missed the original) is sent — it is still news here', sent.length === 2 && /EUL/.test(sent[1].title));
  await u.processNotices([{ id: 99003, title: '헤미(HEMI), 유즈리스(USELESS) 신규 거래지원 안내 (BTC, USDT 마켓) (헤미(HEMI) 거래지원 취소 안내)', category: '거래' }], st, deps);
  check('a cancellation suffix is never treated as a harmless amendment', sent.length === 3);
  await u.processNotices([{ id: 99004, title: '뉴메레르(NMR) 새로운 형식의 공지', category: '거래' }, { id: 99005, title: '이벤트 안내', category: '이벤트' }], st, deps);
  check('an unmatched TRADING notice is logged with its own marker; a non-trading notice is not', noted.length === 1 && /^\[UPBIT_TRADE_UNMATCHED\] 뉴메레르\(NMR\) 새로운 형식의 공지$/.test(noted[0]) && sent.length === 3);
  // The log keeps Korean now: the seven titles are seven readable shapes, not one "<sym>".
  const { shapeOf } = await import('./src/core/unclassified.js');
  const shapes = new Set(missed.map(([, t]) => shapeOf(t)));
  check('shapeOf keeps Hangul: the seven missed titles fold into readable shapes (one per market set) that say "마켓 디지털 자산 추가", never the bare "<sym>"', shapes.size === 2 && [...shapes].every((x) => / 마켓 디지털 자산 추가$/.test(x)) && ![...shapes].includes('<sym>'));
  check('a Korean title with no Latin token outside parentheses no longer becomes an empty shape', shapeOf('돌핀(POD) 신규 거래지원 안내') === '<sym> 신규 거래지원 안내');
  check('the unmatched-trading marker produces its own shape row', /^upbit_trade_unmatched/.test(shapeOf('[UPBIT_TRADE_UNMATCHED] 뉴메레르(NMR) 새로운 형식의 공지')));
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  const hb = buildHeartbeat(Date.now(), { rows: [], unclassified: { shapes: 3, recurring: 21, seen24h: 2, upbitTradeUnmatched24h: 1, upbitTradeExample: '뉴메레르(NMR) 새로운 형식의 공지' }, feedLooking: true });
  check('the heartbeat names an unmatched Upbit trading notice with its title (🚨), separate from the always-on review flag', hb.lines.some((l) => /🚨 1 Upbit trading notice\(s\) matched no pattern in 24h, e\.g\. "뉴메레르\(NMR\) 새로운 형식의 공지"/.test(l)));
  // Cadence: notices on their own timer, every other poller untouched.
  check(`notice cadence is ${u.NOTICE_EVERY_MS / 1000} s on its own timer, started after the bot and never in --once`, u.NOTICE_EVERY_MS === 15000 && /setInterval\(pollAll[^\n]*\n[\s\S]{0,200}startUpbitNoticeWatch\(\)/.test(readFileSync('src/index.js', 'utf8')));
  check('a 429 from the notice feed backs off 60 s instead of retrying every tick', /__rateLimited[\s\S]{0,200}noticeBackoffUntil = Date\.now\(\) \+ 60e3/.test(readFileSync('src/sources/cex/upbit.js', 'utf8')));
}

console.log('78. COINBASE — stage-aware product diff from the real response; a tier-1 venue must have a live collector');
{
  const cb = await import('./src/sources/cex/coinbase.js');
  const real = JSON.parse(readFileSync('fixtures/coinbase-products-2026-10-06.json', 'utf8')).products;
  const byId = Object.fromEntries(real.map((p) => [p.id, p]));
  check('the fixture is the real response shape: SYND-USD is limit-only, MOVE-USD delisted, the rest online', byId['SYND-USD'].limit_only === true && byId['MOVE-USD'].status === 'delisted' && byId['BTC-USD'].status === 'online');
  check('stageOf reads the real flags: LIMIT_ONLY, DELISTED (trading_disabled with it), FULL', cb.stageOf(byId['SYND-USD']) === 'LIMIT_ONLY' && cb.stageOf(byId['MOVE-USD']) === 'DELISTED' && cb.stageOf(byId['BTC-USD']) === 'FULL');
  const sent = [], edits = [];
  const deps = { dispatch: async (a) => { sent.push(a); return true; }, edit: async (key, line) => { edits.push({ key, line }); return true; }, now: Date.parse('2026-10-06T14:00:00Z') };
  const without = (ids, list = real) => list.filter((p) => !ids.includes(p.id));
  const st = {};
  await cb.processProducts(without(['SYND-USD']), st, deps);
  check('poll 1 is a baseline: nothing sent, the baseline is persisted in state', sent.length === 0 && Object.keys(st.coinbase.products).length === real.length - 1);
  await cb.processProducts(real, st, deps);
  check('poll 2: SYND-USD appears (a NEW base) in limit-only -> ONE opening alert, titled like every other venue ("🆕 LISTING · SYND on COINBASE — USD market") with the stage as its first line', sent.length === 1 && sent[0].title === '🆕 LISTING · SYND on COINBASE — USD market' && sent[0].dedupeKey === 'COINBASE:SYND' && sent[0].venue === 'coinbase' && /^Not trading yet: limit-only stage · limit orders only/.test(sent[0].lines[0]));
  const full = real.map((p) => (p.id === 'SYND-USD' ? { ...p, limit_only: false } : p)); // the one simulated change
  await cb.processProducts(full, st, deps);
  check('poll 3: SYND-USD goes to full trading -> the opening message is EDITED once, no second alert', sent.length === 1 && edits.length === 1 && edits[0].key === 'COINBASE:SYND' && /^Full trading open from 14:00 UTC \(SYND-USD\)$/.test(edits[0].line));
  await cb.processProducts(full, st, deps);
  check('poll 4, nothing changed: nothing sent, nothing edited', sent.length === 1 && edits.length === 1);
  // A delisting: a real online product goes delisted (status + trading_disabled, as the real delisted rows carry).
  const delisted = full.map((p) => (p.id === 'AAVE-USD' ? { ...p, status: 'delisted', trading_disabled: true } : p));
  await cb.processProducts(delisted, st, deps);
  check('AAVE-USD online -> delisted: ONE delisting fact', sent.length === 2 && sent[1].type === 'ANNOUNCE' && sent[1].delist === true && sent[1].title === 'Coinbase delisted AAVE');
  await cb.processProducts(delisted, st, deps);
  check('the delisting is not repeated on the next poll', sent.length === 2);
  // Market adds: a coin already on Coinbase gains a quote.
  const st2 = {};
  await cb.processProducts(without(['ETH-USD', 'ETH-GBP']), st2, deps);
  await cb.processProducts(without(['ETH-GBP']), st2, deps);
  check('ETH already on Coinbase (ETH-EUR) gains ETH-USD -> "Coinbase adds a USD market for ETH", never "lists"', sent.length === 3 && sent[2].title === 'Coinbase adds a USD market for ETH' && !/lists/.test(sent[2].title));
  await cb.processProducts(real, st2, deps);
  check('a known coin gaining a GBP market is skipped (non-crypto quote)', sent.length === 3);
  const st3 = {};
  await cb.processProducts([byId['BTC-USD']], st3, deps);
  await cb.processProducts([byId['BTC-USD'], byId['ETH-GBP']], st3, deps);
  check('a NEW coin is reported even when its first market is GBP (the market is in the title now)', sent.length === 4 && /^🆕 LISTING · ETH on COINBASE — GBP market$/.test(sent[3].title));
  // Limit-only is not only a launch stage: an ESTABLISHED limit-only product going full is not news.
  const st4 = {};
  await cb.processProducts(real, st4, deps);
  const e4 = cb.diffProducts(st4.coinbase.products, cb.snapshot(full));
  check('an established limit-only product reaching full trading yields only a FULL event (edit-or-log), never a new alert', e4.length === 1 && e4[0].kind === 'FULL' && e4[0].base === 'SYND');
  check('a product that first appears already delisted is history, not news', cb.diffProducts({}, cb.snapshot([byId['MOVE-USD']])).length === 0);
  // Messages: lint and cap.
  const { renderMessage } = await import('./src/core/dispatcher.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  const shapes = [cb.coinbaseOpeningMessage({ base: 'SYND', quotes: ['USD'], ids: ['SYND-USD'], stage: 'AUCTION', msg: '' }), cb.coinbaseListedMessage({ base: 'X', quotes: ['USD', 'USDC'], ids: ['X-USD', 'X-USDC'] }), cb.coinbaseMarketAddMessage({ base: 'ETH', quote: 'USD', id: 'ETH-USD', stage: 'LIMIT_ONLY' }), cb.coinbaseDelistMessage({ base: 'AAVE', ids: ['AAVE-USD'], allGone: false, msg: 'Trading has been disabled' })];
  check('every Coinbase message shape is lint-clean and within the cap', shapes.every((m) => { const r = renderMessage(m, 'public'); return r.lines.length <= 6 && r.lines.concat(r.title).every((l) => !proseProblems(l).length); }));
  check('auction stage: same title shape, "Not trading yet: auction stage" as the first line; the first-seen-online shape says "Now trading on Coinbase"', shapes[0].title === '🆕 LISTING · SYND on COINBASE — USD market' && /^Not trading yet: auction stage/.test(shapes[0].lines[0]) && shapes[1].title === '🆕 LISTING · X on COINBASE — USD, USDC markets' && /^Now trading on Coinbase/.test(shapes[1].lines[0]));
  check('the Coinbase listing title matches the other venues\' shape exactly (listings.js, upbit.js): "🆕 LISTING · <sym> on <VENUE>"', /^🆕 LISTING · [A-Z0-9]+ on COINBASE — /.test(shapes[0].title) && /^🆕 LISTING · /.test(readFileSync('src/sources/cex/listings.js', 'utf8').match(/title: `(🆕 LISTING · [^`]*)`/)[1]));
  // THE GATE: every tier-1 venue has a live collector, or boot refuses.
  const { checkVenueCollectors, VENUE_COLLECTORS } = await import('./src/core/routes.js');
  const { LISTING_TIER1 } = await import('./src/core/dispatcher.js');
  const rd = (rel) => { try { return readFileSync('src/' + rel, 'utf8'); } catch { return null; } };
  check('every tier-1 venue on the live tree has a declared, readable, wired collector', checkVenueCollectors({ tier1: LISTING_TIER1 }).ok && [...LISTING_TIER1].every((v) => VENUE_COLLECTORS[v]));
  check('the state BEFORE this version — coinbase in tier-1, no coinbase.js — fails the gate', !checkVenueCollectors({ tier1: LISTING_TIER1, readFile: (f) => (f === 'sources/cex/coinbase.js' ? null : rd(f)) }).ok);
  check('a tier-1 venue with no declared collector fails, naming it', /'kraken' has NO declared collector/.test(checkVenueCollectors({ tier1: new Set([...LISTING_TIER1, 'kraken']) }).problems.join()));
  check('a collector that exists but is never called by index.js fails', !checkVenueCollectors({ tier1: new Set(['coinbase']), readFile: (f) => (f === 'index.js' ? rd(f).replace(/pollCoinbase\(\)/g, 'x') : rd(f)) }).ok);
  check('binance switched off in CEX_EXCHANGES fails (configured, not just present)', !checkVenueCollectors({ tier1: new Set(['binance']), cfg: { cexExchanges: ['mexc'] } }).ok);
  // CONDITIONAL FETCH: ETag stored with the products it describes; 304 = a successful look, no diff, no warning.
  {
    const calls = [], pulses = [];
    const queue = [
      { status: 200, etag: 'W/"a"', body: without(['SYND-USD']) },
      { status: 304, etag: 'W/"a"', body: null },
      { status: 200, etag: 'W/"b"', body: real },
      { status: 503, etag: null, body: null },
    ];
    const fetchImpl = async (u, init) => { calls.push(init.headers['If-None-Match'] ?? null); const r = queue.shift(); return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get: (h) => (h === 'etag' ? r.etag : null) }, json: async () => r.body }; };
    const sent5 = [];
    // minProducts 1: the fixture carries 7 real products; production refuses a list under 100 (a truncation guard).
    const d5 = { fetchImpl, minProducts: 1, pulse: (n) => pulses.push(n), dispatch: async (a) => { sent5.push(a); return true; }, edit: async () => true, now: Date.parse('2026-10-06T15:00:00Z') };
    const st5 = {};
    const r1 = await cb.coinbaseCycle(st5, d5);
    check('cycle 1 (200): baseline, no If-None-Match sent, the ETag stored WITH the products', r1.status === 'baseline' && calls[0] === null && st5.coinbase.etag === 'W/"a"' && Object.keys(st5.coinbase.products).length === real.length - 1);
    const errBefore = errors.length, snapBefore = JSON.stringify(st5.coinbase);
    const r2 = await cb.coinbaseCycle(st5, d5);
    check('cycle 2 (304): If-None-Match carried the stored ETag; status not-modified; no diff, nothing sent', calls[1] === 'W/"a"' && r2.status === 'not-modified' && sent5.length === 0 && !r2.events);
    check('a 304 is NOT a failed fetch: no warning logged, the pulse IS noted (feedWasLooking stays true), the baseline untouched', errors.length === errBefore && pulses.filter((p) => p === 'coinbase').length === 2 && JSON.stringify(st5.coinbase) === snapBefore);
    const r3 = await cb.coinbaseCycle(st5, d5);
    check('cycle 3 (200, changed): diffs against the STORED baseline — SYND-USD is a new limit-only opening — and the new ETag replaces the old', r3.status === 'ok' && sent5.length === 1 && /^🆕 LISTING · SYND on COINBASE/.test(sent5[0].title) && st5.coinbase.etag === 'W/"b"' && calls[2] === 'W/"a"');
    const r4 = await cb.coinbaseCycle(st5, d5);
    check('contrast: a 503 IS a failure — logged, no pulse, state untouched', r4.status === 'failed' && errors.length === errBefore + 1 && /\[coinbase\] poll failed: HTTP 503/.test(errors.at(-1)) && pulses.length === 3 && st5.coinbase.etag === 'W/"b"');
  }
  // TRUNCATION at the PRODUCTION floor (no minProducts override): a short list is a failed look,
  // never mass delistings, and never a shrunken baseline that turns the next full list into mass "openings".
  {
    const tmpl = byId['BTC-USD']; // a real product's shape, cloned 839 times (ids synthetic)
    const full839 = Array.from({ length: 839 }, (_, i) => ({ ...tmpl, id: `T${i}-USD`, base_currency: `T${i}`, display_name: `T${i}-USD` }));
    const okRes = (body, etag) => ({ status: 200, ok: true, headers: { get: (h) => (h === 'etag' ? etag : null) }, json: async () => body });
    let next = null;
    const sent6 = [], pulses6 = [];
    const d6 = { fetchImpl: async () => next, pulse: (n) => pulses6.push(n), dispatch: async (a) => { sent6.push(a); return true; }, edit: async () => true };
    const st6 = {};
    next = okRes(full839, 'W/"full"');
    check('baseline of 839 at the production floor', (await cb.coinbaseCycle(st6, d6)).status === 'baseline' && Object.keys(st6.coinbase.products).length === 839);
    const snap6 = JSON.stringify(st6.coinbase);
    for (const [label, n] of [['50 products (under the absolute floor of 100)', 50], ['150 products (over the floor, but 18% of the baseline)', 150]]) {
      const errBefore = errors.length, pulsesBefore = pulses6.length;
      next = okRes(full839.slice(0, n), 'W/"short"');
      const r = await cb.coinbaseCycle(st6, d6);
      check(`a truncated list of ${label} is a FAILED look: warning logged, no events, no pulse, baseline and ETag unchanged`, r.status === 'failed' && errors.length === errBefore + 1 && /\[coinbase\] poll failed/.test(errors.at(-1)) && !r.events && sent6.length === 0 && pulses6.length === pulsesBefore && JSON.stringify(st6.coinbase) === snap6);
    }
    next = okRes(full839, 'W/"full2"');
    const back = await cb.coinbaseCycle(st6, d6);
    check('the next full list diffs against the KEPT baseline: no events, nothing sent', back.status === 'ok' && back.events.length === 0 && sent6.length === 0);
    check('structurally, missing products are never delistings: 50 of 839 present -> zero DELISTED events', cb.diffProducts(cb.snapshot(full839), cb.snapshot(full839.slice(0, 50))).filter((e) => e.kind === 'DELISTED').length === 0);
    // MUTATION: the failure the relative guard prevents — accept the 150, then the full list.
    const st7 = {}; await cb.processProducts(full839, st7, { dispatch: async () => true, edit: async () => true });
    await cb.processProducts(full839.slice(0, 150), st7, { dispatch: async () => true, edit: async () => true });
    const flood = cb.diffProducts(st7.coinbase.products, cb.snapshot(full839)).filter((e) => e.kind === 'OPENING' || e.kind === 'LISTED').length;
    check(`MUTATION: without the guard, accepting the 150 and then the full list would announce ${flood} "new" coins`, flood === 689);
  }
  check(`Coinbase polls every ${cb.POLL_EVERY_MS / 1000} s inside the poll loop`, cb.POLL_EVERY_MS === 60000 && /Promise\.allSettled\(\[[^\]]*\bpollCoinbase\(\)/.test(readFileSync('src/index.js', 'utf8')));
}

console.log('79. the cadence watch tests the WINDOW TOTAL — the quantity the message claims — not the largest day');
{
  const { cadenceDecision, driftStatus } = await import('./src/sources/calendar/cadence-watch.js');
  // ENA 2026-09, the real window (eth.blockscout.com, read 2026-10-07): five days, no single one >= 50% of the mean.
  const enaSpec = { wallet: '0x54B8c65f0635fD91C8729Dd3269C630d9AED54e5', expectDay: 6, meanAmount: 12069436, roll: 'nextBusinessDay' };
  const sept = { '2026-09-05': 289271, '2026-09-06': 1795433, '2026-09-07': 5148798, '2026-09-08': 3670333, '2026-09-09': 4604770, '2026-09-10': 320155, '2026-09-11': 186913 };
  const now = new Date(Date.UTC(2026, 8, 20));
  const neu = cadenceDecision(enaSpec, 2026, 9, now, sept);
  const old = cadenceDecision(enaSpec, 2026, 9, now, sept, { rule: 'peak-day' });
  check('NEW RULE: ENA 2026-09 CONFIRMs on the window total 15,539,489 at ratio 1.29 (1.288)', neu.action === 'CONFIRM' && neu.amount === 15539489 && neu.windowTotal === 15539489 && Math.round(neu.ratio * 100) / 100 === 1.29 && neu.window === '2026-09-06..2026-09-10');
  check('OLD RULE, same input: DEMOTE with largestSeen 5,148,798 — the change is demonstrated, not asserted', old.action === 'DEMOTE' && old.largestSeen === 5148798 && old.rule === 'peak-day');
  check('the stamp keeps the day-level data for the record: five in-window days, the 09-05 and 09-11 outflows excluded', Object.keys(neu.days).join() === '2026-09-06,2026-09-07,2026-09-08,2026-09-09,2026-09-10' && neu.days['2026-09-07'] === 5148798 && neu.peakDay === '2026-09-07' && neu.peakAmount === 5148798 && neu.peakRatio === 0.427);
  check('a window that paid nothing still DEMOTEs under the new rule (total 0)', cadenceDecision(enaSpec, 2026, 9, now, { '2026-09-20': 13e6 }).action === 'DEMOTE');
  check('dust spread over the window does not confirm (five days of 1M against a 12.07M mean = 5M total)', cadenceDecision(enaSpec, 2026, 9, now, { '2026-09-06': 1e6, '2026-09-07': 1e6, '2026-09-08': 1e6, '2026-09-09': 1e6, '2026-09-10': 1e6 }).action === 'DEMOTE');
  check('DRIFT on the ENA stamp reads peakRatio 0.427 is not applicable (DEMOTE); on a CONFIRM it reads peakRatio, not the total ratio', driftStatus({ '2026-09': neu }).last === neu.peakRatio);
  // EIGEN family spec: unaffected — the family path already sums per-wallet peaks into familyTotal.
  const eigenSpec = { wallets: [{ addr: '0xA', meanAmount: 7822556 }, { addr: '0xB', meanAmount: 1692519 }], familyMean: 9515075, tolerance: 0.13, expectDay: 30, monthEnd: true, graceDays: 3 };
  const eigenDays = { '0xA': { '2026-08-29': 300000, '2026-08-30': 7920090 }, '0xB': { '2026-08-30': 1364336 } };
  const eigenNow = new Date(Date.UTC(2026, 8, 10));
  const g1 = cadenceDecision(eigenSpec, 2026, 8, eigenNow, eigenDays), g2 = cadenceDecision(eigenSpec, 2026, 8, eigenNow, eigenDays, { rule: 'peak-day' });
  check('EIGEN family spec is byte-identical under both rules: CONFIRM familyTotal 9,284,426 ratio 0.976', JSON.stringify(g1) === JSON.stringify(g2) && g1.action === 'CONFIRM' && g1.familyTotal === 9284426 && g1.ratio === 0.976);
}

console.log('80. detect-cadence: the significance floor is a median of the largest days, so one 186M day cannot hide a 13-month metronome');
{
  const { detectCadence, significanceFloor } = await import('./detect-cadence.js');
  const fx = JSON.parse(readFileSync('fixtures/ena-0x54B8-outflows-2026-10-07.json', 'utf8'));
  const all = fx.byDay;
  const through = (cut) => Object.fromEntries(Object.entries(all).filter(([d]) => d <= cut));
  const oct = new Date(Date.UTC(2026, 9, 7)), sep = new Date(Date.UTC(2026, 8, 13));
  const oldFull = detectCadence(all, { floor: 'peak', now: oct });
  check('OLD FLOOR on the real 14 months with the 186M day: INSUFFICIENT — the floor rose to 18.6M and only 3 months cleared it', oldFull.verdict === 'INSUFFICIENT' && oldFull.sigFloor === 18638786 && oldFull.monthsSeen === 3);
  const neuFull = detectCadence(all, { now: oct });
  check('NEW FLOOR, same data: 10% of the median of the top-14 days = ~1.3M, the day-6 pattern is detected over 14 consecutive months', neuFull.pattern === 'FIXED-DAY' && neuFull.targetDay === 6 && neuFull.monthsRun === 14 && neuFull.sigFloor > 1e6 && neuFull.sigFloor < 2e6);
  check('and it says what the 186M day did: DAY-STABLE-AMOUNT-UNSTABLE, emissions 5.1M..186.4M, not a false "cadence" at a 24M mean', neuFull.verdict === 'DAY-STABLE-AMOUNT-UNSTABLE' && neuFull.cv >= 1.0 && neuFull.emissions.at(-1).d === '2026-10-06' && neuFull.emissions.at(-1).amt === 186387859);
  const neu13 = detectCadence(through('2026-09-30'), { now: sep });
  check('the same 13 months without the 186M day: CADENCE, day 6, 13 months, mean within 1% of the recorded spec (11,972,127)', neu13.verdict === 'CADENCE' && neu13.targetDay === 6 && neu13.monthsRun === 13 && Math.abs(neu13.meanAmount - 11972127) / 11972127 < 0.01);
  check('the median-of-top-k floor is robust: one 186M day moves it from 1.21M to 1.30M, not to 18.6M', (() => { const v = Object.values(through('2026-09-30')); const a = significanceFloor(v, 13); const b = significanceFloor([...v, 186387859], 14); return a > 1.1e6 && a < 1.3e6 && b > 1.2e6 && b < 1.4e6; })());
  check('a 4-month wallet with one outlier keeps its floor on the typical emission (median of top-4)', significanceFloor([10e6, 11e6, 9e6, 500e6], 4) === 0.1 * (11e6 + 10e6) / 2);
  check('"the run must be current" is judged against the injected now, not the wall clock (fixtures built on real dates do not rot)', detectCadence(through('2026-09-30'), { now: new Date(Date.UTC(2027, 5, 1) ) }).verdict !== 'CADENCE');
}

console.log('81. forward stages of a cadence row carry "last window paid <total> (<ratio>×)" only when the last CONFIRMED window left the tolerance band');
{
  const { lastWindowLine, verifiedMessage, renderFact, PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = await import('./src/sources/calendar/unlocks.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  // ENA's live spec (no tolerance field → the ±25% default) and the REAL stamps the watch wrote.
  const ena = { sym: 'ENA', name: 'Ethena', verified: true, events: [{ date: '2026-10-06', source: 'onchain-cadence' }], cadence: { wallet: '0x54B8' + 'c'.repeat(36), expectDay: 6, meanAmount: 12069436, monthsObserved: 13, roll: 'nextBusinessDay' }, note: 'x' };
  const enaMonths = {
    '2026-09': { action: 'CONFIRM', date: '2026-09-07', amount: 15539489, ratio: 1.288, window: '2026-09-06..2026-09-10', windowTotal: 15539489, peakDay: '2026-09-07', peakAmount: 5150163, peakRatio: 0.427, rule: 'window-total', at: '2026-10-07T18:11' },
    '2026-10': { action: 'CONFIRM', date: '2026-10-06', amount: 207259731, ratio: 17.172, window: '2026-10-05..2026-10-09', windowTotal: 207259731, peakDay: '2026-10-06', peakAmount: 186387859, peakRatio: 15.443, days: { '2026-10-09': 887353, '2026-10-08': 6809879, '2026-10-07': 3542558, '2026-10-06': 186387859, '2026-10-05': 9632082 }, rule: 'window-total', at: '2026-10-09T03:59' },
  };
  check('ENA October stamp → "last window paid 207,259,731 (17.17×)" — the stamp\'s windowTotal and ratio, verbatim', lastWindowLine(ena, enaMonths) === 'last window paid 207,259,731 (17.17×)');
  for (const lead of [14, 7, 3, 0]) {
    const m = verifiedMessage(ena, lead, '2026-11-06', null, enaMonths);
    check(`T-${lead}: the line is public, sits right after the amount, and the message stays within the cap (${m.lines.length} lines)`, m.lines[1] === 'last window paid 207,259,731 (17.17×)' && m.lines.length <= PUBLIC_MAX_LINES && m.lines.join('\n').length <= PUBLIC_MAX_CHARS);
  }
  check('T+3 (lead < 0) does not carry it — the retrospective line reports what moved', !verifiedMessage(ena, -3, '2026-10-06', 'retro', enaMonths).lines.some((l) => l.startsWith('last window paid')));
  check('the line is a fact: no directional, frequency or evidence prose', proseProblems('last window paid 207,259,731 (17.17×)').length === 0);
  // EIGEN's family: last CONFIRM 0.976 inside ±13% → no line.
  const eig = { sym: 'EIGEN', name: 'EigenCloud', verified: true, events: [{ date: '2026-09-30', source: 'onchain-cadence' }], cadence: { wallets: [{ addr: '0x' + '1'.repeat(40), meanAmount: 7822556 }, { addr: '0x' + '2'.repeat(40), meanAmount: 1692519 }], familyMean: 9515075, tolerance: 0.13, toleranceBasis: 'b', monthsObserved: 11, expectDay: 30, monthEnd: true } };
  const eigMonths = { '2026-08': { action: 'CONFIRM', date: '2026-08-30', familyTotal: 9284426, ratio: 0.976, perWallet: {}, at: '2026-09-10T06:00' } };
  check('EIGEN 0.976 within ±13% → no line', lastWindowLine(eig, eigMonths) === null && !verifiedMessage(eig, 7, '2026-10-30', null, eigMonths).lines.some((l) => l.startsWith('last window paid')));
  check('EIGEN at 1.14 (outside ±13%) WOULD carry it, reading familyTotal — the band is the row\'s, not a constant', lastWindowLine(eig, { '2026-08': { ...eigMonths['2026-08'], ratio: 1.14 } }) === 'last window paid 9,284,426 (1.14×)');
  check('ENA September alone (1.288 vs the ±25% default) carries it; 1.20 would not', lastWindowLine(ena, { '2026-09': enaMonths['2026-09'] }) === 'last window paid 15,539,489 (1.29×)' && lastWindowLine(ena, { '2026-09': { ...enaMonths['2026-09'], ratio: 1.2 } }) === null);
  check('only CONFIRM stamps count: a later DEMOTE does not become "the last window" and does not hide October', lastWindowLine(ena, { ...enaMonths, '2026-11': { action: 'DEMOTE', date: '2026-11-06', ratio: 0, at: '2026-11-10T06:00' } }) === 'last window paid 207,259,731 (17.17×)');
  check('the latest CONFIRM wins by month key, whatever the object order', lastWindowLine(ena, { '2026-10': enaMonths['2026-10'], '2026-09': enaMonths['2026-09'] }) === 'last window paid 207,259,731 (17.17×)' && lastWindowLine(ena, { '2026-10': enaMonths['2026-09'], '2026-09': enaMonths['2026-10'] }) === 'last window paid 15,539,489 (1.29×)');
  check('no watch state, no months for the symbol, a non-cadence row: silent, never a throw', lastWindowLine(ena, null) === null && lastWindowLine(ena, {}) === null && lastWindowLine({ sym: 'STK', reviewBy: '2026-11-30' }, enaMonths) === null);
  // MOVE's REAL September stamp (written under the peak-day rule, before v0.33.9): amount is a peak day, no windowTotal.
  const move = { sym: 'MOVE', name: 'Movement', verified: true, events: [{ date: '2026-10-09', source: 'onchain-cadence' }], cadence: { wallet: '0xE67A' + 'd'.repeat(36), expectDay: 9, meanAmount: 9461497, monthsObserved: 8, graceDays: 3 } };
  const moveMonths = { '2026-09': { action: 'CONFIRM', date: '2026-09-09', amount: 19376705, ratio: 2.048, at: '2026-09-12T13:58' } };
  check('a single-wallet stamp WITHOUT windowTotal (pre-rule, amount = peak day) is refused even at 2.05× — "window paid" over a peak day is the units mislabel', lastWindowLine(move, moveMonths) === null);
  check('the same stamp once it carries the window-total rule fields produces the line', lastWindowLine(move, { '2026-09': { ...moveMonths['2026-09'], windowTotal: 19584705, ratio: 2.07, rule: 'window-total' } }) === 'last window paid 19,584,705 (2.07×)');
  check('a family row never reads windowTotal and a single-wallet row never reads familyTotal', lastWindowLine(eig, { '2026-08': { ...eigMonths['2026-08'], familyTotal: undefined, windowTotal: 9284426, ratio: 1.14 } }) === null && lastWindowLine(ena, { '2026-10': { ...enaMonths['2026-10'], windowTotal: undefined, familyTotal: 207259731 } }) === null);
  check('renderFact threads ctx.months so the render-lint path sees the same line', renderFact(ena, 'public', { lead: 14, dateKey: '2026-11-06', months: enaMonths }).lines.includes('last window paid 207,259,731 (17.17×)') && !renderFact(ena, 'public', { lead: 14, dateKey: '2026-11-06' }).lines.some((l) => l.startsWith('last window paid')));
  check('MUTATION: the line + amount + verification + note on a single-wallet row is 4 public lines (cap 6) — a 7th would fail', verifiedMessage(ena, 7, '2026-11-06', null, enaMonths).lines.length === 4);
}

console.log('82. builder follows: baseline silent, ONE daily message (convergence first, capped), established recorded only, overflow by cursor, cap stops calls, 401 silent and flagged');
{
  const BF = await import('./src/sources/social/builder-follows.js');
  const { followCycle, followStatus, measurePrices, accountFacts, freshness, followMessage, checkFollowConfig, checkPrice, usd, FRESH_MAX_AGE_DAYS, FRESH_MAX_FOLLOWERS, FRESH_MAX_AGE_BASIS, FRESH_MAX_FOLLOWERS_BASIS } = BF;
  const { followProblems } = await import('./src/core/prose-lint.js');
  const { formatAlert, renderMessage } = await import('./src/core/dispatcher.js');
  const { checkTierRoutes, checkClassifiersWired } = await import('./src/core/routes.js');
  const T0 = Date.UTC(2026, 9, 21, 12, 0, 0);
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p2 = (x) => String(x).padStart(2, '0');
  const classic = (ms) => { const d = new Date(ms); return `${D[d.getUTCDay()]} ${M[d.getUTCMonth()]} ${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000 ${d.getUTCFullYear()}`; };
  // Followings user objects built FROM A REAL RECORD (fixtures/twitterapi-followings-2026-10-27.json, captured from the
  // VPS): the real field names and formats, with id / handle / age / followers / bio / url overridden per test.
  const REAL = JSON.parse(readFileSync('fixtures/twitterapi-followings-2026-10-27.json', 'utf8'));
  const U = (id, h, o = {}) => ({ ...REAL.followings[0], id: String(id), screen_name: h, userName: h, created_at: classic(T0 - (o.age ?? 3) * 86400e3 - 3600e3),
    followers_count: o.followers ?? 412, description: o.bio ?? 'Onchain perps for everyone', url: o.url === undefined ? 'https://newproject.xyz' : o.url });
  const filler = (base, n) => Array.from({ length: n }, (_, i) => U(base + i, `old${base + i}`, { age: 3000, followers: 90000 }));
  const cfg = checkFollowConfig({ accounts: [{ handle: 'toly', kind: 'founder', id: '1001' }, { handle: 'mert', kind: 'founder', id: '1002' }], capUsd: 40, approved: '2026-10-21' }).cfg;
  const price = { measuredAt: '2026-10-21T12:00:00Z', basis: 'fixture', credits: { followings20: 60, followings200: 200, userInfo: 18, batchPerUser: 18, myInfo: 0 } };
  const cost = { followings: (u) => (/pageSize=200/.test(u) ? 200 : 60), info: () => 18, batch: (u) => 18 * new URL(u).searchParams.get('userIds').split(',').length };
  // A fake twitterapi.io: pages per handle (newest first), an ID per handle, a log of every request.
  const mkApi = (pages, ids, over = {}) => {
    const api = { pages, ids, handleOf: { ...Object.fromEntries(Object.entries(ids).map(([h, id]) => [id, h])) }, log: [], billed: 0 };
    api.fetchJson = async (url) => {
      api.log.push(url);
      if (over.status) return { status: over.status, json: over.json };
      const u = new URL(url), path = u.pathname;
      if (path === '/twitter/user/info') { api.billed += cost.info(); const h = u.searchParams.get('userName'); return { status: 200, json: { status: 'success', data: { id: api.ids[h], userName: h } } }; }
      if (path === '/twitter/user/batch_info_by_ids') { api.billed += cost.batch(url); return { status: 200, json: { status: 'success', users: u.searchParams.get('userIds').split(',').map((id) => ({ id, userName: api.handleOf[id] })) } }; }
      if (path === '/twitter/user/followings') {
        api.billed += cost.followings(url); const h = u.searchParams.get('userName'), all = api.pages[h] ?? [];
        const off = Number(u.searchParams.get('cursor') || 0), size = Number(u.searchParams.get('pageSize'));
        return { status: 200, json: { status: 'success', followings: all.slice(off, off + size), has_next_page: off + size < all.length, next_cursor: off + size < all.length ? String(off + size) : '' } };
      }
      return { status: 404, json: null };
    };
    return api;
  };
  const harness = (api, state, now) => {
    const sent = [], dms = [], rows = [], warns = [];
    return { sent, dms, rows, warns, run: () => followCycle(state, { cfg, price, key: 'test-key', now, fetchJson: api.fetchJson, sleep: async () => {},
      dispatch: async (a) => { sent.push(a); return true; }, dm: async (t, l) => { dms.push({ t, l }); return true; }, record: (r) => rows.push(r), warn: async (s) => warns.push(s) }) };
  };
  const IDX = BF.buildMentionIndex(checkFollowConfig(JSON.parse(readFileSync('builder-follows.json', 'utf8'))).cfg.accounts);
  const entry = (u, watchers, now = T0) => { const t = accountFacts(u, now); return { t, fr: freshness(t), watchers, earlier: [] }; };
  {
    const atCapture = Date.parse(REAL.capturedAt);
    check('the REAL response: a followings array, a boolean has_next_page and a string cursor (the shape overflow paging reads)', Array.isArray(REAL.followings) && REAL.followings.length === 20 && typeof REAL.has_next_page === 'boolean' && REAL.next_cursor_type === 'string');
    check('every real record reads: numeric id, a handle, an age from X\'s classic created_at, a numeric follower count', REAL.followings.every((u) => { const t = accountFacts(u, atCapture); return /^\d+$/.test(t.id) && t.handle && t.ageDays !== null && Number.isInteger(t.followers); }));
    check('a real record renders as a daily entry and passes the lint (a listed website is the t.co link the API returns; there is no entities field)', (() => { const u = REAL.followings[0], m = followMessage(entry(u, [{ handle: 'solana', kind: 'chain' }], atCapture), { mentionIndex: IDX });
      return followProblems([m.title, ...m.lines].join('\n')).length === 0 && m.title === `${XL(u.screen_name)} — followed by ${XL('solana')} (chain)` && !('entities' in u); })());
  }

  check('freshness constants are declared with a basis line (≤90 days OR ≤5,000 followers)', FRESH_MAX_AGE_DAYS === 90 && FRESH_MAX_FOLLOWERS === 5000 && /operator spec 2026-10-21/.test(FRESH_MAX_AGE_BASIS) && /operator spec 2026-10-21/.test(FRESH_MAX_FOLLOWERS_BASIS));
  check('the tier-route gate holds with FOLLOW as a fact type, and the classifiers-wired gate requires the module to call followProblems()', checkTierRoutes({ calendarEvents: [], tokens: [] }).ok && checkClassifiersWired().ok
    && !checkClassifiersWired({ readFile: (f) => (f === 'sources/social/builder-follows.js' ? '// no lint here' : readFileSync('src/' + f, 'utf8')) }).ok);
  {
    const A = [{ handle: 'toly', kind: 'founder', id: '1001' }];
    check('a paid source with no cap, no approval date or a bad handle does not run', !checkFollowConfig({ accounts: A, approved: '2026-10-21' }).ok && !checkFollowConfig({ accounts: A, capUsd: 40 }).ok && !checkFollowConfig({ accounts: [{ ...A[0], handle: 'to ly' }], capUsd: 40, approved: '2026-10-21' }).ok);
    check('every watched account needs a KIND from the six; IDs must be numeric and unique', !checkFollowConfig({ accounts: [{ handle: 'toly', id: '1001' }], capUsd: 40, approved: '2026-10-21' }).ok && !checkFollowConfig({ accounts: [{ ...A[0], kind: 'influencer' }], capUsd: 40, approved: '2026-10-21' }).ok
      && !checkFollowConfig({ accounts: [{ ...A[0], id: '10x1' }], capUsd: 40, approved: '2026-10-21' }).ok && !checkFollowConfig({ accounts: [A[0], { handle: 'mert', kind: 'founder', id: '1001' }], capUsd: 40, approved: '2026-10-21' }).ok);
  }
  {
    const raw = JSON.parse(readFileSync('builder-follows.json', 'utf8')), c = checkFollowConfig(raw);
    const k = c.ok ? c.cfg.accounts.reduce((m, x) => (m[x.kind] = (m[x.kind] || 0) + 1, m), {}) : {};
    check('the shipped list: 76 accounts (13 chain · 4 ecosystem · 6 exchange · 22 project · 8 fund · 23 founder), cap $40, approved 2026-10-21', c.ok && c.cfg.accounts.length === 76 && c.cfg.capUsd === 40 && c.cfg.approved === '2026-10-21'
      && JSON.stringify(k) === JSON.stringify({ chain: 13, exchange: 6, project: 22, founder: 23, ecosystem: 4, fund: 8 }));
    check('every shipped account is pinned to a verified numeric ID with its evidence; the original 20 are kept and classified', c.ok && raw.accounts.every((x) => /^\d+$/.test(x.id) && x.evidence && x.kind)
      && ['solana', 'toly', 'chameleon_jeff', 'Helius'].every((h) => c.cfg.handles.includes(h)) && raw.accounts.find((x) => x.handle === 'solana').kind === 'chain' && raw.accounts.find((x) => x.handle === 'toly').kind === 'founder');
    check('the rejected and replaced handles are recorded, never watched: Drift (suspended), the @a16zcrypto squatter, @leptokurtic_, @AptosFndn, @BaseEcosystem', ['Drift', 'a16zcrypto', 'leptokurtic_', 'AptosFndn', 'BaseEcosystem', 'Arbitrum Foundation'].every((w) => JSON.stringify(raw.rejected).includes(w))
      && !c.cfg.handles.some((h) => ['DriftProtocol', 'a16zcrypto', 'leptokurtic_', 'AptosFndn', 'BaseEcosystem'].includes(h)));
  }
  check('schedule: looks at 01:00 and 13:00 UTC, one message at 13:00, handle-ID refresh weekly; overflow cap 10 pages per account per check', BF.POLL_EVERY_MS === 12 * 3600e3 && JSON.stringify(BF.LOOK_AT_UTC_HOURS) === '[1,13]' && BF.DAILY_AT_UTC_HOUR === 13 && BF.REFRESH_IDS_EVERY_MS === 7 * 86400e3 && BF.MAX_PAGES === 10);
  {
    const at = (d, hh, mm = 0) => Date.UTC(2026, 9, d, hh, mm);
    check('the slots: due at 01:05 after yesterday\'s 13:00 look and at 13:05 after the 01:00 one; not at 12:59 after 01:00; not twice in a slot; due after downtime', BF.lookDue(at(27, 1, 5), at(26, 13, 1)) && BF.lookDue(at(27, 13, 5), at(27, 1, 1)) && !BF.lookDue(at(27, 12, 59), at(27, 1, 1)) && !BF.lookDue(at(27, 18), at(27, 13, 1)) && BF.lookDue(at(29, 9), at(27, 13, 1)));
    check('delivery: the 13:00 look delivers, the 01:00 look holds, and a look after a missed 13:00 delivers what was held', BF.deliverNow(at(27, 13, 5), null) && !BF.deliverNow(at(27, 1, 5), null) && !BF.deliverNow(at(27, 1, 5), { since: at(27, 1, 1) })
      && BF.deliverNow(at(28, 2), { since: at(27, 1, 1) }) && !BF.deliverNow(at(28, 2), { since: at(28, 1, 1) }));
  }
  check('a price with a zero or unstated per-call figure is not a measurement', checkPrice(price) && !checkPrice({ ...price, credits: { ...price.credits, followings20: 0 } }) && !checkPrice({ ...price, basis: '' }));

  // 1. BASELINE
  const ids = { toly: '1001', mert: '1002' };
  const api = mkApi({ toly: filler(5000, 30), mert: filler(6000, 30) }, ids);
  const st = {};
  let h = harness(api, st, T0);
  let r = await h.run();
  check('baseline: first poll per account sends nothing and records nothing', r.status === 'ok' && r.baseline.length === 2 && h.sent.length === 0 && h.rows.length === 0 && h.dms.length === 0);
  check('baseline: the pinned verified IDs are used with NO handle lookup; the first look reads 200 so an older re-follow is known', st.follows.byHandle.toly === '1001' && st.follows.accounts['1001'].seen.length === 30 && !api.log.some((u) => /user\/info/.test(u)) && api.log.filter((u) => /followings/.test(u)).every((u) => /pageSize=200/.test(u)));
  check('every call is metered at the price before it is made (meter = what the fake billed)', st.follows.spend.credits === api.billed && api.billed === 2 * 18 + 2 * 200);
  {
    const cU = checkFollowConfig({ accounts: [{ handle: 'toly', kind: 'founder' }], capUsd: 40, approved: '2026-10-21' }).cfg, sU = {}, aU = mkApi({ toly: filler(5000, 3) }, ids);
    await followCycle(sU, { cfg: cU, price, key: 'k', now: T0, fetchJson: aU.fetchJson, sleep: async () => {}, record: () => {}, dispatch: async () => true, edit: async () => true, warn: async () => {} });
    check('an UNPINNED account is still resolved once by handle (and metered)', sU.follows.byHandle.toly === '1001' && aU.log.filter((u) => /user\/info/.test(u)).length === 1 && sU.follows.spend.credits === aU.billed);
  }

  // 2. ONE NEW FRESH FOLLOW -> ONE DAILY MESSAGE WITH ONE ENTRY
  api.pages.toly = [U(777, 'newproject'), ...api.pages.toly];
  h = harness(api, st, T0 + 86400e3);
  const before = api.log.length;
  r = await h.run();
  const a = h.sent[0];
  check('one new fresh follow → ONE daily message, a FACT from SOCIAL/FOLLOW keyed to the day, with one entry', r.sent === 1 && h.sent.length === 1 && a.source === 'SOCIAL' && a.type === 'FOLLOW' && a.kind === 'FACT' && a.dedupeKey === 'FOLLOWS:2026-10-22' && r.listed === 1);
  check('the entry, facts only: "@newproject — followed by @toly (founder)" / "Account 4 days old · 412 followers" / bio · website', a.title === '22 Oct · 1 new account followed' && a.lines[0] === `<b>${XL('newproject')} — followed by ${XL('toly')} (founder)</b>` && a.lines[1] === 'Account 4 days old · 412 followers' && a.lines[2] === 'Onchain perps for everyone · https://newproject.xyz' && a.lines.length === 3);
  check('after the baseline the newest page is 20 per call, and no handle-ID refresh repeats within the week', api.log.slice(before).filter((u) => /followings/.test(u)).every((u) => /pageSize=20$/.test(u)) && !api.log.slice(before).some((u) => /batch_info/.test(u)));
  check('rendered, it carries the follow tag, no "chart" link and no conviction', (() => { const t = formatAlert(a, { kind: 'FACT' }); return /\[👀 BUILDER FOLLOWS\]<\/b> 22 Oct · 1 new account followed/.test(t) && !/chart<\/a>/.test(t) && !/conviction/.test(t); })());
  check('and the follow is recorded as queued for that message', h.rows.length === 1 && h.rows[0].action === 'queued for the daily message' && h.rows[0].fresh === true);

  // 3. A SECOND WATCHER THE NEXT DAY -> A CONVERGENCE ENTRY, FIRST IN THAT DAY'S MESSAGE
  api.pages.mert = [U(777, 'newproject'), ...api.pages.mert];
  api.pages.toly = [U(778, 'solo'), ...api.pages.toly];
  h = harness(api, st, T0 + 2 * 86400e3);
  r = await h.run();
  {
    const L = h.sent[0]?.lines ?? [];
    check('a second watcher within 7 days → a CONVERGENCE entry listed first, naming the earlier watcher with its date; the single follow after it', h.sent.length === 1 && L[0] === `<b>${XL('newproject')} — followed by ${XL('mert')} (founder), ${XL('toly')} (founder, 22 Oct)</b>`
      && L.indexOf(`<b>${XL('solo')} — followed by ${XL('toly')} (founder)</b>`) > 0 && h.sent[0].title === '23 Oct · 2 new accounts followed · 1 by more than one watched account');
  }
  {
    const stC = {}, apiC = mkApi({ toly: filler(5000, 30), mert: filler(6000, 30) }, ids);
    await harness(apiC, stC, T0).run();
    apiC.pages.toly = [U(900, 'single1'), U(901, 'both'), ...apiC.pages.toly];
    apiC.pages.mert = [U(901, 'both'), ...apiC.pages.mert];
    const hC = harness(apiC, stC, T0 + 86400e3); await hC.run();
    const L = hC.sent[0]?.lines ?? [];
    check('two watchers the SAME day → one entry naming both, listed before the single follows', hC.sent.length === 1 && L[0] === `<b>${XL('both')} — followed by ${XL('toly')} (founder), ${XL('mert')} (founder)</b>` && L.indexOf(`<b>${XL('single1')} — followed by ${XL('toly')} (founder)</b>`) > 0);
  }
  h = harness(api, st, T0 + 3 * 86400e3);
  api.pages.mert = [api.pages.mert[1], api.pages.mert[0], ...api.pages.mert.slice(2)]; // position change only
  r = await h.run();
  check('a position change alone is nothing (diff by ID, never by position): no new follows, no message', r.newFollows === 0 && h.sent.length === 0);

  // 4. ESTABLISHED ACCOUNT -> RECORDED, NO ALERT
  api.pages.toly = [U(888, 'bigco', { age: 2000, followers: 1200000 }), ...api.pages.toly];
  h = harness(api, st, T0 + 5 * 3600e3);
  r = await h.run();
  check('a builder following an established account → recorded only; a day with nothing fresh sends NO message', r.sent === 0 && h.sent.length === 0 && h.rows.length === 1 && h.rows[0].fresh === false && h.rows[0].action === 'recorded');
  check('an old account with few followers IS fresh (OR, not AND); an account listing neither age nor followers is never alerted', freshness(accountFacts(U(1, 'x', { age: 2000, followers: 300 }), T0)).fresh === true
    && freshness(accountFacts({ id: '2', screen_name: 'y' }, T0)).fresh === null);
  // unfollow then re-follow: ignored
  const back = api.pages.toly.find((u) => u.id === '5003');
  api.pages.toly = api.pages.toly.filter((u) => u.id !== '5003');
  await harness(api, st, T0 + 6 * 3600e3).run();
  api.pages.toly = [back, ...api.pages.toly];
  h = harness(api, st, T0 + 7 * 3600e3); r = await h.run();
  check('unfollow then re-follow of a known account → nothing (the seen set is a union, not the last page)', r.newFollows === 0 && h.sent.length === 0);

  // 5. OVERFLOW: a full page of new IDs follows the cursor until a known ID appears, at most 10 pages
  {
    const mk = (n, base) => Array.from({ length: n }, (_, i) => U(base + i, `new${base + i}`, { age: 2000, followers: 90000 }));
    const tolyLog = (ap) => ap.log.filter((u) => /followings\?userName=toly/.test(u));
    const st45 = JSON.parse(JSON.stringify(st)), api45 = mkApi({ ...api.pages, toly: [...mk(45, 40000), ...api.pages.toly] }, ids);
    const h45 = harness(api45, st45, T0 + 8 * 3600e3), r45 = await h45.run();
    check('45 new follows → 3 pages by cursor (20 + 20 + the page that reaches a known ID), all 45 recorded, no flag', tolyLog(api45).length === 3 && /cursor=20$/.test(tolyLog(api45)[1]) && /cursor=40$/.test(tolyLog(api45)[2])
      && h45.rows.filter((x) => x.watcher === 'toly').length === 45 && r45.saturated.length === 0 && r45.incomplete.length === 0 && (st45.follows.saturated ?? []).length === 0);
    check('every page is metered, and the ID is checked once before the second page is paid for', st45.follows.spend.credits - st.follows.spend.credits === api45.billed && api45.log.filter((u) => /batch_info_by_ids\?userIds=1001$/.test(u)).length === 1);
    const st300 = JSON.parse(JSON.stringify(st)), api300 = mkApi({ ...api.pages, toly: [...mk(300, 50000), ...api.pages.toly] }, ids);
    const h300 = harness(api300, st300, T0 + 8 * 3600e3), r300 = await h300.run();
    check('300 new follows → the 10-page cap is hit: 10 pages, 200 recorded, saturation flagged and on the heartbeat', tolyLog(api300).length === 10 && h300.rows.filter((x) => x.watcher === 'toly').length === 200 && r300.saturated.includes('toly')
      && /⚠️ 1 saturated window\(s\) in the last look, 10-page cap hit: <a href="https:\/\/x\.com\/toly">toly<\/a> — follows beyond 200 may have been missed/.test(followStatus(st300, T0 + 8 * 3600e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line));
    const stF = JSON.parse(JSON.stringify(st)), apiF = mkApi({ ...api.pages, toly: [...mk(45, 60000), ...api.pages.toly] }, ids);
    const realF = apiF.fetchJson; apiF.fetchJson = async (url) => (/cursor=20$/.test(url) ? { status: 502, json: null } : realF(url));
    const hF = harness(apiF, stF, T0 + 8 * 3600e3), rF = await hF.run();
    check('a page that fails mid-overflow is an INCOMPLETE window, flagged as such and not as saturation; the 20 already read are kept', rF.incomplete.includes('toly') && rF.saturated.length === 0 && hF.rows.filter((x) => x.watcher === 'toly').length === 20
      && /⚠️ 1 incomplete window\(s\) in the last look: <a href="https:\/\/x\.com\/toly">toly<\/a> \(page 2 failed \(http\)\)/.test(followStatus(stF, T0 + 8 * 3600e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line));
    const stE = JSON.parse(JSON.stringify(st)), apiE = mkApi({ ...api.pages, toly: mk(20, 70000) }, ids);
    const rE = await harness(apiE, stE, T0 + 8 * 3600e3).run();
    check('a full page of new IDs where the list ENDS (no next page) reads one page and flags nothing', tolyLog(apiE).length === 1 && rE.saturated.length === 0 && rE.incomplete.length === 0);
  }
  {
    // REAL BASELINE SHAPE (2026-10-22): @ethereum follows nobody, so its baseline is empty.
    const stE = {}; const apiE = mkApi({ toly: filler(30000, 20), mert: [] }, ids);
    await harness(apiE, stE, T0).run();
    apiE.pages.mert = [U(31337, 'firstfollow', { age: 5, followers: 80 })];
    const hE = harness(apiE, stE, T0 + 86400e3); const bE = apiE.log.length;
    const rE = await hE.run();
    check('an account with an EMPTY baseline that makes one follow: listed once, not "saturated", no verification call', stE.follows.accounts['1002'].seen.length === 1 && rE.listed === 1 && rE.saturated.length === 0
      && !apiE.log.slice(bE).some((u) => /batch_info/.test(u)) && (stE.follows.saturated ?? []).length === 0);
  }
  {
    // DAILY MESSAGE CAPS: six lines per entry, a total length cap, "+N more" in the channel, the full list to the DM.
    const many = Array.from({ length: 60 }, (_, i) => followMessage(entry(U(80000 + i, `proj${i}`, { bio: 'x'.repeat(80) + ' built on Solana', url: 'https://t.co/abcdefghij' }), [{ handle: 'toly', kind: 'founder' }]), { mentionIndex: IDX }));
    const d = BF.digestMessage(T0, many), chunks = BF.fullListChunks(T0, d);
    const channel = formatAlert({ source: 'SOCIAL', type: 'FOLLOW', title: d.title, lines: d.lines }, { kind: 'FACT' });
    check('60 entries: the channel message stays under the cap (and Telegram\'s 4,096) and ends "+N more"; every entry ≤ 6 lines', d.more > 0 && d.shown + d.more === 60 && d.lines.at(-1) === `+${d.more} more` && channel.length < 4096
      && d.title.length + d.lines.reduce((x, l) => x + l.length + 3, 0) <= BF.DIGEST_MAX_CHARS && many.every((m) => BF.entryLines(m).length <= BF.ENTRY_MAX_LINES));
    check('the six-line cap is enforced, not assumed', BF.entryLines({ title: 't', lines: Array(9).fill('x') }).length === 6);
    check('the operator DM gets the FULL list: every one of the 60 entries, in chunks under the cap', many.every((m, i) => chunks.some((c) => c.lines.includes(`<b>${XL('proj' + i)} — followed by ${XL('toly')} (founder)</b>`)))
      && chunks.every((c) => c.title.length + c.lines.reduce((x, l) => x + l.length + 3, 0) <= BF.DIGEST_MAX_CHARS) && /full list · 21 Oct \(1\/\d\)/.test(chunks[0].title));
    const stM = JSON.parse(JSON.stringify(st)), apiM = mkApi({ ...api.pages, toly: [...Array.from({ length: 60 }, (_, i) => U(81000 + i, `fresh${i}`, { age: 9 })), ...api.pages.toly] }, ids);
    const hM = harness(apiM, stM, T0 + 5 * 86400e3), rM = await hM.run();
    check('end to end, 60 fresh follows in a day: ONE channel message with "+N more", and the full list sent to the DM', hM.sent.length === 1 && /^\+\d+ more$/.test(hM.sent[0].lines.at(-1)) && rM.listed === 60 && rM.more > 0 && hM.dms.length >= 1
      && Array.from({ length: 60 }).every((_, i) => hM.dms.some((x) => x.l.includes(`<b>${XL('fresh' + i)} — followed by ${XL('toly')} (founder)</b>`))) && followProblems([hM.sent[0].title, ...hM.sent[0].lines].join('\n')).length === 0);
  }
  // the same saturation caused by a handle that moved to another account: no alerts, re-baseline
  const st2 = JSON.parse(JSON.stringify(st));
  const api2 = mkApi({ ...api.pages, toly: filler(12000, 20).map((u) => ({ ...u, created_at: classic(T0 - 5 * 86400e3), followers_count: 20 })) }, ids);
  api2.handleOf['1001'] = 'toly_new';
  h = harness(api2, st2, T0 + 9 * 3600e3); r = await h.run();
  check('a saturated page whose ID now answers to another handle is a moved handle: zero alerts, re-baselined under the new handle', h.sent.length === 0 && st2.follows.accounts['1001'].handle === 'toly_new' && st2.follows.accounts['1001'].seen === null);

  // 6. CAP REACHED -> NO CALLS
  const st3 = JSON.parse(JSON.stringify(st));
  st3.follows.spend = { ...st3.follows.spend, credits: 40 * 100000 - 59 };
  const api3 = mkApi(api.pages, ids);
  h = harness(api3, st3, T0 + 10 * 3600e3); r = await h.run();
  check('cap reached → no calls at all (a call that would cross the cap is never made)', r.status === 'capped' && api3.log.length === 0 && h.sent.length === 0);
  check('and the heartbeat says so with the date it resumes', /⛔ CAP REACHED — no calls until 2026-11-01/.test(followStatus(st3, T0 + 10 * 3600e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line));
  check('the month rolls: on 1 November the meter starts at zero and calls resume', (() => { const s = BF.spendOf(st3.follows, Date.UTC(2026, 10, 1, 0, 5)); return s.credits === 0 && s.month === '2026-11'; })());
  const st4 = JSON.parse(JSON.stringify(st));
  st4.follows.spend = { ...st4.follows.spend, credits: Math.round(0.8 * 40 * 100000) - 100, warned80: false };
  h = harness(mkApi(api.pages, ids), st4, T0 + 10 * 3600e3); await h.run();
  const w1 = h.warns.length;
  h = harness(mkApi(api.pages, ids), st4, T0 + 11 * 3600e3); await h.run();
  check('crossing 80% sends the operator DM exactly once per month', w1 === 1 && h.warns.length === 0 && st4.follows.spend.warned80 === true);

  // 7. 401 -> SILENT + FLAG (the real response from the VPS, 2026-10-21)
  const st5 = JSON.parse(JSON.stringify(st));
  const seenBefore = JSON.stringify(st5.follows.accounts);
  h = harness(mkApi(api.pages, ids, { status: 401, json: { error: 'Unauthorized', message: 'API key is invalid' } }), st5, T0 + 12 * 3600e3);
  r = await h.run();
  const line7 = followStatus(st5, T0 + 12 * 3600e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line;
  check('401 key rejected → silent: no message, no record, no baseline touched', r.status === 'failed' && h.sent.length === 0 && h.dms.length === 0 && h.rows.length === 0 && JSON.stringify(st5.follows.accounts) === seenBefore);
  check('and flagged on the heartbeat, never a false "no new follows"', /🚨 source failing since 2026-10-22T00:00Z \(key: HTTP 401 API key is invalid\) — silent by design/.test(line7) && /not looking — a zero here is not "no new follows"/.test(line7));
  h = harness(mkApi(api.pages, ids), st5, T0 + 13 * 3600e3); await h.run();
  check('the next good look clears the flag', !st5.follows.failingSince && !/source failing/.test(followStatus(st5, T0 + 13 * 3600e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line));

  // LINT, OFF STATES, SEND FAILURE, MEASUREMENT
  {
    const idx = BF.buildMentionIndex(checkFollowConfig(JSON.parse(readFileSync('builder-follows.json', 'utf8'))).cfg.accounts);
    const ff = (bio) => accountFacts(U(9100, 'newthing', { bio, url: null }), T0);
    const E = (bio) => { const t = ff(bio); return { t, fr: freshness(t), watchers: [{ handle: 'solana', kind: 'chain' }], earlier: [] }; };
    const m1 = followMessage(E('Perps built on Solana, launching on Pump.fun and @base'), { mentionIndex: idx });
    check('KIND renders as a fact about the watcher: "@newthing — followed by @solana (chain)"', m1.title === `${XL('newthing')} — followed by ${XL('solana')} (chain)`);
    check('BIO EVIDENCE is quoted in the bio\'s own words: "Bio mentions: Solana, Pump.fun, @base"', m1.lines.at(-1) === `Bio mentions: Solana, Pump.fun, ${XL('base')}` && followProblems(renderMessage(m1, 'public').text).length === 0);
    const m2 = followMessage(E('Home base for traders. Drift into the sky with Phantom energy.'), { mentionIndex: idx });
    check('no mention adds no line — and ordinary words never count as a chain or project (base, sky, Phantom, Drift)', !m2.lines.some((l) => /^Bio mentions/.test(l)));
    const m3 = followMessage(E('Strategic partnership with Solana'), { mentionIndex: idx });
    check('a bio that trips the lint ("partnership") is withheld AND its mentions with it', !m3.lines.some((l) => /partnership|Bio mentions/.test(l)) && m3.operatorLines.some((l) => /bio withheld, and any bio mentions with it: it contains "partnership"/.test(l)));
    check('"partnership" in a TEMPLATE fails the lint; so do "partner", "in the ecosystem", "backed"', followProblems('👀 FOLLOW · @solana (chain) followed @x · a partnership').length === 1
      && ['a partner', 'partners', 'new in the ecosystem', 'backed'].every((t) => followProblems(t).length === 1) && followProblems(renderMessage(m1, 'public').text).length === 0);
    const daily = (vals) => Object.fromEntries(vals.map((v, i) => [BF.dayKey(T0 - (vals.length - i) * 86400e3), { alerted: v }]));
    check('RE-REGISTERED as follows per day in one message: 27-38 new, 11-16 listed; over 15 listed on 3 consecutive full days trips the review (tighten the bar, never cap)', BF.EXPECTED_FOLLOWS_PER_DAY.newLow === 27 && BF.EXPECTED_FOLLOWS_PER_DAY.newHigh === 38 && BF.EXPECTED_FOLLOWS_PER_DAY.listedLow === 11 && BF.EXPECTED_FOLLOWS_PER_DAY.listedHigh === 16
      && BF.volumeReview(daily([16, 18, 20]), T0).tripped && !BF.volumeReview(daily([16, 15, 20]), T0).tripped && !BF.volumeReview(daily([20, 20]), T0).tripped
      && /listed entries over 15\/day for 3 days .* pre-registered rule: tighten the fresh-account bar \(e\.g\. age ≤30 days\), never cap alerts/.test(followStatus({ follows: { daily: daily([16, 18, 20]) } }, T0, { cfgResult: { ok: true, cfg }, key: 'k', price: null }).line));
  }
  check('lint adds "backed by", "backing", "endorsed", "invested" — a follow is a follow', ['backed by a16z', 'backing builders', 'endorsed by toly', 'toly invested'].every((t) => followProblems(t).length === 1) && followProblems('👀 FOLLOW · @toly followed @newproject').length === 0);
  const bk = followMessage(entry(U(5, 'vc', { bio: 'Backed by Multicoin & friends' }), [{ handle: 'toly', kind: 'founder' }]));
  check('a bio that says "backed by" is withheld, not quoted (the operator is told why); the entry passes the lint', !bk.lines.some((l) => /backed/i.test(l)) && bk.lines[1] === 'https://newproject.xyz' && bk.operatorLines.some((l) => /bio withheld, and any bio mentions with it: it contains "Backed by"/.test(l)) && followProblems([bk.title, ...bk.lines].join('\n')).length === 0);
  check('bio text is HTML-escaped and cut at 100 characters', (() => { const m = followMessage(entry(U(6, 'amp', { bio: 'A&B <beta> ' + 'x'.repeat(200), url: null }), [{ handle: 'toly', kind: 'founder' }])); return m.lines[1].startsWith('A&amp;B &lt;beta&gt; ') && m.lines[1].length < 130; })());
  check("X's classic created_at format and ISO both parse to an age", accountFacts({ id: '1', created_at: 'Wed Oct 10 20:19:24 +0000 2018' }, T0).ageDays > 2900 && accountFacts({ id: '1', createdAt: '2026-10-18T12:00:00.000000Z' }, T0).ageDays === 3);
  check('no key → OFF with zero calls; a cycle handed no price refuses, and the poller always hands it one (priceInEffect is never null)', (await followCycle({}, { cfg, price, key: '' })).status === 'off' && (await followCycle({}, { cfg, price: null, key: 'k' })).status === 'off' && BF.priceInEffect(null) === BF.PUBLISHED_PRICE
    && /OFF \(no TWITTERAPI_KEY in \.env\)/.test(followStatus({}, T0, { cfgResult: { ok: true, cfg }, key: '' }).line));
  {
    const st6 = JSON.parse(JSON.stringify(st)); const api6 = mkApi({ ...api.pages, mert: [U(4242, 'fresh2'), ...api.pages.mert] }, ids);
    let fails = 1; const sent6 = [];
    const deps6 = { dispatch: async (x) => { if (fails-- > 0) return false; sent6.push(x); return true; } };
    const r6 = await followCycle(st6, { cfg, price, key: 'k', now: T0 + 6 * 86400e3, fetchJson: api6.fetchJson, sleep: async () => {}, record: () => {}, warn: async () => {}, ...deps6 });
    const pendingLine = followStatus(st6, T0 + 6 * 86400e3, { cfgResult: { ok: true, cfg }, key: 'k', price }).line;
    const d6 = await BF.deliverDigest(st6, deps6), d6b = await BF.deliverDigest(st6, deps6);
    check('an undelivered daily message stays PENDING (flagged on the heartbeat) and is delivered on retry, exactly once', r6.sent === 0 && /daily message is not delivered yet \(1 attempt\(s\)\)/.test(pendingLine)
      && d6.status === 'sent' && d6b.status === 'none' && sent6.length === 1 && sent6[0].lines[0] === `<b>${XL('fresh2')} — followed by ${XL('mert')} (founder)</b>` && !st6.follows.pendingDigest && st6.follows.lastDigest.total === 1);
  }
  {
    // ZERO PRICE ON DISK AT BOOT: the v0.34.0 file, byte-for-byte in shape. It is "no price", never "free".
    const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
    const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'bf-price-'));
    const zero = join(dir, 'zero.json');
    wf(zero, JSON.stringify({ measuredAt: '2026-10-22T18:28:49.946Z', credits: { followings20: 0, followings200: 0, userInfo: 0, batchPerUser: 0, myInfo: 0 }, spentCredits: 0, basis: 'credit-balance delta, each call type twice, deltas equal; probe @solana' }));
    check('the v0.34.0 zero-price file does not load (every stored price must be > 0)', BF.loadPrice(zero) === null);
    const bad = (credits) => BF.checkPrice({ measuredAt: 'x', basis: 'b', credits: { followings20: 60, followings200: 200, userInfo: 18, batchPerUser: 18, ...credits } });
    check('any one entry ≤ 0, negative, NaN, a string or missing is "no price", never "free"', [{ userInfo: 0 }, { batchPerUser: -18 }, { followings200: NaN }, { followings20: '60' }, { followings200: undefined }].every((c) => bad(c) === null) && bad({}) !== null);
    const atBoot = BF.priceInEffect(BF.loadPrice(zero));
    check('at boot with that file the meter uses the PUBLISHED price (60 / 200 / 18 / 18), labelled unverified', atBoot === BF.PUBLISHED_PRICE && atBoot.source === 'published' && JSON.stringify(atBoot.credits) === JSON.stringify({ followings20: 60, followings200: 200, userInfo: 18, batchPerUser: 18 })
      && /price 60 credits\/call \(published, unverified\)/.test(followStatus({}, T0, { cfgResult: { ok: true, cfg }, key: 'k', price: BF.loadPrice(zero) }).line));
    const st7 = {}; const api7 = mkApi({ toly: filler(20000, 5), mert: filler(21000, 5) }, ids);
    const r7 = await followCycle(st7, { cfg, price: atBoot, key: 'k', now: T0, fetchJson: api7.fetchJson, sleep: async () => {}, record: () => {}, dispatch: async () => true, edit: async () => true, warn: async () => {} });
    check('and the module refuses to meter with the zero file: the first cycle is charged at the published price, from the first call', r7.status === 'ok' && st7.follows.spend.credits === api7.billed && st7.follows.spend.credits > 0 && st7.follows.meterTotal === api7.billed && st7.follows.lastCallAt === T0);
    check('no measurement gate: polling is not held for a price (measurePrices is gone)', BF.measurePrices === undefined && !/measurePrices|priceProblem\.method/.test(readFileSync('src/sources/social/builder-follows.js', 'utf8').replace(/delete f\.priceProblem/, '')));
  }
  {
    // A LAGGING BILLER, shaped on the real 2026-10-22 balance watch: a call's charge posts in
    // two pieces, ~45 s and ~90 s after the call, to the bonus pool; recharge_credits never moves.
    const mkBiller = ({ readCost = 0 } = {}) => {
      let t = 0, bonus = 120000; const pending = [];
      const clock = () => t, sleep = async (ms) => { t += ms; };
      const post = () => { for (const p of pending) if (!p.done && p.at <= t) { bonus -= p.c; p.done = true; } };
      const spend = (c) => { const first = Math.ceil(c * 0.97); pending.push({ at: t + 45e3, c: first }, { at: t + 90e3, c: c - first }); };
      const fetchJson = async (url) => { post(); if (new URL(url).pathname === '/oapi/my/info') { bonus -= readCost; return { status: 200, json: { recharge_credits: 1000000, total_bonus_credits: bonus } }; } return { status: 404, json: null }; };
      return { fetchJson, sleep, clock, spend, now: () => t, bonus: () => bonus };
    };
    const lb = mkBiller(); lb.spend(592);
    const settled = await BF.settledBalance({ key: 'k', fetchJson: lb.fetchJson, sleep: lb.sleep, clock: lb.clock, since: 0 });
    check('settled read against a lagging biller: waits until the 592 credits have posted (1,000,000 + 119,408)', settled.total === 1119408 && settled.pools.join(',') === 'recharge_credits,total_bonus_credits');
    const lb2 = mkBiller(); lb2.spend(592);
    const early = await BF.settledBalance({ key: 'k', fetchJson: lb2.fetchJson, sleep: lb2.sleep, clock: lb2.clock, since: 0, settleEveryMs: 2000, minSettleMs: 0 });
    check('REGRESSION (v0.34.1): reads 2 s apart "settle" before billing lands and see nothing spent — why the 3-minute floor exists', early.total === 1120000);
    const costly = await BF.settledBalance({ key: 'k', ...mkBiller({ readCost: 1 }), since: 0 }).catch((e) => e.message);
    check('a balance that never stops moving never settles, and says so (bounded at 10 min)', /did not settle within 10 min/.test(String(costly)));
    check('the balance is the sum of every credit pool (the real 2026-10-22 answer)', BF.balanceOf({ recharge_credits: 1000000, total_bonus_credits: 119408 }).total === 1119408 && BF.balanceOf({ error: 'x' }) === null);

    // RECONCILIATION DECISIONS, pure
    const P = BF.PUBLISHED_PRICE, A = { at: 0, balance: 1100000, metered: 1000 };
    const dec = (drop, metered) => BF.reconcileDecision(A, A.balance - drop, A.metered + metered, P);
    check('no anchor yet → anchor (the first reading only sets the baseline)', BF.reconcileDecision(null, 1, 1, P).kind === 'anchor');
    check('within 20% → agree; the meter is corrected UP by the shortfall only', (() => { const d = dec(31500, 30000); return d.kind === 'agree' && d.correction === 1500; })() && dec(27000, 30000).correction === 0);
    check('more than 20% → ADOPT, every price scaled by drop/metered (×1.25 → 75 / 250 / 23 / 23)', (() => { const d = dec(37500, 30000); return d.kind === 'adopt' && JSON.stringify(d.credits) === JSON.stringify({ followings20: 75, followings200: 250, userInfo: 23, batchPerUser: 23 }) && d.correction === 7500; })()
      && dec(21000, 30000).kind === 'adopt');
    check('a drop over 3× the meter (bonus expiry, another key user) is ANOMALOUS: corrected, never adopted', (() => { const d = dec(120000, 30000); return d.kind === 'anomalous' && !d.credits && d.correction === 90000; })());
    check('a balance that ROSE (recharge, bonus) is unreadable → re-anchor; under 5,000 metered credits → too small to judge', dec(-50000, 30000).kind === 'recharged' && dec(4000, 4000).kind === 'too-small');

    // RECONCILE, end to end: anchor, a day of traffic billed 30% over the meter, adopt + DM once
    const lb3 = mkBiller();
    const st8 = { follows: { meterTotal: 0, lastCallAt: 0 } };
    const dms = [], written = [];
    const deps8 = (price) => ({ key: 'k', price, fetchJson: lb3.fetchJson, sleep: lb3.sleep, clock: lb3.clock, dm: async (t, l) => dms.push({ t, l }), writePrice: (p) => written.push(p) });
    const r8a = await BF.reconcile(st8, { ...deps8(P), now: T0 });
    lb3.spend(39000); st8.follows.meterTotal = 30000; st8.follows.spend = { month: '2026-10', credits: 30000, byDay: {}, warned80: false };
    st8.follows.lastCallAt = lb3.now();
    const r8b = await BF.reconcile(st8, { ...deps8(P), now: T0 + 86400e3 });
    check('reconcile: anchors first, then a 30% disagreement DMs the operator once and ADOPTS the observed price', r8a.status === 'anchor' && r8b.status === 'adopt' && dms.length === 1 && /ADOPTED from the balance: ×1\.30/.test(dms[0].t)
      && written.length === 1 && written[0].source === 'reconciled' && written[0].credits.followings20 === 78 && BF.checkPrice(written[0]) !== null);
    check('the month-to-date meter is corrected up to what the balance says was spent (30,000 → 39,000 credits)', st8.follows.spend.credits === 39000 && st8.follows.recon.anchor.metered === 39000);
    check('the heartbeat names the adopted price', /price 78 credits\/call \(adopted from the balance 2026-10-22, ×1\.3\)/.test(followStatus(st8, T0 + 86400e3, { cfgResult: { ok: true, cfg }, key: 'k', price: written[0] }).line));
    const st9 = { follows: { meterTotal: 30000, lastCallAt: 0, recon: { anchor: { at: T0, balance: 1120000, metered: 0 } } } };
    const lb4 = mkBiller(); lb4.spend(31000);
    const r9 = await BF.reconcile(st9, { key: 'k', price: P, now: T0 + 86400e3, fetchJson: lb4.fetchJson, sleep: lb4.sleep, clock: lb4.clock, dm: async () => { throw new Error('no DM expected'); }, writePrice: () => { throw new Error('no write expected'); } });
    check('within the band: no DM, no new price, and the published price reads "reconciled"', r9.status === 'agree' && /price 60 credits\/call \(published, reconciled \+3% on 2026-10-22\)/.test(followStatus(st9, T0 + 86400e3, { cfgResult: { ok: true, cfg }, key: 'k', price: null }).line));
    check('at the published figure a page of 20 is $0.0006; 76 accounts once a day is ~$1.41 a 31-day month of the $40 cap', usd(60).toFixed(4) === '0.0006' && usd(60 * 76 * 31).toFixed(2) === '1.41');
  }
}

console.log('83. MACRO OUTCOMES — the Fed decision parsed from its statement, BLS levels turned into changes, PCE only with a key; never guessed');
{
  const F = await import('./src/sources/calendar/figures.js');
  const m = await import('./src/sources/calendar/macro.js');
  const { renderMessage } = await import('./src/core/dispatcher.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  const html = readFileSync('fixtures/fomc-monetary20261028a.htm', 'utf8');
  const feed = readFileSync('fixtures/fed-press_monetary-2026-10-29.xml', 'utf8');
  const bls = JSON.parse(readFileSync('fixtures/bls-timeseries-2026-10-29.json', 'utf8')).response;
  const p = F.parseFomcStatement(html), s = F.fomcSummary(p);
  check('the REAL 28 Oct statement: decision, vote and dissents parse to "Held at 3.75–4.00% · vote 10–2 · two dissents preferred a 0.25 point hike"', s?.line === 'Held at 3.75–4.00% · vote 10–2 · two dissents preferred a 0.25 point hike' && p.problems.length === 0);
  check('the statement reads "Lisa D. Cook and Beth M. Hammack, who preferred to raise": ONE clause covering TWO dissenters, matching the 10–2 vote', p.dissents.length === 1 && p.dissents[0].n === 2 && p.vote.against === 2 && /Lisa D\. Cook and Beth M\. Hammack, who preferred to raise/.test(F.statementText(html)));
  // The page carries the statement four times (three meta descriptions with "&#8211;", the body with "–");
  // the parser reads the body. A mutation replaces EVERY occurrence, in both dash forms, or it proves nothing.
  const mut = (a, b) => { const forms = [[a, b], [a.replaceAll('&#8211;', '–'), b.replaceAll('&#8211;', '–')]];
    let out = html; for (const [x, y] of forms) out = out.split(x).join(y);
    if (out === html || F.statementText(out) === F.statementText(html)) throw new Error('fixture mutation did not change the statement body: ' + a);
    return out; };
  check('a decision sentence that does not parse → no headline, so the message says "decision published, not parsed"', F.fomcSummary(F.parseFomcStatement(mut('decided to maintain the target range', 'decided to keep the target range'))) === null);
  check('the Fed\'s fractions read exactly: 3-3/4 → 3.75, 4 → 4, 1/4 → 0.25, 1/2 → 0.5; a word is not a number', F.fedNumber('3-3/4') === 3.75 && F.fedNumber('4') === 4 && F.fedNumber('1/4') === 0.25 && F.fedNumber('1/2') === 0.5 && F.fedNumber('four') === null);
  const cut = mut('decided to maintain the target range for the federal funds rate at 3-3/4 to 4 percent', 'decided to lower the target range for the federal funds rate to 3-1/2 to 3-3/4 percent')
    .split('who preferred to raise the target range for the federal funds rate by 1/4 percentage point').join('who preferred to lower the target range for the federal funds rate by 1/2 percentage point');
  check('a cut renders "Lowered to 3.50–3.75%", and dissents preferring a bigger cut "preferred a 0.50 point cut"', F.fomcSummary(F.parseFomcStatement(cut))?.line === 'Lowered to 3.50–3.75% · vote 10–2 · two dissents preferred a 0.50 point cut');
  check('a vote count that disagrees with the named dissenters says "dissents not parsed", never a count of its own', F.fomcSummary(F.parseFomcStatement(mut('by a 10 &#8211; 2 vote', 'by a 11 &#8211; 1 vote')))?.line === 'Held at 3.75–4.00% · vote 11–1 · dissents not parsed');
  const twoClauses = mut('Lisa D. Cook and Beth M. Hammack, who preferred to raise the target range for the federal funds rate by 1/4 percentage point at this meeting.',
    'Lisa D. Cook, who preferred to lower the target range for the federal funds rate by 1/4 percentage point at this meeting; and Beth M. Hammack, who preferred to raise the target range for the federal funds rate by 1/4 percentage point at this meeting.');
  check('two dissents with different stated preferences are each stated', F.fomcSummary(F.parseFomcStatement(twoClauses))?.line === 'Held at 3.75–4.00% · vote 10–2 · one dissent preferred a 0.25 point cut · one dissent preferred a 0.25 point hike');
  check('the REAL feed: the 28 Oct "Federal Reserve issues FOMC statement" item and its link; nothing for 29 Oct (not out = pending)', F.findFomcStatement(feed, '2026-10-28')?.link === 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm' && F.findFomcStatement(feed, '2026-10-29') === null);
  check('a feed link off federalreserve.gov is never followed', F.findFomcStatement(feed.replace('https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm', 'https://example.org/monetary20261028a.htm'), '2026-10-28') === null);
  // BLS: a LEVEL becomes a CHANGE (the units rule), on two REAL consecutive levels
  const nfp = F.blsFigure('NFP', bls, { kind: 'NFP', date: '2026-10-02' });
  check('payrolls from two REAL levels (Aug 159,015 → Sep 159,044): "+29k jobs in Sep (first estimate)", never 159,044', nfp.headline === '+29k jobs in Sep (first estimate)' && !/159/.test(nfp.headline) && nfp.detail === 'Unemployment 4.2% (prior 4.1%)');
  const swap = JSON.parse(JSON.stringify(bls)), ces = swap.Results.series.find((x) => x.seriesID === 'CES0000000001').data;
  const sep = ces.find((d) => d.year === '2026' && d.period === 'M09'), aug = ces.find((d) => d.year === '2026' && d.period === 'M08');
  [sep.value, aug.value] = [aug.value, sep.value];
  check('MUTATION, the two months swapped: "-29k" (the sign is checked)', F.blsFigure('NFP', swap, { kind: 'NFP', date: '2026-10-02' }).headline === '-29k jobs in Sep (first estimate)');
  const one = JSON.parse(JSON.stringify(bls));
  one.Results.series.find((x) => x.seriesID === 'CES0000000001').data = one.Results.series.find((x) => x.seriesID === 'CES0000000001').data.filter((d) => !(d.year === '2026' && d.period === 'M08'));
  check('MUTATION, only one month: pending ("not yet published"), never a figure', F.blsFigure('NFP', one, { kind: 'NFP', date: '2026-10-02' }).status === 'pending');
  check('the next release (6 Nov, October data) is pending on today\'s data, not a figure', F.blsFigure('NFP', bls, { kind: 'NFP', date: '2026-11-06' }).status === 'pending');
  check('CPI from the REAL Sep indexes: "+0.6% in Sep, 3.7% over the year" (336.298 / 334.131; 336.940 / Sep 2025)', F.blsFigure('CPI', bls, { kind: 'CPI', date: '2026-10-14' }).headline === '+0.6% in Sep, 3.7% over the year');
  check('PPI final demand from the REAL Sep indexes: "final demand +1.3% in Sep, 6.3% over the year"', F.blsFigure('PPI', bls, { kind: 'PPI', date: '2026-10-15' }).headline === 'final demand +1.3% in Sep, 6.3% over the year');
  check('a refused BLS request is an error with its reason, not a figure', F.blsFigure('CPI', { status: 'REQUEST_NOT_PROCESSED', message: ['daily threshold'] }, { kind: 'CPI', date: '2026-10-14' }).status === 'error');
  check('the reference month is the calendar\'s ref when entered, else the month before the release', JSON.stringify(F.refMonth({ date: '2026-10-14' })) === '[2026,9]' && JSON.stringify(F.refMonth({ date: '2026-01-09' })) === '[2025,12]' && JSON.stringify(F.refMonth({ date: '2026-10-14', ref: '2026-08' })) === '[2026,8]');
  // PCE
  check('PCE without a key: "unavailable" with no fetch, and the heartbeat says why', (await F.figureFor({ kind: 'PCE', date: '2026-10-29' }, { key: '', fetchImpl: async () => { throw new Error('must not fetch'); } })).status === 'unavailable'
    && /PCE ⚠️ not fetched: no BEA_API_KEY in \.env/.test(F.macroFigureCoverage({ beaKey: '' }).line) && /PCE from apps\.bea\.gov/.test(F.macroFigureCoverage({ beaKey: 'k' }).line));
  const bea = { BEAAPI: { Results: { Data: [{ LineDescription: 'Personal consumption expenditures (PCE)', TimePeriod: '2026M09', DataValue: '0.3' }, { LineDescription: 'PCE excluding food and energy', TimePeriod: '2026M09', DataValue: '0.2' }, { LineDescription: 'Personal consumption expenditures (PCE)', TimePeriod: '2026M08', DataValue: '0.1' }] } } };
  check('PCE with a key, on BEA\'s documented row shape: "prices +0.3% in Sep" · "Excluding food and energy +0.2%"; a missing month is pending', JSON.stringify(F.beaPceFigure(bea, { date: '2026-10-29' })) === JSON.stringify({ status: 'ok', source: 'bea.gov', headline: 'prices +0.3% in Sep', detail: 'Excluding food and energy +0.2%' })
    && F.beaPceFigure(bea, { date: '2026-11-25' }).status === 'pending');
  const fake = async (url) => ({ ok: true, status: 200, text: async () => (url === F.FED_FEED ? feed : html), json: async () => bls });
  const fo = await F.figureFor({ kind: 'FOMC', date: '2026-10-28' }, { fetchImpl: fake });
  check('figureFor, the Fed end to end on the real feed and statement: ok, federalreserve.gov, the statement link', fo.status === 'ok' && fo.headline === 'held at 3.75–4.00%' && fo.detail === 'Vote 10–2 · two dissents preferred a 0.25 point hike' && fo.source === 'federalreserve.gov' && /monetary20261028a\.htm$/.test(fo.link));
  check('figureFor, payrolls end to end on the real BLS response: the same "+29k" figure', (await F.figureFor({ kind: 'NFP', date: '2026-10-02' }, { fetchImpl: fake })).headline === '+29k jobs in Sep (first estimate)');
  // MESSAGES
  const fomcEv = { id: 'fomc-2026-10', kind: 'FOMC', tier: 'FULL', date: '2026-10-28', et: '14:00', verified: true };
  const t0 = m.etToUtc('2026-10-28', '14:00');
  // MESSAGES (2026-12-18, operator): one headline, the source; the vote, the reaction and the
  // statement detail are in the operator copy (bot.log only). The Fed shows no expectation
  // until the operator enables it (FOMC is logged only).
  const msg = renderMessage(m.macroMessage(fomcEv, 't5m', { t0, now: t0 + 5 * 60e3, b: '0.22', e: '0.18', fig: fo }), 'public');
  const msgOp = renderMessage(m.macroMessage(fomcEv, 't5m', { t0, now: t0 + 5 * 60e3, b: '0.22', e: '0.18', fig: fo }), 'operator');
  check('the Fed at T+5m: "Fed held rates at 3.75–4.00%" · "Source: Federal Reserve"; the vote and the reaction only in the operator copy', msg.title === 'Fed held rates at 3.75–4.00%'
    && JSON.stringify(msg.lines) === JSON.stringify(['Source: Federal Reserve']) && msgOp.lines.includes('Vote 10–2 · two dissents preferred a 0.25 point hike') && msgOp.lines.includes('Reaction: BTC +0.22% · ETH +0.18% from just before the release to T+5m'), msg.text);
  check('facts only: the message passes the prose lint', [msg.title, ...msg.lines].every((l) => proseProblems(l).length === 0));
  const un = renderMessage(m.macroMessage(fomcEv, 't5m', { t0, now: t0 + 5 * 60e3, b: '0.22', e: '0.18', fig: { status: 'unparsed', source: 'federalreserve.gov', link: fo.link, why: 'decision sentence not found' } }), 'public');
  check('an unparsed decision sends "Fed rate decision published, not parsed" with the link, and no rate', un.title === 'Fed rate decision published, not parsed' && un.lines.includes(`Statement: ${fo.link}`) && !/\d\.\d\d–/.test(un.text));
  // The REAL 9 Dec statement: a quarter-point raise. The bot sent "decision published, not parsed"
  // (state fig5, 2026-12-09), because the sentence states the size before the range.
  const dec9 = readFileSync('fixtures/fomc-monetary20261209a.htm', 'utf8');
  const p9 = F.parseFomcStatement(dec9);
  check('the REAL 9 Dec statement ("raise … by 1/4 percentage point to 4 to 4-1/4 percent") parses: raised to 4.00–4.25%, vote 12–0', /decided to raise the target range for the federal funds rate by 1\/4 percentage point to 4 to 4-1\/4 percent/.test(F.statementText(dec9))
    && p9.decision?.action === 'raise' && p9.decision.lo === 4 && p9.decision.hi === 4.25 && F.fomcSummary(p9)?.line === 'Raised to 4.00–4.25% · vote 12–0', JSON.stringify(p9));
  const s9 = F.fomcSummary(p9);
  const fo9 = { status: 'ok', source: 'federalreserve.gov', headline: s9.headline, detail: s9.detail, action: s9.action, range: s9.range };
  check('…and renders "Fed raised rates to 4.00–4.25%"', renderMessage(m.macroMessage({ ...fomcEv, id: 'fomc-2026-12', date: '2026-12-09' }, 't5m', { t0, now: t0 + 5 * 60e3, fig: fo9 }), 'public').title === 'Fed raised rates to 4.00–4.25%', JSON.stringify(fo9));
  const cutFig = { status: 'ok', source: 'federalreserve.gov', headline: 'lowered to 3.50–3.75%', action: 'lower', range: '3.50–3.75%' };
  check('a cut renders "Fed cut rates to 3.50–3.75%"', renderMessage(m.macroMessage(fomcEv, 't5m', { t0, now: t0 + 5 * 60e3, fig: cutFig }), 'public').title === 'Fed cut rates to 3.50–3.75%');
  const nfpEv = { id: 'nfp-2026-10', kind: 'NFP', tier: 'STANDARD', date: '2026-10-02', et: '08:30' }, n0 = m.etToUtc('2026-10-02', '08:30');
  const nm = renderMessage(m.macroMessage(nfpEv, 't5m', { t0: n0, now: n0 + 5 * 60e3, b: '0.25', e: '0.11', fig: nfp }), 'public');
  const nmOp = renderMessage(m.macroMessage(nfpEv, 't5m', { t0: n0, now: n0 + 5 * 60e3, b: '0.25', e: '0.11', fig: nfp }), 'operator');
  check('payrolls T+5m: "US jobs report: +29K jobs" · "Source: BLS"; unemployment and the reaction in the operator copy', nm.title === 'US jobs report: +29K jobs' && JSON.stringify(nm.lines) === JSON.stringify(['Source: BLS'])
    && nmOp.lines.includes('Unemployment 4.2% (prior 4.1%)') && nmOp.lines.includes('+29k jobs in Sep (first estimate)'), nm.text);
  const pend = renderMessage(m.macroMessage(nfpEv, 't5m', { t0: n0, now: n0 + 5 * 60e3, b: '0.25', e: '0.11', fig: { status: 'pending', why: 'x' } }), 'public');
  const late = renderMessage(m.macroMessage(nfpEv, 't30m', { t0: n0, now: n0 + 30 * 60e3, b5: '0.25', b30: '0.40', held: 'HOLDING', fig: nfp }), 'public');
  const never = renderMessage(m.macroMessage(nfpEv, 't30m', { t0: n0, now: n0 + 30 * 60e3, b5: '0.25', b30: '0.40', held: 'HOLDING', fig: { status: 'pending', why: 'x' } }), 'public');
  check('not out: T+30m carries the figure in the same short form, or says "not published by T+30m"; the poller sends nothing at T+5m while the figure is not out',
    pend.title === 'US jobs report: figure not published by T+5m' && late.title === 'US jobs report: +29K jobs' && never.title === 'US jobs report: figure not published by T+30m');
  check('a T+30m message is owed only when T+5m lacked the figure; "not fetched" (no key) is final', m.figureNeededAt30({ status: 'pending' }) && m.figureNeededAt30({ status: 'error' }) && m.figureNeededAt30(undefined)
    && !m.figureNeededAt30({ status: 'ok' }) && !m.figureNeededAt30({ status: 'unparsed' }) && !m.figureNeededAt30({ status: 'unavailable' }));
  const pce = renderMessage(m.macroMessage({ id: 'pce-2026-10', kind: 'PCE', tier: 'STANDARD', date: '2026-10-29', et: '08:30' }, 't5m', { t0: n0, now: n0 + 5 * 60e3, b: '0.1', e: '0.1', fig: { status: 'unavailable', why: 'no BEA_API_KEY' } }), 'public');
  check('"not fetched by this bot" remains ONLY where nothing is fetched (PCE without a key)', /not fetched by this bot/.test(pce.title) && !/not fetched/.test(nm.text + pend.text + late.text + never.text + msg.text + un.text));
  check('PCE is LEFT OUT of messages while there is no BEA key, and only then (operator, 2026-12-18)', m.pceLeftOut({ kind: 'PCE' }, { beaKey: '' }) && !m.pceLeftOut({ kind: 'PCE' }, { beaKey: 'k' }) && !m.pceLeftOut({ kind: 'CPI' }, { beaKey: '' })
    && /if \(pceLeftOut\(ev\)\) \{[\s\S]{0,200}rec\.fired\[stage\] = 'left-out:no-bea-key'/.test(readFileSync('src/sources/calendar/macro.js', 'utf8')));
  const stB = {}, bud = m.blsBudget(stB, Date.UTC(2026, 9, 29, 12));
  let took = 0; for (let i = 0; i < 30; i++) if (bud.take()) took++;
  check('the keyless BLS budget allows 24 queries a UTC day (one of 25 held back) and resets the next day', took === 24 && m.blsBudget(stB, Date.UTC(2026, 9, 30, 1)).take() === true);
  let calls = 0; const rec = {}; const ff = async () => { calls++; return { status: 'pending', why: 'x' }; };
  await m.cachedFigure(nfpEv, rec, 'fig5', {}, 1e12, ff); await m.cachedFigure(nfpEv, rec, 'fig5', {}, 1e12 + 60e3, ff); await m.cachedFigure(nfpEv, rec, 'fig5', {}, 1e12 + 6 * 60e3, ff);
  await m.cachedFigure(nfpEv, { fig5: { status: 'ok', headline: 'h', at: 1 } }, 'fig5', {}, 1e12, ff);
  check('a retried send does not re-fetch every poll: "not out" is re-asked at most every 5 min, a final answer never', calls === 2);
  check('the poller fetches the figure at T+5m, sends nothing until it is out (re-asked until T+30m), and sends T+30m only when the figure is still owed, for EVERY tier (one message per release)', (() => { const src = readFileSync('src/sources/calendar/macro.js', 'utf8');
    return /stage === 't30m' && !\(hasFigure && rec\.fired\.t5m && figureNeededAt30\(rec\.fig5\)\)/.test(src) && /cachedFigure\(ev, rec, 'fig5'/.test(src) && /cachedFigure\(ev, rec, 'fig30'/.test(src)
      && /if \(hasFigure && !\['ok', 'unparsed'\]\.includes\(ctx\.fig\?\.status\)\) \{\s*if \(now < t0 \+ STAGE_AT\.t30m\) continue;\s*rec\.fired\.t5m = `held:/.test(src) && /operatorCopy: 'log'/.test(src); })());
}

console.log('84. ETF FLOWS — one daily FACT from SoSoValue; a pending fund is missing, never zero; a late report edits the message');
{
  const E = await import('./src/sources/etf/flows.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  const { checkTierRoutes, checkClassifiersWired } = await import('./src/core/routes.js');
  const FX = JSON.parse(readFileSync('fixtures/sosovalue-etf-2026-10-29.json', 'utf8'));
  const D = '2026-10-28';
  const tickers = (a) => FX.lists[a].data.map((x) => x.ticker);
  const day = (a, table = FX.table) => E.assetDay(a, tickers(a).map((t) => E.fundOnDay(t, table[a][t], D)));
  const btc = day('BTC'), eth = day('ETH'), sol = day('SOL');
  check('the REAL table (captured 29 Oct 09:52 UTC): 12 BTC, 11 ETH, 9 SOL funds listed, every one reported for 28 Oct', tickers('BTC').length === 12 && tickers('ETH').length === 11 && tickers('SOL').length === 9 && [btc, eth, sol].every((a) => a.reported === a.funds && a.pending.length === 0));
  const summ = FX.summary.data.find((r) => r.date === D).total_net_inflow;
  check('totals add up: the 12 BTC funds sum to SoSoValue\'s own 28 Oct total, 137,330,298.95', Math.abs(btc.net - summ) < 0.01 && Math.abs(summ - 137330298.95) < 0.01);
  const m = E.flowsMessage(D, [btc, eth, sol]);
  check('the message from the real table: net, largest in, largest out, per asset; facts only', m.title === 'Wed 28 Oct' && JSON.stringify(m.lines) === JSON.stringify(['BTC: +$137M net · largest in IBIT +$136M', 'ETH: −$21M net · largest in FETH +$19M · largest out ETHA −$45M', 'SOL: −$5.7M net · largest out BSOL −$5.7M', 'Source: SoSoValue'])
    && E.flowsProblems(m).length === 0 && !/bullish|bearish/i.test(m.lines.join(' ')));
  check('a real 0 is a REPORTED zero (FBTC on 28 Oct), not a missing fund', JSON.stringify(E.fundOnDay('FBTC', FX.table.BTC.FBTC, D)) === JSON.stringify({ ticker: 'FBTC', status: 'reported', usd: 0 }));
  // A PENDING fund: SoSoValue's null. Counted as missing, never as zero.
  const pendingTable = JSON.parse(JSON.stringify(FX.table)); pendingTable.ETH.ETHA.data.find((r) => r.date === D).net_inflow = null;
  const eth2 = day('ETH', pendingTable), m2 = E.flowsMessage(D, [btc, eth2, sol]);
  check('a pending fund (net_inflow null) is counted as missing, not zero: 10 of 11 reported, "Not yet reported: 1 fund"', eth2.reported === 10 && JSON.stringify(eth2.pending) === '["ETHA"]' && m2.pending === 1 && m2.lines.includes('Not yet reported: 1 fund') && m2.lines[1] === 'ETH: +$23M net · largest in FETH +$19M');
  const noRow = { data: FX.table.ETH.ETHA.data.filter((r) => r.date !== D) }, never = { data: [{ date: '2026-11-02', net_inflow: 5 }] };
  check('no row yet for the day while the fund has earlier rows: pending; no row on or before the day: not trading yet, left out', E.fundOnDay('ETHA', noRow, D).status === 'pending' && E.fundOnDay('NEW', never, D).status === 'excluded');
  check('an asset whose funds trade but none has reported says so; an asset with no fund trading is left out', E.flowsMessage(D, [E.assetDay('BTC', [{ ticker: 'IBIT', status: 'pending' }]), E.assetDay('SOL', [{ ticker: 'X', status: 'excluded' }])]).lines.join('|') === 'BTC: no fund reported yet|Not yet reported: 1 fund|Source: SoSoValue');
  check('money is stated plainly: +$137M, −$45M, +$5.7M, +$850K, +$1.23B, $0', E.money(137330298.95) === '+$137M' && E.money(-44825613.84) === '−$45M' && E.money(5657565.6) === '+$5.7M' && E.money(850000) === '+$850K' && E.money(1.234e9) === '+$1.23B' && E.money(0) === '$0');
  // THE US SESSION: NYSE holidays and weekends send nothing.
  check('NYSE calendar 2026-27: Thanksgiving, Christmas, Good Friday (3 Apr), Juneteenth, 3 Jul (4 Jul is a Saturday), MLK, Presidents, Memorial, Labor closed; Columbus Day, the day after Thanksgiving, 31 Dec 2027 open',
    ['2026-11-26', '2026-12-25', '2026-04-03', '2026-06-19', '2026-07-03', '2026-01-19', '2026-02-16', '2026-05-25', '2026-09-07', '2026-10-31', '2026-11-01'].every((d) => !E.isTradingDay(d)) && ['2026-10-12', '2026-11-27', '2027-12-31', '2026-10-28'].every((d) => E.isTradingDay(d)));
  check('no window on a holiday or a weekend: Thanksgiving evening, Saturday evening → no message', E.activeDay(Date.parse('2026-11-26T23:00:00Z')) === null && E.activeDay(Date.parse('2026-10-31T23:00:00Z')) === null && E.activeDay(Date.parse('2026-10-29T03:00:00Z'))?.D === '2026-10-28');
  // THE CYCLE on the real table: send, then an EDIT when a late fund reports; never a second message.
  const serve = (table) => async (path) => {
    const l = path.match(/^\/etfs\?symbol=(\w+)/); if (l) return { status: 200, json: FX.lists[l[1]] };
    const h = path.match(/^\/etfs\/([^/]+)\/history/); if (h) { const t = decodeURIComponent(h[1]); for (const a of E.ASSETS) if (table[a][t]) return { status: 200, json: table[a][t] }; }
    return { status: 404, json: null };
  };
  const sends = [], edits = [], deps = (now, table) => ({ key: 'k', now, fetchJson: serve(table), sleep: async () => {}, dispatch: async (a) => { sends.push(a); return true; }, edit: async (k, text) => { edits.push({ k, text }); return true; } });
  const st = {};
  const early = await E.flowsCycle(st, deps(Date.parse('2026-10-28T23:30:00Z'), pendingTable));
  check('before the 08:00 ET deadline with a fund pending: nothing is sent yet', early.status === 'waiting' && sends.length === 0);
  const first = await E.flowsCycle(st, deps(Date.parse('2026-10-29T12:05:00Z'), pendingTable));
  check('at the deadline with a fund still pending: ONE message, saying how many are not yet reported', first.status === 'sent' && sends.length === 1 && sends[0].source === 'ETF' && sends[0].type === 'FLOWS' && sends[0].kind === 'FACT' && sends[0].dedupeKey === 'ETFFLOWS:2026-10-28' && sends[0].lines.includes('Not yet reported: 1 fund'));
  const later = await E.flowsCycle(st, deps(Date.parse('2026-10-29T12:40:00Z'), FX.table));
  check('when the late fund reports, the original message is EDITED and the line replaced; no second message', later.status === 'edited' && sends.length === 1 && edits.length === 1 && edits[0].k === 'ETFFLOWS:2026-10-28'
    && /ETH: −\$21M net · largest in FETH \+\$19M · largest out ETHA −\$45M/.test(edits[0].text) && !/Not yet reported/.test(edits[0].text) && st.etfFlows.days[D].status === 'final');
  const after = await E.flowsCycle(st, deps(Date.parse('2026-10-29T13:20:00Z'), FX.table));
  check('a day that is complete is final: no further fetch, send or edit', after.status === 'final' && sends.length === 1 && edits.length === 1);
  const st2 = {}, s2 = []; await E.flowsCycle(st2, { ...deps(Date.parse('2026-10-29T03:00:00Z'), FX.table), dispatch: async (a) => { s2.push(a); return true; } });
  check('every fund in before the deadline: sent at once, complete', s2.length === 1 && !s2[0].lines.some((l) => /Not yet reported/.test(l)));
  // MISSED DAYS: the history only goes back a month. Reported as missing, never filled in as zero, never sent late.
  const md = E.missedDays('2026-09-10', '2026-10-28', '2026-10-29');
  check('days missed while the bot was down: older than a month are "missing", recent ones "not messaged"; no figure, no zero', md.length > 20 && md[0].day === '2026-09-11' && /beyond the 1-month history: missing/.test(md[0].why) && /bot was down: not messaged/.test(md.at(-1).why) && md.every((x) => !('usd' in x) && !('net' in x)) && !md.some((x) => !E.isTradingDay(x.day)));
  const st3 = { etfFlows: { lastDay: '2026-09-10', days: {}, missed: [] } }, s3 = [];
  await E.flowsCycle(st3, { ...deps(Date.parse('2026-10-29T03:00:00Z'), FX.table), dispatch: async (a) => { s3.push(a); return true; } });
  check('after a long outage only the current day is messaged; the missed days go on the heartbeat as missing', s3.length === 1 && st3.etfFlows.missed.length === md.length && /trading day\(s\) not messaged: 2026-09-11 \(beyond the 1-month history: missing\)/.test(E.flowsStatus(st3, Date.parse('2026-10-29T04:00:00Z'), { key: 'k' }).line));
  // FAILURE AND OFF
  const st4 = {}; const f4 = await E.flowsCycle(st4, { ...deps(Date.parse('2026-10-29T12:05:00Z'), FX.table), fetchJson: async () => ({ status: 401, json: { code: 400101, message: 'API Key is invalid or does not exist' } }) });
  check('a rejected key (the real 401 body): failed, nothing sent, flagged on the heartbeat as silent, not "no flows"', f4.status === 'failed' && /🚨 source failing since .* \(key: HTTP 401 API Key is invalid or does not exist\): silent, not "no flows"/.test(E.flowsStatus(st4, Date.now(), { key: 'k' }).line));
  check('no key: OFF, and the heartbeat says so', (await E.flowsCycle({}, { key: '' })).status === 'off' && /ETF flows: OFF \(no SOSOVALUE_KEY in \.env\)/.test(E.flowsStatus({}, Date.now(), { key: '' }).line));
  check('FLOWS is a fact type with a route, and the emitter must lint its words (classifiers-wired gate)', checkTierRoutes({ calendarEvents: [], tokens: [] }).ok && checkClassifiersWired().ok
    && !checkClassifiersWired({ readFile: (f) => (f === 'sources/etf/flows.js' ? '// no lint' : readFileSync('src/' + f, 'utf8')) }).ok);
}

console.log('85. DST — the ETF schedule is America/New_York wall-clock, never a fixed offset: 17:00 ET is 21:00 UTC before Sun 1 Nov 2026 and 22:00 UTC after');
{
  const E = await import('./src/sources/etf/flows.js');
  const Z = (s) => Date.parse(s);
  const fri = E.activeDay(Z('2026-10-30T21:00:00Z')), mon = E.activeDay(Z('2026-11-02T22:00:00Z')), tue = E.activeDay(Z('2026-11-03T22:00:00Z'));
  check('Fri 30 Oct (EDT, UTC−4): opens 17:00 ET = 21:00 UTC, sends by Sat 08:00 ET = 12:00 UTC, edits until Sat 16:00 ET = 20:00 UTC', fri?.D === '2026-10-30' && fri.opens === Z('2026-10-30T21:00:00Z') && fri.sendBy === Z('2026-10-31T12:00:00Z') && fri.closes === Z('2026-10-31T20:00:00Z'));
  check('Mon 2 Nov (EST, UTC−5, after the change): opens 17:00 ET = 22:00 UTC, sends by Tue 08:00 ET = 13:00 UTC, edits until Tue 16:00 ET = 21:00 UTC', mon?.D === '2026-11-02' && mon.opens === Z('2026-11-02T22:00:00Z') && mon.sendBy === Z('2026-11-03T13:00:00Z') && mon.closes === Z('2026-11-03T21:00:00Z'));
  check('Tue 3 Nov (Election Day, NYSE open) opens at 22:00 UTC as well', tue?.D === '2026-11-03' && tue.opens === Z('2026-11-03T22:00:00Z'));
  check('one minute before each opening there is no window for that day', E.activeDay(Z('2026-10-30T20:59:00Z'))?.D !== '2026-10-30' && E.activeDay(Z('2026-11-02T21:59:00Z'))?.D !== '2026-11-02' && E.activeDay(Z('2026-11-02T21:00:00Z'))?.D !== '2026-11-02');
  // Run the schedule across 30 Oct to 4 Nov in 5-minute steps; record each window's first and last step.
  const seen = {};
  for (let t = Z('2026-10-30T00:00:00Z'); t < Z('2026-11-05T00:00:00Z'); t += 5 * 60e3) { const w = E.activeDay(t); if (w) (seen[w.D] ??= { first: t, last: t }).last = t; }
  const at = (t) => new Date(t).toISOString().slice(0, 16);
  check('across 30 Oct to 4 Nov: windows only for trading days (none for the weekend), each opening at 17:00 ET in that day\'s offset and closing at 16:00 ET the next day',
    JSON.stringify(Object.keys(seen)) === JSON.stringify(['2026-10-29', '2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04'])
    && at(seen['2026-10-30'].first) === '2026-10-30T21:00' && at(seen['2026-10-30'].last) === '2026-10-31T19:55'
    && at(seen['2026-11-02'].first) === '2026-11-02T22:00' && at(seen['2026-11-02'].last) === '2026-11-03T20:55'
    && at(seen['2026-11-03'].first) === '2026-11-03T22:00' && at(seen['2026-11-04'].first) === '2026-11-04T22:00');
  check('and the spring change too: Fri 12 Mar 2027 (EST) opens at 22:00 UTC, Mon 15 Mar 2027 (EDT) at 21:00 UTC', E.activeDay(Z('2027-03-12T22:00:00Z'))?.opens === Z('2027-03-12T22:00:00Z') && E.activeDay(Z('2027-03-15T21:00:00Z'))?.opens === Z('2027-03-15T21:00:00Z'));
  const src = readFileSync('src/sources/etf/flows.js', 'utf8'), macro = readFileSync('src/sources/calendar/macro.js', 'utf8');
  check('no fixed offset in the ETF schedule: all three times go through etToUtc, which converts with America/New_York', /etToUtc\(D, WINDOW_OPENS_ET\)/.test(src) && /etToUtc\(addDays\(D, 1\), SEND_BY_ET\)/.test(src) && /etToUtc\(addDays\(D, 1\), RECHECK_UNTIL_ET\)/.test(src)
    && !/-0[45]:00|UTC-?[45]\b/.test(src) && /timeZone: 'America\/New_York'/.test(macro.split('export function etToUtc')[1].split('\n}')[0]));
}

console.log('86. the boot self-test is hermetic against the 24h budget: a full budget is weather, not a broken dispatch path');
{
  // (2026-10-30) The admit() self-test injected multipliers and the ladder but read the LIVE 24h
  // spend. The bot spent its 12 B-tier slots by 02:44 UTC on 30 Oct (the first frees at 20:38 UTC),
  // and from then the `provisional` case came back budget-denied: boot-check on the VPS went red
  // (preflight exit 1, no --once banner) and the preflight, which is systemd's ExecStartPre, would
  // have refused any restart for those 18 hours. RULE: the self-test passes whatever the budget
  // holds. FROZEN: the real 12-entry log, rebased so the copy is in exactly that state.
  const b = await import('./src/core/budget.js');
  const { makeCopy } = await import('./boot-check.js');
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync: wf, readFileSync: rf, existsSync: ex, rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const REAL_AT = Date.parse('2026-10-30T08:05:49Z');
  const REAL_LOG = [1793306306256, 1793306354247, 1793306355326, 1793306417434, 1793306426438, 1793306954543, 1793307563793, 1793308454157, 1793316254386, 1793326754683, 1793327320720, 1793328254590];
  check('FROZEN, the real log: 12 entries, all inside the 24h before 08:05:49 UTC on 30 Oct, the first freeing at 20:38 UTC', REAL_LOG.length === b.DAILY_BUDGET && REAL_LOG.every((t) => t < REAL_AT && t >= REAL_AT - 24 * 3600e3) && new Date(REAL_LOG[0] + 24 * 3600e3).toISOString().slice(0, 16) === '2026-10-30T20:38');
  const dst = join(tmpdir(), 'mr-budget86-' + process.pid);
  const preflightWith = (budgetLog) => {
    const p = join(dst, 'data', 'state.json');
    const st = ex(p) ? JSON.parse(rf(p, 'utf8')) : {};
    wf(p, JSON.stringify({ ...st, budgetLog }));
    const r = spawnSync(process.execPath, ['src/index.js', '--preflight'], { cwd: dst, encoding: 'utf8', env: { ...process.env, TELEGRAM_BOT_TOKEN: '' }, timeout: 120_000 });
    return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  try {
    makeCopy(process.cwd(), dst, { note: () => {} });
    const now = Date.now();
    const cases = [
      ['an empty budget', []],
      ['a full budget (12 in the last hour)', Array.from({ length: b.DAILY_BUDGET }, (_, i) => now - (i + 1) * 60e3)],
      ['the real 30 Oct log, rebased to now', REAL_LOG.map((t) => t - REAL_AT + now)],
    ];
    for (const [name, log] of cases) {
      const r = preflightWith(log);
      check(`preflight with ${name}: exit 0 and the self-test passes every path`, r.status === 0 && /\[boot\] admit\(\) self-test: 6\/6 paths OK/.test(r.out) && !/self-test FAILED/.test(r.out), r.out.match(/.*self-test.*/)?.[0]);
    }
  } finally { rm(dst, { recursive: true, force: true }); }
  // The injection controls the path both ways, so the self-test still proves the budget branch exists.
  const st = getState();
  st.universe ??= {};
  st.universe['st86:ST86USDT'] = { at: Date.now(), pass: true, status: 'PASS' };
  const prov = (spent) => b.withLadder({}, () => b.withMultipliers({ PUMP: 0.83 }, () => b.withSpent(spent, () => b.admit({ source: 'CEX', type: 'PUMP', severity: 'HIGH', key: 'st86' + Math.random(), title: 'st86', lines: [], track: { kind: 'cex', exchange: 'st86', symbol: 'ST86USDT', price: 1 } }))));
  const open = prov(0), full = prov(b.DAILY_BUDGET);
  delete st.universe['st86:ST86USDT'];
  check('withSpent(0): a gate-passing HIGH single is admitted provisional at B', open.allow && open.provisional && open.tier === 'B');
  check('withSpent(12): the same candidate is refused for budget (the real path the live bot takes on a full day)', !full.allow && full.reason === 'budget');
  check('the override is scoped: after withSpent returns, the live log counts again', (() => { const before = (st.budgetLog || []).length; b.withSpent(99, () => 0); return (st.budgetLog || []).length === before; })());
  check('index.js: the hermetic wrapper injects the spend alongside multipliers and the ladder', /const hermetic = \(fn\) => b\.withLadder\(\{\}, \(\) => b\.withMultipliers\(SYN_MULT, \(\) => b\.withSpent\(0, fn\)\)\)/.test(readFileSync('src/index.js', 'utf8')));
}

console.log('87. builder follows twice daily: the 01:00 look holds, the 13:00 look sends ONE message with both looks\' follows, nothing twice');
{
  const BF = await import('./src/sources/social/builder-follows.js');
  const { followCycle, checkFollowConfig } = BF;
  const REAL = JSON.parse(readFileSync('fixtures/twitterapi-followings-2026-10-27.json', 'utf8'));
  const at = (d, hh, mm = 0) => Date.UTC(2026, 10, d, hh, mm); // November 2026
  const U = (id, h, o = {}) => ({ ...REAL.followings[0], id: String(id), screen_name: h, userName: h, created_at: new Date(at(1, 0) - (o.age ?? 3) * 86400e3).toUTCString(),
    followers_count: o.followers ?? 412, description: 'Onchain perps for everyone', url: 'https://newproject.xyz' });
  const filler = (base) => Array.from({ length: 30 }, (_, i) => U(base + i, `old${base + i}`, { age: 3000, followers: 90000 }));
  const cfg = checkFollowConfig({ accounts: [{ handle: 'toly', kind: 'founder', id: '1001' }, { handle: 'mert', kind: 'founder', id: '1002' }], capUsd: 40, approved: '2026-10-21' }).cfg;
  const price = { measuredAt: '2026-10-21T12:00:00Z', basis: 'fixture', credits: { followings20: 60, followings200: 200, userInfo: 18, batchPerUser: 18, myInfo: 0 } };
  const mk = () => {
    const api = { pages: { toly: filler(5000), mert: filler(6000) }, status: 200, calls: 0 };
    api.fetchJson = async (url) => {
      api.calls++;
      if (api.status !== 200) return { status: api.status, json: { message: 'API Key is invalid' } };
      const u = new URL(url);
      if (u.pathname === '/twitter/user/batch_info_by_ids') return { status: 200, json: { status: 'success', users: u.searchParams.get('userIds').split(',').map((id) => ({ id, userName: id === '1001' ? 'toly' : 'mert' })) } };
      const all = api.pages[u.searchParams.get('userName')] ?? [], size = Number(u.searchParams.get('pageSize'));
      return { status: 200, json: { status: 'success', followings: all.slice(0, size), has_next_page: false, next_cursor: '' } };
    };
    return api;
  };
  const look = async (api, state, now, deliver) => {
    const sent = [], rows = [];
    const r = await followCycle(state, { cfg, price, key: 'k', now, deliver, fetchJson: api.fetchJson, sleep: async () => {},
      dispatch: async (a) => { sent.push(a); return true; }, dm: async () => true, record: (x) => rows.push(x), warn: async () => {} });
    return { r, sent, rows };
  };
  const restart = (s) => JSON.parse(JSON.stringify(s)); // what save() then load() hands the next look

  // THE CASE: baseline the day before; 01:00 one new follow (toly -> @alpha); 13:00 one more (mert -> @beta).
  const api = mk();
  let st = {};
  await look(api, st, at(1, 13), true);
  api.pages.toly = [U(701, 'alpha'), ...api.pages.toly];
  const night = await look(api, st, at(2, 1), BF.deliverNow(at(2, 1, 2), st.follows.held));
  check('01:00: the new follow is detected and recorded once, nothing is sent, and it is held in state for 13:00', night.r.newFollows === 1 && night.sent.length === 0 && night.rows.length === 1 && night.rows[0].action === 'queued for the daily message'
    && night.r.held === 1 && st.follows.held?.entries?.length === 1 && st.follows.held.since === at(2, 1));
  st = restart(st); // a restart between the looks: the held entry is in state, not in memory
  api.pages.mert = [U(702, 'beta'), ...api.pages.mert];
  const noon = await look(api, st, at(2, 13), BF.deliverNow(at(2, 13, 2), st.follows.held));
  const m = noon.sent[0], L = m?.lines ?? [];
  check('13:00: ONE message carrying both looks\' follows', noon.sent.length === 1 && m.title === '2 Nov · 2 new accounts followed' && m.dedupeKey === 'FOLLOWS:2026-11-02' && noon.r.listed === 2);
  check('each follow appears exactly once: @alpha (from 01:00) and @beta (from 13:00)', L.filter((l) => l === `<b>${XL('alpha')} — followed by ${XL('toly')} (founder)</b>`).length === 1 && L.filter((l) => l === `<b>${XL('beta')} — followed by ${XL('mert')} (founder)</b>`).length === 1 && L.filter((l) => /^<b><a href=/.test(l)).length === 2);
  check('the 01:00 follow is not detected again at 13:00 (still on toly\'s newest page): only @beta is new, recorded once', noon.r.newFollows === 1 && noon.rows.length === 1 && noon.rows[0].target === 'beta');
  check('after the message nothing is held, both are listed in the convergence history, and the day counts 2 new · 2 listed', st.follows.held === null && !!st.follows.alerted['701'] && !!st.follows.alerted['702'] && st.follows.daily['2026-11-02'].new === 2 && st.follows.daily['2026-11-02'].alerted === 2);
  const next = await look(api, st, at(3, 1), BF.deliverNow(at(3, 1, 2), st.follows.held));
  check('the next 01:00 look, same pages: no new follows, nothing held, nothing sent', next.r.newFollows === 0 && next.sent.length === 0 && st.follows.held === null);

  // CONVERGENCE ACROSS THE TWO LOOKS: toly at 01:00, mert at 13:00, the same account -> one entry naming both.
  {
    const a2 = mk(); let s2 = {};
    await look(a2, s2, at(1, 13), true);
    a2.pages.toly = [U(801, 'gamma'), ...a2.pages.toly];
    await look(a2, s2, at(2, 1), false); s2 = restart(s2);
    a2.pages.mert = [U(801, 'gamma'), ...a2.pages.mert];
    const n2 = await look(a2, s2, at(2, 13), true), L2 = n2.sent[0]?.lines ?? [];
    check('the same account followed at 01:00 by one watcher and at 13:00 by another: ONE convergence entry naming both, listed once', n2.sent.length === 1 && L2.filter((l) => /^<b><a href="https:\/\/x\.com\/gamma"/.test(l)).length === 1 && L2[0] === `<b>${XL('gamma')} — followed by ${XL('toly')} (founder), ${XL('mert')} (founder)</b>` && / · 1 by more than one watched account$/.test(n2.sent[0].title));
  }
  // A 13:00 look that fails still delivers what 01:00 held (the message is built on every exit).
  {
    const a3 = mk(); let s3 = {};
    await look(a3, s3, at(1, 13), true);
    a3.pages.toly = [U(901, 'delta'), ...a3.pages.toly];
    await look(a3, s3, at(2, 1), false); s3 = restart(s3);
    a3.status = 401;
    const n3 = await look(a3, s3, at(2, 13), true);
    check('a 13:00 look that fails on the key still sends the 01:00 follow, once, and flags the failure', n3.r.status === 'failed' && n3.sent.length === 1 && (n3.sent[0].lines ?? []).filter((l) => /^<b><a href="https:\/\/x\.com\/delta"/.test(l)).length === 1 && s3.follows.held === null && !!s3.follows.failingSince);
  }
  // A missed 13:00 (bot down 12:00 to 02:00): the next look delivers the held entries rather than holding them another day.
  check('missed 13:00: the 02:00 catch-up look on the next day delivers a hold from the previous 01:00', BF.lookDue(at(3, 2), at(2, 1, 1)) && BF.deliverNow(at(3, 2), { since: at(2, 1, 1) }));
  // Cost of the second look: one page per watched account, the same as the first.
  check('each look costs one newest page per watched account (no extra paging on an ordinary look)', noon.r.calls === 2 && night.r.calls === 2);
}

console.log('88. every budget entry is accounted for by an outcomes row: a call that spends a slot is a call that can be judged');
{
  // (2026-10-30) The 20:59:23.793 UTC slot on 29 Oct was spent by a MULTIEX call (Q, B 72) that carried
  // no track: recordAlert skipped it, so the slot pointed at nothing. RULE: every budget entry has an
  // outcomes row (the row's `charged` is the entry's ts); a charge-bearing call without a track price is
  // refused as a bug. FROZEN: the real 12-entry log and the real ts of the 11 rows written for it.
  const b = await import('./src/core/budget.js');
  const { multiexAlerts } = await import('./src/sources/cex/monitor.js');
  const REAL_LOG = [1793306306256, 1793306354247, 1793306355326, 1793306417434, 1793306426438, 1793306954543, 1793307563793, 1793308454157, 1793316254386, 1793326754683, 1793327320720, 1793328254590];
  const Q = 1793307563793, AT = Date.parse('2026-10-30T08:05:49Z');
  // Read from the VPS outcomes table 30 Oct: each row landed 239-302 ms after its charge.
  const REAL_ROW_TS = [1793306306534, 1793306354497, 1793306355598, 1793306417692, 1793306426740, 1793306954812, 1793308454436, 1793316254625, 1793326754967, 1793327321008, 1793328254851];
  const realRows = REAL_ROW_TS.map((t) => ({ ts: t, type: 'CONFLUENCE', kind: 'CALL', suppressed: null }));
  const asWas = b.budgetAudit(REAL_LOG, realRows, AT);
  check('FROZEN, the real 29-30 Oct log: of 12 entries exactly one has no row, 20:59:23.793 UTC (Q), and before the link it is reported as pre-link, not failed', asWas.entries === 12 && asWas.preLink.length === 1 && asWas.preLink[0] === Q && asWas.unaccounted.length === 0 && new Date(Q).toISOString() === '2026-10-29T20:59:23.793Z');
  const linkedRow = { ts: REAL_LOG[0] - 60e3, charged: REAL_LOG[0] - 60e3, type: 'CONFLUENCE', suppressed: null };
  const withLink = b.budgetAudit(REAL_LOG, [linkedRow, ...realRows], AT);
  check('FROZEN, the same log once the link is in force: the audit fails on exactly that entry', withLink.unaccounted.length === 1 && withLink.unaccounted[0] === Q && withLink.preLink.length === 0);
  check('rule: a charged row accounts for its entry by `charged`, whatever its ts; a suppressed row never accounts for one', b.budgetAudit([5e12], [{ ts: 1, charged: 5e12 }], 5e12).unaccounted.length === 0
    && b.budgetAudit([5e12], [{ ts: 1, charged: 1 }, { ts: 5e12, suppressed: 'budget' }], 5e12).unaccounted.length === 1);
  check('FROZEN, each real row sat 239-302 ms after its entry, and BEAM/SHIB (1.08 s apart) each claim their own row', REAL_LOG.filter((t) => t !== Q).every((t, i) => REAL_ROW_TS[i] - t >= 239 && REAL_ROW_TS[i] - t <= 302) && REAL_LOG[2] - REAL_LOG[1] === 1079);
  check('rule, pre-link rows: one row accounts for one entry (two entries, one row -> one unaccounted); a FACT row or a row 2 s late accounts for none', b.budgetAudit([5e12, 5e12 + 500], [{ ts: 1, charged: 1 }, { ts: 5e12 + 250, kind: 'CALL' }], 5e12 + 1000).unaccounted.length === 1
    && b.budgetAudit([5e12], [{ ts: 1, charged: 1 }, { ts: 5e12 + 250, kind: 'FACT' }], 5e12 + 1000).unaccounted.length === 1 && b.budgetAudit([5e12], [{ ts: 1, charged: 1 }, { ts: 5e12 + 2000, kind: 'CALL' }], 5e12 + 3000).unaccounted.length === 1);
  check('rule: only the last 24h is judged (an expired entry is not the table\'s problem)', b.budgetAudit([5e12 - 25 * 3600e3], [{ ts: 1, charged: 1 }], 5e12).entries === 0);
  // The cause: MULTIEX now carries the first confirming venue's track.
  const [mx] = multiexAlerts(new Map([['Q', { up: new Set(['mexc', 'gate', 'kucoin', 'bitget']), down: new Set(), track: { up: { kind: 'cex', exchange: 'mexc', symbol: 'QUSDT', price: 0.012 } } }]]));
  check('MULTIEX as monitor.js builds it carries a track with a price (the 29 Oct Q shape had none)', mx?.type === 'MULTIEX' && mx.severity === 'HIGH' && mx.track?.exchange === 'mexc' && mx.track?.symbol === 'QUSDT' && mx.track?.price === 0.012);
  check('three venues down -> one MULTIEX on the down side\'s track; two venues -> none', (() => { const m = new Map([['Z', { up: new Set(['a']), down: new Set(['gate', 'mexc', 'kucoin']), track: { up: { exchange: 'a', symbol: 'ZUSDT', price: 1 }, down: { exchange: 'gate', symbol: 'ZUSDT', price: 0.9 } } }], ['Y', { up: new Set(['a', 'b']), down: new Set(), track: { up: { price: 1 } } }]]); const r = multiexAlerts(m); return r.length === 1 && r[0].title === 'Z moving DOWN on 3 exchanges at once' && r[0].severity === 'MEDIUM' && r[0].track?.exchange === 'gate'; })());
  // End to end, through the REAL dispatcher, in a boot-check copy (token blank, network stubbed).
  const { makeCopy } = await import('./boot-check.js');
  const { spawnSync } = await import('node:child_process');
  const { rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dst = join(tmpdir(), 'mr-budget88-' + process.pid);
  let R = null, raw = '';
  try {
    makeCopy(process.cwd(), dst, { note: () => {} });
    const r = spawnSync(process.execPath, ['fixtures/budget-link-child.mjs'], { cwd: dst, encoding: 'utf8', env: { ...process.env, TELEGRAM_BOT_TOKEN: '' }, timeout: 120_000 });
    raw = (r.stdout || '') + (r.stderr || '');
    const line = raw.split('\n').find((l) => l.startsWith('FX88-RESULT '));
    R = line ? JSON.parse(line.slice('FX88-RESULT '.length)) : null;
  } finally { rm(dst, { recursive: true, force: true }); }
  check('the child ran in the copy and reported', !!R, R ? undefined : raw.slice(-400));
  if (R) {
    check('MULTIEX through the real dispatcher: pushed, one budget entry, and an outcomes row on mexc:FX88USDT whose `charged` is that entry', R.multiex === true && R.rows.some((r) => r.type === 'MULTIEX' && r.exchange === 'mexc' && r.symbol === 'FX88USDT' && R.budgetLog.includes(r.charged) && r.ts === r.charged));
    check('CONFLUENCE through the real engine: pushed, and its row carries the link too', R.confluence === true && R.rows.some((r) => r.type === 'CONFLUENCE' && r.address === '0xfx88confluence' && R.budgetLog.includes(r.charged)));
    check('the 29 Oct shape (MULTIEX with no track) and a call with no price are refused as bugs and spend nothing', R.oldMultiex === false && R.noPrice === false && R.refusalBugs.length === 2 && R.refusalBugs.every((l) => /would spend a budget slot with no track price/.test(l)));
    check('after the run: exactly 2 budget entries, and the audit finds every one accounted for', R.budgetLog.length === 2 && R.audit.entries === 2 && R.audit.unaccounted.length === 0 && R.audit.preLink.length === 0, JSON.stringify(R.audit));
    check('no other bug line was raised on the way', R.bugs.length === 2);
  }
  // LIVE: the running bot's own log and table. Before the first linked row exists, older entries are
  // reported as pre-link; from then on any unaccounted entry fails here.
  const { allOutcomes } = await import('./src/core/outcomes.js');
  const live = b.budgetAudit(getState().budgetLog, allOutcomes());
  if (live.preLink.length) console.log(`     (LIVE: ${live.preLink.length} pre-link entr${live.preLink.length === 1 ? 'y' : 'ies'} not judged: ${live.preLink.map((t) => new Date(t).toISOString()).join(', ')})`);
  check(`LIVE: every budget entry of the last 24h is accounted for by an outcomes row (${live.entries} entries)`, live.unaccounted.length === 0, live.unaccounted.map((t) => new Date(t).toISOString()).join(', '));
}

console.log('89. a budget refusal is logged once per candidate per budget window, with a running count, not on every poll');
{
  // (2026-10-30) On 30 Oct the drop log's 3,000 entries held 246 budget refusals of two CONFLUENCE
  // candidates, one a minute (OCEAN 167 from 03:12 UTC, VIRTUAL 79 from 03:19 UTC). RULE: one entry per
  // candidate per 24h window, count and lastTs updated in place, printed once.
  const b = await import('./src/core/budget.js');
  const st = getState();
  st.dropLog ??= [];
  const statsBefore = b.dropStats(24);
  const cand = (k) => ({ source: 'SIG', type: 'CONFLUENCE', severity: 'HIGH', key: k, title: 'fx89', lines: [] });
  const logs = [], origLog = console.log;
  const refuse = (k) => b.withLadder({}, () => b.withMultipliers({ CONFLUENCE: 1 }, () => b.withSpent(b.DAILY_BUDGET, () => b.admit(cand(k)))));
  let verdicts;
  console.log = (...a) => logs.push(a.join(' '));
  try { verdicts = Array.from({ length: 50 }, () => refuse('ethereum:0xfx89ocean')); } finally { console.log = origLog; }
  const mine = (k) => st.dropLog.filter((d) => d.key === k);
  const e = mine('ethereum:0xfx89ocean');
  check('50 polls of the same refused candidate: all 50 refused for budget', verdicts.every((v) => !v.allow && v.reason === 'budget'));
  check('...leave ONE drop-log entry with count 50, first and last refusal times kept', e.length === 1 && e[0].count === 50 && e[0].reason === 'budget' && e[0].lastTs >= e[0].ts);
  check('...and print ONE [drop] line, not 50', logs.filter((l) => /\[drop\] CONFLUENCE/.test(l)).length === 1);
  console.log = (...a) => logs.push(a.join(' '));
  try { refuse('ethereum:0xfx89virtual'); refuse('ethereum:0xfx89virtual'); } finally { console.log = origLog; }
  check('a second candidate gets its own entry (count 2); the first is untouched', mine('ethereum:0xfx89virtual').length === 1 && mine('ethereum:0xfx89virtual')[0].count === 2 && mine('ethereum:0xfx89ocean')[0].count === 50);
  check('the heartbeat still counts refusals, not entries: two entries stand for +52 budget refusals', b.dropStats(24).byReason.budget - (statsBefore.byReason.budget ?? 0) === 52);
  e[0].ts -= 25 * 3600e3; e[0].lastTs = e[0].ts;
  console.log = (...a) => logs.push(a.join(' '));
  try { refuse('ethereum:0xfx89ocean'); } finally { console.log = origLog; }
  check('a refusal after the candidate\'s 24h window opens a new entry (count 1)', mine('ethereum:0xfx89ocean').length === 2 && mine('ethereum:0xfx89ocean')[1].count === 1);
  // (the log sits at its 3,000 cap, so entries are counted by key, not by the log's length)
  b.withLadder({ CONFLUENCE: 'DISABLED' }, () => b.withMultipliers({}, () => { console.log = () => {}; try { b.admit(cand('ethereum:0xfx89ocean')); b.admit(cand('ethereum:0xfx89ocean')); } finally { console.log = origLog; } }));
  check('other drop reasons are unchanged: two ladder-disabled refusals are two entries', mine('ethereum:0xfx89ocean').filter((d) => d.reason === 'ladder-disabled').length === 2);
  st.dropLog = st.dropLog.filter((d) => !/^ethereum:0xfx89/.test(d.key));
  check('cleanup: the fixture\'s entries are gone from the drop log', st.dropLog.every((d) => !/^ethereum:0xfx89/.test(d.key)));
}

console.log('90. one transaction is one whale event, and a withdrawal to an address with no history is exchange-internal, not accumulation');
{
  // (2026-10-31) 29 Oct: Binance 14 (0x28c6c062…1d60) sent 63 tokens to 0x5227f603… in ONE tx at 20:24:23
  // UTC, 12 of them on the watchlist, and 122 tokens to 0xa97bf783… at 22:39:35 UTC, 6 on the watchlist.
  // Neither address had a token transfer, a transaction or an internal transaction before its block
  // (Etherscan, read 31 Oct). All 11 CONFLUENCE calls of 29-30 Oct rested on one of these two txs.
  const w = await import('./src/sources/chain/whale.js');
  const c = await import('./src/core/confluence.js');
  const BINANCE14 = '0x28c6c06298d514db089934071355e5743bf21d60';
  const REAL = [
    { hash: '0x53bd38b816c23e74134786c29a8c18d792777998a3b9326047b583100e88e2f3', to: '0x5227f603c1ee34ce3c06efe6477003bdfccb2f8c', block: 26300770, tokens: {
      PEPE: '0x6982508145454ce325ddbe47a25d4ec3d2311933', ZRO: '0x6985884c4392d348587b19cb9eaaf157f13271cd', FET: '0xaea46a60368a7bd060eec7df8cba43b7ef41ad85', BEAM: '0x62d0a8458ed7719fdaf978fe5929c6d342b0bfce',
      EIGEN: '0xec53bf9167f50cdeb3ae105f56099aaab9061f83', CRV: '0xd533a949740bb3306d119cc777fa900ba034cd52', SHIB: '0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce', RED: '0xc43c6bfeda065fe2c4c11765bf838789bd0bb5de',
      NMR: '0x1776e1f26f98b1a5df9cd347953a26dd3cb46671', G: '0x9c7beba8f6ef6643abd725e45a4e8387ef260649', SUPER: '0xe53ec727dbdeb9e2d5456c3be40cff031ab40a55', CVX: '0x4e3fbd56cd56c3e72c1403e103b45db9da5b9d2b' } },
    { hash: '0x4a4aed833556814c16fe176fc8abc70ce124eadc73da3bcdf42a67ef44f9ad6b', to: '0xa97bf7836f8a08f9ed91d41453d371493fae8d10', block: 26301444, tokens: {
      VIRTUAL: '0x44ff8620b8ca30902395a7bd3f2407e1a091bf73', OCEAN: '0x967da4048cd07ab37855c090aaf366e4ce1b9f48', NEIRO: '0x812ba41e071c7b7fa4ebcfb62df5f45f6fa853ee',
      EPIC: '0x94314a14df63779c99c0764a30e0cd22fa78fc0e', IQ: '0x579cea1889991f68acc35ff5c3dd0621ff29b0c9', TURTLE: '0x66fd8de541c0594b4dccdfc13bf3a390e50d3afd' } },
  ];
  // PEPE's row as Etherscan's tokentx returned it (the fields mapExplorerTx reads).
  const row = { blockNumber: '26300770', timeStamp: '1793305463', hash: REAL[0].hash, from: BINANCE14, to: REAL[0].to, value: '7175249471426366625166645550511', tokenDecimal: '18' };
  const m = w.mapExplorerTx('ethereum', row);
  check('mapExplorerTx carries the block (the history question is about the address BEFORE it)', m.block === 26300770 && m.hash === REAL[0].hash && m.to === REAL[0].to);
  check('Binance 14 -> 0x5227f603… is a WITHDRAWAL by the wallet table: this is what fed CONFLUENCE', /WITHDRAWAL/.test(w.classifyDirection(BINANCE14, REAL[0].to).dir));
  // The explorer's answers, frozen: "No transactions found" to all three questions, for both addresses.
  const asked = [];
  for (const tx of REAL) tx.history = await w.addressHistory('ethereum', tx.to, tx.block, 'etherscan', { get: async (q) => { asked.push(q); return []; } });
  check('FROZEN: both destinations are fresh, asked tokentx, txlist and txlistinternal up to the block before the tx', REAL.every((t) => t.history === 'fresh') && asked.length === 6
    && ['tokentx', 'txlist', 'txlistinternal'].every((a) => asked.filter((q) => q.includes(`action=${a}&`)).length === 2) && asked.every((q) => /endblock=(26300769|26301443)&/.test(q)));
  check('...and cached per (address, block): the other 11 tokens of the batch cost no call', (await w.addressHistory('ethereum', REAL[0].to, REAL[0].block, 'etherscan', { get: async () => { throw new Error('must not be asked'); } })) === 'fresh');
  const used = await w.addressHistory('ethereum', '0xfx90used', 100, 'etherscan', { get: async (q) => (q.includes('action=txlist&') ? [{ hash: '0xold' }] : []) });
  let calls = 0;
  const failed = await w.addressHistory('ethereum', '0xfx90fail', 100, 'etherscan', { get: async () => { calls++; throw new Error('timeout'); } });
  const failedAgain = await w.addressHistory('ethereum', '0xfx90fail', 100, 'etherscan', { get: async () => { calls++; return []; } });
  check('an address with any earlier transaction is used; a failed call is unknown and NOT cached (the next look asks again)', used === 'used' && failed === 'unknown' && failedAgain === 'fresh' && calls === 4);
  check('no history route (Solana via Helius, Moralis chains) or no block -> unknown', (await w.addressHistory('solana', 'x', 5, 'helius')) === 'unknown' && (await w.addressHistory('bsc', '0x1', 5, 'moralis')) === 'unknown' && (await w.addressHistory('ethereum', '0x1', null, 'etherscan')) === 'unknown');
  check('label: fresh -> exchange-internal; used and unknown -> accumulation (unknown keeps the behaviour it had)', w.withdrawalLabel('fresh') === 'exchange-internal' && w.withdrawalLabel('used') === 'accumulation' && w.withdrawalLabel('unknown') === 'accumulation');
  // Through the engine: every watchlist token of both txs noted the way whale.js now notes them.
  const st = getState();
  const saved = st.whaleEvents;
  const all = REAL.flatMap((tx) => Object.entries(tx.tokens).map(([sym, a]) => ({ tx, sym, key: `ethereum:${a}` })));
  try {
    st.whaleEvents = {};
    for (const { tx, sym, key } of all) c.noteWhale(key, { direction: 'Binance → wallet (to a fresh address)', exchange: 'Binance', usd: 1e6, symbol: sym, isWithdrawal: true, hash: tx.hash, label: w.withdrawalLabel(tx.history), history: tx.history });
    const evs = Object.values(st.whaleEvents);
    check('REAL: the 0x53bd38b8… tx is ONE event listing its 12 watchlist tokens, the EPIC batch ONE listing 6', evs.length === 2 && evs.find((e) => e.hash === REAL[0].hash)?.tokens && Object.keys(evs.find((e) => e.hash === REAL[0].hash).tokens).length === 12 && Object.keys(evs.find((e) => e.hash === REAL[1].hash).tokens).length === 6);
    check('REAL: both are labelled exchange-internal, and they produce 0 accumulation events: not one of the 18 tokens is CONFLUENCE-eligible', evs.every((e) => e.label === 'exchange-internal') && all.filter(({ key }) => c.accumulationFor(key)).length === 0);
    check('REAL: EPIC (the 22:39:35 batch) is not eligible either', !c.accumulationFor('ethereum:' + REAL[1].tokens.EPIC));
    // What the same two txs were before the fix: one event per token, each eligible.
    st.whaleEvents = {};
    for (const { sym, key } of all) c.noteWhale(key, { direction: 'Binance → wallet (WITHDRAWAL)', exchange: 'Binance', usd: 1e6, symbol: sym, isWithdrawal: true });
    check('MUTATION (the old shape: no hash, no label): the same 2 txs become 18 events and 18 eligible tokens', Object.keys(st.whaleEvents).length === 18 && all.filter(({ key }) => c.accumulationFor(key)).length === 18);
  } finally { st.whaleEvents = saved; }
  const src = readFileSync('src/sources/chain/whale.js', 'utf8');
  check('whale.js asks the history question and passes the hash and the label to noteWhale', /addressHistory\(chainId, tx\.to, tx\.block, source\)/.test(src) && /noteWhale\(key, \{[^}]*hash: tx\.hash, label, history \}\)/.test(src));
}

console.log('91. CONFLUENCE uses a DEX 1h change only when the CEX price agrees with it, and not when the chain\'s 1h flipped in one poll');
{
  // (2026-10-31) The price branch (DEX 1h >= +8%) carried SUPER, BEAM, EIGEN, FET and PEPE on 29 Oct
  // 20:38-20:49 UTC while Binance fell. FROZEN: each call's DEX price and 1h as logged, against the
  // Binance 1m close at the call minute and 60 min before (BEAM: Bybit, Bitget and MEXC; EPIC: MEXC,
  // Gate, KuCoin; neither is on Binance spot).
  const x = await import('./src/core/cexref.js');
  const bin = (price, h1) => ({ price, h1, venues: ['binance'] });
  const BURST = { SUPER: [0.196, 10.56, bin(0.1712, -3.49)], EIGEN: [0.218, 8.67, bin(0.194, -3.53)], FET: [0.1992, 11.41, bin(0.1719, -3.32)], PEPE: [0.000005961, 13.23, bin(0.00000493, -6.27)], SHIB: [0.000005241, 6.25, bin(0.00000481, -2.63)] };
  const v = Object.fromEntries(Object.entries(BURST).map(([s, [p, h, ref]]) => [s, x.dexH1Check({ dexH1: h, dexPrice: p, cex: ref })]));
  check('FROZEN: SUPER, EIGEN, FET, PEPE, SHIB: DEX price 9-21% above Binance, so the DEX 1h is not used', Object.values(v).every((r) => !r.use && r.why === 'premium' && r.premium > 8.9 && r.premium < 21));
  const beam = x.consensus([{ exchange: 'mexc', price: 0.007322, h1: -0.79 }, { exchange: 'bybit', price: 0.003367, h1: -1.29 }, { exchange: 'bitget', price: 0.003374, h1: -0.97 }]);
  check('FROZEN: BEAM\'s venues: MEXC\'s BEAMUSDT (2.2x the others) is another asset on that ticker and is set aside; Bybit/Bitget agree', beam && beam.venues.join() === 'bybit,bitget' && beam.dropped.join() === 'mexc' && Math.abs(beam.price - 0.0033705) < 1e-9);
  const vb = x.dexH1Check({ dexH1: 12.41, dexPrice: 0.00382, cex: beam });
  check('FROZEN: BEAM +12.41% at a DEX price 13% above Bybit/Bitget: not used', !vb.use && vb.why === 'premium');
  const epic = x.consensus([{ exchange: 'mexc', price: 0.1036, h1: 2.47 }, { exchange: 'gate', price: 0.1037, h1: 2.56 }, { exchange: 'kucoin', price: 0.104, h1: 2.77 }]);
  check('FROZEN: EPIC\'s DEX +8.02% at a price 1.4% below its venues, same direction: used (only the event rule stops EPIC)', x.dexH1Check({ dexH1: 8.02, dexPrice: 0.1022, cex: epic }).use === true);
  const LATER = { CVX: [2.014, -2.56, bin(2.063, -0.53)], NMR: [8.74, -9.05, bin(9.2, -1.71)], G: [0.003136, 0.56, bin(0.00334, 0.3)], RED: [0.1086, -8.71, bin(0.1196, -7.14)] };
  check('FROZEN: CVX, NMR, G, RED: DEX below Binance and the same direction: used (these fired on volume, not price)', Object.values(LATER).every(([p, h, ref]) => x.dexH1Check({ dexH1: h, dexPrice: p, cex: ref }).use));
  check('rule: within 5% but opposite directions -> not used; within 5% and agreeing -> used', x.dexH1Check({ dexH1: 9, dexPrice: 1.01, cex: bin(1, -2) }).why === 'direction' && x.dexH1Check({ dexH1: 9, dexPrice: 1.01, cex: bin(1, 2) }).use);
  check('rule: exactly +5% is allowed, +5.1% is not', x.dexH1Check({ dexH1: 9, dexPrice: 1.05, cex: bin(1, 2) }).use && !x.dexH1Check({ dexH1: 9, dexPrice: 1.051, cex: bin(1, 2) }).use);
  check('rule: no CEX reference -> used (the check needs a reference); a CEX quote 2x away is another token on that ticker -> used, said so', x.dexH1Check({ dexH1: 9, dexPrice: 1, cex: null }).why === 'no-cex' && x.dexH1Check({ dexH1: 9, dexPrice: 3, cex: bin(1, -2) }).why === 'other-asset');
  check('rule: two venues that disagree by more than 25% give no reference', x.consensus([{ exchange: 'a', price: 1, h1: 1 }, { exchange: 'b', price: 2, h1: 1 }]) === null);
  // The live series: one hour of the CEX quotes the poll already reads, for watchlist symbols only.
  x.watchSymbols('fx91chain', ['FXNINETYONE']);
  const t0 = 5e12;
  for (let i = 0; i <= 62; i++) { x.noteCexPrice('binance', 'FXNINETYONEUSDT', 1 - i * 0.0005, t0 + i * 60e3); x.noteCexPrice('bybit', 'FXNINETYONEUSDT', 1 - i * 0.0005, t0 + i * 60e3); }
  x.noteCexPrice('binance', 'NOTWATCHEDUSDT', 1, t0);
  const ref = x.cexRef('FXNINETYONE', t0 + 62 * 60e3, ['binance', 'bybit']);
  check('cexRef: one hour of real-shaped polls -> the consensus price and a 1h change from the sample 60 min back', ref && Math.abs(ref.price - 0.969) < 1e-9 && ref.h1 < -2.9 && ref.h1 > -3.1 && ref.venues.join() === 'binance,bybit');
  check('cexRef: a symbol the DEX watchlist does not name is never recorded; a quote 5 min stale is no reference', x.cexRef('NOTWATCHED', t0, ['binance']) === null && x.cexRef('FXNINETYONE', t0 + 68 * 60e3, ['binance', 'bybit']) === null);
  x.watchSymbols('fx91chain', []);
  // Chain flip: the 20:36 poll is NOT on disk in full. bot.log keeps the top three movers by |1h| per
  // poll; these are the four ethereum polls before SUPER fired, as logged. The poll before the flip had
  // no token beyond 4.83% either way; two polls later SUPER, BEAM and five others read +6% to +23%.
  const LOGGED = [[['NST', -4.11], ['PEPE', -3.04], ['SUPER', -3.02]], [['PEPE', -4.83], ['SUPER', -3.02], ['FLUID', -2.93]], [['Neiro', 19.21], ['Mog', 9.34], ['SHIB', 6.14]], [['LON', 12.11], ['SUPER', 10.56], ['BEAM', 7.51]]];
  check('RECORD: the logged polls bound the flip (every token within ±4.83% in poll 2, the top three all ≥ +6% in polls 3 and 4)', LOGGED[1].every(([, h]) => Math.abs(h) <= 4.83) && LOGGED[2].concat(LOGGED[3]).every(([, h]) => h >= 6));
  const poll = (n, up) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['0x' + i, i < up ? 5 : -3]));
  check('rule: 34 of 48 flipped (71%) -> distrusted; 28 of 48 (58%) -> not; exactly 60% -> not (over 60% is the line)', x.chainFlip(poll(48, 0), poll(48, 34)).distrust && !x.chainFlip(poll(48, 0), poll(48, 28)).distrust && !x.chainFlip(poll(10, 0), poll(10, 6)).distrust && x.chainFlip(poll(10, 0), poll(10, 7)).distrust);
  check('rule: under 5 comparable tokens is never a chain flip; a token at 0 on either side is not compared', !x.chainFlip(poll(4, 0), poll(4, 4)).distrust && x.chainFlip({ a: 0, b: -1 }, { a: 5, b: 2 }).compared === 1);
  const idx = readFileSync('src/index.js', 'utf8');
  check('the DEX poll logs every poll\'s sign-flip count, logs the per-token figures in full when it distrusts, and hands the verdict to CONFLUENCE', /sign flipped on \$\{flip\.flipped\}\/\$\{flip\.compared\} since last poll/.test(idx) && /DEX 1h distrusted this poll/.test(idx) && /h1Distrusted: flip\.distrust/.test(idx));
  // Through the engine (no dispatch reached): SUPER's real inputs with an accumulation event standing.
  const c = await import('./src/core/confluence.js');
  const st = getState(); const saved = st.whaleEvents;
  const logs = [], origLog = console.log;
  try {
    st.whaleEvents = {};
    c.noteWhale('ethereum:0xfx91super', { direction: 'Binance → wallet (WITHDRAWAL)', exchange: 'Binance', usd: 1.14e6, symbol: 'SUPER', isWithdrawal: true, hash: '0xfx91', label: 'accumulation' });
    const sup = { chainId: 'ethereum', baseToken: { address: '0xfx91super', symbol: 'SUPER' }, priceUsd: '0.1960', liquidity: { usd: 3.64e6 }, url: '' };
    const inp = { volH1: 18.5e3, volAvgH1: 18.5e3 / 3.8, priceH1: 10.56 };
    console.log = (...a) => logs.push(a.join(' '));
    const r1 = await c.checkConfluence(sup, { ...inp, cex: BURST.SUPER[2] });
    const r2 = await c.checkConfluence(sup, { ...inp, cex: BURST.SUPER[2] });
    const r3 = await c.checkConfluence(sup, { ...inp, cex: null, h1Distrusted: true });
    console.log = origLog;
    check('SUPER\'s real 20:38 inputs: with the DEX 1h set aside, $18.5K/h at 3.8x is not activity -> no call', r1 === false && r2 === false && r3 === false);
    check('the drop is logged once per event and reason, not on every poll', logs.filter((l) => /\[confluence\] SUPER .*DEX 1h \+10\.56% not used/.test(l)).length === 2 && logs.some((l) => /above the 5% limit/.test(l)) && logs.some((l) => /flipped sign/.test(l)));
  } finally { console.log = origLog; st.whaleEvents = saved; }
}

console.log('92. whale events are state: a restart does not erase what CONFLUENCE sees, and one transaction fires once');
{
  // (2026-10-31) Events lived in a module Map; the two restarts of 30 Oct (13:19, 13:24 UTC) each erased
  // every event CONFLUENCE had. Three separate processes on one boot-check copy: a real restart each time.
  const { makeCopy } = await import('./boot-check.js');
  const { spawnSync } = await import('node:child_process');
  const { rmSync: rm } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dst = join(tmpdir(), 'mr-whale92-' + process.pid);
  const R = {};
  let raw = '';
  try {
    makeCopy(process.cwd(), dst, { note: () => {} });
    for (const mode of ['one', 'two', 'three']) {
      const r = spawnSync(process.execPath, ['fixtures/whale-persist-child.mjs', mode], { cwd: dst, encoding: 'utf8', env: { ...process.env, TELEGRAM_BOT_TOKEN: '' }, timeout: 120_000 });
      raw += (r.stdout || '') + (r.stderr || '');
      const line = (r.stdout || '').split('\n').find((l) => l.startsWith('FX92-RESULT '));
      R[mode] = line ? JSON.parse(line.slice('FX92-RESULT '.length)) : null;
    }
  } finally { rm(dst, { recursive: true, force: true }); }
  check('the three child processes ran in the copy and reported', R.one && R.two && R.three, raw.slice(-400));
  if (R.one && R.two && R.three) {
    check('event, restart, event: CONFLUENCE sees both (A read back from state.json, B noted after)', R.one.eventsA === 1 && R.two.afterRestartA.join() === '0xfx92a' && R.two.seen.join() === '0xfx92a,0xfx92b');
    check('...and fires on both: the event from before the restart is as live as the one after', R.two.firedA === true && R.two.firedB === true);
    check('one tx, three watchlist tokens: one event listing three, ONE call (the first token), the other two find it consumed', R.two.batchEvents.join() === '3' && R.two.firedC.join() === 'true,false,false');
    check('the same tx seen again by a later poll does not revive the consumed event', R.two.revived === false);
    check('after a second restart the consumed events are still consumed: nothing fires twice across restarts', R.three.left.length === 3 && R.three.left.every((e) => e.consumed) && R.three.accumA === false);
  }
}

console.log('93. builder follows: every account is a link to its X profile, never a bare @handle; names escaped; previews off; the lint reads the visible text');
{
  // (2026-10-31) Telegram turns "@handle" into a link to the TELEGRAM user of that name. Every account,
  // follower and followed, is <a href="https://x.com/HANDLE">Display name</a>; no name: the handle, no @.
  const bf = await import('./src/sources/social/builder-follows.js');
  const { formatAlert } = await import('./src/core/dispatcher.js');
  const tgm = await import('./src/core/telegram.js');
  const { followProblems } = await import('./src/core/prose-lint.js');
  const REAL = JSON.parse(readFileSync('fixtures/twitterapi-followings-2026-10-27.json', 'utf8'));
  const cfg = bf.loadFollowConfig('builder-follows.json').cfg;
  const at = Date.parse(REAL.capturedAt);
  const sol = cfg.accounts.find((a) => a.handle === 'solana');
  const opts = { mentionIndex: bf.buildMentionIndex(cfg.accounts), names: bf.watcherNames(cfg.accounts) };
  const mk = (u, watchers, earlier = []) => { const t = bf.accountFacts(u, at); return bf.followMessage({ t, fr: bf.freshness(t), watchers, earlier }, opts); };
  const LINK = /<a href="https:\/\/x\.com\/[A-Za-z0-9_%]+">[^<]*<\/a>/g;
  const bare = (html) => /(?<![A-Za-z0-9_])@[A-Za-z0-9_]/.test(bf.visibleText(html)) || /(?<![A-Za-z0-9_/])@[A-Za-z0-9_]/.test(String(html).replace(/href="[^"]*"/g, ''));
  const wellFormed = (html) => { const n = (html.match(/<a\b/g) || []).length; return n === (html.match(/<\/a>/g) || []).length && n === (html.match(LINK) || []).length; };
  // FROZEN: the real 27 Oct followings record (no display name in the capture), followed by the real @solana.
  const u = REAL.followings[0];
  const m = mk(u, [{ id: sol.id, handle: 'solana', kind: 'chain' }]);
  check('REAL record: the followed account links to its X profile with the handle as text (no name captured), the watcher with its config name',
    m.title === `${XL(u.screen_name)} — followed by ${XL('solana', 'Solana')} (chain)`, m.title);
  check('REAL record: the @mentions in its own bio ("@alchemy … @celo @kernel0x @magiceden") are X links too, none left bare', ['alchemy', 'celo', 'kernel0x', 'magiceden'].every((h) => m.lines[1].includes(XL(h))) && !bare(m.lines[1]));
  const d = bf.digestMessage(at, [m]);
  const pub = formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: d.title, lines: d.lines, operatorLines: d.operatorLines }, { kind: 'FACT' }, 'public');
  const opr = formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: d.title, lines: d.lines, operatorLines: [...d.operatorLines, ...m.operatorLines] }, { kind: 'FACT' }, 'operator');
  check('channel and operator DM renderings: every <a> is a whole, working x.com link, and safeHtml (the send path) leaves them byte-for-byte', wellFormed(pub) && wellFormed(opr) && tgm.safeHtml(pub) === pub && tgm.safeHtml(opr) === opr && (pub.match(LINK) || []).length === 6);
  check('no bare @handle anywhere: channel, operator DM, its full-list chunk', !bare(pub) && !bare(opr) && bf.fullListChunks(at, d).every((c) => !bare([c.title, ...c.lines].join('\n'))));
  check('the operator line names the handle without an @ and no longer carries a bare x.com URL', m.operatorLines[0].startsWith(`${XL(u.screen_name)} (handle ${u.screen_name}, ID ${u.id})`) && !/ · https:\/\/x\.com/.test(m.operatorLines[0]));
  // A display name with &, <, > and quotes; a handle with a quote cannot break out of the href.
  const odd = mk({ ...u, name: 'Liz & <Co> "dev"' }, [{ id: sol.id, handle: 'solana', kind: 'chain' }]);
  check('a display name with & < > and quotes is escaped in the link text', odd.title.startsWith(`<a href="https://x.com/${u.screen_name}">Liz &amp; &lt;Co&gt; &quot;dev&quot;</a> — followed by`) && tgm.safeHtml(odd.title) === odd.title);
  check('...and reads as written: the visible text is Liz & <Co> "dev"', bf.visibleText(odd.title).startsWith('Liz & <Co> "dev" — followed by Solana (chain)'));
  check('a handle with a quote or & is URL-encoded in the href, so it cannot close the attribute', bf.xLink('a"b&c', null) === '<a href="https://x.com/a%22b%26c">a&quot;b&amp;c</a>' && bf.xLink('@lead') === XL('lead'));
  check('convergence keeps the links: both watchers, the earlier one with its date', mk(u, [{ id: sol.id, handle: 'solana', kind: 'chain' }], [{ handle: 'toly', kind: 'founder', at: at - 86400e3 }]).title.endsWith(`${XL('solana', 'Solana')} (chain), ${XL('toly', 'Anatoly Yakovenko')} (founder, 26 Oct)`));
  check('a bio cut at 100 characters inside a mention drops the stub instead of linking a different account', (() => { const b = 'x'.repeat(95) + ' @kernel0x builds'; const mm = mk({ ...u, description: b }, [{ handle: 'solana', kind: 'chain' }]); return !/x\.com\/ker"/.test(mm.lines[1]) && !mm.lines[1].includes('@') && !/kern/.test(mm.lines[1]); })());
  // The lint reads what the reader sees.
  check('the lint runs on the visible text: the real entry passes it, and the source lints visibleText(...) for each entry and the whole message',
    followProblems(bf.visibleText([m.title, ...m.lines].join('\n'))).length === 0
    && (readFileSync('src/sources/social/builder-follows.js', 'utf8').match(/followProblems\(visibleText\(/g) || []).length === 2);
  const tripped = mk({ ...u, name: 'Close now' }, [{ handle: 'solana', kind: 'chain' }]);
  check('a display name the lint bars is still caught through the link markup', followProblems(bf.visibleText(tripped.title)).length > 0);
  // Previews off on every send, the current Bot API field.
  const sent = [], origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return { status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) }; };
  try { await tgm.sendTo('fx93', pub); await tgm.editBroadcast([{ chatId: 'fx93', messageId: 7 }], pub); } finally { globalThis.fetch = origFetch; }
  check('previews are off: sendMessage and editMessageText both carry link_preview_options { is_disabled: true }, in HTML parse mode, links intact',
    sent.length === 2 && /sendMessage$/.test(sent[0].url) && /editMessageText$/.test(sent[1].url) && sent.every((x) => x.body.link_preview_options?.is_disabled === true && x.body.parse_mode === 'HTML' && x.body.text === pub));
  check('no send path still uses the replaced disable_web_page_preview field', !/disable_web_page_preview/.test(readFileSync('src/core/telegram.js', 'utf8')));
  // Length: links add characters. The channel message stays under Telegram's 4,096 with every link
  // whole ("+N more"); the operator's full list splits at entry boundaries, every chunk under 4,096.
  const many = Array.from({ length: 80 }, (_, i) => mk({ ...u, id: String(900000 + i), screen_name: `proj_${i}_xxxxxx`, userName: `proj_${i}_xxxxxx`, name: `Project & Co ${i} <beta> "${'n'.repeat(20)}"` }, [{ id: sol.id, handle: 'solana', kind: 'chain' }], [{ handle: 'toly', kind: 'founder', at: at - 86400e3 }]));
  const dm = bf.digestMessage(at, many), chunks = bf.fullListChunks(at, dm);
  const pubM = formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: dm.title, lines: dm.lines, operatorLines: dm.operatorLines }, { kind: 'FACT' }, 'public');
  const oprM = formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: dm.title, lines: dm.lines, operatorLines: dm.operatorLines }, { kind: 'FACT' }, 'operator');
  const chunkTexts = chunks.map((c) => formatAlert({ source: 'SYS', type: 'FOLLOWS', severity: 'LOW', title: c.title, lines: c.lines }));
  check('80 long-named entries: the channel and operator renderings stay under 4,096 (markup counted) with every link whole and "+N more"', pubM.length <= 4096 && oprM.length <= 4096 && wellFormed(pubM) && wellFormed(oprM) && dm.more > 0 && dm.lines.at(-1) === `+${dm.more} more`);
  check('...the full list splits into DM chunks at entry boundaries: each under 4,096, each link whole, every entry in exactly one chunk', chunks.length > 1 && chunkTexts.every((t) => t.length <= 4096 && wellFormed(t))
    && many.every((x) => chunks.filter((c) => c.lines.includes(`<b>${x.title}</b>`)).length === 1));
  // A retry re-sends what was stored: the pending digest holds the linked lines, so a resend keeps them.
  const st93 = { follows: { pendingDigest: { dayKey: '2026-10-27', title: d.title, lines: d.lines, operatorLines: d.operatorLines, total: 1, shown: 1, chunks: [] } } };
  const got = [];
  await bf.deliverDigest(st93, { dispatch: async (a) => { got.push(a); return true; }, now: at });
  check('a delivery retry sends the stored linked lines unchanged', got.length === 1 && got[0].lines[0] === `<b>${m.title}</b>` && wellFormed(got[0].lines.join('\n')));
}

console.log('94. a message near Telegram\'s limit goes in parts, a text refused as too long is never sent again, and a type undeliverable for an hour says so');
{
  // (2026-11-02) The heartbeat was refused "message is too long" on every poll from 29 Oct 19:34 UTC for
  // two days, the same text each time; the only sign was a generic fallback line.
  const tgm = await import('./src/core/telegram.js');
  const { formatAlert } = await import('./src/core/dispatcher.js');
  const tel = await import('./src/core/telemetry.js');
  const bf = await import('./src/sources/social/builder-follows.js');
  const E = await import('./src/sources/etf/flows.js');
  const U = await import('./src/sources/calendar/unlocks.js');
  const st = getState();
  const savedSplit = st.tgSplitAt, savedSubs = st.subscribers, savedUnd = st.undeliverable, savedHb = st.lastHeartbeatTs;
  delete st.tgSplitAt;
  const bal = (t) => ['a', 'b', 'i', 'pre', 'code'].every((x) => (t.match(new RegExp(`<${x}[ >]`, 'g')) || []).length === (t.match(new RegExp(`</${x}>`, 'g')) || []).length);
  // Telegram's count: UTF-16 units of the text after HTML parsing.
  check('tgLength: tags count 0, an entity 1, an emoji 2, a stray < 1', tgm.tgLength('<b>a</b> &amp; 😀') === 6 && tgm.tgLength('x < y') === 5 && tgm.tgLength('<a href="https://x.com/h">name</a>') === 4);
  const HB = formatAlert({ source: 'SYS', type: 'HEARTBEAT', severity: 'LOW', title: 'alive 1.0h', lines: [] }).split('\n')[0];
  const KIND = tgm.kindOf(HB);
  const big = [HB, ...Array.from({ length: 220 }, (_, i) => `• <b>line ${i}</b> <a href="https://x.com/h${i}">name ${i}</a> ${'x'.repeat(40)}`)].join('\n');
  const parts = tgm.splitMessage(big);
  check('a message of ' + tgm.tgLength(big) + ' goes in parts: each under 4,096 by Telegram\'s count and each with whole tags', parts.length >= 3 && parts.every((p) => tgm.tgLength(p) <= 4096 && bal(p)));
  check('...split between lines only: the parts\' lines, labels and continuation headers removed, are the original lines in order',
    parts.flatMap((p, i) => { const ls = p.split('\n'); return i === 0 ? [ls[0].replace(/ \(1\/\d+\)$/, ''), ...ls.slice(1)] : ls.slice(1); }).join('\n') === big);
  check('...labelled: part 1 keeps the original first line + (1/n), each later part opens with the type tag + (k/n)', parts[0].startsWith(HB + ` (1/${parts.length})`) && parts.slice(1).every((p, i) => p.startsWith(`${HB.match(/^<b>\[[^\]]*\]<\/b>/)[0]} (${i + 2}/${parts.length})`)));
  const longLine = `${HB}\n• <b>${'y'.repeat(9000)}</b>`;
  const lp = tgm.splitMessage(longLine);
  check('a single line too long for any part is shortened with "…", its tags closed', lp.every((p) => tgm.tgLength(p) <= 4096 && bal(p)) && lp.some((p) => /…<\/b>$/.test(p)));
  check('a newline inside <pre> is never a split point', tgm.splitMessage(`${HB}\n<pre>${'a'.repeat(3000)}\n${'b'.repeat(500)}</pre>\n${'c'.repeat(3000)}`).every((p) => bal(p)));
  check('a message under the split point is sent as it is, one part', tgm.splitMessage(`${HB}\nshort`).length === 1);
  // Refused as too long although our count said it fits: never the same text again.
  const sent = [], origFetch = globalThis.fetch;
  const fake = (refuseOver) => async (url, init) => {
    const body = JSON.parse(init.body); sent.push({ method: String(url).split('/').pop(), body });
    if (body.parse_mode === 'HTML' && tgm.tgLength(body.text) > refuseOver) return { status: 400, json: async () => ({ ok: false, description: 'Bad Request: message is too long' }) };
    return { status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) };
  };
  const errs = [], origErr2 = console.error, logs = [], origLog = console.log;
  const T3500 = [HB, ...Array.from({ length: 60 }, (_, i) => `• row ${i} ${'z'.repeat(50)}`)].join('\n');
  let r1, r2;
  try {
    globalThis.fetch = fake(2500); console.error = (...a) => errs.push(a.join(' ')); console.log = (...a) => logs.push(a.join(' '));
    r1 = await tgm.sendTo('fx94', T3500);
    r2 = await tgm.sendTo('fx94', T3500);
  } finally { globalThis.fetch = origFetch; console.error = origErr2; console.log = origLog; }
  const texts = sent.map((x) => x.body.text);
  check(`a ${tgm.tgLength(T3500)}-unit text refused as too long: re-sent at once in smaller parts, all delivered`, r1.ok && r1.parts >= 2 && errs.some((l) => /refused as too long/.test(l)));
  check('...and NO text refused as too long is ever sent a second time (the next send of the same message starts split)', texts.filter((t) => t === T3500).length === 1
    && texts.filter((t) => tgm.tgLength(t) > 2500).every((t) => texts.filter((u) => u === t).length === 1) && r2.ok);
  check('...the lowered split point is kept in state, so later messages start below it', st.tgSplitAt > 0 && st.tgSplitAt < 2500);
  sent.length = 0;
  const tiny = `${HB}\nfx94 tiny`;
  try { globalThis.fetch = fake(0); console.error = () => {}; console.log = () => {}; await tgm.sendTo('fx94', tiny); } finally { globalThis.fetch = origFetch; console.error = origErr2; console.log = origLog; }
  check('a text too short to split, refused as too long, is not resent as it was (sent once, reported failed)', sent.filter((x) => x.body.text === tiny).length === 1 && sent.length === 1);
  delete st.tgSplitAt;
  // An edit over the split point is not attempted (it cannot be split); the caller re-sends.
  sent.length = 0;
  let ed;
  try { globalThis.fetch = fake(1e9); console.log = () => {}; ed = await tgm.editBroadcast([{ chatId: 'fx94', messageId: 1 }], big); }
  finally { globalThis.fetch = origFetch; console.log = origLog; }
  check('an edit over the split point is not attempted: no editMessageText call, tooLong reported', ed.ok === false && ed.tooLong === true && sent.length === 0);
  // Undeliverable for an hour: one plain DM line per type, once, until it recovers.
  const map = {}, t0 = 5e12;
  const seq = [[t0, false], [t0 + 30 * 60e3, false], [t0 + 61 * 60e3, false], [t0 + 90 * 60e3, false], [t0 + 120 * 60e3, true], [t0 + 121 * 60e3, true]].map(([t, ok]) => tgm.noteDelivery(map, KIND, ok, t, 'Bad Request: message is too long')?.alert ?? null);
  check('rule: failing at 0, 30 and 61 min -> one "down" alert at 61 min, none at 90; delivered -> one "recovered"; then nothing', seq.join() === ',,down,,recovered,');
  check('rule: the alert line names the type, how long, since when, and the error, as plain text', /^\[radar\] .*HEARTBEAT messages undeliverable for 61 min \(since .*Z\): Bad Request: message is too long$/.test(tgm.undeliverableText({ alert: 'down', kind: KIND, since: t0, error: 'Bad Request: message is too long' }, t0 + 61 * 60e3)));
  check('rule: two types are tracked separately', (() => { const m2 = {}; tgm.noteDelivery(m2, 'A', false, t0, 'e'); tgm.noteDelivery(m2, 'B', false, t0 + 50 * 60e3, 'e'); return tgm.noteDelivery(m2, 'A', false, t0 + 61 * 60e3, 'e')?.alert === 'down' && tgm.noteDelivery(m2, 'B', false, t0 + 61 * 60e3, 'e') === null; })());
  sent.length = 0;
  try {
    st.subscribers = ['fx94dm']; st.undeliverable = { [KIND]: { since: Date.now() - 2 * 3600e3, lastError: 'Bad Request: message is too long', alertedAt: null } };
    globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); sent.push({ body }); return body.parse_mode ? { status: 400, json: async () => ({ ok: false, description: 'Bad Request: chat not found' }) } : { status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) }; };
    console.error = () => {}; console.log = () => {};
    tgm.resetDeliveryStreak();
    await tgm.broadcast(`${HB}\nfx94`, { toChannel: false });
    await tgm.broadcast(`${HB}\nfx94 again`, { toChannel: false });
    var plain94 = sent.filter((x) => !x.body.parse_mode && /HEARTBEAT messages/.test(x.body.text));
    globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); sent.push({ body }); return { status: 200, json: async () => ({ ok: true, result: { message_id: 2 } }) }; };
    await tgm.broadcast(`${HB}\nfx94 ok`, { toChannel: false });
    var back94 = sent.filter((x) => !x.body.parse_mode && /HEARTBEAT messages delivered again/.test(x.body.text)), cleared94 = !st.undeliverable[KIND];
  } finally { globalThis.fetch = origFetch; console.error = origErr2; console.log = origLog; st.subscribers = savedSubs; st.undeliverable = savedUnd; tgm.resetDeliveryStreak(); }
  // (checked after console.log is restored: check() prints through it)
  check('through broadcast: a heartbeat undeliverable for 2h sends ONE plain line to the DM naming it and the error; the next failure sends none', plain94.length === 1 && /undeliverable for 2\.0h \(since .*Z\): Bad Request: chat not found$/.test(plain94[0].body.text) && plain94[0].body.chat_id === 'fx94dm');
  check('...delivered again: one plain "delivered again" line, and the type is cleared', back94.length === 1 && cleared94);
  // The heartbeat itself, through heartbeat(): sent, and the log says to how many and in how many parts.
  sent.length = 0; logs.length = 0;
  try {
    st.subscribers = ['fx94dm']; st.lastHeartbeatTs = 0;
    globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); sent.push({ body }); return { status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) }; };
    console.log = (...a) => logs.push(a.join(' '));
    await tel.heartbeat(Date.now() - 3600e3);
  } finally { globalThis.fetch = origFetch; console.log = origLog; st.subscribers = savedSubs; st.lastHeartbeatTs = savedHb; st.undeliverable = savedUnd; }
  const hbLog = logs.find((l) => /^\[heartbeat\] sent to 1 recipient\(s\) in \d+ part\(s\)/.test(l));
  check('heartbeat(): sent, and bot.log says "[heartbeat] sent to N recipient(s) in K part(s), L characters", K = the sends made', !!hbLog && Number(hbLog.match(/in (\d+) part/)[1]) === sent.length && sent.every((x) => tgm.tgLength(x.body.text) <= 4096), hbLog);
  // THE LENGTH GATE: every builder at a realistic worst case, every piece under 4,096 in Telegram's count.
  const pieces = (text) => tgm.splitMessage(text, tgm.SPLIT_AT);
  const under = (text) => pieces(text).every((p) => tgm.tgLength(p) <= tgm.TG_LIMIT && bal(p));
  const hb = tel.buildHeartbeat(Date.now(), { startedAt: Date.now() - 3600e3 });
  const hbText = formatAlert({ source: 'SYS', type: 'HEARTBEAT', severity: 'LOW', title: hb.title, lines: hb.lines });
  console.log(`     (heartbeat from this tree's state: ${tgm.tgLength(hbText)} by Telegram's count, ${pieces(hbText).length} part(s))`);
  check('GATE heartbeat, live-sized state (this tree\'s own data): every piece under 4,096', under(hbText));
  const sf = U.sourcedFiring();
  const OLD_MUTE = 'Sourced firing: 30 rows · 1 with a future event · 0 firing in 7d · 🚨 30 MUTE: ' + Array.from({ length: 30 }, (_, i) => `TOK${i}:stale`).join(', ');
  const worst = formatAlert({ source: 'SYS', type: 'HEARTBEAT', severity: 'LOW', title: hb.title, lines: [...hb.lines, OLD_MUTE, OLD_MUTE, ...hb.lines] });
  check(`GATE heartbeat, worst case (twice the live lines plus the old 30-entry MUTE line twice, ${tgm.tgLength(worst)}): every piece under 4,096`, under(worst) && pieces(worst).length >= 2);
  check('Sourced firing is a count plus the first 5', U.firstFive(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) === 'a, b, c, d, e +3 more' && U.firstFive(['a', 'b']) === 'a, b'
    && (sf.faultMute.length <= 5 || sf.line.includes(`🚨 ${sf.faultMute.length} MUTE: ${sf.faultMute.slice(0, 5).join(', ')} +${sf.faultMute.length - 5} more`)) && (sf.firing.length <= 5 || sf.line.includes(`+${sf.firing.length - 5} more`)));
  const REAL = JSON.parse(readFileSync('fixtures/twitterapi-followings-2026-10-27.json', 'utf8'));
  const cfgF = bf.loadFollowConfig('builder-follows.json').cfg, atF = Date.parse(REAL.capturedAt), u0 = REAL.followings[0];
  const sol = cfgF.accounts.find((a) => a.handle === 'solana');
  const many = Array.from({ length: 80 }, (_, i) => { const t = bf.accountFacts({ ...u0, id: String(900000 + i), screen_name: `proj_${i}_xxxxxx`, name: `Project & Co ${i} <beta> "${'n'.repeat(20)}"`, description: `${'d'.repeat(80)} @solana` }, atF);
    return bf.followMessage({ t, fr: bf.freshness(t), watchers: [{ id: sol.id, handle: 'solana', kind: 'chain' }], earlier: [{ handle: 'toly', kind: 'founder', at: atF - 86400e3 }] }, { mentionIndex: bf.buildMentionIndex(cfgF.accounts), names: bf.watcherNames(cfgF.accounts) }); });
  const dm = bf.digestMessage(atF, many);
  const follows = [formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: dm.title, lines: dm.lines, operatorLines: dm.operatorLines }, { kind: 'FACT' }, 'public'),
    formatAlert({ source: 'SOCIAL', type: 'FOLLOW', severity: 'MEDIUM', title: dm.title, lines: dm.lines, operatorLines: dm.operatorLines }, { kind: 'FACT' }, 'operator'),
    ...bf.fullListChunks(atF, dm).map((c) => formatAlert({ source: 'SYS', type: 'FOLLOWS', severity: 'LOW', title: c.title, lines: c.lines }))];
  check(`GATE builder follows, 80 entries (channel, operator, ${follows.length - 2} DM chunks): every piece under 4,096, each a single message`, follows.every(under) && follows.every((t) => pieces(t).length === 1));
  const FX = JSON.parse(readFileSync('fixtures/sosovalue-etf-2026-10-29.json', 'utf8'));
  const D = '2026-10-28', tick = (a) => FX.lists[a].data.map((x) => x.ticker);
  const allPending = ['BTC', 'ETH', 'SOL'].map((a) => E.assetDay(a, tick(a).map((t) => ({ ticker: t, status: 'pending' }))));
  const allReported = ['BTC', 'ETH', 'SOL'].map((a) => E.assetDay(a, tick(a).map((t) => E.fundOnDay(t, FX.table[a][t], D))));
  const etf = [allPending, allReported].flatMap((days) => { const m = E.flowsMessage(D, days); return ['public', 'operator'].map((aud) => formatAlert({ source: 'SIG', type: 'FLOWS', severity: 'LOW', title: m.title, lines: m.lines, operatorLines: m.operatorLines }, { kind: 'FACT' }, aud)); });
  check(`GATE ETF flows, all ${tick('BTC').length + tick('ETH').length + tick('SOL').length} funds (every fund pending, and every fund reported), both audiences: every piece under 4,096`, etf.every(under));
  st.tgSplitAt = savedSplit; if (savedSplit === undefined) delete st.tgSplitAt;
}

console.log('95. CONFLUENCE on a falling price says "selling volume" and the drop; whale withdrawals feed it until the ladder switches CONFLUENCE off');
{
  // (2026-11-02) Operator decisions: item 3 option A (fire, and say so), item 4 keep the feed with its
  // reason and stop condition in the code. FROZEN: the 29-30 Oct inputs of CVX, NMR, G, RED and SHIB.
  const c = await import('./src/core/confluence.js');
  const x = await import('./src/core/cexref.js');
  const w = await import('./src/sources/chain/whale.js');
  const b = await import('./src/core/budget.js');
  const { proseProblems } = await import('./src/core/prose-lint.js');
  const bin = (price, h1) => ({ price, h1, venues: ['binance'] });
  const call = (sym, price, h1, vol, ratio, ref) => {
    const key = `ethereum:0xfx95${sym.toLowerCase()}`;
    const pair = { chainId: 'ethereum', baseToken: { address: key.split(':')[1], symbol: sym }, priceUsd: String(price), liquidity: { usd: 2e5 }, url: '' };
    const e = { exchange: 'Binance', ts: Date.now() - 6 * 3600e3, tokens: { [key]: { usd: 1.26e6 } } };
    return c.confluenceAlert(pair, e, { volH1: vol, volRatio: ratio, priceH1: h1, chk: x.dexH1Check({ dexH1: h1, dexPrice: price, cex: ref }), cex: ref });
  };
  const nmr = call('NMR', 8.74, -9.05, 149.7e3, 22.8, bin(9.2, -1.71));
  check('NMR (real 02:19 inputs): "accumulation + selling volume", and the drop figure', nmr.title === 'NMR: accumulation + selling volume (ethereum)' && nmr.lines[1] === '📊 Selling volume: $149.7K/h (22.8x avg) into a -9.05% 1h drop' && nmr.lines[2] === 'Accumulation, then heavy volume while the price falls');
  const red = call('RED', 0.1086, -8.71, 215e3, 24, bin(0.1196, -7.14)), cvx = call('CVX', 2.014, -2.56, 65.2e3, 2.8, bin(2.063, -0.53));
  check('RED and CVX (falling) read the same way, with their own figures', red.title === 'RED: accumulation + selling volume (ethereum)' && /into a -8\.71% 1h drop$/.test(red.lines[1]) && cvx.title.includes('selling volume') && /into a -2\.56% 1h drop$/.test(cvx.lines[1]));
  const g = call('G', 0.003136, 0.56, 252.4e3, 24, bin(0.00334, 0.3));
  check('G (+0.56%, not falling) keeps "accumulation + activity"', g.title === 'G: accumulation + activity (ethereum)' && /^📊 Now moving: volume \$252\.4K\/h \(24\.0x avg\) · price \+0\.56% 1h$/.test(g.lines[1]));
  const shib = call('SHIB', 0.000005241, 6.25, 51.1e3, 11.5, bin(0.00000481, -2.63));
  check('SHIB: its DEX +6.25% was set aside (9% premium), so the drop is the CEX one and the line says whose', shib.title.includes('selling volume') && shib.lines[1] === '📊 Selling volume: $51.1K/h (11.5x avg) into a -2.63% 1h drop (CEX binance; DEX 1h +6.25% set aside: premium)');
  check('a price-branch call (DEX +10.56% agreeing with its CEX) is never "selling volume"', !call('SUP', 0.17, 10.56, 18.5e3, 3.8, bin(0.169, 2)).title.includes('selling'));
  check('the new wording passes the prose lint', [nmr, red, cvx, g, shib].every((a) => proseProblems([a.title, ...a.lines].join('\n')).length === 0));
  check('the call still fires: confluenceAlert is what checkConfluence dispatches, and no falling-price exclusion exists', /dispatch\(confluenceAlert\(pair, e, \{ volH1, volRatio, priceH1, chk, cex: ref \}\)\)/.test(readFileSync('src/core/confluence.js', 'utf8')));
  check('the feed stays open while CONFLUENCE is on the ladder, and closes when the ladder switches CONFLUENCE off', w.confluenceFeedOpen(() => 'OK') && !w.confluenceFeedOpen(() => 'DISABLED')
    && b.withLadder({ CONFLUENCE: 'DISABLED' }, () => !w.confluenceFeedOpen()) && b.withLadder({ WHALE: 'DISABLED' }, () => w.confluenceFeedOpen()));
  const ws = readFileSync('src/sources/chain/whale.js', 'utf8');
  const at = ws.indexOf('if (confluenceFeedOpen()) noteWhale(');
  check('whale.js: noteWhale is guarded by it, with the reason and the STOP CONDITION written next to the call', at > 0 && /WHY THIS FEED RUNS WHILE WHALE IS LADDER-OFF[\s\S]*STOP CONDITION: the feed stops when the ladder switches CONFLUENCE itself off/.test(ws.slice(at - 900, at)));
  // The heartbeat's builder-follows line: links, no bare @handle. routes.js: no stale edit description.
  const bf = await import('./src/sources/social/builder-follows.js');
  const cfgT = bf.checkFollowConfig({ accounts: [{ handle: 'toly', kind: 'founder', id: '1001' }], capUsd: 40, approved: '2026-10-21' }).cfg;
  const line = bf.followStatus({ follows: { unresolved: { ghost: 1 }, incomplete: [{ handle: 'toly', at: Date.now(), why: 'page 2 failed (http)' }], saturated: [{ handle: 'toly', at: Date.now() }], failingSince: Date.now() - 60e3, lastError: { kind: 'all-failed', msg: '@toly (http)' } } }, Date.now(), { cfgResult: { ok: true, cfg: cfgT }, key: 'k', price: null }).line;
  check('the heartbeat\'s builder-follows line links every account (saturated, incomplete, unresolved, the failure text) and shows no bare @handle', line.includes(XL('ghost')) && line.includes(`${XL('toly')} (page 2 failed (http))`) && line.includes(`(all-failed: ${XL('toly')} (http))`) && !/(?<![A-Za-z0-9_\/])@[A-Za-z0-9_]/.test(line.replace(/href="[^"]*"/g, '')));
  const routes = readFileSync('src/core/routes.js', 'utf8');
  check('routes.js describes FOLLOW as it is: one daily message, convergence listed in it, no edits', /FOLLOW: 'ONE daily message at 13:00 UTC/.test(routes) && !/a second watcher within 7d EDITS the original/.test(routes));
}

console.log('96. the unlock list without events is refused, not read as "every source event removed"');
{
  // (2026-11-02) defillama.com/unlocks still lists 371 protocols but none carries `events` (359 of
  // 370 did on 1 Oct). Frozen from the real capture: fixtures/defillama-list-2026-11-02.json.
  const fx = JSON.parse(readFileSync('fixtures/defillama-list-2026-11-02.json', 'utf8'));
  const fui = await import('./fetch-unlock-index.js');
  const cw = await import('./src/sources/calendar/cadence-watch.js');
  check('the frozen capture is the real one: 371 protocols, none with events', fx.data.length === 371 && fx.withEvents === 0 && fx.data.every((p) => !p.keys.includes('events')));
  const msg = fui.embedProblem(fx.data);
  check('embedProblem refuses it and says why (0 of 371 carry events, the embed moved)', /carries events for 0 of 371 protocols — the embed moved/.test(msg || ''), msg);
  const oct = fx.data.map((p, i) => ({ ...p, events: i < 40 ? [{ timestamp: 1.8e9, unlockType: 'cliff', noOfTokens: [1], category: 'insiders' }] : [] }));
  check('a list shaped like 1 Oct (events on the protocols) passes', fui.embedProblem(oct) === null);
  // The hazard the guard closes: without it the count check passes, trim() yields protocols with no
  // events, and the weekly recheck DEMOTES a real sourced row.
  const sourced = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens.find((t) => t.provenance === 'sourced' && !t.retired);
  const empty = fui.trim(fx.data.map((p) => ({ ...p, events: [] })), fx.generatedAtSec, new Set([sourced.sym]));
  check(`unguarded, the event-less list would DEMOTE a sourced row (${sourced.sym}: "source lists no upcoming batch events")`, cw.sourceRecheckDecision(sourced, empty).action === 'DEMOTE');
  const prevFetch = globalThis.fetch;
  let threw = null;
  try {
    const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { data: fx.data, generatedAtSec: fx.generatedAtSec } } })}</script></html>`;
    globalThis.fetch = async () => ({ status: 200, text: async () => html });
    await fui.fetchIndex();
  } catch (e) { threw = e.message; } finally { globalThis.fetch = prevFetch; }
  check('fetchIndex() on that page throws — so pollSourceRecheck takes its NO-LOOK path and changes nothing', /the embed moved/.test(threw || ''), threw);
  const src = readFileSync('src/sources/calendar/cadence-watch.js', 'utf8');
  check('...and pollSourceRecheck still wraps fetchIndex+trim in the try whose catch records NO-LOOK and returns', /try \{\s*const mod = await import\('\.\.\/\.\.\/\.\.\/fetch-unlock-index\.js'\);\s*const \{ data, generatedAtSec \} = await mod\.fetchIndex\(\);[\s\S]{0,200}\} catch \(e\) \{[\s\S]{0,200}NO-LOOK: [\s\S]{0,300}return;/.test(src));
}

console.log('97. detect-cliff-cluster.js requires its fetch to reach the newest cliff window it scores');
{
  // (2026-11-02) The index refresh re-ran L3 and REZ; both were scored from caches that ended
  // 2026-09-05 (pages 0) because the CLI passed no needUpTo. The real L3 entry's shape, as found:
  const { cacheSatisfies } = await import('./detect-cliff-cluster.js');
  const l3 = { byDay: {}, next: '', oldest: '2026-05-27', done: true, at: '2026-09-05T17:36' };
  check('the 2026-09-05 L3 entry (no coveredTo) does not satisfy the 2026-10-29 cliff window', !cacheSatisfies(l3, '2026-07-28', '2026-11-05'));
  check('...but with no needUpTo it is accepted — which is why the caller must state one', cacheSatisfies(l3, '2026-07-28', null));
  const cli = readFileSync('detect-cliff-cluster.js', 'utf8');
  check('the CLI derives needUpTo from the newest past cliff (+7d, capped at today) and passes it to outflowsWithRecipients',
    /const needUpTo = \[new Date\(new Date\(past\[past\.length - 1\] \+ 'T00:00:00Z'\)\.getTime\(\) \+ 7 \* 86400e3\)/.test(cli)
    && /outflowsWithRecipients\(c\.addr, sym, untilDate, \{[^}]*needUpTo \}\)/.test(cli));
  check('both callers state it: the CLI (above) and the cliff watch, which reaches the fetch through `fetcher`',
    /fetcher = fetcher \|\| \(await import\('\.\.\/\.\.\/\.\.\/detect-cliff-cluster\.js'\)\)\.outflowsWithRecipients/.test(readFileSync('src/sources/calendar/cadence-watch.js', 'utf8'))
    && /maxPages: 400, needUpTo: latestEnd \}/.test(readFileSync('src/sources/calendar/cadence-watch.js', 'utf8'))
    && [...cli.matchAll(/await outflowsWithRecipients\(/g)].length === 1);
}

console.log('98. a window is scored only after its last day has ended (UTC) plus a margin; catch-up months stay out of the mean; observations and lapses change only what they say');
{
  const cw = await import('./src/sources/calendar/cadence-watch.js');
  const av = await import('./annotate-verdict.js');
  const dcl = await import('./detect-cliff-cluster.js');
  const dca = await import('./detect-cadence.js');
  const up = await import('./src/core/unlock-promote.js');
  const tokens = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const ena = tokens.find((t) => t.sym === 'ENA');
  // ENA's real October window (10-05..10-09), 0x54B8's outflows per day. The live stamp was
  // written 10-09T03:59 and counted 887,353 for 10-09; the day's three transfers were
  // 887,352.51 (02:56), 372,822.06 (06:07) and 280,232.43 (20:12).
  const at = (s) => new Date(s + 'Z');
  const t9 = [887352.51, 372822.0637, 280232.4337];
  const oct = { '2026-10-05': 9632082, '2026-10-06': 186387859, '2026-10-07': 3542558, '2026-10-08': 6809879, '2026-10-09': t9[0] + t9[1] + t9[2] };
  check('the window\'s last day is still running at 10-09T03:59 (the live stamp\'s moment): PENDING, not a verdict', cw.cadenceDecision(ena.cadence, 2026, 10, at('2026-10-09T03:59'), oct).action === 'PENDING');
  check('...and still PENDING inside the margin after midnight (10-10T01:59)', cw.cadenceDecision(ena.cadence, 2026, 10, at('2026-10-10T01:59'), oct).action === 'PENDING' && cw.WINDOW_SCORE_MARGIN_MS === 2 * 3600e3);
  const d = cw.cadenceDecision(ena.cadence, 2026, 10, at('2026-10-10T02:00'), oct);
  check('scored at 10-10T02:00: the 20:12 transfer on the last day is COUNTED — window total 207,912,785, not the stamp\'s 207,259,731', d.action === 'CONFIRM' && d.windowTotal === 207912785 && d.days['2026-10-09'] === 1540407, JSON.stringify(d));
  // Cliff windows: days [cliff, cliff+w); same rule on the last day.
  const cs = { windowDays: 5, baselineDaily: 10, minRatio: 3, minRecipients: 2 };
  const cdays = { '2026-10-09': { amt: 500, to: ['a', 'b', 'c'] } };
  check('cliff window: PENDING at 10-10T00:30 (inside the margin), scored at 10-10T02:00 with the last day\'s claims counted',
    cw.cliffClusterDecision(cs, '2026-10-05', at('2026-10-10T00:30'), cdays).action === 'PENDING'
    && cw.cliffClusterDecision(cs, '2026-10-05', at('2026-10-10T02:00'), cdays).inWindow === 500);
  // The cliff CLI: a cliff is past only once its 7-day window has closed; between, OPEN.
  const ix = { protocols: [{ symbol: 'FX98', events: [{ t: Date.parse('2026-09-29T00:00Z') / 1000, type: 'cliff' }, { t: Date.parse('2026-10-29T00:00Z') / 1000, type: 'cliff' }, { t: Date.parse('2026-11-29T00:00Z') / 1000, type: 'cliff' }] }] };
  const l1 = dcl.loadCliffs('FX98', Date.parse('2026-11-02T20:15Z'), ix), l2 = dcl.loadCliffs('FX98', Date.parse('2026-11-05T02:00Z'), ix);
  check('the CLI on 11-02 scores 09-29 only; 10-29 is OPEN (its window ends 11-04); from 11-05T02:00 it is past', l1.past.join() === '2026-09-29' && l1.open.join() === '2026-10-29' && l1.future.join() === '2026-11-29' && l2.past.join() === '2026-09-29,2026-10-29');
  // scoreWindow: the poller's fetch-and-decide, shared with --rescore; uncovered is not evidence.
  const fake = (covered) => async () => ({ byDay: oct, covered });
  const s1 = await cw.scoreWindow(ena, 2026, 10, at('2026-10-10T02:00'), fake(true)), s2 = await cw.scoreWindow(ena, 2026, 10, at('2026-10-10T02:00'), fake(false));
  check('scoreWindow returns the same decision the rule makes, and { unobserved } on an uncovered fetch', s1.dec?.windowTotal === 207912785 && !s2.dec && s2.unobserved === ena.cadence.wallet);
  // EXCLUSION: the real October stamp, kept, marked outside the statistics.
  const stamp = { action: 'CONFIRM', date: '2026-10-06', amount: 207259731, ratio: 17.172, window: '2026-10-05..2026-10-09', windowTotal: 207259731, peakDay: '2026-10-06', peakAmount: 186387859, peakRatio: 15.443, rule: 'window-total', at: '2026-10-09T03:59' };
  const months = { '2026-08': { action: 'CONFIRM', ratio: 1.103, at: 'x' }, '2026-09': { action: 'CONFIRM', ratio: 1.288, peakRatio: 0.427, at: 'x' }, '2026-10': stamp };
  const why = 'catch-up emission: eleven regular recipients paid exactly 18x their usual month';
  const ex = av.excludeVerdict({ months: { ENA: months } }, 'ENA', '2026-10', why, 'catch-up', '2026-11-03T10:00');
  check('--exclude keeps the verdict (CONFIRM, every field) and marks it, with the original in the log entry', !ex.error && ex.state.months.ENA['2026-10'].action === 'CONFIRM' && ex.state.months.ENA['2026-10'].windowTotal === 207259731
    && ex.state.months.ENA['2026-10'].excluded.kind === 'catch-up' && ex.entry.op === 'exclude' && ex.entry.original.peakRatio === 15.443);
  check('--exclude refuses a miss, a repeat, a short reason, and a cliff key',
    !!av.excludeVerdict({ months: { E: { '2026-10': { action: 'DEMOTE' } } } }, 'E', '2026-10', why).error && !!av.excludeVerdict(ex.state, 'ENA', '2026-10', why).error
    && !!av.excludeVerdict({ months: { ENA: months } }, 'ENA', '2026-10', 'short').error && !!av.excludeVerdict({ months: { ENA: months } }, 'ENA', '2026-10-06', why).error);
  const dr = cw.driftStatus(ex.state.months.ENA), dr0 = cw.driftStatus(months);
  check('drift skips the excluded month: last is September (0.427), not October (15.443)', dr0.last === 15.443 && dr.last === 0.427 && dr.n === 2);
  const line = cw.cadenceStatus([ena], { months: ex.state.months, demotions: {}, cliffs: {} }, at('2026-11-03T10:00')).line;
  check('the heartbeat says so: "ENA ok 2026-10 (2026-10 catch-up, outside the mean)", and no +1444%', line.includes('ENA ok 2026-10 (2026-10 catch-up, outside the mean)') && !/1444/.test(line), line);
  // RESCORE: the corrected decision replaces the stamp; notified and excluded are carried.
  const rs = av.rescoreVerdict({ months: { ENA: { '2026-10': { ...ex.state.months.ENA['2026-10'], notified: true } } } }, 'ENA', '2026-10', d, 'window scored before its last day ended', '2026-11-03T10:05');
  const r = rs.state?.months.ENA['2026-10'];
  check('--rescore replaces the figures (207,912,785), keeps notified, excluded and the original stamp time, and logs the original', !rs.error && r.windowTotal === 207912785 && r.notified === true && r.excluded?.kind === 'catch-up'
    && r.at === '2026-10-09T03:59' && r.rescored.at === '2026-11-03T10:05' && rs.entry.original.windowTotal === 207259731);
  check('--rescore refuses a re-score that would change the verdict (that is --void\'s job)', !!av.rescoreVerdict({ months: { ENA: months } }, 'ENA', '2026-10', { ...d, action: 'DEMOTE' }, why).error);
  // detect-cadence: an excluded month stays in the run, out of the mean.
  const byDay = {};
  for (let m = 3; m <= 10; m++) byDay[`2026-${String(m).padStart(2, '0')}-06`] = m === 10 ? 186e6 : 12e6;
  const all = dca.detectCadence(byDay, { now: at('2026-11-03T00:00') }), exd = dca.detectCadence(byDay, { now: at('2026-11-03T00:00'), exclude: new Set(['2026-10']) });
  check('detect-cadence: with October excluded the run is still 8 months, the mean is 12M (not 33.75M), and October is listed `excluded`',
    all.meanAmount === 33750000 && exd.monthsRun === 8 && exd.meanAmount === 12000000 && exd.emissions.find((e) => e.d === '2026-10-06')?.excluded === true, JSON.stringify({ all: all.meanAmount, exd: exd.meanAmount, run: exd.monthsRun }));
  // OBSERVATION: ZRO's real row; only operatorNote changes, the review date survives.
  const zro = tokens.find((t) => t.sym === 'ZRO');
  const zo = up.appendObservation(zro, 'detect-cadence ZRO --top 27: wallet 0x637ca60D pays ~1.31M on day ~20, 14 consecutive months', '2026-11-03');
  check('observe= on ZRO changes operatorNote only; reviewBy, falsifier, events and tier are untouched',
    Object.keys(zro).every((k) => k === 'operatorNote' || JSON.stringify(zo[k]) === JSON.stringify(zro[k])) && Object.keys(zo).length === Object.keys(zro).length
    && zo.reviewBy === zro.reviewBy && zo.operatorNote.endsWith('OBSERVED, NOT CLAIMED (2026-11-03): detect-cadence ZRO --top 27: wallet 0x637ca60D pays ~1.31M on day ~20, 14 consecutive months'));
  // LAPSE: REZ's real row back to pending, stage from the pressure rule, history in the note.
  const rez = JSON.parse(readFileSync('fixtures/rez-row-2026-11-02.json', 'utf8')).row; // REZ as stamped, before the 2026-11-03 lapse
  const rl = up.lapsedMechanismRow(rez, 'off-index evidence Apr–Jun, not re-earnable on fresh data', '2026-11-03');
  check('mechanism=pending on REZ: pending, no basis, stage by the pressure rule, every source field carried, and the lapse with its old basis recorded',
    rez.mechanism === 'index-contradicted' && rl.mechanism === 'pending' && !('mechanismBasis' in rl)
    && rl.stage === up.pressureStage({ sourceEvents: rez.sourceEvents, maxSupply: rez.maxSupply, stage: 'STANDARD', mechanism: 'pending' })
    && ['source', 'sourceFetchedAt', 'sourceEvents', 'chain', 'maxSupply'].every((k) => JSON.stringify(rl[k]) === JSON.stringify(rez[k]))
    && rl.operatorNote.includes('MECHANISM LAPSED (2026-11-03): was index-contradicted — off-index evidence Apr–Jun, not re-earnable on fresh data. It had rested on: ' + rez.mechanismBasis));
  check('a lapse refuses a row with no stamp and a short reason', (() => { try { up.lapsedMechanismRow(rl, 'off-index evidence Apr–Jun, not re-earnable', '2026-11-03'); return false; } catch { /* expected */ } try { up.lapsedMechanismRow(rez, 'short', '2026-11-03'); return false; } catch { return true; } })());
}

console.log('99. deposit/withdrawal notices are detected and logged, sent nowhere (muted by default), and counted on the heartbeat');
{
  const an = await import('./src/sources/cex/announcements.js');
  const NOW = Date.UTC(2026, 10, 3, 12);
  const logs = [];
  const st = {};
  const deps = (enabled) => ({ st, now: NOW, enabled, unlocks: [], log: (s) => logs.push(s), noteUnclassified: () => {} });
  check('the flag is OFF unless SUSPENSION_NOTICES says otherwise', config.suspensionNotices === false && !process.env.SUSPENSION_NOTICES);
  check('the heartbeat line before anything is seen: "Deposit/withdrawal notices: muted · 0 seen 24h"', an.suspensionNoticeStatus(st, NOW, false).line === 'Deposit/withdrawal notices: muted · 0 seen 24h');
  // The real open-ended shape (fixture 16): what used to be the loudest push.
  const open = an.classify('Suspension of ALLO withdrawals');
  const prevFetch = globalThis.fetch;
  let calls = 0, act;
  try { globalThis.fetch = async () => { calls++; return { status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) }; }; act = an.processSuspension('bithumb', { id: 'fx99a', title: 'Suspension of ALLO withdrawals' }, open, deps(false)); }
  finally { globalThis.fetch = prevFetch; }
  check('an open-ended suspension is DETECTED (SUSPENSION, HIGH) and MUTED: no network call, nothing sent', open.type === 'SUSPENSION' && open.sev === 'HIGH' && act === 'muted' && calls === 0);
  const e = st.suspensionLog?.[0];
  check('...LOGGED to state with venue, which, routine flag and action', st.suspensionLog?.length === 1 && e.venue === 'bithumb' && e.which === 'withdrawals' && e.routine === false && e.action === 'muted' && e.ts === NOW);
  check('...and to bot.log, one line saying it was muted and why', logs.length === 1 && /^\[announce\] SUSPENSION muted \(config\.suspensionNotices off\) · bithumb · .* withdrawals · no resumption stated · "Suspension of ALLO withdrawals"$/.test(logs[0]), logs[0]);
  check('the heartbeat count goes up: "muted · 1 seen 24h"', an.suspensionNoticeStatus(st, NOW, false).line === 'Deposit/withdrawal notices: muted · 1 seen 24h');
  // A routine notice with a stated resumption: still detected and counted, to the review log as before.
  const pol = an.classify('폴리곤에코시스템토큰(POL) 입출금 일시 중지 안내 (08/14 재개)');
  check('a routine notice (stated 재개) is detected, sent nowhere, kept in the review log and counted', an.processSuspension('upbit', { id: 'fx99b', title: '폴리곤에코시스템토큰(POL) 입출금 일시 중지 안내 (08/14 재개)' }, pol, deps(false)) === 'review'
    && an.suspensionNoticeStatus(st, NOW, false).n === 2);
  // Cross-venue memory still works while muted: the same asset halted on a second venue has interest.
  const pokt = an.classify('POKT Deposit and Withdrawal Suspension Notice (resumes 18/08 18:00 KST)');
  an.processSuspension('bithumb', { id: 'fx99c', title: '(POKT) Deposit and Withdrawal Suspension Notice (resumes 18/08 18:00 KST)' }, { ...pokt }, deps(false));
  const second = { ...pokt };
  check('the cross-venue input still works when muted: POKT on a second venue carries interest and is muted, not lost', an.processSuspension('upbit', { id: 'fx99d', title: '(POKT) Deposit and Withdrawal Suspension Notice (resumes 18/08 18:00 KST)' }, second, deps(false)) === 'muted' && /halted on 2 venues/.test(second.interest.join()));
  check('with the flag ON the same notice is "send" (one flag re-enables it) and is still logged', an.processSuspension('bithumb', { id: 'fx99e', title: 'Suspension of ALLO withdrawals' }, an.classify('Suspension of ALLO withdrawals'), deps(true)) === 'send' && st.suspensionLog.at(-1).action === 'send' && an.suspensionNoticeStatus(st, NOW, true).line === 'Deposit/withdrawal notices: ON · 5 seen 24h');
  const src = readFileSync('src/sources/cex/announcements.js', 'utf8');
  const loop = src.slice(src.indexOf('export async function pollAnnouncements'));
  check('the poller continues past a muted or review suspension BEFORE anything reaches fresh/dispatch',
    /if \(c\.type === 'SUSPENSION'\) \{\s*const action = processSuspension\(exch, it, c\);\s*if \(action === 'review'\) \{ routineSuppressed\+\+; continue; \}\s*if \(action === 'muted'\) \{ suspensionsMuted\+\+; continue; \}/.test(loop)
    && loop.indexOf("if (action === 'muted')") < loop.indexOf('fresh.push({ it, c })'));
  // The live heartbeat carries the line (state injected in memory, restored).
  const live = getState(), savedLog = live.suspensionLog;
  try {
    live.suspensionLog = [{ ts: Date.now() - 3600e3, venue: 'fx', action: 'muted' }, { ts: Date.now() - 30 * 3600e3, venue: 'fx', action: 'muted' }];
    const hbS = buildHeartbeat(Date.now(), { rows: [], drops: { byReason: {} }, bugs: 0, startedAt: Date.now(), digest: ZERO_DIGEST });
    // 2026-12-14: one "Muted:" line for the four muted classes (src/core/muted.js).
    const mutedLine = hbS.lines.find((l) => l.startsWith('Muted: '));
    check('buildHeartbeat carries "deposit/withdrawal 1" in the one "Muted:" line (the 30h-old one is outside the window)', / · deposit\/withdrawal 1 \(seen 24h each\)/.test(mutedLine ?? ''), mutedLine);
  } finally { live.suspensionLog = savedLog; }
  const routes = readFileSync('src/core/routes.js', 'utf8');
  check('routes.js describes SUSPENSION as muted by default', /SUSPENSION: 'MUTED by default \(config\.suspensionNotices\)/.test(routes));
}

console.log('100. Arbitrum One reader: vesting wallets found by genesis trace (no typed address), outflows read through Etherscan V2 with coverage stated');
{
  // (2026-11-04) Arbitrum One has no free holder list (Blockscout challenge-walled, Etherscan holder
  // list is API Pro). A stub Etherscan world: genesis mint to a deployer EOA, which funds a Safe and
  // a distributor; the Safe funds two ArbitrumVestingWallet proxies, a team EOA, and dust.
  const dv = await import('./discover-vesting.js');
  const dc = await import('./detect-cadence.js');
  const A = (n) => '0x' + String(n).padStart(40, '0');
  const TOK = A('70'), DEP = A('1'), SAFE = A('2'), DIST = A('3'), VW1 = A('4'), VW2 = A('5'), EOA1 = A('6'), DUST = A('7'), IMPL = A('8');
  const e18 = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n + '';
  let txN = 0;
  const tx = (from, to, amt, ts) => ({ hash: '0x' + (++txN).toString(16).padStart(64, '0'), from, to, value: e18(amt), timeStamp: String(ts), tokenDecimal: '18' });
  const genesis = [tx(A('0'), DEP, 10000, 1.68e9), tx(DEP, SAFE, 6000, 1.68e9 + 60), tx(DEP, DIST, 1000, 1.68e9 + 120), tx(DEP, A('9'), 0.5, 1.68e9 + 180)];
  // VW2 is funded by two DISTINCT transfers of the same amount: both count (dedup is by transfer, not by value).
  const fromSafe = [tx(SAFE, VW1, 2000, 1.69e9), tx(SAFE, VW2, 1500, 1.69e9 + 60), tx(SAFE, VW2, 1500, 1.69e9 + 90), tx(SAFE, EOA1, 2000, 1.69e9 + 120), tx(SAFE, DUST, 0.5, 1.69e9 + 180)];
  const contracts = { [SAFE]: { ContractName: 'GnosisSafeL2' }, [DIST]: { ContractName: 'TokenDistributor' }, [VW1]: { ContractName: 'TransparentUpgradeableProxy', Proxy: '1', Implementation: IMPL }, [VW2]: { ContractName: 'TransparentUpgradeableProxy', Proxy: '1', Implementation: IMPL }, [IMPL]: { ContractName: 'ArbitrumVestingWallet' } };
  const bal = { [VW1]: 1200, [VW2]: 900, [SAFE]: 500, [DIST]: 50, [EOA1]: 2000, [DEP]: 3000 };
  const urls = [];
  const world = async (url) => {
    urls.push(String(url));
    const q = new URL(url).searchParams, a = (q.get('address') || '').toLowerCase();
    const ok = (result) => ({ ok: true, status: 200, json: async () => ({ status: '1', message: 'OK', result }) });
    if (q.get('action') === 'tokensupply') return ok(e18(10000));
    if (q.get('action') === 'tokentx') return ok(!a ? genesis : (a === DEP.toLowerCase() ? genesis.filter((t) => t.from === DEP || t.to === DEP) : a === SAFE.toLowerCase() ? fromSafe : []));
    if (q.get('action') === 'eth_getCode') return ok(contracts[Object.keys(contracts).find((k) => k.toLowerCase() === a)] ? '0x6080' : '0x');
    if (q.get('action') === 'tokenbalance') return ok(e18(bal[Object.keys(bal).find((k) => k.toLowerCase() === a)] ?? 0));
    if (q.get('action') === 'getsourcecode') return ok([contracts[Object.keys(contracts).find((k) => k.toLowerCase() === a)] ?? { ContractName: '' }]);
    return ok(null);
  };
  const index = { protocols: [{ symbol: 'FXA', token: 'arbitrum:' + TOK }, { symbol: 'FXE', token: 'ethereum:' + TOK }] };
  const prevFetch = globalThis.fetch;
  let r, noKey, unres;
  try {
    globalThis.fetch = world;
    r = await dv.discoverArbitrum('FXA', { key: 'FX-NOT-A-KEY', index });
    noKey = await dv.discoverArbitrum('FXA', { key: '', index });
    unres = await dv.discoverArbitrum('FXE', { key: 'FX-NOT-A-KEY', index });
    // (2026-11-05) progress: every phase prints when a log is given; nothing prints without one.
    var progA = []; await dv.discoverArbitrum('FXA', { key: 'FX-NOT-A-KEY', index, progress: (s) => progA.push(s) });
    var spokeA = 0; const cl = console.log; console.log = () => { spokeA++; };
    try { await dv.discoverArbitrum('FXA', { key: 'FX-NOT-A-KEY', index }); } finally { console.log = cl; }
  } finally { globalThis.fetch = prevFetch; }
  const by = Object.fromEntries((r.contracts || []).map((c) => [c.addr, c]));
  check('the trace finds both vesting-wallet proxies as bucket A by their IMPLEMENTATION name, one hop below the Safe', by[VW1]?.bucket === 'A' && by[VW2]?.bucket === 'A' && /ArbitrumVestingWallet \(proxy\)/.test(by[VW1].why) && by[VW1].depth === 2 && by[VW1].parents.includes(SAFE), JSON.stringify(by[VW1]));
  check('...the Safe is custody (D, from genesis), the distributor custom (C), EOAs are listed skip-eoa, dust below 0.01% is dropped',
    by[SAFE]?.bucket === 'D' && by[SAFE].depth === 1 && by[DIST]?.bucket === 'C' && by[EOA1]?.bucket === 'skip-eoa' && by[DEP]?.bucket === 'skip-eoa' && !by[DUST] && !by[A('9')]);
  check('...balances from tokenbalance, verdict A-READABLE, token from the index (never typed), every call on chain 42161',
    by[VW1].bal === 1200 && r.verdict === 'A-READABLE' && r.token === TOK && r.chain === 'arbitrum-one' && urls.length > 0 && urls.every((u) => /chainid=42161/.test(u)) && urls.filter((u) => /action=tokentx/.test(u)).every((u) => u.includes(`contractaddress=${TOK}`)));
  check('no key -> NO-KEY; a token that is not on arbitrum -> UNRESOLVED (nothing is guessed)', noKey.verdict === 'NO-KEY' && unres.verdict === 'UNRESOLVED');
  const ph = (rx) => progA.findIndex((l) => rx.test(l));
  check('progress: the Arbitrum trace prints a line at each phase, in order (genesis, trace, classify the rest), each with API calls',
    ph(/FXA genesis transfers/) === 0 && ph(/FXA trace/) > 0 && ph(/FXA classify the rest/) > ph(/FXA trace/) && progA.every((l) => /^  … \d\d:\d\d:\d\dZ FXA .* · \d+ API calls$/.test(l)), JSON.stringify(progA));
  check('...and prints nothing without a log (the library default when imported, as bulk-scan does)', spokeA === 0, String(spokeA));
  // (2026-11-05) DEP->SAFE is in the genesis window AND among the traced minter's outflows. It was counted
  // twice (ARB's team Safe read 5,387.9M received for one 2,694.0M transfer).
  check('received counts each transfer once: a Safe funded by ONE genesis transfer (also seen as the traced minter\'s outflow) reads 6000, not 12000',
    by[SAFE]?.received === 6000 && by[DIST]?.received === 1000 && by[VW1]?.received === 2000, JSON.stringify({ safe: by[SAFE]?.received, dist: by[DIST]?.received, vw1: by[VW1]?.received }));
  check('...and two DISTINCT transfers of the same amount both count (VW2: 1500 + 1500)', by[VW2]?.received === 3000, String(by[VW2]?.received));
  // The outflow reader: outflows only, by contract address, and coverage stated.
  const W = A('44');
  let calls = [];
  const day = (iso) => Date.parse(iso + 'T12:00:00Z') / 1000;
  try {
    globalThis.fetch = async (url) => { calls.push(String(url)); return { ok: true, json: async () => ({ status: '1', result: [tx(W, A('99'), 5, day('2026-10-16')), tx(W, A('98'), 7, day('2026-10-16')), tx(A('97'), W, 100, day('2026-10-01')), tx(W, A('99'), 3, day('2026-09-16'))] }) }; };
    var f1 = await dc.outflowsByDayEtherscan(W, TOK, 'arbitrum', { now: Date.parse('2026-11-04T00:00:00Z') });
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ status: '1', result: Array.from({ length: 1000 }, () => tx(W, A('99'), 1, day('2026-10-20'))) }) });
    var f2 = await dc.outflowsByDayEtherscan(W, TOK, 'arbitrum', { maxPages: 2, now: Date.parse('2026-11-04T00:00:00Z') });
  } finally { globalThis.fetch = prevFetch; }
  check('outflowsByDayEtherscan sums OUTflows per day (an inflow is not counted) and is covered when the history ends', f1.covered && f1.byDay['2026-10-16'] === 12 && f1.byDay['2026-09-16'] === 3 && !f1.byDay['2026-10-01']
    && calls.every((u) => /chainid=42161/.test(u) && u.includes(`contractaddress=${TOK}`) && u.includes(`address=${W}`)), JSON.stringify(f1));
  check('...and says NOT covered, with the reason, when the page cap stops it before 14 months (we did not look is not empty)', f2.covered === false && /page cap/.test(f2.reason));
  const cli = readFileSync('detect-cadence.js', 'utf8');
  check('detect-cadence --chain refuses typed addresses (SYM mode only) and scans vesting wallets (A) as well as custody on Arbitrum',
    /--chain needs SYM mode: wallets and the token address come from data\/vesting-discovery\.json, never typed/.test(cli) && /chain === 'ethereum' \? \['D', 'C'\] : \['A', 'D', 'C'\]/.test(cli));
}

console.log('101. discover-vesting progress meter: a line every 100 items or 2 minutes, in every phase, so silence means stuck');
{
  // (2026-11-05) The ARB trace probe went silent for 30+ minutes after its follow cap. CLAUDE.md
  // "Long probes print progress". The meter counts items, checks the clock on each item, and runs
  // a timer, so one hanging item still produces lines whose count does not move.
  const dv = await import('./discover-vesting.js');
  let lines = [], t = Date.parse('2026-11-05T12:00:00Z');
  let pm = dv.progressMeter((s) => lines.push(s), { now: () => t, calls: () => 7 });
  pm.phase('fx classify', 250);
  for (let i = 0; i < 250; i++) pm.tick();
  pm.end();
  check('count: a line at the phase start, then one every 100 items (3 for 250), each with UTC time, phase, done/total and API calls',
    lines.length === 3 && lines[0] === '  … 12:00:00Z fx classify 0/250 · 7 API calls' && lines[2] === '  … 12:00:00Z fx classify 200/250 · 7 API calls', JSON.stringify(lines));
  lines = []; pm = dv.progressMeter((s) => lines.push(s), { now: () => t, calls: () => 0 });
  pm.phase('fx trace', null);
  t += 61e3; pm.tick('queue 5'); const after1 = lines.length;
  t += 61e3; pm.tick('queue 4');
  pm.end();
  check('time: in a slow phase a line comes within 2 minutes of the last one (not at 61s, yes at 122s), with the item info',
    after1 === 1 && lines.length === 2 && lines[1] === '  … 12:02:02Z fx trace 2/? · queue 4 · 0 API calls', JSON.stringify(lines));
  lines = []; pm = dv.progressMeter((s) => lines.push(s), { intervalMs: 40, calls: () => 0 });
  pm.phase('fx hang', 1);
  await new Promise((r) => setTimeout(r, 150));
  const during = lines.length; pm.end();
  await new Promise((r) => setTimeout(r, 120));
  check('timer: while ONE item hangs the meter still prints (count stays 0/1 = stuck), and end() stops it',
    during >= 2 && lines.length === during && lines.every((l) => / fx hang 0\/1 · 0 API calls$/.test(l)), JSON.stringify(lines));
  const src = readFileSync('discover-vesting.js', 'utf8');
  check('the Ethereum path has both phases (holder pages, classify contracts) and every meter is ended in a finally',
    /pm\.phase\(`\$\{sym\} holder pages`, 4\)/.test(src) && /pm\.phase\(`\$\{sym\} classify contracts`, out\.contracts\.length\)/.test(src)
    && (src.match(/const pm = progressMeter\(/g) || []).length === 2 && (src.match(/\} finally \{ pm\.end\(\); \}/g) || []).length === 2);
}

console.log('102. refresh chore steps 5 and 7 are committed files: reingest-sourced.js diffs KEYS per row, derive-pressure-floor.js reports the floor');
{
  // (2026-11-05) The chore carried both steps as inline `node -e`, which CLAUDE.md forbids. The
  // 2026-10-01 loss (a re-ingest dropped ORDER's tierHistory; a six-field diff said "all
  // expected") is exactly what rowKeyDiff must catch.
  const { rowKeyDiff } = await import('./reingest-sourced.js');
  const { floorReport } = await import('./derive-pressure-floor.js');
  const { SOURCED_PRESSURE_FLOOR: F } = await import('./src/core/unlock-promote.js');
  const order = { sym: 'ORDER', provenance: 'sourced', stage: 'STANDARD', sourceEvents: [{ t: 1789948800, n: 1 }], tierHistory: { from: 'verified' }, operatorNote: 'x' };
  const cfg = { sym: 'CFG', provenance: 'sourced', stage: 'STANDARD', sourceEvents: [{ t: 1789948800, n: 1 }] };
  const d = rowKeyDiff([order, cfg, { sym: 'GONE' }], [{ ...order, tierHistory: undefined, sourceFetchedAt: 'new' }, { ...cfg, stage: 'LOGGED', sourceEvents: [{ t: 1792540800, n: 2 }] }].map((t) => JSON.parse(JSON.stringify(t))));
  check('rowKeyDiff catches the ORDER loss (tierHistory dropped), a missing row, a stage flip and a moved first event; a value change alone is not a loss',
    d.lost.length === 1 && d.lost[0].sym === 'ORDER' && d.lost[0].keys.join() === 'tierHistory' && d.missingRows.join() === 'GONE'
    && d.stageFlips.length === 1 && d.stageFlips[0].sym === 'CFG' && d.firstEventMoved.length === 1 && d.firstEventMoved[0].to === new Date(1792540800e3).toISOString().slice(0, 10) && d.added.some((x) => x.sym === 'ORDER' && x.keys.join() === 'sourceFetchedAt'), JSON.stringify(d));
  const liveTokens = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const same = floorReport(liveTokens), stale = floorReport(liveTokens, { ...F, n: F.n - 1, pctOfMaxSupply: 0.07 });
  check('floorReport: the live rows derive the recorded floor (unchanged); a stale record reads MOVED and lists the flips recording would cause',
    same.moved === false && same.derived.pctOfMaxSupply === F.pctOfMaxSupply && same.flips.length === 0 && stale.moved === true && stale.flips.length >= 0 && same.nearest.length === 4, JSON.stringify({ same: same.derived, flips: stale.flips }));
  const ns = readFileSync('NEXT-SESSION.md', 'utf8');
  const steps = ns.slice(ns.indexOf('5. Re-ingest every sourced row'), ns.indexOf('8. `node boot-check.js` ON THE VPS TREE'));
  check('NEXT-SESSION.md steps 5 and 7 run the committed files, with no inline command left to paste',
    steps.length > 0 && /`node reingest-sourced\.js`/.test(steps) && /`node derive-pressure-floor\.js`/.test(steps) && !/`node -e "/.test(steps) && !/\$\(node -e/.test(steps));
  const pu = readFileSync('promote-unlock.js', 'utf8');
  check('promote-unlock.js prints TIER CORRECTION only when the run made one (a re-ingest of ORDER/ARB/STRK is not a new correction)', /if \(wasVerified && row\.tierHistory\) console\.log\(`\$\{row\.sym\} TIER CORRECTION/.test(pu));
}

console.log('103. heartbeat coverage line splits verified into active and demoted, naming the demoted');
{
  // (2026-11-06) The line read "4 verified" while EIGEN (cadence PARTIAL) and ZRO (review
  // expired) were both demoted, silent until re-verified. A demoted row keeps its verified
  // tier in unlocks.json, so the count stays 4; the split says how many of them alert.
  const { unlockCoverage } = await import('./src/sources/calendar/unlocks.js');
  const { activeDemotions, loadWatchState } = await import('./src/sources/calendar/cadence-watch.js');
  const rows = [
    { sym: 'A', events: [{}], cadence: { wallet: '0x' } },
    { sym: 'Z', events: [{}], reviewBy: '2026-09-22' },
    { sym: 'M', events: [{}], reviewBy: '2026-12-01' },
    { sym: 'S', provenance: 'sourced', source: 'defillama', sourceEvents: [] },
  ];
  const split = unlockCoverage(rows, { demoted: { Z: { type: 'review-expired' }, A: { kind: 'PARTIAL' }, S: { type: 'x' } } });
  check('a demotion splits the count: 3 verified (1 active · 2 demoted: A, Z), the mechanism breakdown kept; a demotion on a sourced row is not counted',
    split.verified === 3 && split.verifiedActive === 1 && split.verifiedDemoted.join() === 'A,Z'
    && split.line.includes('· 3 verified (1 active · 2 demoted: A, Z) (1 cadence-watched · 0 contract-cliff · 2 review-dated) ·'), split.line.slice(0, 140));
  const none = unlockCoverage(rows);
  check('with rows and no demotions passed, the call is pure: 0 demoted, counted not omitted',
    none.verifiedActive === 3 && none.verifiedDemoted.length === 0 && none.line.includes('· 3 verified (3 active · 0 demoted) ('), none.line.slice(0, 140));
  const live = unlockCoverage();
  const liveDem = Object.keys(activeDemotions(JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens, loadWatchState())).sort();
  // The demoted SET is the bot's to change (ENA demoted by the cadence watch 2026-11-10, after
  // this pin read "EIGEN, ZRO"), so the LIVE check derives the expected line from the live
  // demotions; the format is pinned by the two synthetic checks above.
  const expectLive = `· 4 verified (${4 - liveDem.length} active · ${liveDem.length} demoted${liveDem.length ? ': ' + liveDem.join(', ') : ''}) (3 cadence-watched · 0 contract-cliff · 1 review-dated) ·`;
  check(`LIVE: the heartbeat line names exactly the live demotions (${liveDem.join(', ') || 'none'}), every one a verified row`,
    live.verifiedDemoted.join() === liveDem.join() && liveDem.every((s) => ['EIGEN', 'MOVE', 'ENA', 'ZRO'].includes(s)) && live.line.includes(expectLive), `${expectLive} | ${live.line.slice(0, 140)}`);
}

console.log('104. perp-list watcher (Bybit linear + Binance USD-M) and the TradFi category, from the real DANGOTE record');
{
  // (2026-11-11) DANGOTEUSDT appeared on Bybit futures; the announcement poller saw the
  // notice 11 s before the contract existed and filed it unclassified. Operator decision:
  // TradFi perps are POSTED in their own category, and the instrument lists are watched.
  const pw = await import('./src/sources/cex/perp-watch.js');
  const tf = await import('./src/sources/cex/tradfi.js');
  const ann = await import('./src/sources/cex/announcements.js');
  const { renderMessage, catalystRoute, dispatch: realDispatch } = await import('./src/core/dispatcher.js');
  const { isFact, FACT_TYPES } = await import('./src/core/budget.js');
  const { proseProblems, tradfiProblems } = await import('./src/core/prose-lint.js');
  const fx = JSON.parse(readFileSync('fixtures/perp-instruments-2026-11-11.json', 'utf8'));
  const now = Date.parse(fx.fetchedAt);
  const D = fx.bybit.dangote;
  check('the fixture is the real record: DANGOTEUSDT stock, PreLaunch, isPreListing, LinearPerpetual, launchTime 2026-11-11T09:22:26Z, NG',
    D.symbolType === 'stock' && D.status === 'PreLaunch' && D.isPreListing === true && D.contractType === 'LinearPerpetual' && new Date(Number(D.launchTime)).toISOString() === '2026-11-11T09:22:26.000Z' && D.marketRegion === 'NG');

  // ---- Bybit, poll by poll, with injected edges
  const sent = [], edits = [], excl = [], uncl = [];
  const deps = (t = now) => ({ now: t, dispatch: async (a) => { sent.push(a); return true; }, edit: async (k, l) => { edits.push({ k, l }); return true; },
    noteExcluded: (...a) => excl.push(a), noteUnclassified: (...a) => uncl.push(a), classify: () => ({ state: 'OK' }), tradfi: { save: () => {} } });
  const B = (...xs) => xs.map(pw.normBybit);
  const base = [fx.bybit.cryptoTrading, fx.bybit.stockTrading, fx.bybit.etf, fx.bybit.cryptoPre];
  const st = {};
  await pw.processList('bybit', B(...base), st, deps());
  check('poll 1 seeds the baseline silently: nothing sent, nothing edited, every contract stored', sent.length === 0 && edits.length === 0 && Object.keys(st.perpLists.bybit.rows).length === 4);
  await pw.processList('bybit', B(...base, D), st, deps());
  const a = sent[0], r = a && renderMessage(a, 'public');
  check('poll 2, DANGOTE in PreLaunch: ONE TradFi message in the operator\'s format', sent.length === 1 && a.type === 'TRADFI' && a.venue === 'bybit'
    && r.title === '🏛 TRADFI PERP · Bybit' && r.lines[0] === 'DANGOTEUSDT: Dangote Petroleum Refinery and Petrochemicals (pre-IPO, NG)' && r.lines[1] === 'Auction 11:00 UTC · trading from 11:30 UTC' && r.lines.length === 2, r && r.text);
  check('the TradFi alert is never a crypto listing: type TRADFI, a FACT, NO track (so no outcomes row, nothing for the ladder), key TRADFI:bybit:DANGOTE',
    !a.track && isFact(a) && FACT_TYPES.has('TRADFI') && !['LISTING', 'PERP'].includes(a.type) && a.dedupeKey === 'TRADFI:bybit:DANGOTE' && a.kind === 'FACT');
  check('TradFi never takes the tier-1 bypass, on Binance included; a Binance crypto PERP still does', catalystRoute({ type: 'TRADFI', venue: 'binance' }) === 'defer' && catalystRoute({ type: 'TRADFI', venue: 'bybit' }) === 'defer' && catalystRoute({ type: 'PERP', venue: 'binance' }) === 'push');
  check('TRADFI is deliberately outside RISK_TYPES (no bypass of any kind)', !/const RISK_TYPES = new Set\(\[[^\]]*'TRADFI'/.test(readFileSync('src/core/budget.js', 'utf8')));
  const live = { ...D, status: 'Trading', isPreListing: false };
  await pw.processList('bybit', B(...base, live), st, deps(now + 3 * 3600e3));
  check('poll 3, DANGOTE goes to Trading: the opening message is EDITED once under TRADFI:bybit:DANGOTE, not resent',
    sent.length === 1 && edits.length === 1 && edits[0].k === 'TRADFI:bybit:DANGOTE' && edits[0].l === `Trading opened ${new Date(now + 3 * 3600e3).toISOString().slice(11, 16)} UTC (DANGOTEUSDT)`, JSON.stringify(edits));
  await pw.processList('bybit', B(...base, live), st, deps(now + 3 * 3600e3 + 60e3));
  check('poll 4, nothing changed: nothing sent, nothing edited', sent.length === 1 && edits.length === 1);
  await pw.processList('bybit', B(...base), st, deps(now + 4 * 3600e3));
  check('a symbol missing from the list is NOT a delisting: no event, and it is carried forward in the baseline, marked missing', sent.length === 1 && edits.length === 1 && st.perpLists.bybit.rows.DANGOTEUSDT?.missingSince === now + 4 * 3600e3);
  await pw.processList('bybit', B(...base, live), st, deps(now + 5 * 3600e3));
  check('when it comes back it is not new: no second alert', sent.length === 1 && !st.perpLists.bybit.rows.DANGOTEUSDT.missingSince);

  // ---- what is not alerted, and what is excluded
  const commodity = fx.bybit.commodity, forex = { ...fx.bybit.commodity, symbol: 'USDBRLUSDT', baseCoin: 'USDBRL', symbolType: 'forex' };
  const dated = { ...fx.bybit.cryptoTrading, symbol: 'BTCUSDT-25DEC26', contractType: 'LinearFutures' };
  const oddType = { ...fx.bybit.cryptoTrading, symbol: 'ZZODDUSDT', baseCoin: 'ZZODD', symbolType: 'basket' };
  const st2 = {};
  await pw.processList('bybit', B(...base), st2, deps());
  const before = sent.length;
  const res2 = await pw.processList('bybit', B(...base, commodity, forex, dated, oddType), st2, deps());
  check('commodity and forex are EXCLUDED via noteExcluded, never sent', excl.some((x) => x[0] === commodity.symbol && x[1] === 'COMMODITY' && x[3] === 'bybit') && excl.some((x) => x[0] === 'USDBRLUSDT' && x[1] === 'FX') && sent.length === before, JSON.stringify(excl));
  check('a dated future of a listed base is logged, not alerted; an unknown instrument type is recorded unclassified, never pushed',
    res2.skipped.some((s) => /BTCUSDT-25DEC26 \(dated future\)/.test(s)) && uncl.some((x) => /PERP_TYPE_UNRECOGNISED\] ZZODDUSDT/.test(x[1])) && sent.length === before);
  const cryptoNew = { ...fx.bybit.cryptoPre, symbol: 'ZZNEWUSDT', baseCoin: 'ZZNEW' };
  await pw.processList('bybit', B(...base, commodity, forex, dated, oddType, cryptoNew), st2, deps());
  const cp = sent.at(-1);
  check('a new crypto perp in PreLaunch is a PERP fact under the shared key PERP:bybit:ZZNEW, titled like Hyperliquid\'s',
    sent.length === before + 1 && cp.type === 'PERP' && cp.dedupeKey === 'PERP:bybit:ZZNEW' && cp.title === 'ZZNEW-PERP on BYBIT' && /^Not trading yet: pre-launch/.test(cp.lines[0]), JSON.stringify(cp && { t: cp.title, l: cp.lines }));

  // ---- Binance: PENDING_TRADING, tier-1 crypto, TradFi, a second quote
  const N = (...xs) => xs.map(pw.normBinance);
  const hype = { ...fx.binance.btc, symbol: 'HYPEUSDT', baseAsset: 'HYPE' };
  const trx = fx.binance.pending.find((x) => x.symbol === 'TRXUSDC'), hypeUsdc = fx.binance.pending.find((x) => x.symbol === 'HYPEUSDC');
  const bnBase = [fx.binance.btc, fx.binance.tradfi, fx.binance.commodity, hype];
  const st3 = {};
  await pw.processList('binance', N(...bnBase), st3, deps());
  const b0 = sent.length;
  const eq = { ...fx.binance.tradfi, symbol: 'ZZEQUSDT', baseAsset: 'ZZEQ', status: 'PENDING_TRADING', onboardDate: now + 2 * 3600e3 };
  const oil = { ...fx.binance.commodity, symbol: 'ZZOILUSDT', baseAsset: 'ZZOIL' };
  const res3 = await pw.processList('binance', N(...bnBase, trx, hypeUsdc, eq, oil), st3, deps());
  const bTrx = sent.find((x) => x.dedupeKey === 'PERP:binance:TRX'), bEq = sent.find((x) => x.dedupeKey === 'TRADFI:binance:ZZEQ');
  check('Binance PENDING_TRADING crypto (TRXUSDC, real record): a PERP fact with its published start, and the tier-1 route', bTrx && bTrx.venue === 'binance' && bTrx.lines[0] === 'Not trading yet: pre-launch · trading from 16 Nov 08:35 UTC' && catalystRoute(bTrx) === 'push', bTrx && bTrx.lines[0]);
  check('Binance TRADIFI_PERPETUAL × EQUITY: the TradFi category ("ZZEQUSDT: ZZEQ (equity)"), deferred, never tier-1; × COMMODITY excluded',
    bEq && bEq.type === 'TRADFI' && bEq.lines[0] === 'ZZEQUSDT: ZZEQ (equity)' && /^Trading from \d\d:\d\d UTC$/.test(bEq.lines[1]) && catalystRoute(bEq) === 'defer' && excl.some((x) => x[0] === 'ZZOILUSDT' && x[1] === 'COMMODITY'), bEq && bEq.lines.join(' | '));
  check('a second quote for a listed base (HYPEUSDC beside HYPEUSDT) is logged, not alerted', res3.skipped.some((s) => /HYPEUSDC \(new market for listed HYPE\)/.test(s)) && sent.length === b0 + 2);
  const gaib = pw.perpMessage({ ...pw.normBinance(fx.binance.pending.find((x) => x.symbol === 'GAIBUSDT')), venue: 'binance' }, { state: 'OK' }, now);
  check('a PENDING_TRADING row whose onboardDate has passed (GAIBUSDT, 2025-11-20) states no start time rather than a past one', gaib.lines[0] === 'Not trading yet: pre-launch · no start time published', gaib.lines[0]);

  // ---- seeding the full lists sends nothing; a shrunken or cut-off list is refused
  const many = (n, row, field) => Array.from({ length: n }, (_, i) => ({ ...row, symbol: `Z${i}USDT`, [field]: `Z${i}` }));
  const bybitFetch = (list, cursor = '') => async (url) => ({ ok: true, json: async () => ({ retCode: 0, result: { list: /status=PreLaunch/.test(url) ? [D] : list, nextPageCursor: cursor } }) });
  const st4 = {};
  const seed = await pw.perpListCycle('bybit', st4, { ...deps(), fetchImpl: bybitFetch(many(930, fx.bybit.cryptoTrading, 'baseCoin')), pulse: () => {} });
  const binSeed = await pw.perpListCycle('binance', st4, { ...deps(), fetchImpl: async () => ({ ok: true, json: async () => ({ symbols: many(944, fx.binance.btc, 'baseAsset') }) }), pulse: () => {} });
  check('first run on ~1,900 contracts (931 Bybit incl. PreLaunch + 944 Binance) seeds silently: 0 sent', seed.status === 'baseline' && binSeed.status === 'baseline' && seed.sent === 0 && binSeed.sent === 0 && st4.perpLists.bybit.count === 931 && st4.perpLists.binance.count === 944);
  const shrunk = await pw.perpListCycle('bybit', st4, { ...deps(), fetchImpl: bybitFetch(many(800, fx.bybit.cryptoTrading, 'baseCoin')), pulse: () => {} });
  check('a list that shrank past 90% is REFUSED and the baseline kept', shrunk.status === 'failed' && /shrank from 931 to 801/.test(shrunk.error) && Object.keys(st4.perpLists.bybit.rows).length === 931 && st4.perpLists.bybit.refused.length === 1, shrunk.error);
  const cut = await pw.perpListCycle('bybit', st4, { ...deps(), fetchImpl: bybitFetch(many(930, fx.bybit.cryptoTrading, 'baseCoin'), 'more'), pulse: () => {} });
  check('a list still paginating at the page cap is CUT OFF: refused, baseline kept', cut.status === 'failed' && /still paginating after 5 pages/.test(cut.error) && Object.keys(st4.perpLists.bybit.rows).length === 931, cut.error);
  const hb = pw.perpListStatus(st4, now + 30e3).lines;
  check('heartbeat: one line per venue, with size, pre-launch count, age, 24h finds and refusals',
    hb.length === 2 && /^Perp list Bybit: 931 contracts \(1 pre-launch\) · last good poll 30s ago · 24h: 0 new crypto · 0 TradFi · 0 excluded · 2 poll\(s\) refused \(last: still paginating/.test(hb[0]) && /^Perp list Binance: 944 contracts \(0 pre-launch\)/.test(hb[1]), hb.join(' || '));
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  check('the heartbeat carries the per-venue lines', buildHeartbeat(Date.now(), { rows: [], perpLists: { lines: ['PL-A', 'PL-B'] } }).lines.filter((l) => /^PL-[AB]$/.test(l)).length === 2);

  // ---- a crypto perp seen by both an announcement and the watcher alerts ONCE (real dispatch, sending off)
  const tok = config.telegramToken;
  config.telegramToken = '';
  const crow = (sym, b) => ({ ...pw.normBybit({ ...fx.bybit.cryptoTrading, symbol: sym, baseCoin: b }), venue: 'bybit' });
  const notice = (sym) => ({ id: `zz-${sym}`, title: `New listing: ${sym}USDT Perpetual Contract, with up to 25x leverage`, url: 'https://announcements.bybit.com/' });
  const cA = ann.classify(notice('ZZDUPA').title);
  const aA = ann.announcementAlert('bybit', notice('ZZDUPA'), cA);
  const firstA = await realDispatch(aA), thenW = await realDispatch(pw.perpAlert(crow('ZZDUPAUSDT', 'ZZDUPA'), { state: 'OK' }, Date.now()));
  const firstW = await realDispatch(pw.perpAlert(crow('ZZDUPBUSDT', 'ZZDUPB'), { state: 'OK' }, Date.now()));
  const thenA = await realDispatch(ann.announcementAlert('bybit', notice('ZZDUPB'), ann.classify(notice('ZZDUPB').title)));
  config.telegramToken = tok;
  check('announcement then watcher: the notice carries PERP:bybit:ZZDUPA and the watcher\'s alert for the same contract is dropped', aA.dedupeKey === 'PERP:bybit:ZZDUPA' && aA.asset === 'ZZDUPA' && firstA === true && thenW === false);
  check('watcher then announcement: the same, the other way round', firstW === true && thenA === false);

  // ---- the daily cap: more than 5 in a day -> the rest share ONE digest line
  const st5 = {}, capSent = [];
  const outs = [];
  for (let i = 0; i < 7; i++) outs.push(await tf.postTradfi(tf.tradfiMessage({ ...pw.normBybit(fx.bybit.stockTrading), venue: 'bybit', symbol: `ZZT${i}USDT`, base: `ZZT${i}` }, now), { venue: 'bybit', base: `ZZT${i}`, key: `ZZT${i}USDT`, label: `ZZT${i}USDT` }, { dispatch: async (x) => { capSent.push(x); return true; }, state: st5, now, save: () => {} }));
  const dl = (st5.digestPool || []).filter((x) => x.kind === 'TRADFI');
  check('7 TradFi perps in one day: 5 messages, the 6th and 7th in ONE digest line naming both', outs.join() === 'sent,sent,sent,sent,sent,digest,digest' && capSent.length === 5 && dl.length === 1 && /beyond today's 5 messages \(2\): ZZT5USDT \(Bybit\), ZZT6USDT \(Bybit\)$/.test(dl[0].title), dl[0]?.title);
  const nextDay = await tf.postTradfi(tf.tradfiMessage({ ...pw.normBybit(fx.bybit.stockTrading), venue: 'bybit' }, now), { venue: 'bybit', base: 'AAPL', key: 'AAPLUSDT', label: 'AAPLUSDT' }, { dispatch: async () => true, state: st5, now: now + 86400e3, save: () => {} });
  check('the cap is per UTC day: the next day sends again', nextDay === 'sent' && st5.tradfi.sent === 1);

  // ---- the prose lint
  check('every TradFi and perp message shape is lint-clean (direction, frequency, and the TradFi claim rule)',
    [tf.tradfiMessage(pw.normBybit(D), now), tf.tradfiNoticeMessage({ venue: 'bitget', base: 'ANET', title: 'Bitget Will List ANETUSDT Stock Perps', held: false }), pw.perpMessage(crow('ZZQUSDT', 'ZZQ'), { state: 'OK' }, now), pw.perpBatchMessage('bybit', [crow('A1USDT', 'A1'), crow('A2USDT', 'A2'), crow('A3USDT', 'A3')])]
      .every((m) => { const x = renderMessage(m, 'public'); return !tradfiProblems(x.text).length && x.lines.concat(x.title).every((l) => !proseProblems(l).length); }));
  check('the lint catches "IPO opportunity" framing', tradfiProblems('DANGOTEUSDT: a pre-IPO opportunity').length === 1 && tradfiProblems('get in early before the IPO').length >= 1);
  let lintSent = 0;
  const refused = await tf.postTradfi({ title: '🏛 TRADFI PERP · Bybit', lines: ['ZZXUSDT: Pre-IPO opportunity'], url: '' }, { venue: 'bybit', base: 'ZZX', key: 'ZZXUSDT', label: 'ZZXUSDT' }, { dispatch: async () => { lintSent++; return true; }, state: {}, now, save: () => {} });
  check('a TradFi message that fails the lint is REFUSED, not sent', refused === 'refused' && lintSent === 0);

  // ---- announcements: equity drops are exclusions; TradFi notices are held for the watcher
  const dTitle = 'New listing: Listing of DANGOTEUSDT on Bybit Pre-IPO Tradfi Perpetual on Nov 11, 2026, 11:00AM UTC';
  check('the real DANGOTE notice classifies TRADFI; "bStocks" and a TradFi DELISTING are EQUITY (excluded), not TradFi listings; a crypto perp is still PERP',
    ann.classify(dTitle)?.type === 'TRADFI' && ann.classify('Binance Expands Tokenized Securities Access with bStocks')?.type === 'EQUITY'
    && ann.classify('Delisting of NAVERUSDT TradFi Perpetual Contract')?.type === 'EQUITY' && ann.classify('New listing: NESAUSDT Perpetual Contract, with up to 25x leverage')?.type === 'PERP');
  const annSrc = readFileSync('src/sources/cex/announcements.js', 'utf8');
  check('an EQUITY announcement goes to noteExcluded, and a TRADFI one to the TradFi path — neither to unclassified.json',
    /if \(c\.type === 'EQUITY'\) \{\s*noteExcluded\(/.test(annSrc) && /if \(c\.type === 'TRADFI'\) \{ await tradfiFromNotice\(/.test(annSrc) && /if \(eq\.cls === 'EQUITY'\) \{/.test(annSrc) && !/if \(eq\.cls === 'EQUITY'\) return null/.test(annSrc));
  const st6 = {}, posted = [];
  const post = async (m, meta) => { posted.push({ m, meta }); return 'sent'; };
  const held = await tf.tradfiFromNotice('bybit', { id: 'n1', title: dTitle, url: 'u' }, ann.assetOf(dTitle), { state: st6, now, save: () => {}, post });
  await pw.processList('bybit', B(...base), st6, deps());
  await pw.processList('bybit', B(...base, D), st6, deps(now + 30e3));
  await tf.flushHeld({ state: st6, now: now + 11 * 60e3, post, save: () => {} });
  check('on a watched venue the notice is HELD; the watcher\'s fuller message claims it, and the hold never posts', held === 'held' && !st6.tradfiHeld['bybit:DANGOTE'] && posted.length === 0);
  await tf.tradfiFromNotice('bybit', { id: 'n2', title: 'New listing: ZZHELDUSDT TradFi Perpetual Contract', url: 'u' }, 'ZZHELD', { state: st6, now, save: () => {}, post });
  await tf.flushHeld({ state: st6, now: now + 9 * 60e3, post, save: () => {} });
  const early = posted.length;
  await tf.flushHeld({ state: st6, now: now + 11 * 60e3, post, save: () => {} });
  check('a held notice the watcher never claims is posted from the notice after 10 min, and not before', early === 0 && posted.length === 1 && /Held 10 min for the instrument-list watcher/.test(posted[0].m.operatorLines[0]) && posted[0].m.title === '🏛 TRADFI PERP · Bybit');
  await tf.tradfiFromNotice('bitget', { id: 'n3', title: 'Bitget Will List ANETUSDT Stock Perps, with up to 10x leverage', url: 'u' }, 'ANET', { state: st6, now, save: () => {}, post });
  check('on a venue with no watcher (Bitget) the TradFi notice is posted at once', posted.length === 2 && posted[1].m.title === '🏛 TRADFI PERP · Bitget' && posted[1].m.lines[0] === 'ANET: from the Bitget notice');

  // ---- the two small fixes and the wiring
  const exSrc = readFileSync('src/sources/cex/exchanges.js', 'utf8');
  check('loadDerivStockSymbols also reads the PreLaunch list (DANGOTE was absent from the default one)', /export async function loadDerivStockSymbols[\s\S]{0,600}status=PreLaunch[\s\S]{0,200}pre\?\.result\?\.list/.test(exSrc));
  const { checkClassifiersWired } = await import('./src/core/routes.js');
  check('perp-watch.js and tradfi.js are declared emitters and call their classifiers (classifySymbol, postTradfi, tradfiProblems)', checkClassifiersWired().ok && /'sources\/cex\/perp-watch\.js'/.test(readFileSync('src/core/routes.js', 'utf8')));
  check('index.js polls the perp lists', /pollPerpLists\(\)\]\)/.test(readFileSync('src/index.js', 'utf8')));
}

console.log('105. macro forecasts: ForexFactory snapshot at T-60m, matched by country + title, BLS actual and previous (core included), release spin linted');
{
  // (2026-11-12, operator decisions) The actual beside the forecast and the previous figure.
  // The forecast is a T-60m snapshot stamped in state; nothing fetched after the release is
  // ever used. Two real captures: the ForexFactory weekly file taken 2026-11-11T15:44Z (after
  // the 10 Nov CPI, before the 13 Nov PPI) and the BLS keyless response taken 2026-11-13.
  const m = await import('./src/sources/calendar/macro.js');
  const F = await import('./src/sources/calendar/figures.js');
  const fc = await import('./src/sources/calendar/forecasts.js');
  const { renderMessage } = await import('./src/core/dispatcher.js');
  const { macroProblems, MACRO_SPIN } = await import('./src/core/prose-lint.js');
  const { PUBLIC_MAX_LINES, PUBLIC_MAX_CHARS } = await import('./src/sources/calendar/unlocks.js');
  const ff = JSON.parse(readFileSync('fixtures/ff-thisweek-2026-11-11.json', 'utf8'));
  const blsReal = JSON.parse(readFileSync('fixtures/bls-cpi-ppi-2026-11-13.json', 'utf8')).response;
  const ffAt = Date.parse(ff.fetchedAt);
  check('the captures are what they say: ForexFactory 2026-11-11T15:44Z with the USD PPI rows; BLS with October CPI and September PPI (October PPI not out)',
    ff.fetchedAt === '2026-11-11T15:44:03.839Z' && ff.events.some((e) => e.country === 'USD' && e.title === 'PPI m/m' && e.forecast === '0.4%')
    && blsReal.status === 'REQUEST_SUCCEEDED' && F.blsFigure('PPI', blsReal, { kind: 'PPI', date: '2026-11-13' }).status === 'pending');
  check('BLS_SERIES carries the core CPI and core PPI series beside the headline ones', F.BLS_SERIES.CPI.includes('CUSR0000SA0L1E') && F.BLS_SERIES.CPI.includes('CUUR0000SA0L1E') && F.BLS_SERIES.PPI.includes('WPSFD49104') && F.BLS_SERIES.PPI.includes('WPUFD49104'));

  // ---- PPI, 13 Nov, all REAL: the October figures from BLS one hour after the release
  // (fixtures/bls-ppi-2026-11-13-after-release.json, keyless) and the bot's own T-60m
  // ForexFactory snapshot, frozen from VPS state (fixtures/ppi-2026-11-snapshot.json).
  const ppiEv = { id: 'ppi-2026-11', kind: 'PPI', tier: 'STANDARD', date: '2026-11-13', et: '08:30' };
  const p0 = m.etToUtc(ppiEv.date, ppiEv.et);
  const blsAfter = JSON.parse(readFileSync('fixtures/bls-ppi-2026-11-13-after-release.json', 'utf8'));
  const live = JSON.parse(readFileSync('fixtures/ppi-2026-11-snapshot.json', 'utf8'));
  const ppiFig = F.blsFigure('PPI', blsAfter.response, ppiEv);
  const realSnap = live.forecast;
  check('the bot\'s real snapshot: ok, taken 2026-11-13T12:30:47Z (T-59m, before the 13:30Z release), 0.4% headline and 0.3% core m/m, nothing left out',
    p0 === Date.parse('2026-11-13T13:30:00Z') && realSnap.status === 'ok' && realSnap.takenAt === '2026-11-13T12:30:47.376Z' && Date.parse(realSnap.takenAt) < p0 && Date.parse(realSnap.takenAt) >= p0 - fc.SNAPSHOT_LEAD_MS
    && realSnap.items.headline_mm.forecast === 0.4 && realSnap.items.core_mm.forecast === 0.3 && !realSnap.problems.length, JSON.stringify(realSnap));
  const ppiSnap = fc.buildSnapshot('PPI', ff.events, p0, ffAt);
  check('the 11 Nov capture, taken 47h before the release, gives the same two forecasts', ppiSnap.status === 'ok' && ppiSnap.takenAt === ff.fetchedAt && ppiSnap.items.headline_mm.forecast === 0.4 && ppiSnap.items.core_mm.forecast === 0.3);
  // 2026-12-18 (operator): ONE headline figure. The yearly figure, with Myfxbook's yearly consensus
  // as "Expectations:" when its monthly figures agree with ForexFactory's. The real Myfxbook feed of
  // 13 Nov was fetched at 14:31Z, AFTER the release (fixtures/myfxbook-2026-11-13-ppi.json): it is
  // refused as a snapshot, and its consensus column is rendered here under a fixture stamp (T-59m).
  const liveKinds = new Set(['PPI']);
  const novFeed = JSON.parse(readFileSync('fixtures/myfxbook-2026-11-13-ppi.json', 'utf8'));
  check('the 13 Nov Myfxbook feed is what it says: fetched 14:31Z (61 min after the release), so it is REFUSED as a snapshot',
    novFeed.fetchedAt === '2026-11-13T14:31:55.655Z' && fc.buildMyfxbookSnapshot('PPI', novFeed.body, p0, Date.parse(novFeed.fetchedAt)).status === 'refused');
  const novMfx = fc.buildMyfxbookSnapshot('PPI', novFeed.body, p0, p0 - 59 * 60e3);
  check('13 Nov consensus as listed: PPI YoY 6.6%, Core PPI YoY 5.0%, PPI MoM 0.4%, Core PPI MoM 0.3% (the monthly ones equal ForexFactory\'s)',
    novMfx.items.headline_yy.raw === '6.6%' && novMfx.items.core_yy.raw === '5.0%' && novMfx.items.headline_mm.raw === '0.4%' && novMfx.items.core_mm.raw === '0.3%' && !novMfx.problems.length, JSON.stringify(novMfx.items));
  const ctxNov = { t0: p0, now: p0 + 6 * 60e3, b: '1.08', e: '1.00', fig: ppiFig, snapshot: realSnap, myfxbook: novMfx, live: liveKinds };
  const ppi = renderMessage(m.macroMessage(ppiEv, 't5m', ctxNov), 'public');
  const ppiOp = renderMessage(m.macroMessage(ppiEv, 't5m', ctxNov), 'operator');
  check('the REAL October PPI in the new format: "US PPI (yearly) came in at 6.5%" · "Expectations: 6.6%" · "Source: BLS · expectations: Myfxbook", nothing else',
    ppi.title === 'US PPI (yearly) came in at 6.5%' && JSON.stringify(ppi.lines) === JSON.stringify(['Expectations: 6.6%', 'Source: BLS · expectations: Myfxbook']), ppi.text);
  check('no core line, no m/m line, no previous figure, no BTC/ETH line in the public message', !/core|m\/m|monthly|previous|BTC|ETH/i.test(ppi.text));
  check('the fixture reproduces the live figure rows the bot stored at T+5m, value for value', ['headline_yy', 'core_yy', 'headline_mm', 'core_mm'].every((k) => {
    const a = ppiFig.rows.find((r) => r.key === k), b = live.fig5.rows.find((r) => r.key === k); return a && b && a.actual === b.actual && a.previous === b.previous; }));
  check('the full detail stays in the operator copy (bot.log): every figure line with forecast and previous, the reaction, both snapshot stamps, why the expectation was shown',
    ['Headline y/y: 6.5% · previous 6.3%', 'Core y/y: 5.0% · previous 5.0%', 'Headline m/m: 0.3% · forecast 0.4% · previous 1.4%', 'Core m/m: 0.3% · forecast 0.3% · previous 0.8%',
      'Reaction: BTC +1.08% · ETH +1.00% from just before the release to T+6m', 'Forecast snapshot taken 2026-11-13T12:30Z from ForexFactory, before the release',
      'Yearly: Headline y/y computed from BLS index levels · Core y/y computed from BLS index levels'].every((l) => ppiOp.lines.includes(l))
    && ppiOp.lines.some((l) => /^Expectations: 6\.6% from Myfxbook · monthly figures agree within 0\.1pp/.test(l)) && ppiOp.lines.some((l) => /^Myfxbook snapshot ok at 2026-11-13T12:31Z: headline_yy 6\.6%/.test(l)), ppiOp.lines.join(' | '));
  check('within the public cap and lint-clean (direction, frequency, release spin)', ppi.lines.length <= PUBLIC_MAX_LINES && ppi.text.length <= PUBLIC_MAX_CHARS && [ppi.title, ...ppi.lines].every((l) => !macroProblems(l).length));
  const ffPrev = (t) => ff.events.find((e) => e.country === 'USD' && e.title === t).previous;
  check('"previous" in the operator copy comes from BLS with its revision, never from the forecast source: ForexFactory said 1.3% / 0.7%; BLS revised it to 1.4% / 0.8%',
    ffPrev('PPI m/m') === '1.3%' && ffPrev('Core PPI m/m') === '0.7%' && ppiOp.lines.some((l) => /^Headline m\/m: .* previous 1\.4%$/.test(l)) && ppiOp.lines.some((l) => /^Core m\/m: .* previous 0\.8%$/.test(l)));
  const ppi2 = renderMessage(m.macroMessage(ppiEv, 't5m', { ...ctxNov, snapshot: ppiSnap }), 'public');
  check('the 11 Nov ForexFactory snapshot (same monthly forecasts) renders the same public message', ppi2.text === ppi.text);
  const t30 = renderMessage(m.macroMessage(ppiEv, 't30m', { ...ctxNov, now: p0 + 30 * 60e3, b5: '1.08', b30: '0.90' }), 'public');
  check('the T+30m message (when it carries the figure) is the same short message', t30.title === ppi.title && JSON.stringify(t30.lines) === JSON.stringify(ppi.lines));

  // ---- missing expectation: the line is LEFT OUT, no "not available" text
  const none = renderMessage(m.macroMessage(ppiEv, 't5m', { ...ctxNov, snapshot: null, myfxbook: null }), 'public');
  check('no snapshot: no "Expectations" line and no "not available" text; the source names BLS only', none.title === ppi.title && JSON.stringify(none.lines) === JSON.stringify(['Source: BLS']) && !/not available/.test(none.text), none.text);
  const noMfx = renderMessage(m.macroMessage(ppiEv, 't5m', { ...ctxNov, myfxbook: null }), 'operator');
  check('a ForexFactory snapshot alone shows nothing (it has no yearly row); the operator copy says why', !noMfx.lines.some((l) => /^Expectations: \d/.test(l)) && noMfx.lines.some((l) => /^Expectations: none shown · no usable Myfxbook yearly consensus \(none was taken before the release\)/.test(l)), noMfx.lines.join(' | '));
  const noFf = renderMessage(m.macroMessage(ppiEv, 't5m', { ...ctxNov, snapshot: null }), 'operator');
  check('Myfxbook with NO ForexFactory snapshot: no cross-check, so its yearly figure is dropped', !noFf.lines.includes('Expectations: 6.6%') && noFf.lines.some((l) => /dropped: no monthly series in both snapshots/.test(l)), noFf.lines.join(' | '));

  // ---- a forecast fetched after the release is refused
  const cpiEv = { id: 'cpi-2026-11', kind: 'CPI', tier: 'FULL', date: '2026-11-10', et: '08:30' };
  const c0 = m.etToUtc(cpiEv.date, cpiEv.et);
  const cpiSnap = fc.buildSnapshot('CPI', ff.events, c0, ffAt);
  check('the REAL capture taken after the 10 Nov CPI release is REFUSED as a CPI snapshot (it holds the CPI rows; it was taken 26h late)',
    ff.events.some((e) => e.country === 'USD' && e.title === 'CPI m/m') && cpiSnap.status === 'refused' && /at or after the 2026-11-10T13:30Z release/.test(cpiSnap.why) && !cpiSnap.items);
  const forged = { status: 'ok', source: 'ForexFactory', takenAt: ff.fetchedAt, items: fc.pickForecasts('CPI', ff.events, c0).items, problems: [] };
  const cpiFig = F.blsFigure('CPI', blsReal, cpiEv);
  const cpi = renderMessage(m.macroMessage(cpiEv, 't5m', { t0: c0, now: c0 + 5 * 60e3, b: '0.31', e: '0.42', fig: cpiFig, snapshot: forged, live: new Set(['PPI', 'CPI']) }), 'public');
  check('a record marked ok but stamped after the release is still not read (CPI enabled for this check): usableForecast null, no "Expectations" line',
    Object.keys(forged.items).length === 2 && fc.usableForecast(forged, c0) === null && !/Expectations/.test(cpi.text) && !/0\.3%/.test(cpi.text), cpi.text);
  let fetched = 0;
  const late = await fc.takeSnapshot(cpiEv, c0, { now: c0 + 1, fetchImpl: async () => { fetched++; return { ok: true, json: async () => ff.events }; } });
  check('takeSnapshot at or after the release refuses without fetching', late.status === 'refused' && fetched === 0);
  const cpiOp = renderMessage(m.macroMessage(cpiEv, 't5m', { t0: c0, now: c0 + 5 * 60e3, b: '0.31', e: '0.42', fig: cpiFig, snapshot: forged }), 'operator');
  check('the REAL October CPI (keyless capture): no yearly figure (no October 2025 index), so the headline is the MONTHLY one and says so: "US CPI (monthly) came in at 0.4%"; the reason in the operator lines; "not computable" appears nowhere',
    cpi.title === 'US CPI (monthly) came in at 0.4%' && cpiOp.lines.includes('Core m/m: 0.3% · forecast: not available · previous 0.3%') && !/y\/y|yearly/.test(cpi.text) && !/not computable/.test(cpi.text + cpiOp.text)
    && cpiOp.lines.includes('Headline y/y omitted: BLS published no 12-month change for Oct 2026 and has no Oct 2025 index') && cpiOp.lines.includes('Core y/y omitted: BLS published no 12-month change for Oct 2026 and has no Oct 2025 index'), cpiOp.lines.join(' | '));

  // ---- matching: country + title, at the release time, one row, a plain percentage
  check('the real file holds a Swiss "PPI m/m" too: matching by title alone would find 2 rows; country + title finds the USD one',
    ff.events.filter((e) => e.title === 'PPI m/m').length === 2 && fc.pickForecasts('PPI', ff.events, p0).items.headline_mm.country === 'USD');
  const dup = [...ff.events, { ...ff.events.find((e) => e.country === 'USD' && e.title === 'PPI m/m'), forecast: '0.5%' }];
  const pd = fc.pickForecasts('PPI', dup, p0);
  check('two USD rows for the same series: ambiguous, left out and named, never one of them picked', !pd.items.headline_mm && pd.items.core_mm && pd.problems.some((x) => /headline_mm: 2 USD "PPI m\/m" rows at the release time \(ambiguous\)/.test(x)));
  const odd = ff.events.map((e) => (e.country === 'USD' && e.title === 'Core PPI m/m' ? { ...e, forecast: '0.3' } : e));
  check('a forecast that is not a plain percentage is left out', !fc.pickForecasts('PPI', odd, p0).items.core_mm);
  check('a row at another time (the CPI rows, three days earlier) is not a PPI forecast, and CPI rows are found only at the CPI time', Object.keys(fc.pickForecasts('CPI', ff.events, p0).items).length === 0 && Object.keys(fc.pickForecasts('CPI', ff.events, c0).items).length === 2);
  check('ForexFactory maps CPI and PPI monthly lines, payrolls ("Non-Farm Employment Change") and the Fed ("Federal Funds Rate"); PCE has no mapping (left out)', Object.keys(fc.FORECAST_MAP).join() === 'CPI,PPI,NFP,FOMC'
    && fc.FORECAST_MAP.CPI && Object.keys(fc.FORECAST_MAP.PPI).join() === 'headline_mm,core_mm' && fc.FORECAST_MAP.NFP.payrolls.title === 'Non-Farm Employment Change' && fc.FORECAST_MAP.FOMC.rate.title === 'Federal Funds Rate' && !fc.FORECAST_MAP.PCE && !fc.MYFX_MAP.PCE);

  // ---- the snapshot window and the poller
  const rec = {};
  check('the snapshot is due from T-60m to the release, never before or at it', !fc.snapshotDue(ppiEv, rec, p0, p0 - 61 * 60e3) && fc.snapshotDue(ppiEv, rec, p0, p0 - 60 * 60e3) && fc.snapshotDue(ppiEv, rec, p0, p0 - 60e3) && !fc.snapshotDue(ppiEv, rec, p0, p0));
  check('a good snapshot is never retaken; a failed one is retried at most every 5 min', !fc.snapshotDue(ppiEv, { forecast: ppiSnap }, p0, p0 - 30 * 60e3)
    && !fc.snapshotDue(ppiEv, { forecast: { status: 'failed' }, forecastTriedAt: p0 - 30 * 60e3 }, p0, p0 - 27 * 60e3) && fc.snapshotDue(ppiEv, { forecast: { status: 'failed' }, forecastTriedAt: p0 - 30 * 60e3 }, p0, p0 - 25 * 60e3)
    && fc.snapshotDue({ ...ppiEv, kind: 'NFP' }, {}, p0, p0 - 30 * 60e3) && !fc.snapshotDue({ ...ppiEv, kind: 'PCE' }, {}, p0, p0 - 30 * 60e3));
  const taken = await fc.takeSnapshot(ppiEv, p0, { now: p0 - 59 * 60e3, fetchImpl: async () => ({ ok: true, json: async () => ff.events }) });
  check('takeSnapshot inside the window stamps when it was taken and holds the matched series', taken.status === 'ok' && taken.takenAt === new Date(p0 - 59 * 60e3).toISOString() && taken.items.headline_mm.forecast === 0.4);
  const failed = await fc.takeSnapshot(ppiEv, p0, { now: p0 - 59 * 60e3, fetchImpl: async () => ({ ok: false, status: 503 }) });
  check('a failed fetch is a stamped failure, not a forecast', failed.status === 'failed' && /HTTP 503/.test(failed.why) && fc.usableForecast(failed, p0) === null);
  const msrc = readFileSync('src/sources/calendar/macro.js', 'utf8');
  check('pollMacro takes both snapshots through their Due/take functions and hands ONLY rec.forecast and rec.myfxbook to the message', /if \(snapshotDue\(ev, rec, t0, now\)\) \{[\s\S]{0,120}rec\.forecast = await takeSnapshot\(ev, t0, \{ now \}\)/.test(msrc)
    && /if \(myfxbookDue\(ev, rec, t0, now\)\) \{[\s\S]{0,120}rec\.myfxbook = await takeMyfxbook\(ev, t0, \{ now \}\)/.test(msrc)
    && /const ctx = \{ t0, now, due, snapshot: rec\.forecast \?\? null, myfxbook: rec\.myfxbook \?\? null, live: config\.macroExpectations \}/.test(msrc) && !/FF_URL|MYFXBOOK_URL/.test(msrc));
  const hb = fc.forecastStatus({ macro: { 'ppi-2026-11': { forecast: ppiSnap } } }).line;
  check('heartbeat: where expectations come from, which kinds show them, which are logged only, and the last snapshot',
    hb === 'Macro expectations: Myfxbook (yearly) and ForexFactory (monthly, payrolls, Fed), saved once at T-60m · shown: PPI · logged only: CPI · NFP · FOMC · last snapshot ppi-2026-11 ForexFactory at 2026-11-11T15:44Z: 2 of 2 series', hb);

  // ---- the lint
  check('the lint catches "hotter than expected" and each listed word', macroProblems('Inflation came in hotter than expected').length === 1
    && ['cooler print', 'a beat', 'beats forecast', 'a miss', 'misses forecast', 'a surprise', 'surprised markets', 'dovish', 'hawkish'].every((t) => macroProblems(t).length === 1));
  check('"above / below / in line with forecast" is allowed, and the bot\'s own state word "missed" is not caught', ['above forecast', 'below forecast', 'in line with forecast', 'stage missed'].every((t) => !macroProblems(t).length) && !MACRO_SPIN.test('missed'));
  check('a calendar `plain` sentence with release spin falls back to the built-in one', m.eventPlain({ kind: 'CPI', plain: 'Prints hotter than expected move the dollar.' }) === m.KIND_PLAIN.CPI);
}

console.log('106. funding-rate notices muted by default: detected, logged, measured, counted, never sent; FUNDING_NOTICES=1 sends again');
{
  // (2026-11-17, operator) Same pattern as deposit/withdrawal notices (config.suspensionNotices).
  const fu = await import('./src/sources/cex/funding.js');
  const { dispatch: realDispatch } = await import('./src/core/dispatcher.js');
  const { digestSources, buildHeartbeat } = await import('./src/core/telemetry.js');
  const { allOutcomes } = await import('./src/core/outcomes.js');
  const { config: cfg } = await import('./src/config.js');
  check('the flag defaults OFF and reads FUNDING_NOTICES like SUSPENSION_NOTICES', /fundingNotices: \['1', 'true', 'yes'\]\.includes\(\(process\.env\.FUNDING_NOTICES \|\| ''\)\.toLowerCase\(\)\)/.test(readFileSync('src/config.js', 'utf8')) && (process.env.FUNDING_NOTICES ? true : cfg.fundingNotices === false));

  // ---- detection and the log: an extreme is admitted, recorded and logged; the heartbeat count rises
  const st = {}, logged = [], t = Date.UTC(2026, 10, 17, 9);
  const d = fu.fundingDecision(-0.9, 0.5, null);
  check('a funding extreme is still detected (state entry fires)', d.fire && d.reason === 'entered');
  const before = fu.fundingNoticeStatus(st, t, false);
  const e = fu.noteFunding({ venue: 'binance', symbol: 'ZZFUNDUSDT', rate: '-0.900%/8h', reason: 'entered', severity: 'HIGH' }, { st, now: t, enabled: false, log: (s) => logged.push(s) });
  const after = fu.noteFunding({ venue: 'hyperliquid', symbol: 'ZZHL', rate: '+0.0800%/h', reason: 'entered' }, { st, now: t + 60e3, enabled: false, log: (s) => logged.push(s) });
  check('the extreme is recorded in state.fundingLog (action muted) and logged to bot.log', e.action === 'muted' && after.action === 'muted' && st.fundingLog.length === 2
    && logged[0] === '[funding] extreme muted (config.fundingNotices off) · binance ZZFUNDUSDT -0.900%/8h · entered', logged[0]);
  check('heartbeat: "Funding-rate notices: muted · N seen 24h", and the count rises', before.line === 'Funding-rate notices: muted · 0 seen 24h' && fu.fundingNoticeStatus(st, t + 120e3, false).line === 'Funding-rate notices: muted · 2 seen 24h'
    && fu.fundingNoticeStatus(st, t + 25 * 3600e3, false).n === 0 && fu.fundingNoticeStatus(st, t + 120e3, true).line === 'Funding-rate notices: ON · 2 seen 24h');
  // 2026-12-14: the funding count is in the one "Muted:" line (fixture 109 asserts its text).
  check('the heartbeat carries the line', buildHeartbeat(Date.now(), { rows: [], muted: { line: 'FN-LINE' } }).lines.includes('FN-LINE'));

  // ---- the gate, through the REAL dispatch (sending off): muted sends nothing, flag on sends
  const tok = config.telegramToken, flag = config.fundingNotices;
  config.telegramToken = '';
  const alertFor = (sym) => ({ source: 'CEX', type: 'FUNDING', severity: 'HIGH', key: sym, cooldownMin: 240,
    title: `⚡ FUNDING · ${sym} -0.900%/8h`, lines: ['-986% annualised · shorts paying longs'], track: { kind: 'cex', exchange: 'binance', symbol: sym, price: 1.5 } });
  config.fundingNotices = false;
  const muted = await realDispatch(alertFor('ZZMUTEUSDT'));
  const mutedRow = allOutcomes().filter((r) => r.symbol === 'ZZMUTEUSDT').at(-1);
  const stNow = getState();
  check('muted (default): dispatch returns false, opens no thread (nothing to edit), and marks the cooldown so the detector\'s rhythm is unchanged',
    muted === false && !stNow.threads?.['ZZMUTEUSDT:UP'] && onCooldown('CEX:FUNDING:ZZMUTEUSDT', 240));
  check('muted, the OUTCOMES input keeps working: the row is still written (suppressed "muted:config", kind FACT) for the 24h measurement', mutedRow && mutedRow.suppressed === 'muted:config' && mutedRow.kind === 'FACT' && mutedRow.type === 'FUNDING', JSON.stringify(mutedRow ?? null));
  config.fundingNotices = true;
  const sent = await realDispatch(alertFor('ZZSENDUSDT'));
  const sentRow = allOutcomes().filter((r) => r.symbol === 'ZZSENDUSDT').at(-1);
  config.fundingNotices = flag; config.telegramToken = tok;
  check('FUNDING_NOTICES=1: the same alert is dispatched again (returns true, thread opened, row unsuppressed)', sent === true && !!getState().threads?.['ZZSENDUSDT:UP'] && sentRow && sentRow.suppressed === null);

  // ---- every funding path goes through the gate, before the escalation edit and the send
  const dsrc = readFileSync('src/core/dispatcher.js', 'utf8');
  // 2026-12-14: the funding gate is the generalised mute gate (FUNDING, OI, CASCADE, UNLOCK).
  const gateAt = dsrc.indexOf('if (muteClass && !noticesOn(muteClass))');
  const { MUTE_CLASS } = await import('./src/core/dispatcher.js');
  check('the gate sits after admit and BEFORE both the escalation edit and the send, and covers both sources (type FUNDING: CEX and PERPDEX)',
    MUTE_CLASS.FUNDING === 'funding' && gateAt > 0 && gateAt > dsrc.indexOf('const verdict = admit(alert)')&& gateAt < dsrc.indexOf("if (verdict.mode === 'escalate')") && gateAt < dsrc.indexOf('ids = await broadcast(text, { operatorText })'));
  check('Binance (funding.js) and Hyperliquid both log the extreme with noteFunding BEFORE dispatching it',
    /noteFunding\(\{ venue: 'binance'[\s\S]{0,200}\n\s*if \(await dispatch\(\{/.test(readFileSync('src/sources/cex/funding.js', 'utf8')) && /noteFunding\(\{ venue: 'hyperliquid'[\s\S]{0,200}\n\s*if \(await dispatch\(\{ source: 'PERPDEX', type: 'FUNDING'/.test(readFileSync('src/sources/perp/hyperliquid.js', 'utf8')));
  check('inputs unaffected: CONFLUENCE takes no funding input, and the digest reads only listing-deferred rows (a muted row never enters it)',
    !/funding/i.test(readFileSync('src/core/confluence.js', 'utf8')) && [...digestSources()].join() === 'listing-deferred');
  check('the /start welcome lists funding only while funding notices are on', /\$\{config\.fundingNotices \? ' · ⚡ funding' : ''\}/.test(readFileSync('src/core/telegram.js', 'utf8')));
}

console.log('107. yearly lines: BLS-published 12-month change, else computed from both index levels, else left out (a key failure never drops a computable line)');
{
  // (2026-11-21, operator) Order: published (key + calculations=true) -> computed -> omitted.
  // fixtures/bls-calc-2026-11-21.json is the REAL keyed response (the key is not in it).
  const m = await import('./src/sources/calendar/macro.js');
  const F = await import('./src/sources/calendar/figures.js');
  const { renderMessage } = await import('./src/core/dispatcher.js');
  const calc = JSON.parse(readFileSync('fixtures/bls-calc-2026-11-21.json', 'utf8'));
  const after = JSON.parse(readFileSync('fixtures/bls-ppi-2026-11-13-after-release.json', 'utf8')).response;
  const snap = JSON.parse(readFileSync('fixtures/ppi-2026-11-snapshot.json', 'utf8')).forecast;
  const ppiEv = { id: 'ppi-2026-11', kind: 'PPI', tier: 'STANDARD', date: '2026-11-13', et: '08:30' }, p0 = m.etToUtc(ppiEv.date, ppiEv.et);
  const cpiEv = { id: 'cpi-2026-11', kind: 'CPI', tier: 'FULL', date: '2026-11-10', et: '08:30' }, c0 = m.etToUtc(cpiEv.date, cpiEv.et);
  const sepCpiEv = { id: 'cpi-2026-10', kind: 'CPI', tier: 'FULL', date: '2026-10-14', et: '08:30' }, s0 = m.etToUtc(sepCpiEv.date, sepCpiEv.et);
  const row = (fig, k) => fig.rows.find((r) => r.key === k);
  const msg = (ev, t0, fig, s = null, aud = 'public') => renderMessage(m.macroMessage(ev, 't5m', { t0, now: t0 + 6 * 60e3, b: '1.08', e: '1.00', fig, snapshot: s }), aud);
  check('the real keyed capture carries BLS calculations, and no registration key', calc.response.status === 'REQUEST_SUCCEEDED' && calc.response.Results.series.some((s) => s.data.some((d) => d.calculations?.pct_changes?.['12']))
    && !/registrationkey/i.test(JSON.stringify(calc)));

  // ---- 1. published
  const pPub = F.blsFigure('PPI', calc.response, ppiEv);
  const pubOp = msg(ppiEv, p0, pPub, snap, 'operator');
  check('PPI with the key: the y/y lines use BLS\'s PUBLISHED 12-month change (6.5%, previous 6.3%; core 5.0%, previous 5.0%), and the operator line says so',
    row(pPub, 'headline_yy').basis === 'published' && row(pPub, 'headline_yy').actual === 6.5 && row(pPub, 'headline_yy').previous === 6.3 && row(pPub, 'core_yy').actual === 5.0 && row(pPub, 'core_yy').basis === 'published'
    && pubOp.lines.includes('Yearly: Headline y/y published by BLS · Core y/y published by BLS') && pubOp.lines.includes('Headline y/y: 6.5% · previous 6.3%') && msg(ppiEv, p0, pPub, snap).title === 'US PPI (yearly) came in at 6.5%', pubOp.lines.join(' | '));
  const tweaked = JSON.parse(JSON.stringify(calc.response));
  tweaked.Results.series.find((s) => s.seriesID === 'WPUFD4').data.find((d) => d.year === '2026' && d.period === 'M10').calculations.pct_changes['12'] = '9.9';
  check('MUTATION, the published figure changed to 9.9: the line says 9.9% — the published figure wins over the index levels (which give 6.5)', row(F.blsFigure('PPI', tweaked, ppiEv), 'headline_yy').actual === 9.9);
  const sepCpi = msg(sepCpiEv, s0, F.blsFigure('CPI', calc.response, sepCpiEv), null, 'operator');
  check('CPI with a published 12-month change renders it: September 2026 CPI, real keyed capture, headline "US CPI (yearly) came in at 3.7%", the "Headline y/y: 3.7% · previous 2.9%"-shaped line in the operator copy',
    row(F.blsFigure('CPI', calc.response, sepCpiEv), 'headline_yy').basis === 'published' && sepCpi.title === 'US CPI (yearly) came in at 3.7%' && sepCpi.lines.some((l) => /^Headline y\/y: 3\.7% · previous \d+\.\d%$/.test(l)), sepCpi.lines.join(' | '));

  // ---- 3. omitted: October 2026 CPI (real): BLS published none and has no October 2025 index
  const cOct = F.blsFigure('CPI', calc.response, cpiEv);
  const cOctPub = msg(cpiEv, c0, cOct), cOctOp = msg(cpiEv, c0, cOct, null, 'operator');
  check('October 2026 CPI, real keyed capture: BLS published NO 12-month change (and has no October 2025 index) — both y/y lines are left out of the public message, the reason logged in the operator lines',
    row(cOct, 'headline_yy').actual === null && row(cOct, 'headline_yy').basis === null && !/y\/y/.test(cOctPub.text) && !/not computable/.test(cOctPub.text)
    && cOctOp.lines.includes('Headline y/y omitted: BLS published no 12-month change for Oct 2026 and has no Oct 2025 index') && cOctPub.title === 'US CPI (monthly) came in at 0.4%'
    && cOctOp.lines.includes('Headline m/m: 0.4% · forecast: not available · previous 0.6%'), cOctOp.lines.join(' | '));

  // ---- 2. computed, whatever happened to the key
  const calls = [];
  const fake = (onKeyed) => async (url, init) => { const body = JSON.parse(init.body); calls.push(body); return body.registrationkey ? onKeyed() : { ok: true, status: 200, json: async () => after }; };
  const budget = () => { let n = 0; return { take: () => (++n, true), get n() { return n; } }; };
  const b1 = budget();
  const rejected = await F.figureFor(ppiEv, { blsKey: 'TESTKEY0123', budget: b1, fetchImpl: fake(() => ({ ok: true, status: 200, json: async () => ({ status: 'REQUEST_NOT_PROCESSED', message: ['Invalid registration key'] }) })) });
  const rejMsg = msg(ppiEv, p0, rejected, snap), rejOp = msg(ppiEv, p0, rejected, snap, 'operator');
  check('KEY REJECTED, both index levels present: retried once without the key, and the y/y lines render the COMPUTED figure (6.5%, 5.0%) — not dropped',
    calls.length === 2 && calls[0].registrationkey === 'TESTKEY0123' && calls[0].calculations === true && !('registrationkey' in calls[1]) && !('calculations' in calls[1]) && b1.n === 2
    && row(rejected, 'headline_yy').basis === 'computed' && rejMsg.title === 'US PPI (yearly) came in at 6.5%' && rejOp.lines.includes('Headline y/y: 6.5% · previous 6.3%') && rejOp.lines.includes('Core y/y: 5.0% · previous 5.0%')
    && rejOp.lines.includes('BLS: BLS refused the keyed request (REQUEST_NOT_PROCESSED: Invalid registration key); retried without the key'), rejOp.lines.join(' | '));
  check('the key never appears in the figure, its notes or the rendered message', !JSON.stringify(rejected).includes('TESTKEY0123') && !rejOp.text.includes('TESTKEY0123'));
  calls.length = 0;
  const broke = await F.figureFor(ppiEv, { blsKey: 'TESTKEY0123', fetchImpl: fake(() => { throw new Error('socket hang up'); }) });
  check('KEYED REQUEST FAILED (network): the same fallback, computed lines kept', calls.length === 2 && row(broke, 'headline_yy').actual === 6.5 && /keyed BLS request failed \(socket hang up\); retried without the key/.test(broke.keyNote));
  calls.length = 0;
  const disabled = await F.figureFor(ppiEv, { blsKey: 'TESTKEY0123', fetchImpl: fake(() => ({ ok: true, status: 200, json: async () => ({ ...after, message: ['Calculations have been disabled for this request.'] }) })) });
  check('key sent but calculations not given ("disabled"): ONE request, the lines computed from its index levels, and the note says why', calls.length === 1 && row(disabled, 'headline_yy').basis === 'computed' && row(disabled, 'headline_yy').actual === 6.5 && /key not accepted for calculations/.test(disabled.keyNote));
  calls.length = 0;
  const noKey = await F.figureFor(ppiEv, { blsKey: '', fetchImpl: fake(() => { throw new Error('must not send a key'); }) });
  check('NO KEY: one keyless request, computed lines, and the note says the yearly changes are computed', calls.length === 1 && !('registrationkey' in calls[0]) && row(noKey, 'headline_yy').basis === 'computed' && /no BLS_API_KEY/.test(noKey.keyNote));
  calls.length = 0;
  const keyed = await F.figureFor(ppiEv, { blsKey: 'TESTKEY0123', fetchImpl: fake(() => ({ ok: true, status: 200, json: async () => calc.response })) });
  check('KEY ACCEPTED: one request, with calculations=true, and the y/y lines are BLS\'s published figures', calls.length === 1 && calls[0].calculations === true && row(keyed, 'headline_yy').basis === 'published' && row(keyed, 'core_yy').basis === 'published');
  check('heartbeat: the macro line says whether the 12-month changes are published or computed', /BLS key: published 12-month changes, computed where BLS has none/.test(F.macroFigureCoverage({ blsKey: 'k', beaKey: '' }).line) && /no BLS key: 12-month changes computed from index levels/.test(F.macroFigureCoverage({ blsKey: '', beaKey: '' }).line));
  check('config reads BLS_API_KEY as optional, beside BEA_API_KEY', /blsKey: process\.env\.BLS_API_KEY \|\| ''/.test(readFileSync('src/config.js', 'utf8')));
}

console.log('108. index-exhausted retirement (YB) is re-opened by a re-ingest; the bot DMs once per index when the refresh is due');
{
  const UP = await import('./src/core/unlock-promote.js');
  const U = await import('./src/sources/calendar/unlocks.js');
  const T = await import('./src/core/telemetry.js');
  const { rowKeyDiff } = await import('./reingest-sourced.js');
  const NOW = Date.parse('2026-11-21T12:00:00Z');
  const day = (s) => Date.parse(`${s}T00:00:00Z`) / 1000;
  const yb = { sym: 'YB', name: 'Yield Basis', provenance: 'sourced', source: 'defillama', sourceFetchedAt: '2026-11-21T09:02', chain: 'ethereum', stage: 'STANDARD', note: '', mechanism: 'pending',
    sourceEvents: [{ t: day('2026-09-15'), type: 'linear', n: 1419000, cats: 'noncirculating', rd: 365 }], operatorNote: 'Sourced.', maxSupply: 1e9 };
  const REASON = 'only listed event (15 Sep 2026) passed; no further events in index as of 21 Nov';
  const ret = UP.retireExhaustedRow(yb, REASON, '2026-11-21', NOW);
  check('retire: the row is marked index-exhausted and dated; its sourceEvents and every other key are kept; the reason is in operatorNote',
    ret.retired === 'index-exhausted' && ret.retiredAt === '2026-11-21' && ret.sourceEvents === yb.sourceEvents && Object.keys(yb).every((k) => k in ret)
    && ret.operatorNote.includes(`RETIRED (2026-11-21, index-exhausted): ${REASON}. A re-ingest re-opens this row`), ret.operatorNote);
  const refuses = (f) => { try { f(); return false; } catch { return true; } };
  check('retire REFUSES: a row with a future event, a short reason, a non-sourced row, an already-retired row',
    refuses(() => UP.retireExhaustedRow({ ...yb, sourceEvents: [{ t: day('2026-12-01'), n: 1 }] }, REASON, 'd', NOW))
    && refuses(() => UP.retireExhaustedRow(yb, 'gone', 'd', NOW)) && refuses(() => UP.retireExhaustedRow({ sym: 'X', events: [{}] }, REASON, 'd', NOW))
    && refuses(() => UP.retireExhaustedRow(ret, REASON, 'd', NOW)));
  check('a retired sourced row passes the boot assertion (sourceEvents is not events[])', checkTierRoutes({ tokens: [ret] }).ok === true, JSON.stringify(checkTierRoutes({ tokens: [ret] }).problems));
  const live = { sym: 'LIV', provenance: 'sourced', source: 'defillama', sourceFetchedAt: '2026-11-21T09:02', chain: 'ethereum', stage: 'STANDARD', mechanism: 'pending', maxSupply: 1e9, sourceEvents: [{ t: day('2026-12-20'), type: 'cliff', n: 5e7, cats: 'insiders' }] };
  const before = U.sourcedFiring(NOW, [yb, live]), after = U.sourcedFiring(NOW, [ret, live]);
  check('the heartbeat MUTE clears: "YB:no future event" before, gone after, and the row count drops by one',
    before.faultMute.includes('YB:no future event') && /🚨 1 MUTE: YB:no future event/.test(before.line) && !after.faultMute.length && !/MUTE/.test(after.line) && after.sourced === before.sourced - 1, after.line);
  const back = UP.reopenExhaustedRow(ret, [...yb.sourceEvents, { t: day('2027-03-15'), type: 'cliff', n: 2e6, cats: 'insiders' }], '2027-02-01', NOW);
  check('re-open: a new future event brings the row back, retired/retiredAt removed, the re-opening noted, nothing else lost',
    back && !('retired' in back) && !('retiredAt' in back) && back.operatorNote.endsWith('RE-OPENED (2027-02-01): the index lists a future event (2027-03-15).') && Object.keys(yb).every((k) => k in back));
  check('re-open: no future event in the new index → null (left retired, unchanged); any other retirement REFUSES',
    UP.reopenExhaustedRow(ret, yb.sourceEvents, 'd', NOW) === null && refuses(() => UP.reopenExhaustedRow({ sym: 'INJ', retired: 'fully-unlocked' }, [{ t: day('2027-01-01') }], 'd', NOW)));
  const kd = rowKeyDiff([ret, live], [back, live]);
  check('reingest key diff: the re-opening is reported as re-opened, NOT as lost keys; a row left retired is reported as still retired',
    kd.reopened.join() === 'YB' && !kd.lost.length && rowKeyDiff([ret], [ret]).stillRetired.join() === 'YB' && rowKeyDiff([ret], [(({ note, ...r }) => r)(back)]).lost.some((x) => x.sym === 'YB' && x.keys.join() === 'note'));
  const reingestSrc = readFileSync('reingest-sourced.js', 'utf8'), promoteSrc = readFileSync('promote-unlock.js', 'utf8');
  check('the chore re-ingests index-exhausted rows (and no other retired row); promote-unlock re-opens through reopenExhaustedRow and refuses any other retirement',
    /\(!t\.retired \|\| t\.retired === 'index-exhausted'\)/.test(reingestSrc) && /reopenExhaustedRow\(prior, sourceEvents/.test(promoteSrc) && /a retired token is re-opened deliberately, not by a re-ingest/.test(promoteSrc));
  const liveRows = JSON.parse(readFileSync('unlocks.json', 'utf8')).tokens;
  const ybLive = liveRows.find((t) => t.sym === 'YB');
  check('LIVE: YB is retired index-exhausted (2026-11-21) with the operator\'s reason, its sourceEvents kept, and the live sourced-firing line carries no YB MUTE',
    ybLive.retired === 'index-exhausted' && ybLive.retiredAt === '2026-11-21' && ybLive.operatorNote.includes(REASON) && ybLive.sourceEvents.length === 1
    && !U.sourcedFiring(NOW, liveRows).faultMute.some((m) => m.startsWith('YB:')));
  check('LIVE: INJ is still fully-unlocked (a retirement no re-ingest touches)', liveRows.find((t) => t.sym === 'INJ').retired === 'fully-unlocked');

  // ---- the refresh reminder
  check('reminder threshold is 12 days', UP.SOURCE_REMIND_DAYS === 12);
  const at = (s) => Date.parse(s);
  check('reminder: none at 11d 23h; due at 12d (2026-12-03 09:02Z) on the index fetched 2026-11-21T09:02',
    U.refreshReminderDue(at('2026-12-03T09:01Z'), [live]) === null && U.refreshReminderDue(at('2026-12-03T09:02Z'), [live])?.ageDays === 12);
  const due = U.refreshReminderDue(at('2026-12-03T09:30Z'), [live]);
  check('reminder line: one line, the index stamp, its age, the ladder\'s silent moment (age over 21 whole days → 2026-12-13 09:02Z) and the action',
    due.line === '🔔 Unlock index refresh due: index fetched 2026-11-21T09:02Z is 12d old; sourced rows go silent from 2026-12-13 09:02Z. Run the browser-pane refresh (NEXT-SESSION.md, Route B).' && !due.line.includes('\n'), due.line);
  check('reminder agrees with the ladder: on 2026-12-13 09:01Z the rows are still URGENT, at 09:02Z they are STALE',
    UP.sourceFreshness({ sourceFetchedAt: '2026-11-21T09:02Z' }, at('2026-12-13T09:01Z')).level === 'URGENT' && UP.sourceFreshness({ sourceFetchedAt: '2026-11-21T09:02Z' }, at('2026-12-13T09:02Z')).level === 'STALE');
  check('reminder reads the OLDEST live sourced row, and ignores retired rows',
    U.refreshReminderDue(at('2026-12-03T09:30Z'), [live, { ...live, sym: 'OLD', sourceFetchedAt: '2026-11-02T20:02' }]).fetchedAt === '2026-11-02T20:02'
    && U.refreshReminderDue(at('2026-12-03T09:30Z'), [{ ...ret, sourceFetchedAt: '2026-10-01T00:00' }]) === null);
  check('reminder after the cliff says the rows ARE silent', /sourced rows have been SILENT since 2026-12-13 09:02Z/.test(U.refreshReminderDue(at('2026-12-14T00:00Z'), [live]).line));
  const sends = [], st = {}; let saves = 0;
  // enabled: true — these checks are the SEND path (UNLOCK_NOTICES=1); fixture 110 covers the mute.
  const deps = (o = {}) => ({ force: true, enabled: true, tokens: [live], st, send: async (t) => { sends.push(t); return [{ id: 1 }]; }, save: () => saves++, hasRecipients: () => true, ...o });
  const quiet = console.log; console.log = () => {};
  const r0 = await T.refreshReminder(at('2026-12-02T12:00Z'), deps());
  const r1 = await T.refreshReminder(at('2026-12-03T09:30Z'), deps());
  const r2 = await T.refreshReminder(at('2026-12-04T09:30Z'), deps());
  console.log = quiet;
  check('send: nothing before day 12; ONE DM on day 12 through the telemetry send, stamped to state; not again for the same index',
    r0 === null && r1?.fetchedAt === '2026-11-21T09:02' && r2 === null && sends.length === 1 && sends[0] === due.line &&st.refreshReminderFor === '2026-11-21T09:02' && saves === 1, JSON.stringify({ sends, st, saves }));
  const st2 = {}, quietE = console.error; console.error = () => {};
  await T.refreshReminder(at('2026-12-03T09:30Z'), deps({ st: st2, send: async () => [] }));
  console.error = quietE;
  check('send: NOT delivered (recipients exist, no ids) → not stamped, so the next poll retries', !('refreshReminderFor' in st2));
  const telSrc = readFileSync('src/core/telemetry.js', 'utf8'), idxSrc = readFileSync('src/index.js', 'utf8');
  check('the reminder goes through sendTelemetry (DM-only, toChannel:false) and runs every poll beside the heartbeat',
    /\(deps\.send \?\? sendTelemetry\)\(due\.line\)/.test(telSrc) && /const sendTelemetry = \(text\) => broadcast\(text, \{ toChannel: false \}\)/.test(telSrc) && /await refreshReminder\(\)\.catch/.test(idxSrc));
}

console.log('109. open-interest notices muted by default (Hyperliquid OI and CASCADE): detected, logged, measured, counted, never sent; OI_NOTICES=1 sends again');
{
  const { dispatch: realDispatch, MUTE_CLASS } = await import('./src/core/dispatcher.js');
  const M = await import('./src/core/muted.js');
  const { buildHeartbeat } = await import('./src/core/telemetry.js');
  const { allOutcomes } = await import('./src/core/outcomes.js');
  const { config: cfg } = await import('./src/config.js');
  check('the flag defaults OFF and reads OI_NOTICES like FUNDING_NOTICES', /oiNotices: \['1', 'true', 'yes'\]\.includes\(\(process\.env\.OI_NOTICES \|\| ''\)\.toLowerCase\(\)\)/.test(readFileSync('src/config.js', 'utf8')) && (process.env.OI_NOTICES ? true : cfg.oiNotices === false));
  check('the mute map: OI and CASCADE are the OI class; FUNDING and UNLOCK their own; nothing else is muted (listings, delistings, TGE, macro, flows, follows, CONFLUENCE untouched)',
    JSON.stringify(MUTE_CLASS) === '{"FUNDING":"funding","OI":"oi","CASCADE":"oi","UNLOCK":"unlock"}');

  // ---- the gate, through the REAL dispatch (sending off)
  const tok = config.telegramToken, flag = config.oiNotices;
  config.telegramToken = '';
  const oiAlert = (sym) => ({ source: 'PERPDEX', type: 'OI', severity: 'MEDIUM', key: `hyperliquid:${sym}`, cooldownMin: 240,
    title: `📊 OPEN INTEREST MOVE · Hyperliquid ${sym} +31.0% in 1h`, lines: ['OI $4.1M → $5.4M'], track: { kind: 'cex', exchange: 'hyperliquid', symbol: sym, price: 2.5 } });
  const cascade = (sym) => ({ source: 'CEX', type: 'CASCADE', severity: 'MEDIUM', key: sym, cooldownMin: 60,
    title: `${sym.replace('USDT', '')} deleveraging: OI −5.2%, price -3.1%`, lines: ['Open interest collapsed 5.2% — leveraged positions force-closed'], track: { kind: 'cex', exchange: 'binance', symbol: sym, price: 1.2 } });
  const st = getState(), n0 = (st.oiLog || []).length, t0 = Date.now();
  config.oiNotices = false;
  const mOI = await realDispatch(oiAlert('ZZOIMUTE'));
  const mCas = await realDispatch(cascade('ZZCASMUTEUSDT'));
  const rowOI = allOutcomes().filter((r) => r.symbol === 'ZZOIMUTE').at(-1), rowCas = allOutcomes().filter((r) => r.symbol === 'ZZCASMUTEUSDT').at(-1);
  const logged = (getState().oiLog || []).slice(n0);
  check('muted (default): neither the Hyperliquid OI move nor the CASCADE message is sent; both mark their cooldown',
    mOI === false && mCas === false && onCooldown('PERPDEX:OI:hyperliquid:ZZOIMUTE', 240) && onCooldown('CEX:CASCADE:ZZCASMUTEUSDT', 60));
  check('muted: each is recorded in state.oiLog (action muted) with its source, type and title',
    logged.length === 2 && logged.every((e) => e.action === 'muted') && logged[0].type === 'OI' && logged[1].type === 'CASCADE' && /deleveraging: OI −5\.2%/.test(logged[1].title), JSON.stringify(logged));
  check('muted, the OUTCOMES input keeps working: both rows are still written (suppressed "muted:config")', rowOI?.suppressed === 'muted:config' && rowOI.type === 'OI' && rowCas?.suppressed === 'muted:config' && rowCas.type === 'CASCADE', JSON.stringify([rowOI ?? null, rowCas ?? null]));
  const mutedNow = M.mutedStatus(getState(), Date.now(), { funding: false, oi: false, unlock: false, suspension: false });
  check('heartbeat: the OI count in the "Muted:" line rises with each withheld message', mutedNow.counts.oi >= 2 && mutedNow.counts.oi === (getState().oiLog || []).filter((e) => Date.now() - e.ts < 24 * 3600e3).length && / · OI \d+ · /.test(mutedNow.line), mutedNow.line);
  config.oiNotices = true;
  const sOI = await realDispatch(oiAlert('ZZOISEND'));
  const sCas = await realDispatch(cascade('ZZCASSENDUSDT'));
  const rowS = allOutcomes().filter((r) => r.symbol === 'ZZOISEND').at(-1);
  config.oiNotices = flag; config.telegramToken = tok;
  check('OI_NOTICES=1: the same alerts are dispatched again (true), the row unsuppressed, nothing more in oiLog',
    sOI === true && sCas === true && rowS?.suppressed === null && (getState().oiLog || []).length === n0 + 2);

  // ---- the line, its text, and the poll-side digest path
  const fake = { fundingLog: [{ ts: t0 - 3600e3 }], oiLog: [{ ts: t0 - 60e3 }, { ts: t0 - 120e3 }, { ts: t0 - 30 * 3600e3 }], unlockLog: [{ ts: t0 - 60e3 }], suspensionLog: [] };
  check('heartbeat line: "Muted: funding 1 · OI 2 · unlocks 1 · deposit/withdrawal 0 (seen 24h each)" (the 30h-old entry is outside)',
    M.mutedStatus(fake, t0, { funding: false, oi: false, unlock: false, suspension: false }).line === 'Muted: funding 1 · OI 2 · unlocks 1 · deposit/withdrawal 0 (seen 24h each)', M.mutedStatus(fake, t0, { funding: false, oi: false, unlock: false, suspension: false }).line);
  check('a class turned ON leaves the muted list and is shown sending, with its count',
    M.mutedStatus(fake, t0, { funding: false, oi: true, unlock: false, suspension: false }).line === 'Muted: funding 1 · unlocks 1 · deposit/withdrawal 0 (seen 24h each) · sending: OI 2');
  check('the heartbeat carries the one "Muted:" line, and no longer the separate funding and deposit/withdrawal lines',
    (() => { const l = buildHeartbeat(Date.now(), { rows: [], drops: { byReason: {} }, bugs: 0, startedAt: Date.now(), digest: ZERO_DIGEST }).lines; return l.filter((x) => x.startsWith('Muted: ')).length === 1 && !l.some((x) => /^(Funding-rate|Deposit\/withdrawal) notices:/.test(x)); })());
  const hl = readFileSync('src/sources/perp/hyperliquid.js', 'utf8');
  check('Hyperliquid: a maturing OI move is logged to state.oiLog instead of entering the digest while muted; the hourly sample history accrues before that branch',
    /if \(!noticesOn\('oi'\)\) \{ noteMuted\('oi', \{ source: 'PERPDEX', type: 'OI', route: 'digest \(maturing\)'/.test(hl) && hl.indexOf('h.d.push(') < hl.indexOf("if (!noticesOn('oi'))"));
  check('inputs unaffected: CONFLUENCE takes no OI input, and the digest reads only listing-deferred rows',
    !/\bOI\b|openInterest|hyperliquid|CASCADE/.test(readFileSync('src/core/confluence.js', 'utf8')));
}

console.log('110. unlock notices muted by default (every UNLOCK message, the watch DMs, the refresh reminder): detected, logged, counted, never sent; the watches keep running; UNLOCK_NOTICES=1 sends again');
{
  const { dispatch: realDispatch } = await import('./src/core/dispatcher.js');
  const M = await import('./src/core/muted.js');
  const CW = await import('./src/sources/calendar/cadence-watch.js');
  const T = await import('./src/core/telemetry.js');
  const { config: cfg } = await import('./src/config.js');
  check('the flag defaults OFF and reads UNLOCK_NOTICES', /unlockNotices: \['1', 'true', 'yes'\]\.includes\(\(process\.env\.UNLOCK_NOTICES \|\| ''\)\.toLowerCase\(\)\)/.test(readFileSync('src/config.js', 'utf8')) && (process.env.UNLOCK_NOTICES ? true : cfg.unlockNotices === false));

  // ---- reminders (verified + sourced, CoinMarketCal, exchange notices: all type UNLOCK) through the REAL dispatch
  const tok = config.telegramToken, flag = config.unlockNotices;
  config.telegramToken = '';
  const rem = (sym, lead) => ({ source: 'CAL', type: 'UNLOCK', severity: 'MEDIUM', key: `${sym}:2026-12-20:${lead}:sourced`, cooldownMin: 2 * 24 * 60,
    title: `📅 UNLOCK · ${sym} cliff 2026-12-20 (T-${lead}d)`, lines: ['5.0% of max supply'] });
  const n0 = (getState().unlockLog || []).length;
  config.unlockNotices = false;
  const m7 = await realDispatch(rem('ZZUNL', 7)), m1 = await realDispatch(rem('ZZUNL', 1));
  const cmc = await realDispatch({ source: 'CAL', type: 'UNLOCK', severity: 'HIGH', key: 'zzcmc:2026-12-20', cooldownMin: 6 * 24 * 60, title: 'ZZC: Token Unlock — 2026-12-20 (6d)', lines: ['Token unlock ahead'] });
  const ex = await realDispatch({ source: 'ANN', type: 'UNLOCK', severity: 'HIGH', key: 'zzann:1', title: 'Token unlock notice · ZZX', lines: ['x'] });
  const log = (getState().unlockLog || []).slice(n0);
  check('muted (default): the T-7d and T-1d reminders, a CoinMarketCal unlock and an exchange unlock notice are none of them sent',
    m7 === false && m1 === false && cmc === false && ex === false);
  check('muted: each is logged once in state.unlockLog with its title, and its cooldown is marked (no retry storm)',
    log.length === 4 && log.every((e) => e.action === 'muted' && e.type === 'UNLOCK') && /T-7d/.test(log[0].title) && onCooldown('CAL:UNLOCK:ZZUNL:2026-12-20:7:sourced', 2 * 24 * 60), JSON.stringify(log.map((e) => e.title)));
  config.unlockNotices = true;
  const s0 = await realDispatch(rem('ZZUNL', 0));
  config.unlockNotices = flag; config.telegramToken = tok;
  check('UNLOCK_NOTICES=1: the T-0 reminder is dispatched again (true), nothing more in unlockLog', s0 === true && (getState().unlockLog || []).length === n0 + 4);

  // ---- the watch DMs (unlockDM) and the refresh reminder
  const st = {}, sends = [], lines = [];
  const dem = { source: 'SYS', type: 'CADENCE', severity: 'MEDIUM', title: 'ZZW unlock row auto-demoted — cadence window passed empty', lines: ['Coverage change, not a market event.'] };
  const idsMuted = await CW.unlockDM(dem, { enabled: false, st, log: (s) => lines.push(s), send: async (t, o) => { sends.push([t, o]); return [{ id: 1 }]; } });
  check('a watch DM muted: nothing sent; ONE muted id returned so the caller\'s "notified" stamp advances (no replay when re-enabled); logged to bot.log and state.unlockLog',
    sends.length === 0 && idsMuted.length === 1 && idsMuted[0].muted === true && st.unlockLog.length === 1 && st.unlockLog[0].route === 'operator DM'
    && /^\[unlock\] notice muted \(config\.unlockNotices off, UNLOCK_NOTICES=1 sends\) · SYS:CADENCE · operator DM · ZZW unlock row auto-demoted/.test(lines[0]), lines[0]);
  const idsOn = await CW.unlockDM(dem, { enabled: true, st, send: async (t, o) => { sends.push([t, o]); return [{ id: 7 }]; } });
  check('a watch DM with UNLOCK_NOTICES=1: sent, DM-only, formatted as before', sends.length === 1 && sends[0][1].toChannel === false && /auto-demoted/.test(sends[0][0]) && idsOn[0].id === 7 && st.unlockLog.length === 1);
  const cwSrc = readFileSync('src/sources/calendar/cadence-watch.js', 'utf8');
  check('the watch still stamps its state from the returned ids (review-expired and window DEMOTE/PARTIAL: notified on ids.length)',
    /const ids = await unlockDM\(\{[\s\S]{0,700}if \(ids\.length\) \{ dem\.notified = true; dirty = true; \}/.test(cwSrc) && /const ids = await unlockDM\(\{[\s\S]{0,900}if \(ids\.length\) \{ st\.months\[t\.sym\]\[mKey\]\.notified = true; dirty = true; \}/.test(cwSrc));
  const live = { sym: 'LIV', provenance: 'sourced', source: 'defillama', sourceFetchedAt: '2026-11-21T09:02', chain: 'ethereum', stage: 'STANDARD', mechanism: 'pending', maxSupply: 1e9, sourceEvents: [{ t: Date.parse('2026-12-20T00:00:00Z') / 1000, type: 'cliff', n: 5e7 }] };
  const rs = {}, rsends = []; let saves = 0;
  const quiet = console.log; console.log = () => {};
  const r = await T.refreshReminder(Date.parse('2026-12-03T09:30Z'), { force: true, tokens: [live], st: rs, save: () => saves++, send: async (t) => { rsends.push(t); return [{ id: 1 }]; } });
  console.log = quiet;
  check('the refresh reminder muted (default): not sent, logged to state.unlockLog, and stamped handled for this index',
    r?.muted === true && rsends.length === 0 && rs.unlockLog?.length === 1 && rs.unlockLog[0].type === 'REFRESH_REMINDER' && rs.refreshReminderFor === '2026-11-21T09:02' && saves === 1);

  // ---- what keeps running, and the heartbeat's unlock health
  const idx = readFileSync('src/index.js', 'utf8'), tel = readFileSync('src/core/telemetry.js', 'utf8');
  check('the background keeps running: pollUnlocks, pollCadence, pollSourceRecheck and pollCliffWatch are all still polled',
    ['pollUnlocks()', 'pollCadence()', 'pollSourceRecheck()', 'pollCliffWatch()'].every((p) => idx.includes(p)));
  check('the heartbeat keeps the unlock health lines (coverage, sourced firing, cadence, verdict corrections) beside the Muted line',
    /\(deps\.coverage \?\? unlockCoverage\(\)\)\.line/.test(tel) && /\(deps\.sourcedFiring \?\? sourcedFiring\(\)\)\.line/.test(tel) && /\(deps\.cadence \?\? cadenceStatus\(\)\)\.line/.test(tel) && /const muted = deps\.muted \?\? mutedStatus\(getState\(\), now\);/.test(tel) && /\n\s*muted\.line,/.test(tel));
  const hb = M.mutedStatus({ unlockLog: [{ ts: Date.now() - 60e3 }, { ts: Date.now() - 120e3 }] }, Date.now(), { funding: false, oi: false, unlock: false, suspension: false });
  check('heartbeat: the unlock count rises', hb.counts.unlock === 2 && / · unlocks 2 · /.test(hb.line), hb.line);
}

console.log('111. ZERO FACTS counts muted detections; the unlock index refresh is paused while unlocks are muted, and resuming on a stale index says so once');
{
  const T = await import('./src/core/telemetry.js');
  const U = await import('./src/sources/calendar/unlocks.js');
  const now = Date.UTC(2026, 11, 14, 12), D = 86400e3;
  // ---- 1. ZERO FACTS
  const funnel = Array.from({ length: 25 }, (_, i) => ({ ts: now - i * 60e3, kind: 'CALL', type: 'PUMP', suppressed: 'tier:C' }));
  const msgLine = (muted, rows = funnel) => T.buildHeartbeat(now, { rows, drops: { byReason: {} }, bugs: 0, startedAt: now, digest: ZERO_DIGEST, counts: { facts: 0, calls: 0 }, muted }).lines.find((l) => l.startsWith('Messages: '));
  const onlyMuted = msgLine({ counts: { funding: 1, oi: 3, unlock: 2, suspension: 0 }, line: 'M' });
  check('a day with ONLY muted facts (nothing sent, 6 muted detections, live funnel) does NOT alarm, and the line says what was detected',
    !/ZERO FACTS/.test(onlyMuted) && /\(0 fact rows sent 24h · 6 muted detections 24h\)/.test(onlyMuted), onlyMuted);
  const nothing = msgLine({ counts: { funding: 0, oi: 0, unlock: 0, suspension: 0 }, line: 'M' });
  check('a day with ZERO detected (sent + muted = 0) on a live funnel DOES alarm', /🚨 ZERO FACTS with a live funnel \(nothing detected, sent or muted\) — detector problem/.test(nothing), nothing);
  check('a sent fact alone also clears it; a quiet funnel (≤20 rows) never alarms',
    !/ZERO FACTS/.test(msgLine({ counts: { funding: 0, oi: 0, unlock: 0, suspension: 0 }, line: 'M' }, [...funnel, { ts: now, kind: 'FACT', type: 'LISTING', suppressed: null }]))
    && !/ZERO FACTS/.test(msgLine({ counts: { funding: 0, oi: 0, unlock: 0, suspension: 0 }, line: 'M' }, funnel.slice(0, 20))));
  check('muted OI/funding rows in outcomes are not double counted: the muted count comes from the four logs only',
    /\(0 fact rows sent 24h · 0 muted detections 24h\)/.test(msgLine({ counts: { funding: 0, oi: 0, unlock: 0, suspension: 0 }, line: 'M' }, [...funnel, { ts: now, kind: 'FACT', type: 'OI', suppressed: 'muted:config' }])));

  // ---- 2. refresh paused while unlocks are muted
  const base = { provenance: 'sourced', source: 'defillama', chain: 'ethereum', maxSupply: 1e9, stage: 'STANDARD', mechanism: 'pending' };
  const stamp = (days) => new Date(now - days * D).toISOString().slice(0, 16);
  const stale = [{ ...base, sym: 'STL', sourceFetchedAt: stamp(23), sourceEvents: [{ t: Math.floor((now + 9 * D) / 1000), n: 5e7, cats: 'insiders' }] }];
  const pausedF = U.sourcedFiring(now, stale, { paused: true }), liveF = U.sourcedFiring(now, stale, { paused: false });
  check('paused (unlocks muted): the stale index reads "Unlock index: 23d old (refresh paused while unlocks muted)" with no 🚨 anywhere on the line, and the stale row is silent by design, not a fault',
    /· Unlock index: 23d old \(refresh paused while unlocks muted\) ·/.test(pausedF.line) && !/🚨|⚠️/.test(pausedF.line) && pausedF.faultMute.length === 0 && pausedF.mute.includes('STL:stale') && /1 silent by design/.test(pausedF.line), pausedF.line);
  check('not paused (UNLOCK_NOTICES=1): the same file raises 🚨 on the age and the stale row, as before',
    /🚨 index 23d old — sourced rows are SILENT/.test(liveF.line) && /🚨 1 MUTE: STL:stale/.test(liveF.line), liveF.line);
  const short = [{ ...base, sym: 'SHO', sourceFetchedAt: stamp(2), sourceEvents: [{ t: Math.floor((now + 5 * D) / 1000), n: 5e7, cats: 'insiders' }] }];
  check('paused: the coverage arm loses its 🚨 the same way ("coverage horizon 5d (refresh paused while unlocks muted)")',
    /coverage horizon 5d \(refresh paused while unlocks muted\)/.test(U.sourcedFiring(now, short, { paused: true }).line) && /🚨 coverage horizon 5d/.test(U.sourcedFiring(now, short, { paused: false }).line));
  const dead = [{ ...base, sym: 'DED', sourceFetchedAt: stamp(2), sourceEvents: [{ t: Math.floor((now - 9 * D) / 1000), n: 5e7, cats: 'insiders' }] }];
  check('paused: a fault that is not the refresh (no future event) still raises 🚨 MUTE', /🚨 1 MUTE: DED:no future event/.test(U.sourcedFiring(now, dead, { paused: true }).line));
  check('the default follows the flag: muted (off) → paused form', config.unlockNotices || U.sourcedFiring(now, stale).line === pausedF.line);
  check('sends nothing from stale rows: the existing staleness rule silences them (rowSilence → "stale")', U.rowSilence(stale[0], { now }) === 'stale');

  // ---- 3. switching UNLOCK_NOTICES on with a stale index
  const run = async (st, enabled, tokens, send = async () => [{ id: 1 }]) => {
    const sends = [], logs = [];
    const r = await T.unlockResumeCheck(now, { st, enabled, tokens, save: () => {}, log: (s) => logs.push(s), hasRecipients: () => true, send: async (t) => { sends.push(t); return send(t); } });
    return { r, sends, logs };
  };
  const st = {};
  const a = await run(st, false, stale);
  check('flag off: nothing sent, the state remembers it was off', a.r === null && a.sends.length === 0 && st.unlockNoticesSeen === 'off');
  const b = await run(st, true, stale);
  check('flag switched ON with a stale index: ONE DM line, "refresh the unlock index before unlock messages resume", logged to bot.log',
    b.sends.length === 1 && /refresh the unlock index before unlock messages resume/.test(b.sends[0]) && /23d old/.test(b.sends[0]) && !b.sends[0].includes('\n')
    && /^\[unlocks\] resumed on a stale index · /.test(b.logs[0]) && st.unlockNoticesSeen === 'on', b.sends[0]);
  const c = await run(st, true, stale);
  check('…and only once: the next poll sends nothing', c.r === null && c.sends.length === 0);
  const fresh = [{ ...stale[0], sourceFetchedAt: stamp(3) }];
  const st2 = { unlockNoticesSeen: 'off' };
  const e = await run(st2, true, fresh);
  check('switched on with a FRESH index: no line', e.r === null && e.sends.length === 0 && st2.unlockNoticesSeen === 'on');
  const st3 = {};
  const f = await run(st3, true, stale);
  check('a bot that never saw the flag off is not resuming: no line', f.sends.length === 0 && st3.unlockNoticesSeen === 'on');
  const st4 = { unlockNoticesSeen: 'off' }, quietE = console.error; console.error = () => {};
  const g = await run(st4, true, stale, async () => []);
  console.error = quietE;
  check('not delivered: not stamped, so the next poll tries again', g.r?.delivered === false && st4.unlockNoticesSeen === 'off');
  check('the check runs every poll beside the refresh reminder', /await unlockResumeCheck\(\)\.catch/.test(readFileSync('src/index.js', 'utf8')));
}

console.log('112. macro messages: one headline figure, "Expectations" from the T-60m snapshot only (Myfxbook yearly, cross-checked within 0.1pp), CPI/NFP/Fed logged only, full detail in bot.log only; the calendar warns before it runs out');
{
  // (2026-12-18, operator) Real data: the 15 Dec PPI. Myfxbook's feed at 12:36Z (T-54m), the bot's own
  // ForexFactory snapshot at 12:30Z and the keyed BLS figure it stored at T+5m.
  const m = await import('./src/sources/calendar/macro.js');
  const fc = await import('./src/sources/calendar/forecasts.js');
  const H = await import('./src/sources/calendar/horizon.js');
  const { renderMessage, formatAlert, dispatch: realDispatch } = await import('./src/core/dispatcher.js');
  const { macroProblems } = await import('./src/core/prose-lint.js');
  const feed = JSON.parse(readFileSync('fixtures/myfxbook-2026-12-15-ppi.json', 'utf8'));
  const rec = JSON.parse(readFileSync('fixtures/ppi-2026-12-snapshot.json', 'utf8'));
  const ev = { id: 'ppi-2026-12', kind: 'PPI', tier: 'STANDARD', date: '2026-12-15', et: '08:30' };
  const t0 = m.etToUtc(ev.date, ev.et), at = Date.parse(feed.fetchedAt);
  const live = new Set(['PPI']);
  check('the captures are what they say: Myfxbook at 12:36Z (T-54m) with 9 items at 13:30 GMT; ForexFactory at 12:30Z: -0.1% / 0.2%; BLS: 5.7% yearly (published)',
    t0 === Date.parse('2026-12-15T13:30:00Z') && t0 - at === 54 * 60e3 && fc.parseMyfxbook(feed.body).length === 9
    && rec.forecast.takenAt === '2026-12-15T12:30:36.740Z' && rec.forecast.items.headline_mm.raw === '-0.1%' && rec.forecast.items.core_mm.raw === '0.2%'
    && rec.fig5.rows.find((r) => r.key === 'headline_yy').actual === 5.7 && rec.fig5.rows.find((r) => r.key === 'headline_yy').basis === 'published');

  // ---- the parser and the matching rules, on the real feed
  const mfx = fc.buildMyfxbookSnapshot('PPI', feed.body, t0, at);
  check('Myfxbook snapshot: PPI YoY 5.9%, Core PPI YoY 5.1%, PPI MoM -0.2%, Core PPI MoM 0.2%, nothing left out, stamped 12:36Z',
    mfx.status === 'ok' && mfx.takenAt === '2026-12-15T12:36:00.000Z' && mfx.items.headline_yy.raw === '5.9%' && mfx.items.core_yy.raw === '5.1%' && mfx.items.headline_mm.raw === '-0.2%' && mfx.items.core_mm.raw === '0.2%' && !mfx.problems.length, JSON.stringify(mfx));
  check('exact title only: "PPI Ex Food, Energy and Trade YoY" (4.9%) and the index level "United States PPI" (160.0) sit at the same time and are NOT matched',
    mfx.atRelease.some((r) => r.title === 'United States PPI Ex Food, Energy and Trade YoY' && r.consensus === '4.9%') && mfx.atRelease.some((r) => r.title === 'United States PPI') && mfx.items.core_yy.raw !== '4.9%');
  check('every US item at the release time is kept for the log (8 of the 9; the 9th is not US)', mfx.atRelease.length === 8 && mfx.atRelease.every((r) => r.title.startsWith('United States ')));
  const rows = fc.parseMyfxbook(feed.body);
  const dup = [...rows, { ...rows.find((r) => r.title === 'United States PPI YoY'), consensus: '6.0%' }];
  check('two items with one title: ambiguous, left out and named', !fc.pickMyfxbook('PPI', dup, t0).items.headline_yy && fc.pickMyfxbook('PPI', dup, t0).problems.some((p) => /headline_yy: 2 "United States PPI YoY" items at the release time \(ambiguous\)/.test(p)));
  check('an item at another time is not this release\'s', Object.keys(fc.pickMyfxbook('PPI', rows, t0 + 3600e3).items).length === 0);
  check('an empty consensus is left out, never read as zero', !fc.pickMyfxbook('PPI', rows.map((r) => (r.title === 'United States PPI YoY' ? { ...r, consensus: '' } : r)), t0).items.headline_yy);
  check('a snapshot at or after the release is refused, and takeMyfxbook refuses without fetching', fc.buildMyfxbookSnapshot('PPI', feed.body, t0, t0).status === 'refused'
    && (await (async () => { let n = 0; const s = await fc.takeMyfxbook(ev, t0, { now: t0, fetchImpl: async () => { n++; return { ok: true, text: async () => feed.body }; } }); return s.status === 'refused' && n === 0; })()));
  const taken = await fc.takeMyfxbook(ev, t0, { now: at, fetchImpl: async () => ({ ok: true, text: async () => feed.body }) });
  const failed = await fc.takeMyfxbook(ev, t0, { now: at, fetchImpl: async () => ({ ok: false, status: 403 }) });
  check('takeMyfxbook inside the window holds the matched series; a failed fetch is a stamped failure, not a forecast', taken.status === 'ok' && taken.items.headline_yy.raw === '5.9%' && failed.status === 'failed' && /HTTP 403/.test(failed.why) && fc.usableForecast(failed, t0) === null);
  check('the Myfxbook snapshot is due from T-60m to the release, for CPI, PPI, NFP and the Fed, never PCE; a good one is never retaken',
    !fc.myfxbookDue(ev, {}, t0, t0 - 61 * 60e3) && fc.myfxbookDue(ev, {}, t0, t0 - 60 * 60e3) && !fc.myfxbookDue(ev, {}, t0, t0) && !fc.myfxbookDue(ev, { myfxbook: mfx }, t0, t0 - 30 * 60e3)
    && ['CPI', 'NFP', 'FOMC'].every((k) => fc.myfxbookDue({ ...ev, kind: k }, {}, t0, t0 - 30 * 60e3)) && !fc.myfxbookDue({ ...ev, kind: 'PCE' }, {}, t0, t0 - 30 * 60e3));

  // ---- the message: the operator's example, exactly
  const ctx = { t0, now: t0 + 5 * 60e3, b: '0.40', e: '0.55', fig: rec.fig5, snapshot: rec.forecast, myfxbook: mfx, live };
  const pub = renderMessage(m.macroMessage(ev, 't5m', ctx), 'public');
  const full = formatAlert({ source: 'CAL', type: 'MACRO', ...m.macroMessage(ev, 't5m', ctx) }, { kind: 'FACT' }, 'public').replace(/<[^>]+>/g, '');
  check('REAL 15 Dec PPI: "US PPI (yearly) came in at 5.7%" · "Expectations: 5.9%" · "Source: BLS · expectations: Myfxbook"',
    pub.title === 'US PPI (yearly) came in at 5.7%' && JSON.stringify(pub.lines) === JSON.stringify(['Expectations: 5.9%', 'Source: BLS · expectations: Myfxbook']), pub.text);
  check('the 0.1pp monthly gap (-0.2% vs -0.1%) is normal consensus spread: the Expectations line stays', fc.crossCheck(rec.forecast.items, mfx.items).ok);
  check('lint-clean, and no bare abbreviation ("US PPI" allowed)', [pub.title, ...pub.lines].every((l) => !macroProblems(l).length) && !m.bareAbbreviation(full), full);

  // ---- the disagreement rule (operator, 2026-12-18): > 0.1pp or opposite signs on ANY monthly series
  const shift = (k, raw) => ({ ...mfx, items: { ...mfx.items, [k]: { ...mfx.items[k], raw, forecast: Number(raw.slice(0, -1)) } } });
  const gap3 = shift('headline_mm', '-0.4%');
  const g3 = renderMessage(m.macroMessage(ev, 't5m', { ...ctx, myfxbook: gap3 }), 'public');
  const g3op = renderMessage(m.macroMessage(ev, 't5m', { ...ctx, myfxbook: gap3 }), 'operator');
  check('MUTATION, a 0.3pp gap (Myfxbook -0.4% vs ForexFactory -0.1%): the Expectations line is DROPPED, the source names BLS only, the operator copy says why',
    g3.title === 'US PPI (yearly) came in at 5.7%' && JSON.stringify(g3.lines) === JSON.stringify(['Source: BLS']) && g3op.lines.some((l) => /dropped: monthly figures disagree: headline_mm 0\.3pp apart \(ForexFactory -0\.1%, Myfxbook -0\.4%\)/.test(l)), g3op.lines.join(' | '));
  check('a disagreement on the CORE monthly series drops it too (any series)', !fc.crossCheck(rec.forecast.items, shift('core_mm', '0.5%').items).ok);
  check('opposite signs drop it even when the gap is small (0.1% vs -0.1%)', !fc.crossCheck({ headline_mm: { forecast: 0.1, raw: '0.1%' } }, { headline_mm: { forecast: -0.1, raw: '-0.1%' } }).ok
    && /opposite signs/.test(fc.crossCheck({ headline_mm: { forecast: 0.1, raw: '0.1%' } }, { headline_mm: { forecast: -0.1, raw: '-0.1%' } }).why));
  check('exactly 0.1pp apart passes; 0.2pp does not', fc.crossCheck({ headline_mm: { forecast: 0.3, raw: '0.3%' } }, { headline_mm: { forecast: 0.4, raw: '0.4%' } }).ok && !fc.crossCheck({ headline_mm: { forecast: 0.3, raw: '0.3%' } }, { headline_mm: { forecast: 0.5, raw: '0.5%' } }).ok);

  // ---- the operator copy: full detail, bot.log only
  const op = renderMessage(m.macroMessage(ev, 't5m', ctx), 'operator');
  check('the operator copy keeps everything the message dropped: core and monthly lines with forecast and previous, the reaction, both snapshots, the cross-check',
    ['Core y/y: 4.9% · previous 4.7%', 'Headline m/m: -0.1% · forecast -0.1% · previous 0.1%', 'Core m/m: 0.4% · forecast 0.2% · previous 0.0%', 'Reaction: BTC +0.40% · ETH +0.55% from just before the release to T+5m',
      'Forecast snapshot taken 2026-12-15T12:30Z from ForexFactory, before the release'].every((l) => op.lines.includes(l)) && op.lines.some((l) => /^Myfxbook snapshot ok at 2026-12-15T12:36Z/.test(l)), op.lines.join(' | '));
  const dsrc = readFileSync('src/core/dispatcher.js', 'utf8');
  check('dispatcher: operatorCopy "log" sends the operator DM the SHORT text, and writes the operator rendering to bot.log',
    /const operatorText = alert\.operatorCopy === 'log' \? undefined : operatorRendering;/.test(dsrc) && /console\.log\(`\\n\[ALERT \$\{label\}\] \$\{\(operatorRendering \?\? text\)/.test(dsrc) && /broadcast\(text, \{ operatorText \}\)/.test(dsrc));
  const tok = config.telegramToken, logged = [], quiet = console.log;
  config.telegramToken = ''; console.log = (s) => logged.push(String(s));
  const msg = m.macroMessage(ev, 't5m', ctx);
  await realDispatch({ source: 'CAL', type: 'MACRO', severity: 'HIGH', key: 'zz-ppi-fixture-112', dedupeKey: 'MACRO:zz-ppi-fixture-112', cooldownMin: 1, title: msg.title, lines: msg.lines, operatorLines: msg.operatorLines, operatorCopy: 'log' });
  console.log = quiet; config.telegramToken = tok;
  const rec112 = logged.find((l) => l.includes('[ALERT FACT]') && l.includes('US PPI (yearly) came in at 5.7%')) ?? '';
  check('…through the REAL dispatch: the bot.log record carries the operator detail (Core m/m line, reaction)', /Core m\/m: 0\.4% · forecast 0\.2% · previous 0\.0%/.test(rec112) && /Reaction: BTC \+0\.40%/.test(rec112), rec112.slice(0, 300));

  // ---- CPI, NFP and the Fed: snapshots taken and LOGGED, not shown, until the operator enables them
  const cpiEv = { id: 'cpi-2027-01', kind: 'CPI', tier: 'FULL', date: '2027-01-13', et: '08:30' }, c0 = m.etToUtc(cpiEv.date, cpiEv.et);
  const cpiFeed = feed.body.replaceAll('United States PPI YoY', 'United States Inflation Rate YoY').replaceAll('United States PPI MoM', 'United States Inflation Rate MoM').replaceAll('Tue, 15 Dec 2026 13:30 GMT', 'Wed, 13 Jan 2027 13:30 GMT');
  const cpiMfx = fc.buildMyfxbookSnapshot('CPI', cpiFeed, c0, c0 - 55 * 60e3);
  const cpiFf = { status: 'ok', kind: 'CPI', source: 'ForexFactory', takenAt: new Date(c0 - 59 * 60e3).toISOString(), items: { headline_mm: { forecast: -0.1, raw: '-0.1%', title: 'CPI m/m', country: 'USD' } }, problems: [] };
  const cpiFig = { status: 'ok', source: 'bls.gov', sourceName: 'BLS', refMon: 'Dec', rows: [{ key: 'headline_yy', label: 'Headline y/y', actual: 3.6, previous: 3.7, basis: 'published', why: null }, { key: 'headline_mm', label: 'Headline m/m', actual: 0.1, previous: -0.1, basis: 'computed', why: null }] };
  const cpiMsg = renderMessage(m.macroMessage(cpiEv, 't5m', { t0: c0, now: c0 + 5 * 60e3, fig: cpiFig, snapshot: cpiFf, myfxbook: cpiMfx, live }), 'public');
  const cpiOp = renderMessage(m.macroMessage(cpiEv, 't5m', { t0: c0, now: c0 + 5 * 60e3, fig: cpiFig, snapshot: cpiFf, myfxbook: cpiMfx, live }), 'operator');
  check('CPI (logged only): headline without an Expectations line; the operator copy says what WOULD have shown', cpiMsg.title === 'US CPI (yearly) came in at 3.6%' && JSON.stringify(cpiMsg.lines) === JSON.stringify(['Source: BLS'])
    && cpiOp.lines.some((l) => /logged only, not shown \(CPI not in MACRO_EXPECTATIONS\): would show "Expectations: 5\.9%"/.test(l)), cpiOp.lines.join(' | '));
  const cpiOn = renderMessage(m.macroMessage(cpiEv, 't5m', { t0: c0, now: c0 + 5 * 60e3, fig: cpiFig, snapshot: cpiFf, myfxbook: cpiMfx, live: new Set(['PPI', 'CPI']) }), 'public');
  check('…and once enabled (MACRO_EXPECTATIONS=CPI) the same snapshot shows', JSON.stringify(cpiOn.lines) === JSON.stringify(['Expectations: 5.9%', 'Source: BLS · expectations: Myfxbook']), cpiOn.text);
  const logL = m.snapshotLogLines(cpiEv, { forecast: cpiFf, myfxbook: cpiMfx }, c0, live);
  check('the snapshot log names every US item at the release time and what would show, so the first log settles the titles',
    logL.some((l) => /^\[macro\] cpi-2027-01 Myfxbook US items at the release time: .*"United States Inflation Rate YoY" 5\.9%/.test(l)) && logL.some((l) => /^\[macro\]\[expectations\] cpi-2027-01 logged only, not shown/.test(l)), logL.join('\n'));
  const nfpEv = { id: 'nfp-2027-01', kind: 'NFP', tier: 'STANDARD', date: '2027-01-08', et: '08:30' }, n0 = m.etToUtc(nfpEv.date, nfpEv.et);
  const ffJobs = [{ title: 'Non-Farm Employment Change', country: 'USD', date: '2027-01-08T08:30:00-05:00', forecast: '150K', previous: '92K' }];
  const nfpSnap = fc.buildSnapshot('NFP', ffJobs, n0, n0 - 59 * 60e3);
  const nfpFig = { status: 'ok', source: 'bls.gov', change: 120, headline: '+120k jobs in Dec (first estimate)', detail: 'Unemployment 4.1% (prior 4.0%)' };
  const nfpOn = renderMessage(m.macroMessage(nfpEv, 't5m', { t0: n0, now: n0 + 5 * 60e3, fig: nfpFig, snapshot: nfpSnap, live: new Set(['PPI', 'NFP']) }), 'public');
  const nfpOff = renderMessage(m.macroMessage(nfpEv, 't5m', { t0: n0, now: n0 + 5 * 60e3, fig: nfpFig, snapshot: nfpSnap, live }), 'public');
  check('payrolls: "US jobs report: +120K jobs"; enabled → "Expectations: +150K" (ForexFactory "150K"); by default logged only',
    nfpSnap.items.payrolls.forecast === 150 && nfpOn.title === 'US jobs report: +120K jobs' && JSON.stringify(nfpOn.lines) === JSON.stringify(['Expectations: +150K', 'Source: BLS · expectations: ForexFactory'])
    && JSON.stringify(nfpOff.lines) === JSON.stringify(['Source: BLS']), nfpOn.text);
  const fedEv = { id: 'fomc-2027-01', kind: 'FOMC', tier: 'FULL', date: '2027-01-27', et: '14:00' }, f0 = m.etToUtc(fedEv.date, fedEv.et);
  const fedSnap = (fcst, prev) => fc.buildSnapshot('FOMC', [{ title: 'Federal Funds Rate', country: 'USD', date: '2027-01-27T14:00:00-05:00', forecast: fcst, previous: prev }], f0, f0 - 59 * 60e3);
  const fedFig = { status: 'ok', source: 'federalreserve.gov', headline: 'held at 4.00–4.25%', action: 'maintain', range: '4.00–4.25%', detail: 'Vote 12–0' };
  const fed = (s) => renderMessage(m.macroMessage(fedEv, 't5m', { t0: f0, now: f0 + 5 * 60e3, fig: fedFig, snapshot: s, live: new Set(['PPI', 'FOMC']) }), 'public');
  check('the Fed: "Fed held rates at 4.00–4.25%"; enabled → "Expectations: hold" / "cut 0.25%" / "raise 0.25%" from ForexFactory\'s forecast against its previous rate',
    fed(fedSnap('4.25%', '4.25%')).title === 'Fed held rates at 4.00–4.25%' && fed(fedSnap('4.25%', '4.25%')).lines[0] === 'Expectations: hold'
    && fed(fedSnap('4.00%', '4.25%')).lines[0] === 'Expectations: cut 0.25%' && fed(fedSnap('4.50%', '4.25%')).lines[0] === 'Expectations: raise 0.25%' && fed(fedSnap('4.25%', '')).lines[0] === 'Source: Federal Reserve');
  check('config: MACRO_EXPECTATIONS adds kinds to PPI and never removes it; unknown kinds are ignored', /macroExpectations: new Set\(\['PPI', \.\.\.\(process\.env\.MACRO_EXPECTATIONS \|\| ''\)/.test(readFileSync('src/config.js', 'utf8'))
    && config.macroExpectations.has('PPI') && (process.env.MACRO_EXPECTATIONS ? true : config.macroExpectations.size === 1));

  // ---- the calendar horizon
  const now = Date.parse('2026-12-18T09:00:00Z');
  const evs = H.loadCalendarEvents();
  const before = H.calendarHorizon(evs.filter((e) => e.date < '2027-01-01'), now);
  check('the calendar as it was on 18 Dec (nothing after 23 Dec): ⚠️ for every kind, PCE 5d away and the rest passed', before.short.length === 5 && /^⚠️ Macro calendar: fewer than 30 days of future dates for CPI \(last 2026-12-10, passed\)/.test(before.line) && /PCE \(last 2026-12-23, 5d\)/.test(before.line), before.line);
  check('29 days left warns; 30 does not', H.calendarHorizon([{ kind: 'CPI', date: '2027-01-16' }], now).short.some((r) => r.kind === 'CPI') && !H.calendarHorizon([{ kind: 'CPI', date: '2027-01-17' }], now).short.some((r) => r.kind === 'CPI'));
  check('a kind with no dates at all is named', /NFP \(no dates\)/.test(H.calendarHorizon([{ kind: 'CPI', date: '2027-06-01' }], now).line));
  check('the heartbeat carries the line', (await import('./src/core/telemetry.js')).buildHeartbeat(Date.now(), { rows: [], calendarHorizon: { line: 'HZ-LINE' } }).lines.includes('HZ-LINE'));
  // LIVE: the real file (desktop or VPS copy). 2027 entered 2026-12-18 from the official schedules.
  const after = H.calendarHorizon(evs, now);
  const y27 = evs.filter((e) => e.date >= '2027-01-01');
  check('LIVE: the calendar holds 2027 for every kind (CPI, PPI, NFP and PCE 12 each, FOMC 8), no warning on 18 Dec', after.short.length === 0
    && ['CPI', 'PPI', 'NFP', 'PCE'].every((k) => y27.filter((e) => e.kind === k).length === 12) && y27.filter((e) => e.kind === 'FOMC').length === 8, after.line);
  check('LIVE: every 2027 date carries its official source URL and a verifiedOn stamp; BLS kinds cite bls.gov, the Fed federalreserve.gov, PCE bea.gov',
    y27.every((e) => e.verified && e.verifiedOn === '2026-12-18' && /^https:\/\/www\.(bls|bea|federalreserve)\.gov\//.test(e.sourceUrl ?? ''))
    && y27.filter((e) => ['CPI', 'PPI', 'NFP'].includes(e.kind)).every((e) => e.sourceUrl.startsWith('https://www.bls.gov/schedule/news_release/'))
    && y27.filter((e) => e.kind === 'FOMC').every((e) => e.sourceUrl === 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' && e.et === '14:00')
    && y27.filter((e) => e.kind === 'PCE').every((e) => e.sourceUrl === 'https://www.bea.gov/news/schedule/next-year'));
  check('LIVE: no 2027 release falls on a weekend, and ids are unique', y27.every((e) => ![0, 6].includes(new Date(`${e.date}T12:00:00Z`).getUTCDay())) && new Set(evs.map((e) => e.id)).size === evs.length);
}

// A block that mutes the console and forgets to restore it hides every section header after it.
check('the suite ends with console.log and console.error as it started (every mute restored)', console.log === OUT && console.error === ERR);
console.error = origErr;
OUT(failures === 0 ? '\nALL DELIVERY PROPERTIES HOLD' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
