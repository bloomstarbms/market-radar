// Macro calendar — spec §4.3, built to four constraints:
//
//   1. HAND-ENTERED schedule is the source of truth (data/macro-calendar.json).
//      Scraping only VERIFIES: the weekly check compares the file against the BLS
//      page and alerts the OPERATOR on mismatch. A parse failure is loud and
//      non-blocking; it can never silently empty the calendar.
//   2. T+5m reports the OUTCOME and the MARKET REACTION (v0.36.0). The figure is read
//      from its publisher (figures.js: the Fed's statement, the BLS API, the BEA API with
//      a key) and parsed, never guessed. If it is not out at T+5m the T+5m message says
//      so and the T+30m message carries it, or says it was not out by T+30m. No later
//      separate message. A STANDARD event gets a T+30m message only in that case.
//   3. TIERED, because RISK-bypass is a privilege: FULL (FOMC, CPI) get all four
//      stages; STANDARD (PCE, NFP) get T-24h and T+5m; DIGEST (claims, ISM, PPI)
//      never push. ~200 alerts/year of calendar spam is how a channel dies.
//   4. ET wall-clock + America/New_York, UTC derived per date. Never a fixed offset:
//      08:30 ET is 12:30Z or 13:30Z depending on DST.
import { readFileSync, existsSync } from 'node:fs';
import { lagDisclosure } from '../../core/lag.js';
import { join } from 'node:path';
import { config } from '../../config.js';
import { dispatch } from '../../core/dispatcher.js';
import { getState, save } from '../../core/store.js';
import { btcPrice } from '../../core/outcomes.js';
import { notePulse } from '../../core/pulse.js';
import { proseProblems, macroProblems } from '../../core/prose-lint.js';
import { figureFor, BLS_SERIES, BLS_DAILY_QUERIES } from './figures.js';
import { FORECAST_MAP, FORECAST_SOURCE, MYFX_MAP, takeSnapshot, snapshotDue, usableForecast, takeMyfxbook, myfxbookDue, expectationFor } from './forecasts.js';

const CAL_PATH = join(process.cwd(), 'data', 'macro-calendar.json');
const STAGES = {
  FULL: ['t24h', 't60m', 't5m', 't30m'],
  STANDARD: ['t24h', 't5m', 't30m'], // t30m only when the T+5m message lacked the figure (figureNeededAt30)
  DIGEST: [],
};
const STAGE_AT = { t24h: -24 * 3600e3, t60m: -3600e3, t5m: 5 * 60e3, t30m: 30 * 60e3 };

// Freshness is PER-STAGE because warnings and reports decay in opposite directions
// (learned on the Aug 12 2026 CPI). A WARNING delivered late is worse than silence —
// "CPI in 60 minutes" arriving at T-15m invites a position there's no time to manage,
// so missed-not-late stays strict, and strictest for t60m. An OBSERVATION REPORT
// ("BTC moved X across the print") is still true hours later, PROVIDED the message
// states its observation window and delivery lag rather than presenting stale as live.
const STAGE_FRESH = { t24h: 45 * 60e3, t60m: 20 * 60e3, t5m: 6 * 3600e3, t30m: 6 * 3600e3 };

// ET wall-clock -> UTC ms for that specific date. Tries the two possible NY offsets
// and keeps the one that round-trips — DST handled by construction, no offset table.
export function etToUtc(dateStr, hm) {
  for (const off of [4, 5]) {
    const cand = Date.parse(`${dateStr}T${hm}:00-0${off}:00`);
    const back = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit',
    }).format(new Date(cand));
    if (back === hm) return cand;
  }
  return Date.parse(`${dateStr}T${hm}:00-05:00`); // unreachable in practice
}

// ---- NAMES AND PLAIN LANGUAGE (v0.33.1) ------------------------------------------
// The public rendering carries the FULL NAME of every event and one plain sentence
// saying what the number IS. The abbreviation never stands alone; it may appear once
// in parentheses after the full name. Both come from the calendar file (fields `name`
// and `plain`, hand-entered) with these as the fallback, so an event added without
// them still renders in full. `plain` is a FACT about the measure: "soft print → cut
// odds rise → BTC bid" is a call, and the prose lint (fixture 30, core/prose-lint.js)
// refuses it at render time — the built-in sentence renders instead and the operator
// is told. Since 2026-12-18/19 every macro message uses SHORT_NAMES; the full name and the
// plain sentence go to the operator lines (bot.log). Hand-entered prior/consensus fields are
// no longer rendered; expectations come only from the T-60m snapshot (forecasts.js).
export const KIND_NAMES = {
  NFP: 'Non-Farm Payrolls (US jobs report)',
  CPI: 'Consumer Price Index (US inflation)',
  FOMC: 'Federal Reserve rate decision',
  PCE: 'Personal Consumption Expenditures (the Fed\'s preferred inflation gauge)',
  PPI: 'Producer Price Index (wholesale inflation)',
};
export const KIND_PLAIN = {
  NFP: 'How many jobs the US added last month, plus the unemployment rate — the Fed\'s main labour-market input.',
  CPI: 'How much the prices consumers pay rose last month and over the past year — the inflation figure the Fed is judged against.',
  FOMC: 'The Federal Reserve\'s decision on its interest rate, with the statement at 14:00 ET and the press conference at 14:30 ET.',
  PCE: 'How much the prices of what households buy rose last month — the inflation measure the Fed says it prefers.',
  PPI: 'How much the prices US producers receive rose last month — inflation one step before the shop shelf.',
};
export const ABBREVIATIONS = Object.keys(KIND_NAMES);
// RELEASE MESSAGES (operator, 2026-12-18): one headline figure per release, named short.
// "US CPI", "US PPI" and "US PCE" are allowed as names in macro messages (and only there);
// every other abbreviation still never stands alone.
export const SHORT_NAMES = { CPI: 'US CPI', PPI: 'US PPI', PCE: 'US PCE', NFP: 'US jobs report', FOMC: 'Fed rate decision' };
export const ALLOWED_SHORT = /\bUS (?:CPI|PPI|PCE)\b/g;
// Pure: the first abbreviation standing alone in macro text (outside parentheses and outside
// the three allowed "US …" names), or null.
export function bareAbbreviation(text) {
  const m = String(text ?? '').replace(/\([^)]*\)/g, '').replace(ALLOWED_SHORT, '').match(new RegExp(`\\b(${ABBREVIATIONS.join('|')})\\b`));
  return m ? m[1] : null;
}
const KIND_SOURCE = { CPI: 'BLS', PPI: 'BLS', NFP: 'BLS', PCE: 'BEA', FOMC: 'Federal Reserve' };
// macroProblems = the prose lint plus the release-spin words ("hotter", "beat", "hawkish" …).
export function eventName(ev) { return (ev.name && !macroProblems(ev.name).length ? ev.name : null) ?? KIND_NAMES[ev.kind] ?? ev.kind; }
export function eventPlain(ev) { return (ev.plain && !macroProblems(ev.plain).length ? ev.plain : null) ?? KIND_PLAIN[ev.kind] ?? null; }
// Pure: every public-rendered calendar field that fails the prose lint. [] when clean.
export function calendarProseProblems(events) {
  const out = [];
  for (const ev of events || []) for (const f of ['name', 'plain']) {
    if (!ev[f]) continue;
    const p = macroProblems(ev[f]);
    if (p.length) out.push({ id: ev.id, field: f, problems: p, text: String(ev[f]).slice(0, 80) });
  }
  return out;
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayLabel(t0) {
  const d = new Date(t0);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONS[d.getUTCMonth()]}`;
}
export function timeLine(ev, t0) { return `${new Date(t0).toISOString().slice(11, 16)} UTC · ${ev.et} ET`; }
// THE FIGURE BLOCK (2026-11-13): one line per series, "actual · forecast · previous".
//   Headline y/y: 3.1% · previous 2.9%
//   Headline m/m: 0.3% · forecast 0.2% · previous 0.4%
// Yearly lines never carry a forecast field. A monthly line whose series normally has a
// forecast (FORECAST_MAP) and has none in the snapshot says "forecast: not available".
// `snapshot` is the raw state record; usableForecast is the only way a figure gets out of
// it, so one taken at or after the release cannot reach a message from here either.
const pctTxt = (x) => `${x.toFixed(1)}%`;
export function figureBlock(ev, fig, snapshot, t0) {
  const map = FORECAST_MAP[ev.kind] ?? {};
  const fc = usableForecast(snapshot, t0);
  let shown = 0;
  // A series with no figure is LEFT OUT of the public message (operator, 2026-11-21): no
  // "not computable", no placeholder. The reason goes to the operator lines, which the disk
  // record (bot.log) carries.
  const present = fig.rows.filter((r) => r.actual !== null);
  const lines = present.map((r) => {
    const f = !map[r.key] ? null : fc?.[r.key] ? (shown++, `forecast ${pctTxt(fc[r.key].forecast)}`) : 'forecast: not available';
    return `${r.label}: ${[pctTxt(r.actual), f, r.previous !== null ? `previous ${pctTxt(r.previous)}` : null].filter(Boolean).join(' · ')}`;
  });
  const yearlyBasis = fig.rows.filter((r) => r.actual !== null && /_yy$/.test(r.key)).map((r) => `${r.label} ${r.basis === 'published' ? 'published by BLS' : 'computed from BLS index levels'}`);
  const operator = [
    ...fig.rows.filter((r) => r.actual === null).map((r) => `${r.label} omitted: ${r.why}`),
    ...(yearlyBasis.length ? [`Yearly: ${yearlyBasis.join(' · ')}`] : []),
    ...(fig.keyNote ? [`BLS: ${fig.keyNote}`] : []),
    ...(!Object.keys(map).length ? []
      : [fc ? `Forecast snapshot taken ${snapshot.takenAt.slice(0, 16)}Z from ${FORECAST_SOURCE}, before the release${snapshot.problems?.length ? ` · left out: ${snapshot.problems.join('; ')}` : ''}`
        : `Forecast: no usable snapshot (${snapshot ? `${snapshot.status}${snapshot.why ? ': ' + snapshot.why : ''}${snapshot.takenAt ? ', stamped ' + snapshot.takenAt.slice(0, 16) + 'Z' : ''}` : 'none was taken before the release'}); nothing is filled in afterwards`]),
  ];
  return { lines, source: `Source: ${fig.sourceName ?? fig.source}${shown ? ` · forecast: ${FORECAST_SOURCE}` : ''}`, operator };
}

// Pure: the message for one stage. ctx carries what the poll measured (t0, due, now,
// reaction figures); nothing here fetches.
export function macroMessage(ev, stage, ctx = {}) {
  const name = eventName(ev), plain = eventPlain(ev);
  const t0 = ctx.t0 ?? etToUtc(ev.date, ev.et), now = ctx.now ?? Date.now(), due = ctx.due ?? t0 + STAGE_AT[stage];
  const sgn = (n) => `${n > 0 ? '+' : ''}${n}`;
  const op = [`Calendar id ${ev.id} · stage ${stage}${ev.note ? ` · note: ${ev.note}` : ''}`];
  // PREVIEWS (operator, 2026-12-19): short, like the release message. The name, when, and the
  // time; nothing else. The full name, the plain sentence and the date's verification go to the
  // operator lines (bot.log only). No prior/consensus line: expectations come from the T-60m
  // snapshot and appear in the release message only.
  if (stage === 't24h' || stage === 't60m') {
    const head = SHORT_NAMES[ev.kind] ?? name;
    const mins = Math.round((t0 - now) / 60e3);
    const when = stage === 't24h' ? `tomorrow, ${dayLabel(t0)}` : mins >= 55 ? 'in 1 hour' : `in ${Math.max(mins, 1)} minutes`;
    return { title: `${head} due ${when}`, lines: [timeLine(ev, t0)], operatorLines: [...op, `${name}${plain ? ` · ${plain}` : ''}`,
      ev.verified ? `Date verified against the official schedule${ev.verifiedOn ? ' on ' + ev.verifiedOn : ''}` : 'Date from the hand-entered schedule, not yet re-verified against the official release calendar'] };
  }
  // RELEASE STAGES (operator, 2026-12-18): one headline figure, an "Expectations:" line only when
  // a T-60m snapshot gives one, and the source. No core, monthly or previous lines and no BTC/ETH
  // line in the message: all of that is in the operator lines, which go to bot.log only
  // (pollMacro dispatches with operatorCopy 'log').
  const tPlus = Math.round((now - t0) / 60e3);
  const head = SHORT_NAMES[ev.kind] ?? name;
  const fig = ctx.fig ?? null;
  const figOp = [...(fig?.link ? [`Statement: ${fig.link}`] : []), ...(fig?.why ? [`Figure: ${fig.status}: ${fig.why}`] : [])];
  const react = stage === 't5m'
    ? (ctx.b !== null && ctx.b !== undefined ? `BTC ${sgn(ctx.b)}% · ETH ${sgn(ctx.e)}% from just before the release to T+${tPlus}m` : 'reaction basis unavailable (bot was not up before the release)')
    : (ctx.b30 !== null && ctx.b30 !== undefined ? `BTC ${sgn(ctx.b30)}% from just before the release to T+${tPlus}m (was ${sgn(ctx.b5)}% at the first reading)` : 'no pre-release basis');
  const lag = lagDisclosure(now - due, (m) => `delivered ${m}m after the ${stage === 't5m' ? 'T+5m' : 'T+30m'} mark`);
  const opBase = [...op, ...figOp, `Reaction: ${react}`, ...(lag ? [lag] : [])];
  if (fig?.status === 'ok') {
    const r = releaseLines(ev, fig, ctx, t0);
    return { title: r.title, lines: r.lines, operatorLines: [...opBase, ...r.operator] };
  }
  const source = `Source: ${KIND_SOURCE[ev.kind] ?? 'the official release'}`;
  if (fig?.status === 'unparsed') return { title: `${head} published, not parsed`, lines: [`Statement: ${fig.link}`, source], operatorLines: opBase };
  const what = fig?.status === 'unavailable' ? 'figure not fetched by this bot' : `figure not published by T+${tPlus}m`;
  return { title: `${head}: ${what}`, lines: [source], operatorLines: opBase };
}

const signedK = (v) => `${v >= 0 ? '+' : '-'}${Math.abs(v)}K`;
// Pure: the short release message for a figure that is out. ctx: { snapshot (ForexFactory record),
// myfxbook (Myfxbook record), live (kinds that show an expectation) }.
export function releaseLines(ev, fig, ctx = {}, t0) {
  const head = SHORT_NAMES[ev.kind] ?? eventName(ev);
  let title, basis = 'yy';
  if (fig.rows) {
    const yy = fig.rows.find((r) => r.key === 'headline_yy' && r.actual !== null);
    const mm = fig.rows.find((r) => r.key === 'headline_mm' && r.actual !== null);
    // The yearly figure is the headline. BLS sometimes has none (October 2026 CPI: no October
    // 2025 index); then the monthly figure is the headline, and it says so.
    if (yy) title = `${head} (yearly) came in at ${pctTxt(yy.actual)}`;
    else { basis = 'mm'; title = `${head} (monthly) came in at ${pctTxt(mm.actual)}`; }
  } else if (ev.kind === 'NFP' && Number.isFinite(fig.change)) title = `US jobs report: ${signedK(fig.change)} jobs`;
  else if (ev.kind === 'FOMC' && fig.range) title = fig.action === 'maintain' ? `Fed held rates at ${fig.range}` : fig.action === 'raise' ? `Fed raised rates to ${fig.range}` : `Fed cut rates to ${fig.range}`;
  else title = `${head}: ${fig.headline}`;
  const exp = expectationFor(ev, { forecast: ctx.snapshot ?? null, myfxbook: ctx.myfxbook ?? null }, t0, { live: ctx.live ?? new Set(), basis });
  const lines = [...(exp.line ? [exp.line] : []), `Source: ${KIND_SOURCE[ev.kind] ?? fig.sourceName ?? fig.source}${exp.line ? ` · expectations: ${exp.source}` : ''}`];
  const blk = fig.rows ? figureBlock(ev, fig, ctx.snapshot ?? null, t0) : null;
  const mfx = ctx.myfxbook;
  const operator = [
    ...(blk ? [...blk.lines, ...blk.operator] : [fig.headline, fig.detail].filter(Boolean)),
    `Expectations: ${exp.line ? `${exp.value} from ${exp.source} · ` : 'none shown · '}${exp.why}`,
    ...(MYFX_MAP[ev.kind] ? [mfx?.takenAt ? `Myfxbook snapshot ${mfx.status} at ${mfx.takenAt.slice(0, 16)}Z${mfx.status === 'ok' ? `: ${Object.entries(mfx.items ?? {}).map(([k, v]) => `${k} ${v.raw}`).join(' · ') || 'no series'}${mfx.problems?.length ? ` · left out: ${mfx.problems.join('; ')}` : ''}` : `: ${mfx.why}`}` : 'Myfxbook: no snapshot taken before the release'] : []),
  ];
  return { title, lines, operator, expectation: exp };
}
// PCE is left out of messages while there is no BEA key (operator, 2026-12-18).
export function pceLeftOut(ev, cfg = config) { return ev.kind === 'PCE' && !cfg.beaKey; }
// Pure: the bot.log lines for a Myfxbook snapshot: what it held, every US item at the release
// time (the real titles, whatever MYFX_MAP says), and what the message would show.
export function snapshotLogLines(ev, rec, t0, live = new Set()) {
  const s = rec.myfxbook;
  if (!s) return [];
  const at = (s.takenAt ?? '').slice(11, 16);
  const out = [];
  if (s.status !== 'ok') out.push(`[macro][OPERATOR] ${ev.id} Myfxbook snapshot ${s.status} at ${at}Z: ${s.why}`);
  else {
    out.push(`[macro]${s.problems?.length ? '[OPERATOR]' : ''} ${ev.id} Myfxbook snapshot ok at ${at}Z: ${Object.entries(s.items).map(([k, v]) => `${k} ${v.raw}`).join(' · ') || 'no series'}${s.problems?.length ? ` · left out: ${s.problems.join('; ')}` : ''}`);
    out.push(`[macro] ${ev.id} Myfxbook US items at the release time: ${(s.atRelease ?? []).map((r) => `"${r.title}" ${r.consensus || '-'}`).join(' | ') || 'none'}`);
  }
  const exp = expectationFor(ev, rec, t0, { live, basis: 'yy' });
  out.push(`[macro][expectations] ${ev.id} ${exp.line ? `shown: "${exp.line}" from ${exp.source} · ${exp.why}` : exp.why}`);
  return out;
}
// Pure: does the T+30m stage still owe the reader the figure? Only when the T+5m message did not
// carry it (not published, or not reachable). "Not fetched" (no key) is final, not owed.
export function figureNeededAt30(fig5) { return !fig5 || fig5.status === 'pending' || fig5.status === 'error'; }
// A stage whose send fails is retried every poll; the figure is not re-fetched every poll. A final
// answer (ok / unparsed / not fetched) is kept; a "not out yet" or an error is re-asked at most every 5 min.
export async function cachedFigure(ev, rec, slot, st, now = Date.now(), fetchFigure = figureFor) {
  const c = rec[slot];
  if (c && (['ok', 'unparsed', 'unavailable'].includes(c.status) || now - c.at < 5 * 60e3)) return c;
  const fig = await fetchFigure(ev, { budget: blsBudget(st.macro ?? st, now) });
  rec[slot] = { ...fig, at: now };
  return rec[slot];
}
// The keyless BLS budget, per UTC day, in state. Pure when st and now are injected.
export function blsBudget(st, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  return { take() { st.blsQueries = st.blsQueries?.day === day ? st.blsQueries : { day, n: 0 }; if (st.blsQueries.n >= BLS_DAILY_QUERIES - 1) return false; st.blsQueries.n++; return true; } };
}
const proseReported = new Set();

function loadCalendar() {
  if (!existsSync(CAL_PATH)) return [];
  try { return JSON.parse(readFileSync(CAL_PATH, 'utf8')).events || []; }
  catch (e) { console.error('[macro] calendar unreadable:', e.message); return []; }
}

// Market snapshot for reaction measurement. ETH via the same Binance ticker family the
// outcome tracker already uses; both fall back gracefully to 0 (= "unavailable").
async function marketSnap() {
  const btc = await btcPrice().catch(() => 0);
  let eth = 0;
  try {
    const j = await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=ETHUSDT')).json();
    eth = Number(j.price) || 0;
  } catch { /* leave 0 */ }
  return { btc, eth, at: Date.now() };
}
const pct = (from, to) => (from && to ? (((to - from) / from) * 100).toFixed(2) : null);

export async function pollMacro() {
  const st = getState();
  st.macro ??= {};
  const now = Date.now();

  for (const ev of loadCalendar()) {
    const stages = STAGES[ev.tier] ?? [];
    const t0 = etToUtc(ev.date, ev.et);
    if (now - t0 > 24 * 3600e3) continue; // fully in the past
    const rec = (st.macro[ev.id] ??= { fired: {} });
    // DIGEST tier never pushes, but MUST reach a reader (fix 3: Core PPI was
    // computed, classified, and dropped — a tier with no route). One entry into the
    // digest pool at release time; telemetry.js drains it into the daily digest.
    if (!stages.length) {
      if (now >= t0 && !rec.fired.digest) {
        rec.fired.digest = now;
        (st.digestPool ??= []).push({ ts: now, kind: ev.kind, title: `${eventName(ev)} released — ${ev.date} ${ev.et} ET (digest-tier macro, never pushed by design)` });
        while (st.digestPool.length > 100) st.digestPool.shift();
        save();
      }
      continue;
    }
    // PCE is LEFT OUT of messages until a BEA key is installed (operator, 2026-12-18): with no
    // figure there is nothing to say. Each stage is stamped and logged once, never sent.
    if (pceLeftOut(ev)) {
      for (const stage of stages) {
        if (rec.fired[stage] || now < t0 + STAGE_AT[stage]) continue;
        rec.fired[stage] = 'left-out:no-bea-key'; save();
        console.log(`[macro] ${ev.id} ${stage} left out of messages: PCE has no figure source until BEA_API_KEY is installed (operator, 2026-12-18)`);
      }
      continue;
    }

    // Freeze the pre-print market state just before the release so T+5m has a basis.
    if (now >= t0 - 10 * 60e3 && now < t0 && !rec.pre) { rec.pre = await marketSnap(); save(); }
    // The forecast, saved ONCE in the hour before the release and stamped (forecasts.js).
    // Only this record is ever read by a message; nothing is fetched or filled in after t0.
    if (snapshotDue(ev, rec, t0, now)) {
      rec.forecastTriedAt = now;
      rec.forecast = await takeSnapshot(ev, t0, { now });
      save();
      const f = rec.forecast;
      (f.status === 'ok' && !f.problems?.length ? console.log : console.error)(`[macro]${f.status === 'ok' && !f.problems?.length ? '' : '[OPERATOR]'} ${ev.id} forecast snapshot ${f.status} at ${f.takenAt.slice(11, 16)}Z: ${f.status === 'ok'
        ? `${Object.entries(f.items).map(([k, v]) => `${k} ${v.raw}`).join(' · ') || 'no series'}${f.problems.length ? ` · left out: ${f.problems.join('; ')}` : ''}` : f.why}`);
    }
    // Myfxbook, the same hour, the same rules (forecasts.js). Every US item at the release time
    // goes to the log, so a kind that is logged only can be checked before it is enabled.
    if (myfxbookDue(ev, rec, t0, now)) {
      rec.myfxbookTriedAt = now;
      rec.myfxbook = await takeMyfxbook(ev, t0, { now });
      save();
      for (const l of snapshotLogLines(ev, rec, t0, config.macroExpectations)) (l.includes('[OPERATOR]') ? console.error : console.log)(l);
    }

    for (const stage of stages) {
      if (rec.fired[stage]) continue;
      const due = t0 + STAGE_AT[stage];
      if (now < due) continue;
      if (now - due > STAGE_FRESH[stage]) { rec.fired[stage] = 'missed'; save(); continue; } // bot was down; stale, don't fake it

      // A calendar field that fails the prose lint never renders (eventPlain falls back
      // to the built-in sentence); the operator hears once per boot, not per poll.
      for (const p of calendarProseProblems([ev])) {
        const k = `${p.id}:${p.field}`;
        if (!proseReported.has(k)) { proseReported.add(k); console.error(`[macro][OPERATOR] calendar ${p.id}.${p.field} fails the prose lint (${p.problems.join(', ')}): "${p.text}" — rendering the built-in sentence instead. Fix data/macro-calendar.json.`); }
      }
      const ctx = { t0, now, due, snapshot: rec.forecast ?? null, myfxbook: rec.myfxbook ?? null, live: config.macroExpectations };
      const hasFigure = BLS_SERIES[ev.kind] || ev.kind === 'FOMC' || ev.kind === 'PCE';
      // One message per release (2026-12-18): T+30m sends only when T+5m did not carry the figure.
      if (stage === 't30m' && !(hasFigure && rec.fired.t5m && figureNeededAt30(rec.fig5))) { rec.fired.t30m = 'not-needed'; save(); continue; }
      if (stage === 't5m') {
        if (hasFigure) { ctx.fig = await cachedFigure(ev, rec, 'fig5', st, now); save(); }
        // Not out yet: no message. The figure is re-asked every 5 min (cachedFigure) until T+30m,
        // when the T+30m stage takes over and sends it, or says it was not published.
        if (hasFigure && !['ok', 'unparsed'].includes(ctx.fig?.status)) {
          if (now < t0 + STAGE_AT.t30m) continue;
          rec.fired.t5m = `held:${ctx.fig?.status ?? 'none'}`; save();
          console.log(`[macro] ${ev.id} t5m held: figure ${ctx.fig?.status ?? 'none'} through T+30m; the T+30m stage carries it`);
          continue;
        }
        const snap = await marketSnap();
        ctx.b = pct(rec.pre?.btc, snap.btc); ctx.e = pct(rec.pre?.eth, snap.eth);
        rec.post5 = snap;
      } else if (stage === 't30m') {
        if (hasFigure && figureNeededAt30(rec.fig5)) { ctx.fig = await cachedFigure(ev, rec, 'fig30', st, now); save(); }
        const snap = await marketSnap();
        ctx.b5 = pct(rec.pre?.btc, rec.post5?.btc); ctx.b30 = pct(rec.pre?.btc, snap.btc);
        ctx.held = ctx.b5 !== null && ctx.b30 !== null
          ? (Math.sign(ctx.b30) === Math.sign(ctx.b5) && Math.abs(ctx.b30) >= Math.abs(ctx.b5) * 0.5 ? 'HOLDING' : 'FADING')
          : 'unknown';
      }
      const msg = macroMessage(ev, stage, ctx);
      if (await dispatch({
        source: 'CAL', type: 'MACRO', severity: stage === 't5m' || stage === 't60m' ? 'HIGH' : 'MEDIUM',
        key: `${ev.id}:${stage}`, dedupeKey: `MACRO:${ev.id}:${stage}`, cooldownMin: 12 * 60,
        title: msg.title, lines: msg.lines, operatorLines: msg.operatorLines, operatorCopy: 'log',
      })) { rec.fired[stage] = Date.now(); save(); }
    }
  }
  notePulse('macro');
}

// ---- WEEKLY VERIFIER — compares, never mutates -----------------------------------
// Three official sources, three parsers, all pure so fixture 70 feeds them saved HTML.
// BLS pages 403 from datacenter ranges (the VPS, 2026-09-23/25); the Fed and BEA
// pages answer from the VPS. An unreachable source makes its events UNCHECKED — not
// ok, not mismatch — and an unchecked event rests on the file's own `verifiedOn`
// stamp: it goes loud only when the stamp is old or missing and the event is near.
// 2026-09-25: the file held FIVE wrong dates (two CPI, two PCE — one of them "today")
// that the old regex verifier had flagged for weeks as "not found on BLS schedule
// page", one line per kind, easy to read as page noise. A mismatch now carries the
// official date next to the wrong one.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const mon = (name) => { const i = MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === String(name).slice(0, 3).toLowerCase()); return i < 0 ? null : i + 1; };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const VERIFY_SOURCES = {
  CPI: 'https://www.bls.gov/schedule/news_release/cpi.htm',
  PPI: 'https://www.bls.gov/schedule/news_release/ppi.htm',
  NFP: 'https://www.bls.gov/schedule/news_release/empsit.htm',
  FOMC: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
  PCE: 'https://www.bea.gov/news/schedule',
};
// BLS schedule tables: "Oct. 14, 2026" / "Jan. 09, 2026" / "May 12, 2026" -> ISO.
export function parseBlsSchedule(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/\b([A-Z][a-z]{2})\.?\s+(\d{1,2}),\s+(20\d{2})\b/g)) { const mm = mon(m[1]); if (mm) out.add(iso(m[3], mm, m[2])); }
  return [...out];
}
// Fed FOMC calendar: one panel per year; each meeting is a month plus "27-28" (two
// days) or "22 (notation vote)". The STATEMENT lands on the LAST day of the range.
// The year comes from the panel — its heading, or any statement link inside it; a
// panel with neither is skipped, never guessed.
export function parseFomcCalendar(html) {
  const out = new Set();
  for (const panel of String(html).split(/<div class="panel panel-default">/).slice(1)) {
    const yr = (panel.match(/(20\d{2}) FOMC Meetings/) || panel.match(/monetary(20\d{2})\d{4}/) || panel.match(/panel-heading[\s\S]{0,300}?>(20\d{2})</) || [])[1];
    if (!yr) continue;
    for (const m of panel.matchAll(/fomc-meeting__month[^>]*><strong>([A-Za-z]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>([^<]*)</g)) {
      if (/notation|unscheduled/i.test(m[2])) continue;
      const days = m[2].match(/\d{1,2}/g); const mm = mon(m[1]);
      if (days && mm) out.add(iso(yr, mm, days[days.length - 1]));
    }
  }
  return [...out];
}
// BEA release schedule: a "Year 2026" table header, then rows of "October 29" + title.
// Row-scoped, because GDP and PCE share release days. Returns
// { 'Personal Income and Outlays, September 2026': '2026-10-29', ... }.
export function parseBeaSchedule(html) {
  const out = {};
  const blocks = String(html).split(/Year\s+(20\d{2})<\/th>/);
  for (let i = 1; i < blocks.length; i += 2) {
    const yr = blocks[i];
    for (const row of (blocks[i + 1] || '').split(/<tr\b/).slice(1)) {
      const t = row.match(/(Personal Income and Outlays, [A-Za-z]+ 20\d{2})/); if (!t) continue;
      const d = row.match(/release-date">\s*([A-Za-z]+)\s+(\d{1,2})/); const mm = d && mon(d[1]);
      if (mm) out[t[1].trim()] = iso(yr, mm, d[2]);
    }
  }
  return out;
}
// Pure. sources: { CPI: [iso]|null, PPI, NFP, FOMC: [iso]|null, PCE: {title: iso}|null }
// where null means the source did not answer this run. One finding per upcoming event.
export function compareCalendar(events, sources, now = Date.now()) {
  const out = [];
  for (const ev of events) {
    if (Date.parse(ev.date) < now - 86400e3) continue;
    const src = sources[ev.kind];
    const f = { id: ev.id, kind: ev.kind, date: ev.date, verifiedOn: ev.verifiedOn || null };
    if (src === null || src === undefined) { out.push({ ...f, status: 'unchecked' }); continue; }
    if (ev.kind === 'PCE') {
      // PCE releases the PREVIOUS month's Personal Income and Outlays.
      const [y, m] = ev.date.split('-').map(Number);
      const title = `Personal Income and Outlays, ${MONTHS[(m + 10) % 12]} ${m === 1 ? y - 1 : y}`;
      const official = src[title];
      out.push(official === undefined ? { ...f, status: 'unlisted', title } : official === ev.date ? { ...f, status: 'ok' } : { ...f, status: 'mismatch', official });
      continue;
    }
    if (!Array.isArray(src) || !src.length) { out.push({ ...f, status: 'unchecked' }); continue; }
    if (src.includes(ev.date)) { out.push({ ...f, status: 'ok' }); continue; }
    const near = src.filter((d) => d.slice(0, 7) === ev.date.slice(0, 7)); // same month says what it should have been
    out.push(near.length ? { ...f, status: 'mismatch', official: near[0] } : { ...f, status: 'unlisted' });
  }
  return out;
}
// Pure formatter: mismatches are [OPERATOR] lines carrying both dates; unchecked events
// are loud only when near AND not freshly stamped; exactly one summary line.
export function verifyReport(findings, unreachable = {}, now = Date.now()) {
  const lines = [];
  for (const f of findings.filter((x) => x.status === 'mismatch')) lines.push(`[macro][OPERATOR] ${f.kind} ${f.id}: calendar says ${f.date}, official schedule says ${f.official} — fix data/macro-calendar.json (the file is truth; nothing here edits it)`);
  const soon = (f) => Date.parse(f.date) - now < 14 * 86400e3;
  const stale = (f) => !f.verifiedOn || now - Date.parse(f.verifiedOn) > 45 * 86400e3;
  for (const f of findings.filter((x) => (x.status === 'unchecked' || x.status === 'unlisted') && soon(x) && stale(x))) lines.push(`[macro][OPERATOR] ${f.kind} ${f.id} on ${f.date} is within 14d, ${f.status} this week and ${f.verifiedOn ? 'last verified ' + f.verifiedOn : 'never verified'} — check ${VERIFY_SOURCES[f.kind]} by hand (browser pane)`);
  const n = (s) => findings.filter((x) => x.status === s).length;
  const un = Object.entries(unreachable).map(([k, why]) => `${k} ${why}`).join(', ');
  lines.push(`[macro] calendar verified: ${n('ok')} ok · ${n('mismatch')} mismatch · ${n('unchecked') + n('unlisted')} unchecked of ${findings.length} upcoming${un ? ` · unreachable: ${un}` : ''}`);
  return lines;
}
let lastVerify = 0;
export async function verifyCalendar({ fetchImpl = fetch, force = false, now = Date.now() } = {}) {
  if (!force && now - lastVerify < 7 * 24 * 3600e3) return null;
  lastVerify = now;
  const sources = {}, unreachable = {};
  const get = async (kind, parse) => {
    try {
      const res = await fetchImpl(VERIFY_SOURCES[kind], { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(String(res.status));
      sources[kind] = parse(await res.text());
    } catch (e) { sources[kind] = null; unreachable[kind] = e.message; }
  };
  await Promise.all([get('CPI', parseBlsSchedule), get('PPI', parseBlsSchedule), get('NFP', parseBlsSchedule), get('FOMC', parseFomcCalendar), get('PCE', parseBeaSchedule)]);
  const findings = compareCalendar(loadCalendar(), sources, now);
  const lines = verifyReport(findings, unreachable, now);
  for (const l of lines) (l.includes('[OPERATOR]') ? console.error : console.log)(l);
  return { findings, unreachable, lines };
}
