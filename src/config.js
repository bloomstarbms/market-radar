import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (zero-dependency)
const envPath = join(ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

export const VERSION = '0.37.29';

// A COPY OF THE TREE MUST NOT SEND. Twice (2026-09-15, 2026-09-17) a boot check on a
// tree copy carried .env and pushed "cliff today" reminders that the live bot then
// sent again. A rule to blank the token is memory-dependent; this is not:
// boot-check.js writes `.copy-marker` into every copy it makes and never copies
// .env, and this module REFUSES to load with a live token inside a marked copy —
// whatever put the token there. Pure, so it is fixture-checkable.
export const COPY_MARKER = '.copy-marker';
// The suite needs a token PRESENT (it stubs fetch; line 14 of test-delivery.js skips
// without one). Inside a copy the only token admitted is this sentinel, which
// Telegram rejects (401) if anything ever does reach the network with it.
export const COPY_STUB_TOKEN = 'COPY-SUITE-STUB-NOT-A-TOKEN';
export function copySendGuard(root, env = process.env, exists = existsSync) {
  if (!exists(join(root, COPY_MARKER))) return null;
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_TOKEN !== COPY_STUB_TOKEN) return `${COPY_MARKER} present in ${root} and TELEGRAM_BOT_TOKEN is set — a tree copy must not send (it did, 2026-09-15 and 2026-09-17). Refusing to start.`;
  return null;
}
{
  const g = copySendGuard(ROOT);
  if (g) { console.error(`[boot] REFUSED: ${g}`); process.exit(3); }
}

// THE DESKTOP TREE IS NOT THE RUNTIME. Since 2026-09-25 the bot runs on the VPS; the
// desktop keeps the repo (push origin, offsite backup target, fetch relay). A second
// instance double-posts and fights the VPS over getUpdates (409). The rule lived in a
// chat message; this file makes it a fact: MIGRATED-TO-VPS at the root (gitignored,
// so it never reaches the VPS clone — verify-tags.js asserts origin/main is clean)
// makes every launcher AND src/index.js refuse. Checked at start, not at import, so
// tools (boot-check, verify-tags, promote-unlock) still run on the desktop.
export const MIGRATED_MARKER = 'MIGRATED-TO-VPS';
export function migratedGuard(root, exists = existsSync) {
  if (!exists(join(root, MIGRATED_MARKER))) return null;
  return `${MIGRATED_MARKER} present in ${root} — this tree is not the runtime; the bot runs where that file says. Two instances double-post and fight over getUpdates. Refusing to start.`;
}

export const config = {
  minSeverity: ['LOW','MEDIUM','HIGH'].includes((process.env.ALERT_MIN_SEVERITY || 'LOW').toUpperCase())
    ? (process.env.ALERT_MIN_SEVERITY || 'LOW').toUpperCase() : 'LOW',
  debug: ['1','true','yes'].includes((process.env.DEBUG || '').toLowerCase()),
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChannel: process.env.TELEGRAM_CHANNEL || '',
  pollIntervalSec: Number(process.env.POLL_INTERVAL || 60),
  cooldownMin: Number(process.env.ALERT_COOLDOWN_MIN || 30),
  cexExchanges: (process.env.CEX_EXCHANGES ?? 'binance,mexc,bybit,gate,kucoin,bitget')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  heartbeatHours: Number(process.env.HEARTBEAT_HOURS ?? 24),
  // Deposit/withdrawal suspension (and resumption) notices: OFF by default (operator,
  // 2026-11-03). Still detected, logged to bot.log and state.suspensionLog, and counted on
  // the heartbeat; SUSPENSION_NOTICES=1 sends them again (announcements.js processSuspension).
  suspensionNotices: ['1', 'true', 'yes'].includes((process.env.SUSPENSION_NOTICES || '').toLowerCase()),
  // FUNDING-RATE NOTICES ARE MUTED BY DEFAULT (operator, 2026-11-17): Binance and Hyperliquid
  // funding extremes are still detected, logged to bot.log and state.fundingLog, measured in
  // outcomes and counted on the heartbeat; no message is sent anywhere. FUNDING_NOTICES=1
  // sends them again (the gate is in dispatcher.js, the one door every funding path uses).
  fundingNotices: ['1', 'true', 'yes'].includes((process.env.FUNDING_NOTICES || '').toLowerCase()),
  // OPEN-INTEREST NOTICES ARE MUTED BY DEFAULT (operator, 2026-12-14): Hyperliquid OI moves (pushed
  // and digest-bound) and the Binance deleveraging (CASCADE, OI collapse) message are still
  // detected, logged to bot.log and state.oiLog, measured in outcomes and counted on the heartbeat;
  // no message is sent anywhere. OI_NOTICES=1 sends them again (gate: dispatcher.js MUTE_CLASS).
  oiNotices: ['1', 'true', 'yes'].includes((process.env.OI_NOTICES || '').toLowerCase()),
  // UNLOCK NOTICES ARE MUTED BY DEFAULT (operator, 2026-12-14): every UNLOCK message (verified and
  // sourced reminders, CoinMarketCal and exchange unlock notices), the cadence/cliff watch DMs and the
  // index-refresh reminder DM. The watches, verdict stamping, re-ingest and the floor keep running
  // and the heartbeat keeps the unlock health lines; each withheld message goes to bot.log and
  // state.unlockLog. UNLOCK_NOTICES=1 sends them again.
  unlockNotices: ['1', 'true', 'yes'].includes((process.env.UNLOCK_NOTICES || '').toLowerCase()),
  etherscanKey: process.env.ETHERSCAN_API_KEY || '',
  heliusKey: process.env.HELIUS_API_KEY || '',
  arkhamKey: process.env.ARKHAM_API_KEY || '',
  moralisKey: process.env.MORALIS_API_KEY || '',
  coinmarketcalKey: process.env.COINMARKETCAL_API_KEY || '',
  cryptorankKey: process.env.CRYPTORANK_API_KEY || '',
  twitterapiKey: process.env.TWITTERAPI_KEY || '', // builder-follows; PAID (cap in builder-follows.json)
  sosovalueKey: process.env.SOSOVALUE_KEY || '', // US spot ETF flows (SoSoValue API); without it the module is OFF
  beaKey: process.env.BEA_API_KEY || '', // PCE figures (free key, apps.bea.gov/API/signup); without it PCE is "not fetched"
  // BLS registration key (free): unlocks BLS's own published 12-month changes (calculations=true).
  // Optional — without it, or when BLS rejects it, yearly lines are computed from index levels.
  blsKey: process.env.BLS_API_KEY || '',
  // Macro releases whose message SHOWS an "Expectations:" line (operator, 2026-12-18). PPI is on;
  // CPI, NFP and FOMC snapshots are taken and logged only until the operator reads the first log
  // and adds the kind here: MACRO_EXPECTATIONS=CPI,NFP,FOMC (added to PPI, never replacing it).
  macroExpectations: new Set(['PPI', ...(process.env.MACRO_EXPECTATIONS || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => ['CPI', 'NFP', 'FOMC'].includes(s))]),
  // Tier delivery declarations — read by the boot assertion in core/routes.js.
  // A tier with no reader is a CONFIG BUG unless it is DECLARED recorded-only here;
  // that distinction (intent vs accident) is the entire value of the guard, and
  // without it you would have to route around your own gate to express this.
  // C is recorded-only by decision (14 Aug): single-factor price signals below the
  // push bar are still measured — they enter outcomes with their suppression reason
  // and mult stamp for the FLOORED re-derivation — but they are not worth a daily
  // message. RECORDED-ONLY MEANS STILL RECORDED.
  tiers: {
    A: { push: true, digest: false, record: true },
    B: { push: true, digest: false, record: true },
    C: { push: false, digest: false, record: true },
    D: { push: false, digest: false, record: true },
  },
  dataDir: join(ROOT, 'data'),
  watchlistPath: join(ROOT, 'watchlist.json'),
};
