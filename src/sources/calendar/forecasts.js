// MACRO FORECASTS — the consensus figure a release is read against (operator decisions,
// 2026-11-11/12).
//
// SOURCE. ForexFactory's weekly calendar file, the one free source that answered from the
// VPS on 2026-11-11 (Trading Economics' guest account is discontinued; Nasdaq timed out;
// FXStreet, TradingView, Investing and MarketWatch refuse a plain request). It is named in
// the message as "forecast: ForexFactory". It carries the CURRENT week only (the
// next-week file is a 404), a forecast and a previous per event, and no actual.
//
// TIMING. The forecast is saved ONCE, in the hour before the release, into state, stamped
// with when it was taken. The message reads only that snapshot. A snapshot taken at or
// after the release time is refused twice over: buildSnapshot will not make one, and
// usableForecast will not read one. Nothing is filled in afterwards. A series that
// normally has a forecast and has none in the snapshot renders "forecast: not available".
//
// MATCHING. Each forecast maps to ONE series the bot reports, by country AND title (the
// same file holds a Swiss "PPI m/m"), and the row must sit at the release time. No row, two
// rows, or a value that is not a plain percentage: that series gets no forecast. The
// previous figure is never taken from here; it comes from BLS, revisions included.
//
// 2026-12-18 (operator): messages carry ONE headline figure and an "Expectations:" line. The
// monthly CPI/PPI forecasts here are the CROSS-CHECK for Myfxbook's yearly consensus (below)
// and the operator log; payrolls and the Fed rate are the expectation itself. Which kinds
// SHOW an expectation is config.macroExpectations (PPI by default); the rest are logged only.
// PCE has no mapping (left out of messages until a BEA key is installed).
const UA = 'Mozilla/5.0 (X11; Linux x86_64) market-radar (+https://github.com/bloomstarbms/market-radar)';
export const FF_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const FORECAST_SOURCE = 'ForexFactory';
export const SNAPSHOT_LEAD_MS = 60 * 60e3;   // the snapshot window opens at T-60m and closes at the release
export const SNAPSHOT_RETRY_MS = 5 * 60e3;   // a failed fetch is retried at most this often inside the window
export const ROW_TIME_SLACK_MS = 10 * 60e3;  // a matching row must sit within this of the release time
// kind -> series key (the keys of figures.js's rows) -> the ONE ForexFactory row it maps to.
// 2026-12-18 (operator): NFP and the Fed added. "Non-Farm Employment Change" was read in the
// 4 Dec jobs-week file (forecast "92K"); "Federal Funds Rate" is NOT yet confirmed (the Fed
// check ran after the 9 Dec meeting). Both are LOGGED ONLY until the operator enables them
// (config.macroExpectations), so a wrong title shows up in bot.log, never in a message.
export const FORECAST_MAP = {
  CPI: { headline_mm: { country: 'USD', title: 'CPI m/m' }, core_mm: { country: 'USD', title: 'Core CPI m/m' } },
  PPI: { headline_mm: { country: 'USD', title: 'PPI m/m' }, core_mm: { country: 'USD', title: 'Core PPI m/m' } },
  NFP: { payrolls: { country: 'USD', title: 'Non-Farm Employment Change', unit: 'K' } },
  FOMC: { rate: { country: 'USD', title: 'Federal Funds Rate' } },
};
const PERCENT = /^-?\d+(?:\.\d+)?%$/;
const THOUSANDS = /^-?\d+(?:\.\d+)?K$/;

// Pure: the forecasts for one release out of a weekly list. Never guesses: a series with
// no row, more than one row, or an unreadable value is left out and named in `problems`.
export function pickForecasts(kind, events, t0) {
  const items = {}, problems = [];
  for (const [key, want] of Object.entries(FORECAST_MAP[kind] ?? {})) {
    const rows = (Array.isArray(events) ? events : []).filter((e) => e?.country === want.country && e?.title === want.title
      && Math.abs(Date.parse(e.date) - t0) <= ROW_TIME_SLACK_MS);
    if (rows.length === 0) { problems.push(`${key}: no ${want.country} "${want.title}" row at the release time`); continue; }
    if (rows.length > 1) { problems.push(`${key}: ${rows.length} ${want.country} "${want.title}" rows at the release time (ambiguous)`); continue; }
    const raw = String(rows[0].forecast ?? '').trim();
    const unitOk = want.unit === 'K' ? THOUSANDS : PERCENT;
    if (!unitOk.test(raw)) { problems.push(`${key}: forecast "${raw}" is not a plain ${want.unit === 'K' ? 'figure in thousands' : 'percentage'}`); continue; }
    items[key] = { forecast: Number(raw.slice(0, -1)), raw, title: want.title, country: want.country };
    // The Fed's expectation is a CHANGE (hold / cut / raise): it needs the row's own previous rate.
    const prev = String(rows[0].previous ?? '').trim();
    if (kind === 'FOMC' && unitOk.test(prev)) items[key].previous = Number(prev.slice(0, -1));
  }
  return { items, problems };
}

// Pure: the record that goes into state. Refuses to exist at or after the release.
export function buildSnapshot(kind, events, t0, takenAt) {
  if (!(takenAt < t0)) return { status: 'refused', why: `taken ${new Date(takenAt).toISOString().slice(0, 16)}Z, at or after the ${new Date(t0).toISOString().slice(0, 16)}Z release`, takenAt: new Date(takenAt).toISOString() };
  const { items, problems } = pickForecasts(kind, events, t0);
  return { status: 'ok', kind, source: FORECAST_SOURCE, takenAt: new Date(takenAt).toISOString(), items, problems };
}

// Pure, and the ONLY reader a message uses: the snapshot's items, or null. A record whose
// stamp is not strictly before the release is not a forecast, whatever its status says.
export function usableForecast(snap, t0) {
  if (snap?.status !== 'ok' || !snap.takenAt) return null;
  const at = Date.parse(snap.takenAt);
  return Number.isFinite(at) && at < t0 ? (snap.items ?? {}) : null;
}

// One fetch of the weekly file. deps: { fetchImpl, now }. Never throws.
export async function takeSnapshot(ev, t0, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now();
  if (!(now < t0)) return buildSnapshot(ev.kind, [], t0, now);
  try {
    const r = await fetchImpl(FF_URL, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const events = await r.json();
    if (!Array.isArray(events)) throw new Error('not a list');
    // Stamped with when the fetch STARTED: the earlier of the two times, so a slow answer
    // that straddles the release is not passed off as taken before it.
    return buildSnapshot(ev.kind, events, t0, now);
  } catch (e) {
    return { status: 'failed', why: `fetch failed: ${String(e.message).slice(0, 60)}`, takenAt: new Date(now).toISOString() };
  }
}

// Pure: is a snapshot attempt due this poll? Inside the window, no good snapshot yet, and
// not tried within SNAPSHOT_RETRY_MS.
export function snapshotDue(ev, rec, t0, now) {
  return !!FORECAST_MAP[ev.kind] && now >= t0 - SNAPSHOT_LEAD_MS && now < t0 && rec.forecast?.status !== 'ok'
    && now - (rec.forecastTriedAt ?? 0) >= SNAPSHOT_RETRY_MS;
}

// ---- MYFXBOOK (2026-12-18, operator) ---------------------------------------------------
// The yearly consensus for CPI and PPI. ForexFactory lists no US yearly rows; Myfxbook's
// RSS calendar does, with the consensus an hour ahead (verified on the real 15 Dec PPI
// capture, T-54m: every US row carried it). Same rules as ForexFactory: one fetch in the hour
// before the release, stamped, refused at or after it; exact title, at the release time, one
// item, a plain figure. The feed carries the CURRENT day only.
//
// CROSS-CHECK. Myfxbook's yearly figure has nothing to be checked against, so its MONTHLY
// figures are checked against ForexFactory's for the same release. A gap of 0.1 percentage
// point or less is normal consensus spread. A wider gap, or opposite signs, on ANY monthly
// series drops every Myfxbook yearly figure for that release. With no monthly series in
// both snapshots there is no cross-check, and the yearly figure is dropped too.
//
// TITLES: PPI read in the 13 Nov and 15 Dec feeds. CPI ("Inflation Rate"), payrolls and the
// Fed follow the feed's naming for other countries and are NOT yet confirmed for the US; the
// snapshot logs every US item at the release time so the first log settles them.
export const MYFXBOOK_URL = 'https://www.myfxbook.com/rss/forex-economic-calendar-events';
export const MYFXBOOK_SOURCE = 'Myfxbook';
export const CROSS_CHECK_PP = 0.1;
export const MYFX_MAP = {
  PPI: { headline_yy: 'United States PPI YoY', core_yy: 'United States Core PPI YoY', headline_mm: 'United States PPI MoM', core_mm: 'United States Core PPI MoM' },
  CPI: { headline_yy: 'United States Inflation Rate YoY', core_yy: 'United States Core Inflation Rate YoY', headline_mm: 'United States Inflation Rate MoM', core_mm: 'United States Core Inflation Rate MoM' },
  NFP: { payrolls: 'United States Non Farm Payrolls' },
  FOMC: { rate: 'United States Fed Interest Rate Decision' },
};
const FIGURE = /^-?\d+(?:\.\d+)?(?:%|K)$/;
const ent = (s) => String(s).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// Pure: the feed's items as { title, at, previous, consensus, actual }. The description is an
// entity-encoded table whose cells are: time left, impact, previous, consensus, actual.
export function parseMyfxbook(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = (t) => (m[1].match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] ?? '';
    const title = ent(tag('title')).trim(), at = Date.parse(tag('pubDate').trim());
    const cells = [...ent(tag('description')).matchAll(/<td>([\s\S]*?)<\/td>/g)].map((x) => x[1].replace(/<[^>]+>/g, '').trim());
    if (!title || !Number.isFinite(at) || cells.length < 5) continue;
    out.push({ title, at, previous: cells[2], consensus: cells[3], actual: cells[4] });
  }
  return out;
}
// Pure: Myfxbook's consensus per series for one release. Never guesses.
export function pickMyfxbook(kind, rows, t0) {
  const items = {}, problems = [];
  for (const [key, title] of Object.entries(MYFX_MAP[kind] ?? {})) {
    const hits = (rows ?? []).filter((r) => r.title === title && Math.abs(r.at - t0) <= ROW_TIME_SLACK_MS);
    if (!hits.length) { problems.push(`${key}: no "${title}" item at the release time`); continue; }
    if (hits.length > 1) { problems.push(`${key}: ${hits.length} "${title}" items at the release time (ambiguous)`); continue; }
    const raw = hits[0].consensus;
    if (!FIGURE.test(raw)) { problems.push(`${key}: consensus "${raw}" is not a plain figure`); continue; }
    items[key] = { forecast: Number(raw.slice(0, -1)), raw, title };
  }
  return { items, problems };
}
// Pure: the state record. Refuses to exist at or after the release. `atRelease` lists every US
// item at the release time, so the log shows the real titles whatever the map says.
export function buildMyfxbookSnapshot(kind, xml, t0, takenAt) {
  if (!(takenAt < t0)) return { status: 'refused', source: MYFXBOOK_SOURCE, why: `taken ${new Date(takenAt).toISOString().slice(0, 16)}Z, at or after the ${new Date(t0).toISOString().slice(0, 16)}Z release`, takenAt: new Date(takenAt).toISOString() };
  const rows = parseMyfxbook(xml);
  if (!rows.length) return { status: 'failed', source: MYFXBOOK_SOURCE, why: 'feed held no readable items', takenAt: new Date(takenAt).toISOString() };
  const { items, problems } = pickMyfxbook(kind, rows, t0);
  const atRelease = rows.filter((r) => r.title.startsWith('United States ') && Math.abs(r.at - t0) <= ROW_TIME_SLACK_MS).slice(0, 30)
    .map((r) => ({ title: r.title, consensus: r.consensus, previous: r.previous }));
  return { status: 'ok', kind, source: MYFXBOOK_SOURCE, takenAt: new Date(takenAt).toISOString(), items, problems, atRelease };
}
export async function takeMyfxbook(ev, t0, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now();
  if (!(now < t0)) return buildMyfxbookSnapshot(ev.kind, '', t0, now);
  try {
    const r = await fetchImpl(MYFXBOOK_URL, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, text/xml' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return buildMyfxbookSnapshot(ev.kind, await r.text(), t0, now);
  } catch (e) {
    return { status: 'failed', source: MYFXBOOK_SOURCE, why: `fetch failed: ${String(e.message).slice(0, 60)}`, takenAt: new Date(now).toISOString() };
  }
}
export function myfxbookDue(ev, rec, t0, now) {
  return !!MYFX_MAP[ev.kind] && now >= t0 - SNAPSHOT_LEAD_MS && now < t0 && rec.myfxbook?.status !== 'ok'
    && now - (rec.myfxbookTriedAt ?? 0) >= SNAPSHOT_RETRY_MS;
}

// Pure: do the two sources' MONTHLY figures agree? ff and mfx are usable item maps (or null).
export function crossCheck(ff, mfx) {
  const compared = [], bad = [];
  for (const k of ['headline_mm', 'core_mm']) {
    const a = ff?.[k]?.forecast, b = mfx?.[k]?.forecast;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const gap = Math.round(Math.abs(a - b) * 10) / 10;
    compared.push(`${k} ForexFactory ${ff[k].raw} · Myfxbook ${mfx[k].raw}`);
    if (a * b < 0) bad.push(`${k} opposite signs (ForexFactory ${ff[k].raw}, Myfxbook ${mfx[k].raw})`);
    else if (gap > CROSS_CHECK_PP) bad.push(`${k} ${gap.toFixed(1)}pp apart (ForexFactory ${ff[k].raw}, Myfxbook ${mfx[k].raw})`);
  }
  if (!compared.length) return { ok: false, why: 'no monthly series in both snapshots, so nothing to cross-check' };
  if (bad.length) return { ok: false, why: `monthly figures disagree: ${bad.join('; ')}` };
  return { ok: true, why: `monthly figures agree within ${CROSS_CHECK_PP}pp: ${compared.join('; ')}` };
}

const signedK = (v) => `${v >= 0 ? '+' : '-'}${Math.abs(v)}K`;
// Pure: the "Expectations:" value for one release, from the T-60m snapshots in its state record.
//   basis 'yy': CPI/PPI yearly, Myfxbook, only when the monthly cross-check passes
//   basis 'mm': CPI/PPI monthly (used only when BLS has no yearly figure), ForexFactory
//   NFP: payrolls, ForexFactory · FOMC: hold / cut / raise, ForexFactory forecast vs its previous
// Returns { line, source, value, why }. `line` is null when nothing is shown: no usable snapshot,
// a failed cross-check, or a kind the operator has not enabled (`live`). `value` is what WOULD
// show, for the operator log; `why` says which.
export function expectationFor(ev, rec, t0, { live = new Set(), basis = 'yy' } = {}) {
  const ff = usableForecast(rec?.forecast, t0), mfx = usableForecast(rec?.myfxbook, t0);
  let value = null, source = null, why = '';
  if ((ev.kind === 'CPI' || ev.kind === 'PPI') && basis === 'yy') {
    const cc = crossCheck(ff, mfx);
    if (!mfx?.headline_yy) why = `no usable Myfxbook yearly consensus (${snapNote(rec?.myfxbook)})`;
    else if (!cc.ok) why = `Myfxbook yearly ${mfx.headline_yy.raw} dropped: ${cc.why}`;
    else { value = `${mfx.headline_yy.forecast.toFixed(1)}%`; source = MYFXBOOK_SOURCE; why = cc.why; }
  } else if (ev.kind === 'CPI' || ev.kind === 'PPI') {
    if (!ff?.headline_mm) why = `no usable ForexFactory monthly forecast (${snapNote(rec?.forecast)})`;
    else { value = `${ff.headline_mm.forecast.toFixed(1)}%`; source = FORECAST_SOURCE; why = 'monthly, ForexFactory (BLS gave no yearly figure)'; }
  } else if (ev.kind === 'NFP') {
    if (!ff?.payrolls) why = `no usable ForexFactory payrolls forecast (${snapNote(rec?.forecast)})`;
    else { value = signedK(ff.payrolls.forecast); source = FORECAST_SOURCE; why = `ForexFactory "${ff.payrolls.title}" ${ff.payrolls.raw}`; }
  } else if (ev.kind === 'FOMC') {
    const r = ff?.rate;
    if (!r || !Number.isFinite(r.previous)) why = `no usable ForexFactory rate forecast with a previous rate (${snapNote(rec?.forecast)})`;
    else {
      const d = Math.round((r.forecast - r.previous) * 100) / 100;
      value = d === 0 ? 'hold' : d < 0 ? `cut ${Math.abs(d).toFixed(2)}%` : `raise ${d.toFixed(2)}%`;
      source = FORECAST_SOURCE; why = `ForexFactory "${r.title}" ${r.raw} against previous ${r.previous.toFixed(2)}%`;
    }
  } else why = `no expectation source for ${ev.kind}`;
  if (value !== null && !live.has(ev.kind)) return { line: null, source: null, value, why: `logged only, not shown (${ev.kind} not in MACRO_EXPECTATIONS): would show "Expectations: ${value}" · ${why}` };
  return { line: value !== null ? `Expectations: ${value}` : null, source, value, why };
}
function snapNote(s) {
  if (!s) return 'none was taken before the release';
  return `${s.status}${s.why ? ': ' + s.why : ''}${s.problems?.length ? ': ' + s.problems.join('; ') : ''}${s.takenAt ? ', stamped ' + s.takenAt.slice(0, 16) + 'Z' : ''}`;
}

// The heartbeat's line: where expectations come from, which kinds show them, and the last snapshot.
export function forecastStatus(st, now = Date.now(), live = new Set(['PPI'])) {
  const recs = Object.entries(st?.macro ?? {}).flatMap(([id, r]) => [r?.forecast, r?.myfxbook].filter((s) => s?.takenAt).map((s) => ({ id, ...s })))
    .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt));
  const last = recs[0];
  const kinds = Object.keys(FORECAST_MAP);
  const shown = kinds.filter((k) => live.has(k)), logged = kinds.filter((k) => !live.has(k));
  const lastMap = last ? (last.source === MYFXBOOK_SOURCE ? MYFX_MAP : FORECAST_MAP)[last.kind] ?? {} : {};
  const tail = !last ? 'no snapshot taken yet'
    : last.status === 'ok' ? `last snapshot ${last.id} ${last.source ?? FORECAST_SOURCE} at ${last.takenAt.slice(0, 16)}Z: ${Object.keys(last.items ?? {}).length} of ${Object.keys(lastMap).length} series${last.problems?.length ? ` · ⚠️ ${last.problems.join('; ')}` : ''}`
    : `⚠️ last snapshot ${last.id} ${last.source ?? FORECAST_SOURCE} at ${last.takenAt.slice(0, 16)}Z ${last.status}: ${last.why}`;
  return { line: `Macro expectations: ${MYFXBOOK_SOURCE} (yearly) and ${FORECAST_SOURCE} (monthly, payrolls, Fed), saved once at T-60m · shown: ${shown.join(' · ') || 'none'} · logged only: ${logged.join(' · ') || 'none'} · ${tail}`, last: last ?? null, now };
}
