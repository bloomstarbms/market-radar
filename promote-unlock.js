// Promote an unlock token estimated -> verified. CONSTRUCTS the row (whitelist copy);
// never edits in place, so nothing from the estimated era survives except identity.
//
//   node promote-unlock.js ZRO monthlyDay=20 date=2026-09-20 \
//        source=announcement detail="4.4% of circ monthly, 20th, per LayerZero docs" \
//        note="GnosisSafe-held; announcement path"
//
// Use this for the five pending confirmations (ZRO/OP/ENA/SUI/SEI) instead of hand
// editing unlocks.json — the 23 Aug milestone message carried a stale pctOfMcap
// precisely because promotion was done by hand-patching.
//
// THE REBUILD RULE (stated 2026-10-02, after the third loss of its kind):
//
//   A rebuild from a source may only replace the fields that source OWNS. Everything
//   else on the row is CARRIED, never reconstructed.
//
// "Constructs the row, never edits in place" protects against stale fields from the
// era a row is leaving. It has three times been read as "the source decides the whole
// row", and three times a field a HUMAN put there was silently discarded by a bot-side
// rewrite: the regime tags (v0.13.1), the void marker on a verdict (annotate-verdict),
// and ORDER's tierHistory (2026-10-01 — the index refresh re-ingested the row and the
// 2026-09-17 tier correction, grid and margins and retracted spec, was gone until the
// desktop suite noticed an hour later). The index owns: sourceEvents, sourceFetchedAt,
// chain, token, circSupply, totalLocked, maxSupply, and the pressure-rule default
// stage. It does NOT own: tierHistory, mechanism/mechanismBasis (a fact about the
// contract, carried and re-checked when dates move), note, operatorNote, an explicit
// stage=, or any field added later for a reason the index cannot know. When you add
// a field to a row, decide which source owns it and make sure every rebuild path
// (sourceRow, promoteRow, the mechanism stamp) carries it when that source is not
// the one rebuilding — and write the fixture that proves it survives a re-ingest
// (fixture 49 does this for tierHistory). "Whitelist copy" means the whitelist is of
// fields the source may OVERWRITE, not of fields the row may KEEP.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { promoteRow, resolveWalletRef } from './src/core/unlock-promote.js';
import { deriveTolerance } from './src/sources/calendar/cadence-watch.js';

// Every address a tool has actually written. wallet= is resolved against THIS set —
// a prefix is enough, a fabricated full address is refused. Never type addresses.
function reportAddresses() {
  const out = [];
  try {
    if (existsSync('data/vesting-discovery.json')) {
      for (const rep of Object.values(JSON.parse(readFileSync('data/vesting-discovery.json', 'utf8'))))
        for (const c of rep.contracts || []) if (c.addr) out.push(c.addr);
    }
    if (existsSync('data/cadence-report.json')) {
      for (const rep of Object.values(JSON.parse(readFileSync('data/cadence-report.json', 'utf8'))))
        for (const p of rep.perWallet || []) if (p.addr) out.push(p.addr);
    }
  } catch (e) { console.error('report read failed:', e.message); }
  return out;
}

const [sym, ...kvs] = process.argv.slice(2);
// NOTE SPLIT (message diet): `node promote-unlock.js note-split` moves every row's
// pre-split `note` to `operatorNote` through this write path (never a hand edit).
// Idempotent: rows that already carry an operatorNote are untouched.
if (sym === 'note-split') {
  const { splitNote } = await import('./src/core/unlock-promote.js');
  const j = JSON.parse(readFileSync('unlocks.json', 'utf8'));
  const moved = [];
  j.tokens = j.tokens.map((t) => { const r = splitNote(t); if (r.moved) moved.push(t.sym); return r.row; });
  if (!moved.length) { console.log('note-split: nothing to move'); process.exit(0); }
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (note-split ${moved.length} rows via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`note-split: moved note → operatorNote on ${moved.length} rows: ${moved.join(' ')}`);
  process.exit(0);
}
if (!sym) {
  console.log('usage: node promote-unlock.js SYM [monthlyDay=N] [date=YYYY-MM-DD] source=... detail="..." [note="..."]');
  process.exit(1);
}
const args = Object.fromEntries(kvs.map((s) => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; }));
if (!args.keepEvents && !args.mechanism && !args.strength && !args.observe && !args.retire &&!['sourced', 'contract-cliff'].includes(args.provenance) && (!args.source || !args.detail)) { console.error('source= and detail= are required — provenance is what "verified" means. (keepEvents=1 reuses existing provenance.)'); process.exit(1); }

const j = JSON.parse(readFileSync('unlocks.json', 'utf8'));
let idx = j.tokens.findIndex((t) => t.sym === sym.toUpperCase());
// retire=index-exhausted reason="..." (2026-11-21, YB): a SOURCED row whose index lists no
// future event, retired so its daily "no future event" MUTE stops reading as a fault. The
// only retirement this tool writes; reingest-sourced.js re-opens it when the index lists a
// future event (retireExhaustedRow / reopenExhaustedRow in src/core/unlock-promote.js).
if (args.retire) {
  const { retireExhaustedRow, INDEX_EXHAUSTED } = await import('./src/core/unlock-promote.js');
  if (args.retire !== INDEX_EXHAUSTED) { console.error(`retire=${INDEX_EXHAUSTED} is the only retirement this tool writes; any other (fully-unlocked) is a deliberate decision recorded with its evidence`); process.exit(1); }
  const t = j.tokens[idx];
  if (!t) { console.error(`${sym}: no such row`); process.exit(1); }
  let row;
  try { row = retireExhaustedRow(t, args.reason, new Date().toISOString().slice(0, 10)); } catch (e) { console.error(e.message); process.exit(1); }
  j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (retired ${row.sym} ${INDEX_EXHAUSTED} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`${row.sym} RETIRED (${INDEX_EXHAUSTED}, ${row.retiredAt}): ${args.reason.trim()}. sourceEvents kept; a re-ingest re-opens it when the index lists a future event.`);
  process.exit(0);
}
// SOURCED path: provenance=sourced source=defillama — the row is constructed from
// data/unlock-index.json (the named source's own file, dated), same-day events
// merged, chain taken from the token prefix or data/chain-resolution.json, else
// 'unconfirmed'. REFUSED without a source name; the fetch timestamp comes from the
// index file itself so it cannot be typed.
if (args.provenance === 'sourced') {
  if (!args.source) { console.error('provenance=sourced requires source=<name> — a sourced row without a named source is an estimate wearing a label.'); process.exit(1); }
  const indexFile = JSON.parse(readFileSync('data/unlock-index.json', 'utf8'));
  const p = indexFile.protocols.find((x) => x.symbol === sym.toUpperCase());
  if (!p) { console.error(`${sym} is not in data/unlock-index.json — refresh the index (node fetch-unlock-index.js) or add it there first.`); process.exit(1); }
  const byDay = {};
  for (const e of p.events) { const d = new Date(e.t * 1000).toISOString().slice(0, 10); const k = d + '|' + e.type; if (!byDay[k]) byDay[k] = { ...e, cats: new Set(String(e.cats).split('+')) }; else { byDay[k].n += e.n; String(e.cats).split('+').forEach((c) => byDay[k].cats.add(c)); } }
  const sourceEvents = Object.values(byDay).sort((a, b) => a.t - b.t).map((e) => ({ t: e.t, type: e.type, n: Math.round(e.n), cats: [...e.cats].join('+'), ...(e.rd ? { rd: e.rd } : {}) }));
  let chain = 'unconfirmed', token = null;
  if (p.token && !p.token.startsWith('coingecko:')) { chain = p.token.split(':')[0]; token = p.token; }
  else if (existsSync('data/chain-resolution.json')) {
    const res = JSON.parse(readFileSync('data/chain-resolution.json', 'utf8'))[sym.toUpperCase()];
    if (res?.asset_platform_id) { chain = res.asset_platform_id === 'binance-smart-chain' ? 'bsc' : res.asset_platform_id; const a = res.platforms?.[res.asset_platform_id]; if (a) token = `${chain}:${a}`; }
  }
  const { sourceRow, pressureStage } = await import('./src/core/unlock-promote.js');
  // A MECHANISM survives a re-ingest: "this contract pays a continuous stream" is a
  // fact about the contract, not about the index snapshot. But an index REFRESH can
  // invalidate 'index-contradicted' specifically — if the new dates moved, they may
  // now match the observed clusters. So the stamp is carried and the date-set change
  // is reported LOUD for re-check; it is never silently re-affirmed.
  let prior = j.tokens[idx] ?? {};
  // A RETIRED row: 'index-exhausted' is re-opened here when the index lists a future event,
  // and otherwise left exactly as it is (exit 0, nothing written). Any other retirement refuses.
  let reopened = false;
  if (prior.retired) {
    const { reopenExhaustedRow, INDEX_EXHAUSTED } = await import('./src/core/unlock-promote.js');
    if (prior.retired !== INDEX_EXHAUSTED) { console.error(`${sym} is RETIRED (${prior.retired}) — a retired token is re-opened deliberately, not by a re-ingest`); process.exit(1); }
    const back = reopenExhaustedRow(prior, sourceEvents, new Date().toISOString().slice(0, 10));
    if (!back) { console.log(`${prior.sym} still RETIRED (${INDEX_EXHAUSTED} since ${prior.retiredAt}): no future event in the index fetched ${indexFile.fetchedAt}. Unchanged.`); process.exit(0); }
    j.tokens[idx] = prior = back;
    reopened = true;
  }
  const mechanism =args.mechanism ?? (prior.mechanism && prior.mechanism !== 'pending' ? prior.mechanism : 'pending');
  const mechanismBasis = mechanism !== 'pending' ? (prior.mechanismBasis ?? null) : null;
  const oldDates = (prior.sourceEvents || []).map((e) => e.t).join(',');
  const newDates = sourceEvents.map((e) => e.t).join(',');
  const datesMoved = oldDates && oldDates !== newDates;
  // Default stage is the PRESSURE rule's answer (derived floor, farming/staking-only
  // or unverifiable mechanism -> LOGGED); an explicit stage= still wins.
  const defaultStage = pressureStage({ sourceEvents, maxSupply: p.maxSupply ?? null, stage: 'STANDARD', mechanism });
  // TIER CORRECTION: a VERIFIED row may come back through this path only with
  // reason="..." — sourceRow records what was retracted as tierHistory and refuses
  // without the reason. The tier is corrected, not the verdict; the demotion state in
  // data/cadence-watch.json is left as history (activeDemotions ignores sourced rows).
  const wasVerified = Array.isArray(prior.events) && prior.events.length > 0;
  if (wasVerified && !args.reason) { console.error(`${sym} is VERIFIED — returning it to sourced is a tier correction and needs reason="..." (>=20 chars, the evidence, e.g. the falsifier margin against the bar)`); process.exit(1); }
  // Evidence beside the reason: for a row that held a clusterSpec, the grid margins
  // from the tool's own report (never typed). Refused if the report lacks the contract.
  let evidence = null;
  if (wasVerified && prior.clusterSpec) {
    const { clusterGridMargins } = await import('./src/core/unlock-promote.js');
    const rep = existsSync('data/cliff-cluster-report.json') ? JSON.parse(readFileSync('data/cliff-cluster-report.json', 'utf8'))[sym.toUpperCase()] : null;
    const res = (rep?.results || []).find((r) => r.contract?.toLowerCase() === String(prior.contract).toLowerCase());
    const grid = clusterGridMargins(res);
    if (!grid) { console.error(`${sym}: carried a clusterSpec but data/cliff-cluster-report.json has no grid for ${prior.contract} — the tier correction must carry the grid it cites; run detect-cliff-cluster.js ${sym} first`); process.exit(1); }
    evidence = { grid, stampedMargin: prior.falsifier?.margin ?? null };
  }
  const row = sourceRow(j.tokens[idx] ?? { sym: sym.toUpperCase(), name: args.name ?? p.name }, {
    source: args.source, sourceFetchedAt: indexFile.fetchedAt, sourceEvents, chain, token,
    stage: args.stage ?? defaultStage, note: args.note ?? prior.note ?? '',
    circSupply: p.circSupply ?? null, totalLocked: p.totalLocked ?? null, maxSupply: p.maxSupply ?? null,
    mechanism, mechanismBasis, tierCorrection: wasVerified ? { reason: args.reason, evidence } : null,
    operatorNote: args.operatorNote ?? prior.operatorNote ?? `Sourced from ${args.source}'s unlock schedule; ${sourceEvents.filter((e) => e.t * 1000 > Date.now()).length} upcoming batch events at ingest.`,
  });
  if (idx < 0) j.tokens.push(row); else j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (sourced ${row.sym} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1));
  renameSync('unlocks.json.tmp', 'unlocks.json');
  // Only when THIS run made the correction: a re-ingest of a row that already carries tierHistory
  // (ORDER, ARB, STRK) is not a new correction, and the chore's output must not read as one.
  if (wasVerified && row.tierHistory) console.log(`${row.sym} TIER CORRECTION verified → sourced (${row.tierHistory.retractedAt}): ${row.tierHistory.reason}${row.tierHistory.evidence?.grid ? `\n   evidence: ${row.tierHistory.evidence.grid.points.map((p) => `w${p.w}/r${p.r} ${p.margin}`).join(' · ')} · best ${row.tierHistory.evidence.grid.best.margin} vs bar ${row.tierHistory.evidence.bar}` : ''}`);
  if (reopened) console.log(`${row.sym} RE-OPENED: was retired index-exhausted; the index fetched ${indexFile.fetchedAt} lists a future event.`);
  console.log(`${row.sym} SOURCED (${args.source},${sourceEvents.length} batch events, chain ${chain}, stage ${row.stage}${args.stage ? ' (explicit)' : ` (pressure rule: ${defaultStage})`}${mechanism !== 'pending' ? `, mechanism ${mechanism} carried` : ''}).`);
  if (datesMoved && mechanism !== 'pending') console.log(`   [OPERATOR] ${row.sym}: the index dates MOVED and this row carries mechanism '${mechanism}' — re-run detect-cliff-cluster.js ${row.sym} and re-stamp; the old verdict was against the old dates.`);
  process.exit(0);
}

// v0.30.2: strength=auto — stamp the derived falsifier strength from
// data/falsifier-strength.json onto a verified row. The number is computed by
// derive-falsifier-strength.js (network); this path only copies it, whitelist-style.
if (args.strength) {
  if (args.strength !== 'auto') { console.error('strength=auto is the only form — strength is derived, never typed'); process.exit(1); }
  const t = j.tokens[idx];
  if (!t?.verified) { console.error(`${sym}: strength=auto applies to a VERIFIED row`); process.exit(1); }
  const rep = JSON.parse(readFileSync('data/falsifier-strength.json', 'utf8'))[sym.toUpperCase()];
  const { stampStrength } = await import('./src/core/unlock-promote.js');
  const row = stampStrength(t, rep);
  j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (falsifier strength ${row.sym} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`${row.sym} falsifier ${row.falsifier.verdict}${row.falsifier.chanceRate != null ? ` chance ${row.falsifier.chanceRate} replay ${row.falsifier.replayRate} margin ${row.falsifier.margin}` : ''}`);
  process.exit(0);
}

// v0.30.1: mechanism=<continuous-claim|index-contradicted> on a SOURCED row. The
// verdict is derived from data/cliff-cluster-report.json (Route 2's evidence), the
// basis string is built from it, and the stage goes LOGGED: there is no discrete
// event to announce. Refused where the report does not support the label.
// observe="..." (2026-11-03): append a dated OBSERVED, NOT CLAIMED line to operatorNote and
// change nothing else (appendObservation). For a pattern seen on chain that the row does not
// rest on — ZRO's day-20 wallet — recorded so the next session finds it, claimed nowhere.
if (args.observe) {
  const t = j.tokens[idx];
  if (!t) { console.error(`${sym}: no such row`); process.exit(1); }
  const { appendObservation } = await import('./src/core/unlock-promote.js');
  let row;
  try { row = appendObservation(t, args.observe, new Date().toISOString().slice(0, 10)); } catch (e) { console.error(e.message); process.exit(1); }
  const changed = Object.keys(row).filter((k) => JSON.stringify(row[k]) !== JSON.stringify(t[k]));
  if (changed.join() !== 'operatorNote' || Object.keys(t).some((k) => !(k in row))) { console.error(`${sym}: REFUSED — an observation may change operatorNote only (would change: ${changed.join(', ')})`); process.exit(1); }
  j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (observation on ${row.sym} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`${row.sym}: observation recorded in operatorNote (nothing else changed).`);
  process.exit(0);
}

if (args.mechanism) {
  const t = j.tokens[idx];
  if (!t || t.provenance !== 'sourced') { console.error(`${sym}: mechanism= applies to a SOURCED row`); process.exit(1); }
  // mechanism=pending reason="..." LAPSES a stamp (lapsedMechanismRow): back to pending and
  // the pressure rule's stage, with what lapsed and why in operatorNote. No report needed —
  // a lapse is the absence of support, recorded as such.
  if (args.mechanism === 'pending') {
    const { lapsedMechanismRow } = await import('./src/core/unlock-promote.js');
    let row;
    try { row = lapsedMechanismRow(t, args.reason, new Date().toISOString().slice(0, 10)); } catch (e) { console.error(e.message); process.exit(1); }
    j.tokens[idx] = row;
    j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (mechanism ${row.sym} lapsed via promote-unlock.js)`;
    writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
    console.log(`${row.sym} mechanism ${t.mechanism} LAPSED → pending, stage ${t.stage} → ${row.stage} (pressure rule).`);
    process.exit(0);
  }
  const rep = JSON.parse(readFileSync('data/cliff-cluster-report.json', 'utf8'))[sym.toUpperCase()];
  const res = (rep?.results || []).filter((r) => Array.isArray(r.perCliff));
  if (!res.length) { console.error(`${sym}: no cliff-cluster evidence — run detect-cliff-cluster.js first`); process.exit(1); }
  const { mechanismEvidence, sourceRow: sr } = await import('./src/core/unlock-promote.js');
  const ev = mechanismEvidence(args.mechanism, res, rep.pastCliffs || []);
  if (!ev.ok) { console.error(`${sym}: report does not support mechanism '${args.mechanism}': ${ev.why}`); process.exit(1); }
  const row = sr({ sym: t.sym, name: t.name }, { source: t.source, sourceFetchedAt: t.sourceFetchedAt, sourceEvents: t.sourceEvents, chain: t.chain, token: t.token ?? null,
    stage: 'LOGGED', note: t.note ?? '',
    operatorNote: (t.operatorNote ? t.operatorNote + ' ' : '') + `MECHANISM ${args.mechanism} (${new Date().toISOString().slice(0, 10)}): ${ev.basis}`,
    circSupply: t.circSupply ?? null, totalLocked: t.totalLocked ?? null, maxSupply: t.maxSupply ?? null, mechanism: args.mechanism, mechanismBasis: ev.basis });
  j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (mechanism ${row.sym} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`${row.sym} mechanism ${args.mechanism} → LOGGED. ${ev.basis}`);
  process.exit(0);
}

// ROUTE 2: provenance=contract-cliff contract=<ref> — the row is built from
// data/cliff-cluster-report.json (the tool's own verdicts: per-cliff replay, baseline,
// recipients) so nothing is typed. enforcement:'contract' is EARNED here: it requires
// the cluster falsifier, >=2 replayed cliffs, and an explicit upgradeable flag.
if (args.provenance === 'contract-cliff') {
  const { CONTRACT_ENFORCEMENT_RETRACTED } = await import('./src/core/unlock-promote.js');
  console.error(`${sym}: refused — ${CONTRACT_ENFORCEMENT_RETRACTED}`); process.exit(1);
  // eslint-disable-next-line no-unreachable
  if (!args.contract) { console.error('provenance=contract-cliff requires contract=<ref>'); process.exit(1); }
  const rep = JSON.parse(readFileSync('data/cliff-cluster-report.json', 'utf8'))[sym.toUpperCase()];
  if (!rep?.results) { console.error(`${sym} has no cliff-cluster report — run detect-cliff-cluster.js first`); process.exit(1); }
  const contract = resolveWalletRef(args.contract, rep.results.map((r) => r.contract));
  const res = rep.results.find((r) => r.contract.toLowerCase() === contract.toLowerCase());
  if (!res || res.verdict !== 'CLUSTERS-REPLAY') { console.error(`${sym} ${contract.slice(0, 10)}: verdict ${res?.verdict ?? 'none'} — only CLUSTERS-REPLAY promotes`); process.exit(1); }
  const disc = JSON.parse(readFileSync('data/vesting-discovery.json', 'utf8'))[sym.toUpperCase()];
  const dc = (disc?.contracts || []).find((c) => c.addr.toLowerCase() === contract.toLowerCase());
  const upgradeable = /proxy|upgradeable|beacon/i.test(dc?.why || dc?.name || '') ? true : (args.upgradeable === 'true');
  const clusterSpec = { windowDays: res.params.windowDays, minRatio: res.params.minRatio, minRecipients: res.params.minRecipients,
    baselineDaily: Math.max(res.medianDaily, 1), n: res.n, hits: res.hits, offIndex: res.offIndexClusters.length, spanDays: res.spanDays,
    basis: `derived on ${res.n} past cliffs: replays at ${res.hits}/${res.n} under w${res.params.windowDays}/r${res.params.minRatio}; grid ${res.grid.map((g) => 'w' + g.windowDays + 'r' + g.minRatio + ':' + g.hits).join(' ')}; off-index clusters ${res.offIndexClusters.length}` };
  const cliffDates = res.perCliff.map((c) => ({ date: c.cliff, ratio: c.ratio, recipients: c.recipients, cluster: c.cluster }));
  const future = (rep.futureCliffs || []).map((d) => ({ date: d, cluster: null }));
  const { promoteRow: pr } = await import('./src/core/unlock-promote.js');
  const row = pr(j.tokens[idx] ?? { sym: sym.toUpperCase(), name: args.name ?? sym }, {
    events: [{ date: new Date().toISOString().slice(0, 10), source: 'contract-cliff', detail: args.detail ?? `Post-cliff claim clusters replay on ${res.hits}/${res.n} index cliff dates from vesting contract ${contract.slice(0, 10)} (${res.distinctRecipients} distinct claimants; ${res.offIndexClusters.length} off-index clusters reported).` }],
    note: args.note ?? j.tokens[idx]?.note ?? '', enforcement: 'contract', contract, clusterSpec,
    cliffDates: [...cliffDates, ...future], upgradeable, stage: args.stage ?? 'STANDARD',
  });
  if (idx < 0) j.tokens.push(row); else j.tokens[idx] = row;
  j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (contract-cliff ${row.sym} via promote-unlock.js)`;
  writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1)); renameSync('unlocks.json.tmp', 'unlocks.json');
  console.log(`${row.sym} promoted CONTRACT-CLIFF (enforcement:contract, ${res.hits}/${res.n} cliffs replay, upgradeable ${upgradeable}, stage ${row.stage}, ${future.length} future cliffs).`);
  console.log(`   NEXT: node derive-falsifier-strength.js ${row.sym} && node promote-unlock.js ${row.sym} strength=auto — boot refuses a verified row without derived strength.`);
  process.exit(0);
}

// A token discovered by the scan has no row yet. The identity row (sym + name) is
// constructed HERE, through the one sanctioned path, so promotion still never
// hand-edits unlocks.json. name= is required for a new row: identity is explicit.
if (idx < 0) {
  if (!args.name) { console.error(`${sym} not in unlocks.json — pass name="..." to create its identity row through this path (never hand-edit).`); process.exit(1); }
  j.tokens.push({ sym: sym.toUpperCase(), name: args.name });
  idx = j.tokens.length - 1;
  console.log(`identity row created for ${sym.toUpperCase()} (${args.name})`);
}

const eventDate = args.date ?? null;
// onchain-cadence promotions must carry the machine-checkable spec that lets
// cadence-watch.js demote them automatically — promoteRow refuses them without it:
//   wallet=0x... expectDay=6 meanAmount=12069436 monthsObserved=13 [roll=nextBusinessDay] [monthEnd=1] [graceDays=3]
// FAMILY spec: wallets=0xaaa:7822556,0xbbb:1364336 (ref:mean pairs, refs resolved
// against report files exactly like single wallets). Use this whenever the message
// claims a family total — the falsifier must cover what the alert asserts.
// tolerance=auto derives the band from the ROW'S OWN observed history (3x MAD),
// because a global constant fits whichever row it was written for. Ratios come from
// the cadence report's emission series, summed per month across the watched wallets.
function autoTolerance(sym, walletAddrs, mean) {
  const rep = JSON.parse(readFileSync('data/cadence-report.json', 'utf8'))[sym];
  const watched = new Set(walletAddrs.map((a) => a.toLowerCase()));
  // A month excluded through annotate-verdict.js (a catch-up window) is real but not the
  // schedule's level: it stays out of the band, exactly as it stays out of the mean.
  let excluded = new Set();
  try { excluded = new Set(Object.entries(JSON.parse(readFileSync('data/cadence-watch.json', 'utf8')).months?.[sym] || {}).filter(([, r]) => r?.excluded).map(([k]) => k)); } catch { /* none */ }
  const byMonth = {};
  for (const p of rep?.perWallet || []) {
    if (typeof p.solo !== 'object' || !watched.has(p.addr.toLowerCase())) continue;
    for (const e of p.solo.emissions) { const m = e.d.slice(0, 7); if (e.excluded || excluded.has(m)) continue; byMonth[m] = (byMonth[m] || 0) + e.amt; }
  }
  const ratios = Object.values(byMonth).map((v) => v / mean);
  return deriveTolerance(ratios);
}

const famSpec = args.wallets ? {
  wallets: args.wallets.split(',').map((pair) => {
    const [ref, mean] = pair.split(':');
    return { addr: resolveWalletRef(ref, reportAddresses()), meanAmount: Number(mean) };
  }),
  ...(args.familyMean ? { familyMean: Number(args.familyMean) } : {}),
} : null;
if (famSpec && args.tolerance) {
  if (args.tolerance === 'auto') {
    const mean = famSpec.familyMean ?? famSpec.wallets.reduce((s, w) => s + w.meanAmount, 0);
    const d = autoTolerance(sym.toUpperCase(), famSpec.wallets.map((w) => w.addr), mean);
    famSpec.tolerance = d.tolerance;
    famSpec.toleranceBasis = d.basis;   // the derivation travels with the number
    famSpec.toleranceN = d.n;           // n=11 is visibly weaker evidence than n=30
    famSpec.toleranceAt = new Date().toISOString().slice(0, 10); // STATIC from here:
    // re-derived only by an explicit re-promotion, never by the watch as windows
    // accrue (that would let a drifting schedule widen its own band).
    console.log(`tolerance derived: ±${Math.round(d.tolerance * 100)}% — ${d.basis}`);
  } else famSpec.tolerance = Number(args.tolerance);
}
const alsoObserve = args.alsoObserve ? args.alsoObserve.split(',').map((r) => resolveWalletRef(r, reportAddresses())) : null;
const cadence = famSpec ? {
  ...famSpec,
  ...(args.expectDay ? { expectDay: Number(args.expectDay) } : {}),
  ...(args.monthEnd ? { monthEnd: true, expectDay: Number(args.expectDay ?? 31) } : {}),
  monthsObserved: Number(args.monthsObserved),
  ...(args.roll ? { roll: args.roll } : {}),
  ...(args.graceDays ? { graceDays: Number(args.graceDays) } : {}),
} : args.wallet ? {
  wallet: resolveWalletRef(args.wallet, reportAddresses()),
  ...(args.expectDay ? { expectDay: Number(args.expectDay) } : {}),
  ...(args.monthEnd ? { monthEnd: true, expectDay: Number(args.expectDay ?? 31) } : {}),
  meanAmount: Number(args.meanAmount),
  monthsObserved: Number(args.monthsObserved),
  ...(args.roll ? { roll: args.roll } : {}),
  ...(args.graceDays ? { graceDays: Number(args.graceDays) } : {}),
} : null;
// Event construction: default REPLACES provenance; addEvent=1 PREPENDS the new event
// (events[0] drives the message's confidence line) keeping history; keepEvents=1
// reuses existing events untouched — for attaching a falsifier (cadence/reviewBy/
// enforcement) without fabricating a new provenance event.
const newEvent = { date: eventDate ?? new Date().toISOString().slice(0, 10), source: args.source, detail: args.detail };
const oldEvents = j.tokens[idx].events ?? [];
const events = args.keepEvents ? oldEvents : args.addEvent ? [newEvent, ...oldEvents] : [newEvent];
// ITEM 10 — a row under an ACTIVE cadence demotion is re-promoted only on evidence
// dated after the demoting window (repromotionProblems). Inputs are the watch's own
// record and the cadence report's emission series for the spec's wallet(s); nothing
// is typed, and there is no override flag — the rule refuses, it does not advise.
if (cadence) {
  const { repromotionProblems } = await import('./src/core/unlock-promote.js');
  const { loadWatchState, activeDemotions } = await import('./src/sources/calendar/cadence-watch.js');
  const st = loadWatchState();
  const dem = activeDemotions(j.tokens, st)[sym.toUpperCase()];
  if (dem?.kind === 'DEMOTE') {
    const rep = existsSync('data/cadence-report.json') ? JSON.parse(readFileSync('data/cadence-report.json', 'utf8'))[sym.toUpperCase()] : null;
    const addrs = new Set((cadence.wallets?.map((w) => w.addr) ?? [cadence.wallet]).map((a) => a.toLowerCase()));
    const series = (rep?.perWallet || []).filter((w) => addrs.has(w.addr.toLowerCase()) && typeof w.solo === 'object');
    const emissions = series.length ? series.flatMap((w) => w.solo.emissions || []) : null;
    const largestSeen = st.months?.[sym.toUpperCase()]?.[dem.month]?.largestSeen;
    const problems = repromotionProblems({ spec: cadence, demotion: dem, largestSeen, emissions });
    if (problems.length) { console.error(`${sym.toUpperCase()}: REFUSED — active demotion ${dem.month} (${dem.window}):\n  ${problems.join('\n  ')}`); process.exit(1); }
  }
}
const row = promoteRow(j.tokens[idx], {
  monthlyDay: args.monthlyDay ? Number(args.monthlyDay) : null,
  date: eventDate,
  note: args.note ?? j.tokens[idx].note ?? '',
  operatorNote: args.operatorNote ?? j.tokens[idx].operatorNote ?? null,
  events,
  cadence,
  enforcement: args.enforcement ?? null,
  reviewBy: args.reviewBy ?? null,
  stage: args.stage ?? null,
  alsoObserve,
});
const dropped = Object.keys(j.tokens[idx]).filter((k) => !(k in row));
j.tokens[idx] = row;
j.lastReviewed = new Date().toISOString().slice(0, 10) + ` (promoted ${row.sym} via promote-unlock.js)`;
writeFileSync('unlocks.json.tmp', JSON.stringify(j, null, 1));
renameSync('unlocks.json.tmp', 'unlocks.json');
console.log(`${row.sym} promoted (constructed, not patched).`);
if (row.cadence || row.reviewBy) console.log(`   NEXT: node derive-falsifier-strength.js ${row.sym} && node promote-unlock.js ${row.sym} strength=auto — boot refuses a verified row without derived strength.`);
if (dropped.length) console.log(`estimated-era fields dropped: ${dropped.join(', ')}`);
console.log('Boot assertion will verify no estimated-only fields remain on verified rows.');
