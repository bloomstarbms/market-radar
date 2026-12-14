// MUTED NOTICE CLASSES (operator, 2026-12-14). Four kinds of message are withheld by default, to
// the public channel and to the operator DM alike, while the detectors behind them keep running:
//
//   funding             FUNDING_NOTICES=1     state.fundingLog     (cex/funding.js noteFunding, 2026-11-17)
//   OI                  OI_NOTICES=1          state.oiLog          (here)
//   unlocks             UNLOCK_NOTICES=1      state.unlockLog      (here)
//   deposit/withdrawal  SUSPENSION_NOTICES=1  state.suspensionLog  (cex/announcements.js, 2026-11-03)
//
// Only the message stops. Each withheld message is logged to bot.log and recorded in state, the
// heartbeat counts them in one line, and every input another module reads keeps working: the
// outcomes row (suppressed 'muted:config'), the executability verdict, the cooldown. The unlock
// watches (cadence, cliff, source recheck), verdict stamping, the re-ingest and the floor all keep
// running, so the data is current the day a flag is turned back on.
import { getState, save } from './store.js';
import { config } from '../config.js';

export const MUTED_LOG_CAP = 500;
const LOG_KEY = { oi: 'oiLog', unlock: 'unlockLog' };
const FLAG = { funding: 'fundingNotices', oi: 'oiNotices', unlock: 'unlockNotices', suspension: 'suspensionNotices' };
const ENV = { funding: 'FUNDING_NOTICES', oi: 'OI_NOTICES', unlock: 'UNLOCK_NOTICES', suspension: 'SUSPENSION_NOTICES' };

// Is this class sending? Read at call time, so a fixture (or a restart with the flag) flips it.
export const noticesOn = (cls) => !!config[FLAG[cls]];

// Record and log one withheld message. `entry` is { source, type, title, route? }.
export function noteMuted(cls, entry, deps = {}) {
  if (!LOG_KEY[cls]) throw new Error(`noteMuted: unknown class '${cls}'`);
  const st = deps.st ?? getState();
  const log = deps.log ?? ((s) => console.log(s));
  const e = { ts: deps.now ?? Date.now(), ...entry, title: String(entry.title ?? '').slice(0, 160), action: 'muted' };
  (st[LOG_KEY[cls]] ??= []).push(e);
  while (st[LOG_KEY[cls]].length > MUTED_LOG_CAP) st[LOG_KEY[cls]].shift();
  if (!deps.st) save();
  log(`[${cls}] notice muted (config.${FLAG[cls]} off, ${ENV[cls]}=1 sends) · ${e.source ?? '?'}:${e.type ?? '?'}${e.route ? ` · ${e.route}` : ''} · ${e.title.slice(0, 100)}`);
  return e;
}

// The heartbeat's one line: "Muted: funding N · OI N · unlocks N · deposit/withdrawal N (seen 24h
// each)". "Seen" is every detection the class logged in 24h. A class whose flag is on moves to a
// "sending:" tail with its own count, so the line never calls a live class muted.
export function mutedStatus(st = getState(), now = Date.now(), flags = null) {
  const on = flags ?? { funding: noticesOn('funding'), oi: noticesOn('oi'), unlock: noticesOn('unlock'), suspension: noticesOn('suspension') };
  const n = (k) => (st[k] || []).filter((e) => now - e.ts < 24 * 3600e3).length;
  const rows = [['funding', 'funding', n('fundingLog')], ['oi', 'OI', n('oiLog')], ['unlock', 'unlocks', n('unlockLog')], ['suspension', 'deposit/withdrawal', n('suspensionLog')]];
  const muted = rows.filter(([c]) => !on[c]), live = rows.filter(([c]) => on[c]);
  const counts = Object.fromEntries(rows.map(([c, , v]) => [c, v]));
  return { counts, line: `Muted: ${muted.length ? muted.map(([, label, v]) => `${label} ${v}`).join(' · ') : 'none'} (seen 24h each)`
    + (live.length ? ` · sending: ${live.map(([, label, v]) => `${label} ${v}`).join(' · ')}` : '') };
}
