// CALENDAR HORIZON (operator, 2026-12-18). data/macro-calendar.json is hand-entered, and on
// 18 Dec 2026 it held no date after 23 Dec: the bot would have gone quiet on every release
// from January without a word. The heartbeat now says, per kind, when the file runs out, and
// warns once any kind has fewer than 30 days of future dates left.
// Its own module so telemetry.js can read it without importing the macro poller.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const HORIZON_KINDS = ['CPI', 'PPI', 'NFP', 'PCE', 'FOMC'];
export const HORIZON_MIN_DAYS = 30;

// Pure: the last date per kind, how many whole days ahead it is, and the heartbeat line.
export function calendarHorizon(events, now = Date.now()) {
  const last = {};
  for (const e of events || []) if (HORIZON_KINDS.includes(e.kind) && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && (!last[e.kind] || e.date > last[e.kind])) last[e.kind] = e.date;
  const rows = HORIZON_KINDS.map((kind) => {
    const d = last[kind] ?? null;
    return { kind, last: d, days: d ? Math.floor((Date.parse(`${d}T23:59:59Z`) - now) / 86400e3) : null };
  });
  const short = rows.filter((r) => r.days === null || r.days < HORIZON_MIN_DAYS);
  const say = (r) => (r.last === null ? `${r.kind} (no dates)` : r.days < 0 ? `${r.kind} (last ${r.last}, passed)` : `${r.kind} (last ${r.last}, ${r.days}d)`);
  const first = rows.reduce((a, r) => (a === null || r.last < a.last ? r : a), null);
  const line = short.length
    ? `⚠️ Macro calendar: fewer than ${HORIZON_MIN_DAYS} days of future dates for ${short.map(say).join(' · ')}: add the next official dates to data/macro-calendar.json`
    : `Macro calendar: at least ${HORIZON_MIN_DAYS}d of future dates for every kind (first to run out: ${first.kind}, last date ${first.last})`;
  return { line, short, rows };
}

export function loadCalendarEvents(path = join(process.cwd(), 'data', 'macro-calendar.json')) {
  if (!existsSync(path)) return [];
  try { return JSON.parse(readFileSync(path, 'utf8')).events || []; } catch { return []; }
}
