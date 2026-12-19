<!-- PREMISE
Written against: v0.18.3 (header) — body is an APPEND-ONLY LOG through v0.26.0.
Reviewed: 2026-08-29
Assumes:
- Entries are dated and never rewritten; a later entry supersedes an earlier one.
  Read bottom-up for current state, top-down for how it was reached.
- The population caveat below still holds: executable depth medians sit BELOW the
  $25k gate, so every multiplier is measured on a population thinner than the gate.
-->

# READ THIS FIRST — POPULATION CAVEAT (top-level, v0.18.3)

Both cohort medians of executable depth sit BELOW the $25k gate ($8k single,
$5k multi, where known). The ENTIRE canonical corpus — every multiplier now
governing live behaviour (PUMP 0.730, DUMP 0.757, all five), the PUMP-HIGH
distribution, the stops-hurt finding, the expectancy ordering, the
conjunction test — was measured on a population the system NO LONGER ALERTS
ON. These findings may transfer to gate-passing symbols or may not; nothing
in this corpus can say which.

EVERY MULTIPLIER IS PROVISIONAL-BY-POPULATION, not merely provisional-by-
sample-size. The FLOORED cohort (gated, accruing since v0.14) is the only
one that will ever answer it. SCHEDULED: re-derive every module statistic
on gate-passing FLOORED rows the moment gated n>=100 per module; until
then, treat all numbers below as describing the population we USED to
alert on.

---

# Reconciliation notes for REMAINING-WORK.md (updated 2026-08-10)

Live version is v0.17.0 (public channel @radaralert22 receives all signal
alerts; heartbeats DM-only). Update Part 0's version line when pasting.

## Storage: JSON-in-OneDrive is DEFENSIBLE, not a mistake to fix

Part 0's "node:sqlite in %LOCALAPPDATA%" describes the spec. The
implementation is zero-dep JSON inside OneDrive, and that design is sound
on its own terms: the original corruption warning was about SQLITE on a
synced path (WAL files, hot page writes, sync scanning mid-transaction).
JSON with atomic temp-write-plus-rename has no such failure mode — rename
is atomic on the same volume, so OneDrive only ever sees closed, complete
files. Different design, not a worse one. A fresh agent must NOT "correct"
this to match Part 0.

Residual risks that atomic rename does NOT cover — narrower, named:
  1. OneDrive CONFLICT COPIES if the file appears modified in two places
     (e.g. cloud restore racing a local write). Watch for
     "outcomes-<machine>.json" siblings; their presence means reconcile.
  2. Transient locks during sync scans — already mitigated by the
     EBUSY-retry in store.js, but new writers must use the same pattern.

## Migration trigger (converts a standing question into a threshold)

JSON rewrites the whole corpus per append — O(n) per write. At 20k rows
that is nothing. Revisit node:sqlite ONLY when append latency or resident
memory becomes measurable in the logs, not before. Until a number trips,
the answer is "no migration".

Also: "config in JSON, hot-reloadable" in Part 0 — actual is .env +
config.js, restart to apply. Same rule: a decision, not a correction.

## Budget semantics corrected in v0.17.1 (supersedes Part 0's ≤12/day line)

"Top 12 of a day" is unimplementable online — push decisions are
irreversible and made one at a time. Corrected to tier-based exemption:
RISK + A-tier bypass; B-tier hard-capped, rolling 24h; C-tier digest-only.
No queue exists anywhere in dispatch (verified by grep); nothing defers.
Replay under new semantics: 3,544 -> 80 pushes / 25.4d (3.2/day), breaker
never trips, 206 C-tier singles reclassified digest-only. Floor-clearance
is a PROXY for quality, not proof — FUNDING clears it at 41% win. The
outcome loop exists to fix exactly that calibration.

## CANONICAL BENCHMARK (fixed 2026-08-10, v0.17.2) — use this, nothing else

Denominator: the frozen UNFILTERED cohort — outcomes rows recorded BEFORE
the first suppression reason appears (epoch 2026-08-09T00:26Z, derived
from data at every load, clobber-proof). 2,119 rows / 24.1 wall-clock days.

  BEFORE (pre-floor, everything pushed):  87.9 pushes/day
  AFTER  (v0.17.2 tier semantics):        see replay output in session log
  All future before/after comparisons replay THIS cohort only. It never grows.

Two corrections shipped with v0.17.2:
  1. Regime tags are now DERIVED at load (first-suppressed-row epoch), after
     a file-edit backfill was silently clobbered by the running bot's save().
     Editing outcomes.json while the bot runs is FORBIDDEN.
  2. modulePrecision dedupes one sample per (module, symbol, UTC day). The
     Aug-9 duplicate flood had pushed REVIVAL's multiplier to 1.15 (58% "win"
     from ~673 copies of a few tokens). Deduped: REVIVAL 0.774, PUMP 0.729.
  3. The daily digest EXISTS as of v0.17.2 (DIGEST_HOUR_UTC, default 18:00):
     C-tier "digest-only" now reaches the channel once a day. Before this it
     was functionally a silent drop, which contradicted the tier's name.

## FROZEN (v0.17.3, verified with deduped multipliers)
Benchmark: UNFILTERED 2,119 rows / 24.1d = 87.9/day BEFORE -> 2.86/day
AFTER (69 pushes: LISTING 62, RUG 6, CONFLUENCE 1). Computed AFTER the
symbol-day dedup; re-verified identical on a second run.
Deduped multipliers (all five survive the n>=100 gate — closest REVIVAL n=148):
  DUMP 0.869 (n=339, 43%) | FUNDING 0.835 (n=308, 41%) | VOLUME 0.811 (n=224, 40%)
  REVIVAL 0.774 (n=148, 37%) | PUMP 0.729 (n=301, 36%)
Lost-update guard is STRUCTURAL as of v0.17.3: every outcomes save checks file
mtime vs our last write; external modification -> .conflict sidecar + operator
log, never a clobber. The "never edit while running" rule no longer relies on
anyone remembering it.

## Expectancy deep-checks (v0.18.1, 2026-08-10) — all figures GROSS
NO fees/slippage anywhere in the pipeline; subtract ~0.2-0.4%/round trip.
Q1 top-of-distribution: WORSE, not better. FUNDING HIGH (n=109): -1.22% vs
-0.44% all — dead at the top of its own distribution, "wrong threshold"
diagnosis REJECTED. PUMP HIGH (n=23): -12.2% — inverted; fading pump-HIGH
was ~+12% gross on this sample. The most promising number in the corpus;
feed to step 8 as a candidate BEARISH input, do not trade on n=23.
Q2 crude stop (-2% at h1, else h24): HURTS PUMP/DUMP/REVIVAL (early
drawdown tends to recover by h24), helps only FUNDING (+0.50). The
"fixed-horizon is the worst rule" hypothesis is NOT supported at -2%/h1;
proper answer needs MFE/MAE, now being tracked (3-point path, v0.18.1).
Q3 score-decile: unanswerable yet — scores are null on UNFILTERED rows;
becomes answerable as the FLOORED cohort accrues alpha. Re-run in ~2 weeks.

## v0.18.2 — flip-sign, feasibility, cost model
FLIP-SIGN — RETRACTED AS EVIDENCE (v0.18.3): E_short == -E_long identically
(median antisymmetry); the mirror table was arithmetic restating the prior
result, not corroboration. The exact decimal symmetry was the tell. What
STANDS as evidence for mean reversion: (1) PUMP-HIGH distribution — median
-13.5, IQR [-34.0,-1.1], n=26, only a small minority of strong pumps
continue; (2) stops hurting PUMP/DUMP/REVIVAL (drawdowns recover by h24).
STEP 8 DIRECTIONS: price-family modules enter UNSIGNED by default; only
PUMP-HIGH carries a distribution-grounded bearish prior. REVIVAL is noise
around zero net of costs — unsigned, let conjunction decide.
SHORT-SIDE ASYMMETRY: a short's loss is unbounded; medians cannot see the
tail that kills it. See right-tail query in session log. Perp FUNDING
payments are NOT in the cost model (spot round-trip only) — any short-side
evaluation must add funding/borrow before being believed.
PUMP-HIGH robustness: median -13.5%, IQR [-34.0,-1.1], mean -16.4 (n=26).
Not a one-token artifact. (The -12.17 was the median-based composite.)
FEASIBILITY: PUMP-HIGH ∩ gate ∩ perp = 2 of 23 (binance ESP, ETH). The
inversion is real and 91% UNHARVESTABLE — thin books are what make 20%/5m
candles possible. Prime directive in a new costume. The harvestable slice
grows naturally: post-universe-gate, new PUMP-HIGH candidates increasingly
come from gate-passing symbols; re-measure the tradeable subset in 2 weeks.
COST MODEL: expectancy is now NET (2x taker + 2x half-spread, per-venue
table, stored alphas stay gross). Every future figure is net by default.

## Step-8 premise test + two corrections (v0.18.3)
TAIL FLOOR: n=30 cannot characterize a tail. The observed PUMP-HIGH max
(+39.2%) is the largest of thirty draws, not the distribution's max —
microcap pumps of +200% exist and are simply absent from this window.
"1-in-10 shorts sit through +16..+39%" is the FLOOR on fade risk, not the
estimate. Do not treat 39% as a bound.
STOPS ASYMMETRY: "stops hurt" is a LONG-side finding (truncating drawdowns
that recover). On the SHORT side a stop protects against the unbounded
continuation — the only thing that can seriously hurt a fade. The
conclusion does NOT transfer across sides.
CONJUNCTION PREMISE (verdict scoped after confound check): single -0.81%
vs multi-family -1.62% net (n=94), pre-registered +0.5% threshold not met.
BUT the multi-family subset is CONSISTENT WITH a liquidity confound (depth
known for only 13 of 94 multi rows / 250 of 1348 singles — n=13 cannot
confirm it; do not read as settled), and gate-restricted n collapses — so the honest verdict is
"UNDETERMINED FOR THE POPULATION WE NOW ALERT ON", not "conjunction doesn't
help". Ship CONJUNCTION_BONUS=1.0; earn per family-pair from live gated
outcomes. Do NOT let a future session read this as a tested negative on the
relevant population.
MAGNITUDE-NOT-DIRECTION (live hypothesis for cross-cutting A): win rate is
36% in BOTH subsets — agreement adds zero directional accuracy; it selects
for LARGER moves. If confirmed on gated data, co-occurrence belongs in
position sizing / stop width / volatility expectation ("will move hard,
direction unknown"), not in entry conviction.

## UPTIME — first MEASURED cost of desktop-only hosting (2026-08-12)

The $5/month VPS argument stopped being hypothetical on the Aug 12 CPI (FULL
tier, the module's highest-signal event class):
- T-60m warning MISSED: the desktop was off 11:30-12:15 UTC. Correctly
  suppressed by missed-not-late — but the miss itself is a hosting artifact.
- No pre-print basis snapshot (bot down at T-10m), so T+5m/T+30m reaction
  reports had an empty numerator even after recovery.
- T+5m and T+30m then fired at 13:11 UTC into a dead network and were LOST
  (broadcast swallowed rejected sends — fixed in v0.19.2, delivery is now
  part of "dispatched" and retries within per-stage freshness windows).
Macro stages are pinned to exact clock times we do not control; every other
module tolerates gaps because markets re-emit their signals — the calendar
does not. One measured instance = log it; two = move the bot. (Constraint
reminder: $0/month is the standing budget — a VPS is a USER decision, not
one a session may make.)
MEASURED (same day, analyze-uptime.js, 25 full days of outcomes-row coverage,
median row gap 1.0m so empty hours = real downtime): the awake profile is
FLAT ~44-60% at EVERY UTC hour — there is no reliably-awake window at all.
Against the remaining 2026 calendar: 10/28 FULL-tier stages fall in hours
awake <50% of days, but the honest statistic is expected misses = sum(1-cov)
= ~14 of 28 FULL stages (~half of every CPI/FOMC cycle), FOMC worst (18-19Z
= 44-48% awake). STANDARD: ~8 of 18. On this hardware the macro module is a
coin flip per stage. Caveat: profile mixes the pre-autostart development era
(Jul 15-31) with the current always-on config — re-run after 2 clean weeks
if a cheaper answer is wanted before deciding. Decision remains the USER's.
RESOLVED $0 (same day): event log showed the failure mode is SLEEP, not
shutdown — last true boot Aug 2; the CPI-killing 15.8h gap was Modern
Standby (slept 22:11Z, woke 13:11Z). Fixes applied: sleep-on-AC set to
never (powercfg), autostart confirmed (Startup\market-radar.vbs), and 28
Task Scheduler WAKE TIMERS registered (\MarketRadar\), one at T-15m before
every remaining FULL-tier stage, generated from macro-calendar.json by
gen-wake-timers.js — RERUN gen-wake-timers.js + SETUP-WAKE-TIMERS.bat
whenever the calendar changes. Wake timers verified Enabled on AC; DC
(battery) enable attempted best-effort. The 117 short scattered gaps were
S0 idle-sleep naps, which never-sleep-on-AC removes when plugged in.
Re-measure with analyze-uptime.js after 2 clean weeks; the $5 VPS question
is now conditional on that number, not on waiting for a second miss.

## META-FINDING — delivery layer untested (2026-08-13 fix session, v0.20.0)

Two days of reading live channel output produced FOUR delivery-layer bugs
none of which any test caught: double digest (in-memory sent-flag re-armed
by restart), heartbeat not delivering its telemetry payload, DIGEST-tier
macro events computed-classified-dropped (tier with no reader, second
instance of the class), MEXC flooding the listing carve-out (3 micro-cap
pushes in one minute; 62/69 historical pushes were LISTING). The suite
validated that alerts are CONSTRUCTED correctly, never that they are
ROUTED to a reader and arrive exactly once. Construction has weeks of
coverage; delivery had two days and yielded four bugs — assume more.
Fixed in v0.20.0: fixed-UTC-day digest with persisted delivery-gated
marker; heartbeat = separate telemetry message (uptime, funnel, collector
last-success ages via pulse.js, bug counter) that fires even on all-zeros;
boot assertion in routes.js (unroutable tier = startup failure, same
discipline as the admit self-test); listing carve-out venue-tiered —
tier-1 (upbit/bithumb/coinbase/binance) push immediately, everything else
defers to digest + T+30m liquidity re-check, promoted only past a $25k
executable floor with the delay disclosed and conviction derived from
measured depth. PPI promoted to STANDARD (operator revealed preference),
future PPI dates entered from the official BLS schedule (verified).
Wake-SELFTEST housekeeping: the machine never slept before the trigger
passed, so the wake MECHANISM remains UNTESTED, not failed. Reframe:
sleep-on-AC=never is the PRIMARY uptime fix; the wake timers are the
battery/lid backstop. All fixtures permanent in test-delivery.js (21).
MULT SNAPSHOT WAS A NO-OP FOR TWO DAYS (v0.20.2 -> fixed v0.21.5).
recordAlert() builds each row from an explicit FIELD WHITELIST, so `mult`
was stamped by the dispatcher and silently DISCARDED on write. Nothing
complained; rows kept accruing. Found only because the accumulator
instrument was built and immediately printed "floored +113 · mult +0".
The stamp therefore begins 15 Aug, NOT 14 Aug — rows between are
multiplier-unknown like everything before them (see cohort markers).
LESSON: any new per-row field must be added to recordAlert's row literal
as well as the call site, and "I'll confirm on the next recorded row" is
not verification — it was said and then not done.
MULT SNAPSHOT (intent, v0.20.2): every outcome row carries `mult` — the
module's precision multiplier AT DECISION TIME. Multipliers recompute
hourly, so identical candidates score differently hour to hour (observed
same-day spread: FUNDING-MEDIUM 35/48/58). Rows recorded before v0.20.2
have no `mult`; the FLOORED re-derivation must control for it and treat
pre-0.20.2 rows as multiplier-unknown.
COHORT MARKERS — now THREE, all load-bearing for the re-derivation:
  1. collectedUnder: UNFILTERED | FLOORED (regime, epoch-derived)
  2. Aug 10 digest-only hole (~dozens of C-tier rows vanished unrecorded
     under the broken admit tail; FLOORED's earliest day is thin)
  3. pre-/post-v0.20.2 `mult` stamp: rows before the stamp are
     FLOORED-BUT-MULTIPLIER-UNKNOWN and must be their OWN category in the
     re-derivation — do not fold them in with fully-stamped rows and do
     not back-fill a guessed multiplier onto them. Same reasoning that
     created collectedUnder: cheap to record at the boundary, impossible
     to reconstruct honestly later.
LABEL DRIFT (14 Aug, v0.20.3): Bybit renamed equity perps "TradFi
Perpetual Contract" — six Korean-equity perps (SAMSUNGEM, LGELECTRONICS,
NAVER, HANMI, KODEX200, ZHONGJI) walked past all three equity checks
(drifted label regex, US-only name list, symbol set too new to contain
them) and pushed individually at 10:34. Instance fix: 'tradfi' + 'etf'
added to the marker regex. CLASS fix: batch collapse — 3+ same-type
announcements from one venue in one poll cycle now dispatch as ONE
message; whatever the next unrecognized label is, it arrives as a batch
and floods as a single alert. Fixtures in test-delivery.js (41).
CATALYST DOOR WIDENED (v0.20.4): Fix 4 tiered LISTING by venue but PERP
and ANNOUNCE kept unconditional RISK bypass — the 14 Aug Bybit equity
perps came through the door Fix 4 had not closed. catalystRoute() now
covers LISTING+PERP+ANNOUNCE: tier-1 (upbit/bithumb/coinbase/binance)
pushes, everything else defers. Spot listings with a book keep the T+30m
liquidity re-check and promotion path; announcement-time catalysts have
no book to check, so they route to st.digestPool (their reader — a tier
without one is the Fix-3 bug). EXEMPT: delists (risk runs toward holders,
same logic as RUG/DEPEG) and already-promoted alerts.
ONE EQUITY CLASSIFIER (v0.20.4): the announcement path had its own
tokenized-equity regex that drifted out of sync with taxonomy.js — a
direct cause of the TradFi miss. isEquityText() now lives in
core/taxonomy.js and is the single owner of label markers, company-name
and symbol-set checks. When a venue invents the next product-line name,
add it THERE and nowhere else.

## BUG CLASS — "unconditional bypass wearing a justification"

Third instance in two days, so it gets named. Every bypass is granted for
a stated reason, and that reason implies a QUALIFYING CONDITION. If the
condition is never checked, the bypass is unconditional and becomes a
flood vector the moment a venue does something at volume.

  1. LISTING carve-out — "gate the trade, not the catalyst". Condition:
     the listing is a rare, repricing event. Never checked → MEXC listed
     constantly, 62/69 historical pushes were LISTING. Fixed v0.20.0 by
     venue tiering.
  2. PERP/ANNOUNCE RISK bypass — "announcements are catalysts". Condition:
     same rarity premise. Never checked → six Bybit equity perps in one
     minute, 14 Aug. Fixed v0.20.4 by extending the same tiering.
  3. DELIST exemption — "the risk runs toward HOLDERS". Condition: you
     hold it. NOT TESTABLE — position awareness is cross-cutting B,
     unbuilt. MEXC/Gate run batch delist sweeps of 10-20 tokens, so this
     was one RISK-tier push about tokens never held. Fixed v0.20.5 with
     an INTERIM PROXY: tier-2 delists push only on a symbol the universe
     has VERIFIED tradeable ($25k executable); tier-1 delists still push
     unconditionally (a Binance/Upbit delist repriced the asset for
     everyone). Known limitation: a held-but-never-swept token routes to
     digest. Replace the proxy with a real position check when B lands.

RULE GOING FORWARD: any new bypass must state its qualifying condition
AND the check that tests it. If the condition can't be tested yet, ship
the narrowest available proxy and record the limitation here — never the
bare exemption.

REMAINING AUDIT (bypasses still in admit()) — CORRECTED. Distinguish
three states, because "safe" and "never tested" look identical in an
audit and that is how the next bypass gets waved through:

  STRUCTURAL (condition holds by construction):
    UPBIT  — Korean listings are genuinely rare, venue-limited.
    DEPEG  — fires only on a peg break, bounded by stablecoin count.
    UNLOCK / CPI / MACRO / TGE — calendar-driven, so push volume is
      bounded by the calendar file itself, which we hand-maintain.

  CONTINGENT (rarity is a side effect of something else being quiet, and
  has a KNOWN EXPIRY):
    RUG — fires on blocked DEX candidates. Its low volume (6 of 69) is
      NOT a property of RUG: it is a side effect of DEX being near-silent
      because REVIVAL self-silenced on expectancy. RUG push volume scales
      DIRECTLY with DEX candidate volume, so re-enabling DEX revival in
      STEP 11 removes the thing keeping it quiet. ==> RE-EVALUATE RUG'S
      BYPASS AS PART OF STEP 11, before shipping it, not after the
      channel floods. Whoever ships step 11 must trip over this line.

  UNTESTED (premise has never been exercised at all):
    CASCADE — in RISK_TYPES with NO PRODUCER until step 7. It has never
      fired, so its rarity premise is unverified rather than verified.
      Not a bug; but do not read its silence as evidence of safety.
      State and check its qualifying condition when step 7 lands.

  *** THIS WHOLE TABLE IS SUPERSEDED BY v0.23.0 — READ THIS FIRST ***
  Every RISK_TYPES member is now ALSO a FACT_TYPES member, so the
  RISK-bypass branch inside admit() is UNREACHABLE: facts return above it.
  The table above describes a DEAD BRANCH and is kept only as the record of
  how the class was found. The bypass question has MOVED, not vanished:
    - Facts are unbudgeted because their volume is "naturally bounded by
      how often things happen". That is the new qualifying condition, and
      it is currently TRUE ONLY BECAUSE every fact type is driven by an
      external event (a venue posts a notice, a print lands).
    - The first fact type whose volume is set by a THRESHOLD WE CHOOSE
      rather than by an external cadence breaks that premise. CASCADE
      (step 7) is exactly that, and FUNDING already is — its threshold is
      ours (FUNDING_MIN_PCT), and it fired 455 times in the corpus.
      ==> AUDIT ITEM: FUNDING-as-fact is the live test of the unbudgeted
      premise. Watch fact volume; if it exceeds ~25/day the threshold is
      wrong, and the fix is the threshold or the classifier, NEVER a cap
      (a cap on facts reintroduces the queue by another name).
  Re-run the three triggers against FACT volume, not just RISK bypasses.

RE-RUN THIS AUDIT ON ANY OF THREE TRIGGERS:
  1. a type joins RISK_TYPES;
  2. a silenced module is re-enabled (RUG/step 11 is the live example);
  3. a GATE OR THRESHOLD that a bypass's qualifying condition REFERENCES
     is changed — the delist proxy is defined by the $25k executable
     gate, so moving that number silently moves the proxy's coverage,
     and rug-screen strictness feeds RUG volume the same way.

Trigger 3 is the quietest of the three: threshold tuning feels local and
its effects are not. Threshold definition sites carry a back-reference
comment (grep AUDIT-TRIGGER) so the person changing the number trips over
this without having to remember the notes exist.

## DIGEST NARROWED — C-tier is recorded-only (v0.21.0, 14 Aug)

C-tier price signals no longer appear in the digest. On 13 Aug, 11 of 12
slots were WHALE — a module below the n>=100 gate carrying NO precision
multiplier (unshrunk 60) while every measured module was scaled down —
and they were the same tokens (EIGEN, ZRO, SHIB) already auto-suppressed
from pushes. They had not stopped; they had relocated into a daily
message. Digest payload is now DIGEST-tier calendar events + deferred
tier-2 catalysts only, and the digest is CONDITIONAL: no payload, no
message. Most days that is silence.
This does NOT weaken silence-is-falsifiable: the HEARTBEAT still fires
daily with uptime, funnel, bug counter and collector ages. Content is
conditional; TELEMETRY IS NOT. Keep that split.
RECORDED-ONLY MEANS STILL RECORDED — C-tier candidates keep entering
outcomes with suppression reason and mult stamp; the FLOORED cohort and
the re-derivation depend on it. Only the digest's SOURCE QUERY changed
(fixture asserts the 13/08 window row count is unchanged: 58 C-tier rows
present, 0 drawn).
config.tiers now DECLARES delivery per tier, and the boot assertion
distinguishes a declared recorded-only tier (passes) from an accidental
no-reader (fails). Without that distinction the only way to express
"measured but not messaged" would be to route around the gate.

## BUG CLASS — "asserts the environment while appearing to assert logic"

Second class named this week, three instances in three days. A guard or
fixture that fails for a NON-CODE reason is a guard that eventually gets
commented out, and its failures are worse than useless: they look like
regressions.

  1. BOOT SELF-TEST was data-dependent (v0.20.1) — admit()'s below-floor
     case depended on LIVE multipliers, which recompute hourly. A fresh or
     RESTORED data dir scored FUNDING-MEDIUM at 58 and FAILED BOOT, i.e.
     the safety gate blocked startup exactly in the restore-from-backup
     scenario the backups exist for. Fixed: inject synthetic multipliers
     (withMultipliers); live-data condition became a non-fatal [diag] line.
  2. `state.json untouched` FIXTURE compared mtime (v0.21.1) — but the
     LIVE bot saves state every poll cycle, so it could not distinguish
     "the test wrote" from "the bot wrote" and failed whenever a save
     landed mid-run. Fixed: assert the actual property (no thread opened,
     no alert marker written) from in-memory state.
  3. 13/08 ROW-COUNT FIXTURE read the live outcomes table (v0.21.2) —
     historical windows are immutable, so concurrent appends were safe,
     but the table caps at 20k with evict-to-archive. When it fills those
     rows leave the file and the fixture fails for a reason unrelated to
     the code under test. Fixed: frozen snapshot at
     fixtures/outcomes-2026-08-13-window.json (69 rows, 8KB); live read
     retained as a NON-FATAL diagnostic that reports eviction.

RULE (full form — the second clause matters as much as the first):
  "Can this fail without anyone changing code?" If YES, it is testing the
  environment — which is FINE ONLY IF THE ENVIRONMENT IS THE SUBJECT.

  GATES must be deterministic: frozen inputs, injected clocks, in-memory
  state. They block boot/deploy, so a non-code failure makes them noise
  and then makes them deleted.

  CANARIES are SUPPOSED to fail when the world moves — that is their
  entire job. They run on their own schedule, alert the OPERATOR, and
  NEVER block a deploy or a boot.

DO NOT "FIX" A CANARY BY FREEZING ITS INPUT. Freezing the BLS page would
convert a working canary into a fixture that can never tell you anything.
A future session applying only the first clause would delete these for
rule violation, so they are inventoried:

  CANARIES (environment IS the subject — keep them live and failing-loud):
    - verifyCalendar() (macro.js): weekly compare of hand-entered CPI
      dates against bls.gov. MUST fail on reformat/date change; logs
      [macro][OPERATOR], never mutates the calendar, never blocks.
    - GoPlus rug screen (rugscreen.js): fail-CLOSED on endpoint change,
      status UNVERIFIABLE rather than a silent pass.
    - Exchange announcement parsers (announcements.js) + Upbit dual
      detector: feed-shape canaries. The 14 Aug 'TradFi' drift was one
      firing correctly-ish; batch collapse bounds the blast radius.
    - [boot][diag] live-multiplier line and the frozen-window sync
      diagnostic in test-delivery.js: report drift, never fail.

  GATES (deterministic, may block): admit() boot self-test (injected
  multipliers), tier-route assertion (declared config), test-delivery.js
  assertions (frozen snapshot + injected clocks/state), property-test.js
  monotonicity (replayed log prefix).
SWEPT 14 Aug: property-test.js / replay-dedup.js read data/bot.log
(append-only, historical prefix immutable — safe, and they are analysis
scripts rather than pass/fail gates). replay-budget.js reads the live
outcomes table but is a REPLAY TOOL, not a gate. test-delivery.js is now
hermetic apart from the declared diagnostics.

## THREE-STATE ANNOUNCEMENT CLASSIFIER (v0.21.3, 14 Aug)

isEquityText() was BINARY while every other classifier here is three-state
(unlocks verified/estimated/unverifiable · rug PASS/BLOCKED/UNVERIFIABLE/
NOT_APPLICABLE · bypass audit structural/contingent/untested). Binary meant
an unrecognised product line degraded to "not equity => crypto => push",
which is why 'TradFi' surfaced as six pushes instead of one operator line:
the classifier had no way to say I DON'T RECOGNISE THIS.
Now EQUITY | UNRECOGNISED | CRYPTO. UNRECOGNISED never pushes — it routes
to the digest pool and logs [announce][OPERATOR] naming the novel token(s),
the same shape as unlocks' `estimated` (recorded, never alerted).
Detection = novel-token against a rolling vocabulary (core/vocab.js,
data/announcement-vocab.json), seeded from 245 historical announcement
titles (31 tokens; 'tradfi' deliberately EXCLUDED from the seed so the
case that motivated this is caught).
GRADUATION IS AN EXPLICIT ACT, NOT A TIMEOUT (corrected same day).
The first cut quarantined new tokens for 7 days then trusted them
automatically — which expires on TIME, not on REVIEW. Away for a week, or
the operator line scrolls past during a busy stretch, and the token
graduates itself: equity perps push again and nobody decided that. Same
"safeguard whose lapse is indistinguishable from its success" pattern as
the data-dependent boot gate, the mtime fixture and the live-table
fixture. Now the vocabulary is a REVIEWED ARTIFACT, not an accumulating
cache: approved{} (a human put it there, trusted) vs pending{} (seen,
NEVER trusted regardless of age or count — a token seen 90 days and 40
times is still novel). Promote with `node approve-token.js <token>`;
bare `node approve-token.js` lists what awaits review and warns not to
approve equity labels. Unreviewed sightings ESCALATE rather than fade:
⚠️ new -> 🚨 repeat (>=1d or >=3 hits) -> 🚨🚨 UNREVIEWED-STALE (>=7d or
>=10 hits), in both the operator log and the digest entry.
ORDERING — found by running the seeded vocab against the LIVE Bybit feed
before deploy: novelty is checked LAST, only on titles that would
otherwise PUSH. Checked first, three promotional "Token Splash" posts
(no catalyst pattern, always correctly dropped) became UNRECOGNISED and
generated operator noise. A non-catalyst is a non-catalyst whatever words
it contains; novelty matters only when it changes a push decision. The
UNRECOGNISED record carries `would:` so the operator sees what it would
have been.


## PREDICTED CLASS — write-only accumulators (v0.21.5, 15 Aug)

Fifth instance of "a safeguard whose lapse is indistinguishable from its
success", and the first found by PREDICTION rather than by being bitten.
Things that accrue silently and are read WEEKS later share the profile:
ADV (~30d to maturity), MFE/MAE (~2w), the FLOORED cohort, the passive rug
calibration set, the mult stamp, and the daily backups. A stall is
invisible until the day the data is needed and three weeks are missing.
BACKUPS are the highest-stakes member: an unverified backup is a BELIEF,
not a safeguard, and the discovery moment is a recovery — exactly when it
must not fail.
Instrument (heartbeat, alongside collector ages and the digest line):
  Accumulators (24h): floored +N · mfe/mae +N · mult +N · rugcal +N · adv N cells
  Backup: newest Nh ago · N retained · restore-verified Nd ago
Escalates on: any accumulator at zero for 48H (48h not 24h, so genuinely
intermittent ones like rugcal do not cry wolf), newest backup OVER 26H, no
backup at all, or a restore drill never recorded.
IT PAID FOR ITSELF ON FIRST RUN, printing "mult +0" against "floored +113"
and exposing the whitelist bug above. The heartbeat is now the general
instrument for anything HEALTHY BY BEING QUIET — collectors, digest path,
accumulators, backups. Put the next such thing there too.
OPEN: st.lastRestoreDrill is not recorded, so the heartbeat says
"restore-verified never recorded". Run a restore drill on a COPY and set
it; do not fake the timestamp — the point is that the drill happened.

## WHITELIST GUARD + SELF-STAMPING DRILL (v0.21.6, 15 Aug)

WHITELIST: recordAlert's row literal is deliberate schema control and
STAYS — but it will drop the NEXT field exactly as it dropped `mult`, and
the next one will not happen to be instrumented; the discovery would be a
query returning nulls weeks later. Now droppedFields() diffs producer keys
against ROW_FIELDS ∪ NOT_PERSISTED and names anything discarded on an
[outcomes][OPERATOR] line, ONCE PER PROCESS (not per row). Adding a
persisted field = row literal + ROW_FIELDS; a transient one = NOT_PERSISTED
to silence it. Same move as everywhere this week: keep the safe default,
make the lapse noisy. The check is PURE (droppedFields) precisely so the
fixture need not call recordAlert against the live module — doing so pushes
rows into memory and can flush them to the real outcomes file, which is how
outcomes.json was torn once before.

RESTORE DRILL: `node restore-drill.js` restores the newest backups into a
temp dir, checks they parse, carry the fields the analyses need, span more
than a day, are less than 48h stale, and retain suppressed rows — then
STAMPS ITSELF to data/restore-drill.json on success. Self-stamping because
a hand-set timestamp gets set once and decays into a stale reassurance
saying "verified" about August; the number must be earned each time. The
stamp lives in its own file, NOT state.json, because a separate process
writing state would be clobbered by the running bot's next save (the
lost-update class). First run: 4,051 rows, 30.7d span, 1,927 suppressed —
all passed, heartbeat now reads restore-verified 0d ago and AGES from
there, so a forgotten drill goes loud on its own.
FUNCTIONAL CHECK ADDED (v0.21.7) — the automated drill was WEAKER than
the hand-run one from session 1, whose real proof was that
modulePrecision() computed FROM THE RESTORED ROWS matched live to within
0.002: downstream code actually ran off the backup. The first eight
automated checks were all structural (parse, fields, span, staleness,
suppressed retained) — they prove the file LOADS, not that the ANALYSES
WORK. A backup can pass all of them and still be subtly unusable: a field
present but empty, schema drift the parser tolerates, rows retained with
the wrong collectedUnder. Now the drill runs modulePrecision() AND
moduleExpectancy() off the restored rows and asserts both within 0.02 of
live (tolerance, not equality: the newest backup is up to a day behind).
Measured 16 Aug: drift 0.0000 on both, 5 modules each. The drifts are
recorded in the stamp so a future session can see the drill was
functional rather than structural.
INDEPENDENCE TEST (v0.21.7b) — the 0.0000 drift above was WEAKER THAN IT
LOOKED: the newest backup is minutes old, so comparing it to live is close
to comparing a file to itself, and it would return ~0 even if the restore
path silently fell through to the LIVE file — the one failure the drill
most needs to exclude. Ask what an assertion would FAIL on; if the answer
is "nothing plausible", it is not testing yet (same instinct that caught
the mtime fixture). So the drill now ALSO runs against the OLDEST retained
snapshot, where drift must be NON-ZERO (proves the archive was read) and
BOUNDED <0.4 (proves an old backup is still usable — what the tolerance
was written for). Measured 16 Aug against a 7d-old snapshot: precision
drift 0.0967, expectancy 0.0357, 3512 vs 4117 rows. Both stamped.
CALIBRATION FINDING from that measurement: multipliers move ~0.10 in a
WEEK, so the 0.02 tolerance is only valid for a SAME-DAY backup — do not
reuse it for older snapshots, and do not read a 0.09 drift on a week-old
file as a fault. It also bounds how stale the FLOORED re-derivation inputs
may be before the multipliers they produce are materially different.
DRILL AGE THRESHOLD (v0.21.7): 30d ⚠️, 60d 🚨, never-run 🚨 — without one,
"it ages from here" never actually went loud. Sits alongside 26h for
backups and 48h for accumulators.
RE-RUN THE DRILL periodically; it is the only check that proves the
backups are a safeguard rather than a belief.

## CONVERGENCE — multipliers are NOT settled, and expectancy is SATURATED
## (measured 16 Aug from the drill's two-snapshot comparison; PRE-STEP-8)

The 0.10/week drift is a CONVERGENCE measurement, not just a staleness
bound, and the per-module breakdown is the part that matters — a worst-case
aggregate could have been a thin module and would have said nothing:

  module    n     precision drift/wk   precision (09 Aug -> 16 Aug)
  PUMP      394   0.0967               0.7296 -> 0.6329
  DUMP      391   0.0460               0.8683 -> 0.8224
  FUNDING   327   0.0390               0.8344 -> 0.7954
  VOLUME    280   0.0552               0.8115 -> 0.8667
  REVIVAL   163   0.0313               0.7665 -> 0.7978

The WORST drift is the HIGHEST-n module (PUMP, n=394), which is the wrong
way round for an estimator settling as 1/sqrt(n). At these n, Beta(10,10)
shrinkage should be holding it far tighter. A module sitting near the 55
floor therefore flips push/no-push on roughly a weekly cadence — the
quantified form of the 35/48/58 FUNDING-MEDIUM spread the boot diagnostic
showed. TWO SNAPSHOTS IS NOT A TREND; the drill now keeps a SERIES
(history[] in data/restore-drill.json, drift normalised per week + deduped
n per module) and prints a 1/sqrt(n) expectation each run. Re-run weekly.
Falsification: if drift/week is still ~0.09 once n passes ~800, the
estimator is misbehaving rather than merely young, and step 8 must not
inherit it.

SEPARATE AND MORE URGENT — EXPECTANCY MULTIPLIERS ARE CLAMP-SATURATED:
  PUMP    E=-4.593  mult 0.6000 -> 0.6000
  DUMP    E=-1.630  mult 0.6000 -> 0.6000
  FUNDING E=-0.915  mult 0.6000 -> 0.6000
Their 0.0000 drift is NOT stability — it is the clamp floor. mult =
clamp(1 + E/E_SCALE, 0.6, 1.4), and these E values sit at or below the
floor, so the multiplier CANNOT MOVE no matter what the data does. For
three of five modules the expectancy weight currently carries ZERO
information: it is a constant 0.6 wearing the appearance of a measurement.
Only VOLUME (0.6395->0.6753) and REVIVAL (0.6408->0.6739) are still inside
the range and actually responsive.
STEP 8 DEPENDENCY: conjunction weights inherit these multipliers. Building
conjunction scoring on three constants and two live values would produce
weights that look derived but are mostly fixed. BEFORE step 8, decide
whether the clamp floor is right (is a 0.6 floor meaningful when E is -4.6,
i.e. four whole percent of negative net alpha?) or whether saturated
modules should be DISABLED via the 7.3 ladder rather than floored — a
saturated multiplier and a disabled module are different claims, and right
now the system makes the weaker one silently.

## LADDER WINDOWING BUG + FLOOR REDESIGN (v0.22.0, 16 Aug) — STEP-8 BLOCKER CLEARED

CHECK FIRST — had the ladder tripped PUMP? YES: PUMP and DUMP were both
TIGHTENED (badWeeks=3). The ladder works. But the check exposed WHY it
never finished, and why the clamp had become load-bearing:

  LADDER WINDOWED CALENDAR WEEKS, NOT QUALIFYING WEEKS. Weeks with n<25
  were neither counted as bad NOR excluded — they simply OCCUPIED A SLOT
  in the last-4 window. PUMP weeks 28/29/31 were all negative (E -0.81,
  -3.13, -11.47) but week 30 had n=17, so bad.length stuck at 3 and
  DISABLED was UNREACHABLE. Projected forward it is worse: as weeks
  advance a thin week DILUTES the window and can silently revert
  TIGHTENED -> OK with no improvement in performance. A quiet market or a
  day of downtime acted as a permanent shield against the ladder.
  FIXED: window over the last 4 QUALIFYING weeks (n>=25); thin weeks are
  dropped from the window entirely. "Complete week" now means "enough
  samples to judge". Live effect: PUMP/DUMP stay TIGHTENED at 3 and will
  reach DISABLED on the next qualifying bad week instead of never.

FLOOR REDESIGN. The fixed 0.6 floor was RESCUING, not protecting: at
n=401 PUMP's unclamped multiplier is ~0.0 (E=-4.79) and the floor lifted
it, overriding a CONFIDENT, strongly negative measurement — the opposite
of a noise floor's purpose. Uncertainty is a function of n, so the floor
is now too: 0.6 at n<100, interpolating to 0.1 at n>=300. Disabling is the
LADDER's job; the multiplier's job is continuous weighting. Two mechanisms,
two distinct jobs, neither pretending to be the other.
  module  n    E       floor   mult(was 0.6-clamped)  now
  PUMP    401  -4.791  0.100   0.600                  0.100
  DUMP    399  -1.641  0.100   0.600                  0.180
  FUNDING 329  -0.938  0.100   0.600                  0.531
  VOLUME  283  -0.652  0.143   0.640                  0.674
  REVIVAL 165  -0.648  0.438   0.641                  0.676
LIVE PUSH IMPACT: NONE. All five already scored below the 55 floor under
the 0.6 clamp (PUMP 41.6), so no module changes push/no-push today. What
changes is that the numbers are now honest, the ladder can finish, and
step 8 inherits live values.

STEP 8 UNBLOCKED: moduleExpectancy() now returns multRaw alongside mult.
WEIGHT COMPOSITES ON multRaw (unclamped by the floor); apply the floored
`mult` only to the push decision. "How much should this contribute to a
composite" and "can this alone clear the floor" are different questions
and one clamped value cannot answer both. multRaw is clamped BELOW AT ZERO:
E=-4.79 gives 1+E/E_SCALE = -1.40, and a negative weight would INVERT a
module's contribution — a claim ("predicts the opposite") that is not
earned and that the magnitude-not-direction finding argues against. Zero =
"contributes nothing" is the honest floor for a weight.

## v0.23.0 — FACTS vs CALLS (16 Aug). Why the channel was silent.

ROOT CAUSE was not a bug: eight sessions of individually-correct decisions
summed to removing almost everything. Two errors underneath:
 1. THE DIGEST BECAME A QUEUE. The standing rule is "never delay — deliver
    or suppress, never defer", and tier-2 catalysts were routed to an 18:00
    digest. A 06:40 listing surfacing at 18:00 is 11h stale: a queue in the
    one category where latency IS the value. DELETED in v0.23.0.
 2. "IS THIS TRADEABLE" was conflated with "IS THIS WORTH KNOWING". Every
    expectancy number measures the first. "Shorts pay longs 1.02%/8h" is
    TRUE regardless of whether trading it profits — the measurement never
    argued against being told.

THE SPLIT. Every message is a FACT or a CALL.
  FACT (listing, delisting, suspension, funding rate, CPI print, unlock):
    pushes IMMEDIATELY; NO conviction, NO tier, NO directional claim; not
    multiplied, not laddered, not budgeted. Conviction is a property of a
    PREDICTION — printing "conviction 78" on "MEXC listed PLUMBER" was a
    category error. Keeps recurrence suppression + cooldown + thread
    escalation, which are about not saying the same thing twice.
  CALL (conjunction, cascade setup, funding squeeze): keeps the whole
    apparatus — expectancy, ladder, tiers, conviction, HARD gate, budget.
  This dissolves the deadlock: the price suite measuring negative means it
  cannot make CALLS; it never meant you should not be told funding hit -1%.

EXECUTABILITY becomes an ANNOTATION for facts ("Executable: ~$800 at 50bps
— not sizeable at your range"), a HARD GATE only for calls. Suppressing a
thin listing spent the reader's decision for them.
T+30m LIQUIDITY RE-CHECK SURVIVES but now EDITS the already-published
message instead of gating it — immediacy and evaluation both.

NOISE CLASSES ADDED (suppressed entirely, no digest, no operator line):
promos/tournaments/prize pools/Earn campaigns, and operational housekeeping
(tick size, contract params, margin tiers, maintenance). Checked BEFORE the
novelty classifier so a rebranded promo makes no review noise either.
CROSS-SOURCE DEDUP on (venue, asset, event-type) for 6h — two pollers saw
the same MEXC UTILITY listing and the reference channel posted it twice.

NEW DETECTORS: SUSPENSION (deposits/withdrawals halted; ROUTINE when a
resumption time or named chain upgrade is stated, OPEN-ENDED otherwise and
that is the signal) and DELIST_SCHEDULED (dated forward delisting, treated
like an unlock with T-7d/T-1d reminders; cross-venue notices escalate one
thread rather than opening two).

TWO BUGS FOUND BY REPLAYING THE REFERENCE WINDOW, not by reading code:
 - SUSPEND_RX used the literal "suspend", which does NOT occur inside
   "suspension" (suspen-D vs suspen-SION). Every real Bithumb/Upbit notice
   says "Suspension", so the detector matched NOTHING. Now stems on
   "suspen" and accepts both word orders.
 - The spot-listing pattern had "new spot" and "listing of" but NOT
   "new listing" / "gets listed" / "now listed" — the commonest phrasings.
   The PERP branch matched "new listing", so equity perps classified while
   plain spot listings fell through to null and VANISHED.
 - Also: novelty gating had to be SCOPED to PERP/ANNOUNCE. Applied to every
   type it masked both new detectors outright (their titles contain ordinary
   words a 31-token seeded vocabulary has never seen). The gate exists for
   PRODUCT-LINE labels like "TradFi", not as a general unknown-word filter;
   equity risk elsewhere is already covered by the EQUITY check, which runs
   first.

FIXTURE: fixtures/reference-window-2026-08-13.json — the real 24-message,
21-hour capture, frozen. Asserts each message's routing individually plus
the 8-11 pushed-fact envelope. Measured on the live Bybit feed after the
change: 4 promos dropped by name, 12 non-catalysts dropped, 4 facts kept.
HEARTBEAT gains "Messages: N facts · N calls", and ZERO FACTS with a live
funnel for 48h is loud — facts do not depend on expectancy, so they should
never all stop. Boot assertion extended: every FACT type needs a declared
route (routes.js FACT_ROUTES), since an unscored type has no tier whose
absence would be noticed.
COHORT NOTE: rows now carry kind (FACT|CALL). Pre-v0.23.0 rows have
kind=null — do not read null as CALL. And `listing-deferred` is a
DISCONTINUED suppression reason: rows carrying it are the deferral era
(20-23 Aug window in v0.20.0-v0.22.0) and must not be pooled with
gate-suppressed rows, since the deferral was a routing decision rather
than a quality one.
IF VOLUME OVERSHOOTS: fix the Part 4 noise classifier, never cap facts.
A cap would reintroduce the queue by another name.

## v0.23.2 — STARVED DETECTORS FED, FUNDING THRESHOLD MADE RELATIVE (17 Aug)

STARVED DETECTORS. v0.23.0 shipped SUSPENSION and DELIST_SCHEDULED whose
every motivating example came from venues we DO NOT POLL for announcements:
POKT/ALLO suspensions were Bithumb; STORJ/TT/JASMY delistings were Upbit
AND Bithumb; we had only Binance/OKX/Bitget/Bybit. Both detectors had no
input for the exact events that justified them. ADDED: Upbit
(api-manager announcements), Bithumb (api.bithumb.com/v1/notices), KuCoin
(api/v3/announcements). MEXC and Gate have no free public notice endpoint
(MEXC 400 api-key-required, Gate 7 invalid-pair) — still symbol-diff only,
which is a KNOWN REMAINING GAP for their suspensions and delistings.
KOREAN PATTERNS were mandatory, not optional: Upbit and Bithumb publish in
Korean, so adding the feeds without them buys NOTHING. 입출금 중지/중단
(deposit+withdrawal suspension), 거래지원 종료/상장폐지 (delisting), 재개
(resumption => ROUTINE), 네트워크 업그레이드/점검 (upgrade => ROUTINE).
VERIFIED LIVE on both feeds: 14 suspensions + 3 delistings classified from
40 real titles, including the exact POKT/ALLO/STORJ/JASMY/TT events.

FUNDING THRESHOLD — the unbudgeted-fact premise, made to hold.
455 firings over ~30 days is ~15/day from ONE fact type: enough to take the
channel from silent to noisy in a single step, which is its own failure.
Facts are unbudgeted because volume is "bounded by how often things
happen", and FUNDING breaks that because ITS THRESHOLD IS OURS. So the
threshold does the work a budget is not allowed to do:
  1. PERCENTILE, NOT ABSOLUTE. Fire at the 99th percentile of THAT PAIR'S
     OWN 90d funding distribution (270 settlements), absolute floor kept as
     backstop, cached 7d, one call per surviving candidate (cheap absolute
     gate first — gate before you invest). Unknown distribution falls back
     to the floor; it must never mean "fire freely".
     MEASURED: of 9 pairs over a 0.10% test floor, 8 dropped as routine for
     themselves — ACEUSDT at -0.279% has p99 1.334% (nothing), while
     BMTUSDT at -0.237% exceeds its own p99 of 0.184% (genuinely unusual).
     Exactly the "routinely -0.4% is not extreme at -0.4%" argument.
  2. STATE-ENTRY, NOT STATE-PRESENCE. fundingDecision() (pure, fixtured)
     fires on ENTERING the extreme state, on a 50%+ intensification, or on
     a SIGN FLIP — never on persistence. Hysteresis at 0.8x threshold so a
     pair oscillating around the bar cannot re-enter each cycle. Fixture
     asserts a pair parked at extreme funding fires ONCE, not six times.
     This is the recurrence lesson applied to facts.
Also removed directional editorialising from the FUNDING fact ("squeeze
fuel", "flush risk") — a fact states who pays whom, the annualised rate and
the pair's own percentile, and asserts nothing about direction.
WATCH: fact volume for 48h. Suspensions look FREQUENT on Korean venues (14
in one 20-item feed pull, though most were historical and baselined out).
If facts exceed ~25/day the fix is the threshold or the classifier, never a
cap.

## v0.23.3 — routine suspensions must EARN the channel; parse failures go loud

SPEC CORRECTION (operator's own): "routine -> low prominence, still push"
was WRONG. A scheduled wallet halt with a stated resumption during a chain
upgrade is OPERATIONAL HOUSEKEEPING — the same category as the tick-size
updates we already suppress — and Korean venues publish many (14 in one
20-item pull). A routine suspension now reaches the channel ONLY if it
carries information a holder could act on:
  OPEN-ENDED     no resumption stated (the original signal)
  UNLOCK OVERLAP verified unlock within 7d — supply cannot move, distorting it
  PENDING DELIST asset already has a scheduled delisting (the sequence that
                 traps holders: halt first, delist after)
  CROSS-VENUE    same asset halted on 2+ venues inside 12h — not maintenance
Everything else goes to the REVIEW LOG, not the channel. The message states
WHICH condition earned it, so a reader never wonders why a routine notice
arrived. suspensionInterest() is injectable and fixtured on all four.

PARTIAL PARSE FAILURE HAS ITS OWN STATE (three-state discipline applied to
FIELDS, not just classes). The null log only catches titles matching
NOTHING; it would never see a delisting that matches the pattern but whose
DATE extraction fails. Both degradations are bad — a dateless delisting
alert asserts less than it appears to, a silent drop loses a real event.
Now: pattern matched + scheduling language present + no parseable date =>
PARSE_FAILED -> [OPERATOR] line naming the field + review-log entry, and
NOTHING is pushed. A genuinely dateless "Delisting of FOO" (no scheduling
language) still uses the immediate path, so the distinction is between
"a date exists and we failed to read it" and "no date exists".

TWO BUGS FOUND BY THE SUITE CRASHING, not by reading code:
 1. store.js save() used a FIXED `${FILE}.tmp`. Any second writer — a
    fixture, a replay script, a second bot after a bad restart — shared one
    scratch file with the running bot: A writes tmp, B writes the same tmp
    and renames it away, A's rename throws ENOENT and state can be left
    half-written. Now per-process (`${FILE}.${pid}.tmp`), so concurrent
    writers are independent and rename stays atomic per writer. This is a
    PRODUCTION bug, not a test artefact.
 2. The ladder fixture called evaluateLadder() -> save(), writing a
    SYNTHETIC module into the live bot's state.json — the same read-only
    breach that tore outcomes.json in v0.17. evaluateLadder now takes an
    injectable state which also suppresses the save; the fixture asserts
    live ladder state is untouched afterwards.

## v0.23.4 — SYMBOL-LEVEL CLASSIFICATION (18 Aug)

## BUG CLASS — "a classifier that exists but isn't ROUTED to a path that emits
## what it classifies" (THIRD instance, now named)

  1. DIGEST tier existed with NO READER (v0.20.0).
  2. The announcement path carried its OWN equity regex, which drifted out of
     sync with taxonomy.js and let 'TradFi' through (v0.21.x).
  3. The TICKER path (symbol-set diffing) emitted LISTING facts without ever
     calling ANY equity/leverage classifier — TSLAX, CRCLX, WDC3L/3S,
     AXTI3L/3S reached the channel (v0.23.4). isEquityText() was built for
     announcement TITLES, and a brand-new listing has no title AND no ticker
     data, so classification had to run on the SYMBOL STRING.
GENERALISABLE CHECK, now enforced at boot: WHEN YOU ADD A CLASSIFIER,
ENUMERATE EVERY PATH THAT EMITS THE THING IT CLASSIFIES AND ASSERT EACH ONE
CALLS IT. checkClassifiersWired() in routes.js declares emitter -> required
classifier and FAILS STARTUP otherwise; it would have caught this the moment
the ticker path was written. Same idea as the tier-route assertion, applied
to classifiers instead of delivery.

CONTAMINATION MEASURED (Fix 3 first, for this reason):
  outcomes rows: 14 of 4,309 leveraged-token rows (0.3%), 12 carrying alpha
    and feeding multipliers (~0.7% of the deduped sample) — real but BOUNDED;
    it has not meaningfully skewed expectancy. Includes SKHYNIX3L and
    CSOPSKHYNIX2L, i.e. KOREAN EQUITY leveraged tokens, so both leaks compound.
  state.universe: 8 leveraged entries (ETH5L/5S, UNI5L, SOXL3L, XAG5S, SNDK3L/3S)
  state.adv: 429 of 3,061 symbols are EXCLUDE-class (394 leveraged + 35 xStock)
  baselines: 0 — clean.
LEVERAGED_TOKEN is now a taxonomy class, excluded from listing facts AND from
every price detector: a 3x product's series is a DECAYING DERIVATIVE (daily
rebalance, volatility drag) and moves violently for structural reasons.

FALSE POSITIVE CAUGHT ON LIVE DATA BEFORE DEPLOY — the important one.
GMX classified EXCLUDE: it decomposes to stem 'GM' + X, and GM (General
Motors) is in the equity list. GMX is a major crypto protocol. Stem LENGTH
cannot separate the cases — MCDX, WMTX, SPYX and PGX are GENUINE xStocks with
2-3 char stems while GMX is a false positive with a 2-char stem. So the
discriminator must be the WHOLE SYMBOL: a CRYPTO_EXCEPTIONS guard is checked
BEFORE the X rule (GMX, MAX, IMX, AVAX, DYDX, CVX, FLUX...). This is the
inverse of, and enforcement for, "a ticker match ALONE must never block".
EXTEND CRYPTO_EXCEPTIONS whenever a genuine crypto is caught by the X rule.
Lesson: the rule was written to the spec and still had to be validated
against live symbols — the spec's own warning about ticker collisions was
correct and the first implementation violated it anyway.

DEFAULT DIRECTION INVERTS, DELIBERATELY (written into the code comment so a
future session does not "fix" the inconsistency): announcements default
CLOSED (UNRECOGNISED diverts, most titles are noise); symbols default OPEN
(UNRECOGNISED PUSHES and is logged, because most new symbols are genuine
crypto listings and blocking on ambiguity would suppress the thing we want).
Same three states, opposite default, driven by BASE RATES.

FIX 5 RESOLVED BY CHECKING, NOT ASSUMING: OKX X-Perps are a MIXED product
line — CHIP and ACU are not in OKX's USD-swap instrument list while ETHFI is
genuine crypto (EtherFi). A blanket rule on the product NAME would have
suppressed real crypto perps. Per-symbol classification is correct, which is
what Fix 1 does anyway.
BATCH COLLAPSE now runs on the ticker path too (3+ listings from one venue in
one poll cycle = ONE message); the mechanism should not differ by which
poller saw the event.

## v0.23.5 — EXCLUDE is now LOGGED; ADV purged

THE INSTRUMENT HAD THE GAP, NOT JUST THE RULE. A review log existed for
UNRECOGNISED — the AMBIGUOUS case, which pushes anyway — while EXCLUDE, a
SILENT DROP, went unrecorded. That is backwards: confidence is exactly what
makes a wrong exclusion invisible. GMX was caught only because 3,061 live
symbols happened to be swept before a deploy; the next collision would have
been suppressed and appeared nowhere. And CRYPTO_EXCEPTIONS is
hand-maintained, so wrong exclusions are GUARANTEED, with a failure mode
(a listing that never arrives) indistinguishable from a quiet day.
Now every EXCLUDE is recorded with symbol, matched rule, class and venue
(data/excluded-symbols.json), reviewed via `node review-exclusions.js`
(xStock section flagged HIGHEST COLLISION RISK — that is where a real
crypto name would appear), and counted in the heartbeat:
  Excluded symbols: N (N leveraged · N xStock) · N in 24h
RULE: build the review instrument for the CONFIDENT branch too. An
uncertain verdict announces itself; a confident wrong one does not.

ADV PURGED: 433 EXCLUDE-class symbols removed of 3,065 (now 2,632), and
universe.js no longer accumulates them going forward. They were harmless to
other symbols' denominators but inflated the heartbeat's `adv N cells`
figure — an instrument you have to mentally discount is a degraded
instrument. Run INSIDE the bot's own process as a self-marking startup
migration, not an external script: a separate process writing state.json
would race the bot's saves (the lost-update class).
The 12 contaminated OUTCOME rows are LEFT IN PLACE with this note. At 0.3%
of the corpus, purging would move the canonical benchmark for a rounding
error — and the benchmark's stability is worth more than the rounding.

## ═══ MILESTONE — §7.3 CLOSED LOOP COMPLETE (21 Aug 2026) ═══

THE LADDER FORMALLY RETIRED PUMP AND DUMP ON MEASURED EVIDENCE — the
original bot's two loudest voices, DISABLED by a mechanism that required
three qualifying bad weeks of negative net expectancy, survived a
windowing bug that would have shielded them forever, and completed
exactly as predicted five days earlier. First end-to-end operation of the
closed loop the spec promised: measure -> weight -> tighten -> remove.

DISABLED IS NOT DELETED — confirmed on live data, not asserted from code:
both modules keep recording to outcomes as suppressed='ladder-disabled'
with their mult stamp and FLOORED tag, so the cohort keeps accruing
labelled negatives on them. If gate-passing PUMP signals ever measure
differently from the sub-gate population that condemned them (OPEN
QUESTION — every module statistic is provisional-by-population), the
re-derivation can reopen the case. RETIREMENT ON EVIDENCE, REVERSIBLE ON
EVIDENCE.

Deferred, after step 6: one sweep of the boot gates for a THIRD live-state
clock (multipliers struck 17 Aug, ladder struck 21 Aug — both found by the
gate refusing to boot on a Tuesday).

## ═══ STEP 6 SESSION (21 Aug 2026) — TRIAGE DONE, UNLOCK MODULE LIVE ═══

BUCKET TABLE (protocol predicted ~half in D; result: 7 of 12, plus one retiree):
  EIGEN  D  BitGo custody — WalletFactory->WalletSimple (EIP-1167 clones), 21
            wallets, 484M EIGEN. NOT a vesting-contract family: OZ selectors
            null, bEIGEN clean (1.55B in wrap backing + EigenStrategy only).
            The protocol's warning held: the "vesting contracts" were custody.
  ARB    C  hundreds of on-chain vesting wallets + DAO treasury proxy (2.56B);
            enumeration deferred — announcement path used (92.65M monthly,
            16th, documented since launch, Aug 16 2026 event confirmed).
  STRK   D* vesting on Starknet L2 (no eth_call path in our stack); project
            docs give 127M monthly on the 15th through Mar 2027.
  ZRO    D  GnosisSafes hold allocations (top 3 holders). Aggregator: monthly
            ~20th. NEEDS project-source confirmation before shipping.
  OP     D  GnosisSafes (1.29B + 460M). Published schedule exists; date needs
            project-source confirmation.
  ENA    D? top holders EOAs/custody + one large unverified contract (1.19B)
            unprobed. Aggregator: ~171.9M on Aug 5. Needs one probe + source.
  SUI    D  foundation custody; aggregator: 24.1M on Sep 3. Needs project src.
  SEI    D  foundation, off-chain schedule. Needs project source.
  TIA    C  Cosmos-native vesting accounts (LCD-readable, bespoke).
  APT    C  aptos_framework::vesting (REST-readable, bespoke); famously
            regular monthly ~11th/12th.
  JUP    C  Jupiter Lock program on Solana (bespoke).
  INJ    —  RETIRED: fully unlocked since Jan 2024, deflationary buybacks.
            Flagged never-alert in unlocks.json. The gate-passing 12 are 11.

EIGEN BACKTEST (bucket-D form: announced schedule vs custody outflows):
  10 consecutive month-end distributions, 2025-10-30 -> 2026-07-30, from the
  custody family. Wallet 0x34BcF805: 7.94-7.95M on the 30th, metronomic.
  0x3De6b6b1: 1.44-1.70M month-end. Aggregate ~9.6M EIGEN/mo (~0.6% of
  supply). Largest wallet 0x22eC5211 (176.7M) near-dormant = later tranches.
  Decimals asserted (1e18; implied initial 65.9M < circulating bound).
  RECIPIENT-TYPE SPLIT IS NOT ON-CHAIN for custody — sum is by wallet family
  only; the team/investor split lives in the foundation's books, not the
  chain. Stated as a limit, not silently skipped.

SHIPPED (verified only — aggregator dates are NOT project announcements and
did NOT ship): EIGEN monthlyDay 30 (announcement+onchain-backtest, next
2026-08-30 — T-7 fires 23 Aug), ARB monthlyDay 16 (announcement), STRK
monthlyDay 15 (announcement). unlocks.json is read-only to the bot (1h
cache) so the edit is race-free; module goes from 0 verified to 3.

TWO BUGS found the day the first real events[] shipped — loadUnlockEvents
(the suspension unlock-overlap check) read data/unlocks.json (ENOENT; file
is at ROOT) and Object.entries'd an ARRAY (keys '0','1'... so symbol lookups
could never match). The overlap condition was STRUCTURALLY EMPTY since it
shipped. The fixtures injected `unlocks` and never exercised the loader —
hermetic tests cut both ways: an untested integration point is an untested
premise. End-to-end now verified through the real file.

NEXT (unlock work): confirm project-source dates for ZRO/OP/ENA/SUI/SEI
(minutes each); TIA/APT/JUP bespoke reads when wanted; ARB contract
enumeration optional (announcement path suffices). ADV at 13d — severity
bands wait ~2.5 more weeks; pressure_vs_book stays ordinal.

## v0.24.1 — bucket-D backtest named; e2e companion clause; INJ retirement asserted

BUCKET-D BACKTEST FORM, named for reuse: for custody-held schedules,
"ANNOUNCED vs OBSERVED OUTFLOWS" is the backtest. Ten consecutive
month-ends with one wallet metronomic at 7.95M is arguably STRONGER than a
contract read — it verifies BEHAVIOUR, not intent. The protocol's rule
survives translation: no forward date trusted until a past one replayed
on-chain. EIGEN's replayed ten times.

E2E COMPANION CLAUSE to the hermetic rule: fully hermetic fixtures never
exercise the LOADER, so a condition can be structurally empty for weeks
while its tests pass (loadUnlockEvents: wrong path + array-as-object,
found only when the first real events[] shipped). Countermeasure is NOT
less hermeticity: gates stay hermetic, plus ONE end-to-end fixture per
module that runs loader-included through a FROZEN copy of the real schema
(fixtures/unlocks-schema-sample.json). "Hermetic against one input is not
hermetic" + "hermetic everywhere proves nothing is plumbed" are the two
halves of the same rule.

INJ RETIREMENT is now a POSITIVE STATE: retired:'fully-unlocked' in
unlocks.json, boot-asserted (a stale aggregator list re-adding monthlyDay
or events[] to a retired token FAILS STARTUP), belt-guarded in pollUnlocks
and loadUnlockEvents. An absence can be silently reverted; a state that
something asserts against cannot.

WATCH: 23 Aug = the unlock module's FIRST VERIFIED PUSH EVER (T-7 on
EIGEN's Aug 30 emission). Delivered => step 6's core loop proven live
(verified date -> staged fact -> delivered). Not delivered => the delivery
instruments say why. ADV at 13d of 30 — unlock facts push without severity
bands until ~7 Sep; message context states amounts (9.6M/mo) honestly.

## ═══ MILESTONE — FIRST VERIFIED UNLOCK PUSH DELIVERED (23 Aug 2026) ═══

[ALERT FACT] EIGEN unlock in 7 days — 2026-08-30, T-7 on the custody
emission, delivered to the channel (proven by the delivery-gated counter:
fired++ requires dispatch()===true requires confirmed message ids — the
v0.19.2 instrument doing its job). VERIFIED DATE -> STAGED FACT ->
DELIVERED: the loop the project exists for, closed live for the first
time, on a date that replayed ten times on-chain before it was trusted.
The module simultaneously held 168 estimated-only rows SILENT — pushing
the one earned date while suppressing 168 guesses is the whole design.

ONE WRONG NUMBER RODE ALONG (fixed v0.24.2 before the T-3 on the 27th):
the message printed '~4.97% of market cap' — the STALE pctOfMcap from the
estimated-era row, an aggregator full-tranche figure ~an order of
magnitude above the actual ~9.6M monthly emission. Verified entries now
drop pctOfMcap (events[].detail carries the measured size), and the
confidence line states the real provenance ('Date verified — source:
announcement+onchain-backtest') instead of a generic calendar claim.
Lesson attached to the milestone: when a row is PROMOTED from estimated
to verified, every field of the old row is suspect — verify the fields,
not just the date. Fields left from the estimated era are stale by
construction.

NEXT STAGES: T-3 fires 27 Aug, emission 30 Aug (watch actual custody
outflow ~9.5M as the closing confirmation), ARB T-7 ~9 Sep, STRK T-7
~8 Sep. Then the five one-probe confirmations (ZRO/OP/ENA/SUI/SEI).

## v0.24.3 — PROMOTION CONSTRUCTS, NEVER PATCHES (structural, 24 Aug)

The 4.97% blemish made structural: estimated -> verified promotion now
BUILDS the new row from verified fields only (promoteRow whitelist copy,
same mechanism as recordAlert's row literal) instead of editing the date
in place and inheriting the estimated era. promote-unlock.js is the tool
for the five pending confirmations — hand-editing unlocks.json for a
promotion is what shipped the stale number. Boot-asserted: a verified row
carrying an estimated-only field (pctOfMcap et al.) FAILS STARTUP.
promoteRow also refuses promotions without provenance and refuses retired
tokens (a retired token is re-opened deliberately, not promoted past).
"Verify the fields, not just the date" — by shape, not vigilance.

## VPS MIGRATION QUEUED (24 Aug) — see VPS-MIGRATION.md

Operator decision: migrate now (before the 27th T-3), closing the
two-week uptime re-measure by decision rather than measurement. Prompt
file written with three corrections to the sketch (repo is ~40 versions
stale — step 0 is the push; storage is JSON not node:sqlite; no
RADAR_TRANSPORT flag exists), the geo-block smoke test as a hard gate,
systemd StartLimitBurst=5 (boot gates exit(1) by design — bare
Restart=always reproduces the 21 Aug crash-loop shape unattended), SSH
hardening day-one, and a decommission CHECKLIST ending with the desktop's
new stated role: offsite backup target and nothing else.
SOMEDAY ITEM (new safeguard-class instance, named): the repo's staleness
is indistinguishable from freshness until something clones it. Heartbeat
line `last push: N versions behind` if pushes stay manual.
BLOCKED ON: the operator provisioning the box (EU region) and handing the
session an IP.

## THE $5 DECISION — closed 24 Aug, and the order it was done in matters

Opened 12 Aug with a MEASURED miss (CPI stages lost to a sleeping desktop),
not a hypothetical. Answered first at $0 — sleep-never on AC plus 54 wake
timers — and that remediation WORKED: the wake mechanism was never even
exercised, because sleep-never held on its own. Closed now NOT because the
desktop failed, but because the module worth protecting finally exists:
verified unlock dates on a live calendar, backtested ten times before they
were allowed to speak.
THE ORDER IS THE POINT. The VPS carries PROVEN CARGO, not hope. Buying
uptime in August would have been protecting a channel that had nothing
scheduled to say; buying it now protects a T-3, an emission confirmation,
and three verified schedules with five more behind them. Any future
infrastructure question should be asked in the same order: measure the
loss, exhaust the free fix, and spend only when the thing being protected
has earned protection.

## STEP 0 DONE + PROVENANCE FIXES (25 Aug)

PUSHED 2ac5876..d171c2e — repo went v0.17.0-era -> v0.24.3. This was
DISASTER RECOVERY first, migration prerequisite second: the desktop had
been a single point of failure for ~40 versions, and what GitHub held was
a bot from before the delivery layer, the boot gates and the unlock module
existed. It would have cloned, started fine, and been wrong everywhere.
FULL-HISTORY SECRET SWEEP (not just HEAD — the bat's guard protects the
CURRENT push and says nothing about the v0.9.x-era ones): .env NEVER
committed, data/ NEVER committed, no key-shaped file in any of 95 distinct
paths across 84 commits. Clean, including the early pushes.

COMMIT MESSAGE WAS LYING BY CONSTRUCTION: hardcoded "v0.9.4 -> v0.17.0" in
PUSH-TO-GITHUB.bat, so every future commit would carry the same false
label regardless of contents. Now DERIVED from src/config.js at push time
(and the push tags v<VERSION>). package.json had ALSO drifted — 0.3.0
against config.js's 0.24.3 — so deriving from package.json would have
swapped one lie for another; synced, and fixture 29 now fails if the two
files diverge or if the bat reverts to a hardcoded message.
This is the same class as the stale-repo problem itself: a label whose
wrongness is indistinguishable from rightness until someone reads it.
MIGRATION TIMING DECIDED (25 Aug): migrate on the 31st or after — NOT
before. The 27th/30th are the unlock module's first live calendar run;
migrating into it would change two variables at once and make any failure
ambiguous between module and platform. Run the T-3 and the emission
confirmation on the desktop (reliable since sleep-never, 12 Aug), then
migrate a twice-proven pipeline. Step 0 already closed the urgency
argument — repo current, backups exist. Steps 1-4 can be done any time;
the 31st is then just step 5.

## ═══ 27 AUG — T-3 DELIVERED, AND THE FIX PROVEN BY COMPARISON ═══

Both EIGEN messages, same token, four days apart:
  T-7 (23 Aug, v0.24.1): "scheduled token unlock (~4.97% of market cap)"
                         "Date verified against the public unlock calendar."
  T-3 (27 Aug, v0.24.3): "scheduled token unlock"
                         "Date verified — source: announcement+onchain-backtest."
Stale aggregator field gone, real provenance stated. 308 estimated-only rows
held SILENT in the same cycle (up from 168 at T-7). The verified-vs-guess
ratio is the design working.

## FACTS WERE STILL TALKING THEIR BOOK (v0.24.4)

Reading the milestone message rather than admiring it found the contradiction:
the T-3 header said "fact · no directional call" and its body said
"🔔 Close now — the days just before an unlock are where the drift usually
shows." An IMPERATIVE plus an UNEARNED EDGE CLAIM, in one message.
Sweep found ELEVEN such lines across SIX fact-emitting modules: "usually dump
hard and fast", "often marks a local capitulation bottom", "reversal risk",
"markets often front-run them", "typically sell off sharply".
WHY IT SURVIVED: the FACT/CALL split (v0.23.0) removed conviction scores and
tier labels — the STRUCTURED fields — and left the PROSE untouched. I audited
the modules that were TALKING; unlocks had been silent since the split, so its
defect was invisible until it spoke. A SILENT MODULE'S DEFECTS ARE INVISIBLE
is now a third face of the same coin as the write-only accumulators and the
untested loader.
THE LINE, drawn by the project's OWN measurement: agreement predicts
MAGNITUDE, not DIRECTION (36% win rate both sides). Volatility language is
evidence-backed and stays ("expect wider swings", "first minutes are
violent"); DIRECTION language is not and is gone.
ENFORCED ON PROSE by fixture 30 — a lint over string literals in every
fact-emitting module, with a self-test proving the guard can fire and that
volatility phrasing still passes. Structured-field gates could never have
caught this; the defect lived in English.

## v0.24.5 — the lint hardened, and it caught the ORIGINAL defect (27 Aug)

Both drift questions answered structurally:
  STATIC over source files (not emitted output) — silent modules covered.
    An output lint would reproduce the exact bug it guards against:
    CASCADE unproduced, REVIVAL silenced, PUMP/DUMP disabled all have
    prose nothing watches.
  AUTO-DISCOVERED file set (directory walk of src/sources + core message
    builders) — not a hardcoded list, not even a registry. A new module
    is covered the moment its file exists. The hardcoded list in the
    first cut was the CRYPTO_EXCEPTIONS defect reproduced inside the
    guard built to prevent defects.
SECOND RULE ADDED (all modules, calls included): frequency claims
("usually/typically/historically/often") REQUIRE evidence on the same
line (n=, N of M, measured, percentile). Volatility/mechanism language
stays; unsupported statistics go.
THE AUTO-DISCOVERY PAID IMMEDIATELY: it found pump.js still carrying
"⚠️ Historically these fade — treat as exit/fade candidate, not an
entry" — THE LITERAL PHRASE FROM THE FIRST CRITIQUE of this project,
alive three weeks into the fixes because pump.js is ladder-disabled
(silent => invisible) and was never on the hardcoded list. RESOLVED BY
CITATION, NOT DELETION: the claim was true and had since been measured —
"Fade measured on this corpus: 22 of 30 PUMP-HIGH reverted within 24h,
median alpha −13.5% (n=30, sub-gate population — provisional)". The
oldest open item in the project closed by giving the sentence the
statistics it always owed.

## 27 AUG (later) — push provenance live; SECOND autostart entry discovered

PUSH-TO-GITHUB.bat needed two repairs before the derived commit worked —
both were BATCH QUOTING failures that killed the parser silently (result
file contained only the header). First the nested-PowerShell attempt, then
delims=' colliding with the apostrophe-quoted command. Lesson recorded:
cmd.exe CANNOT BE TESTED from the agent sandbox, so clever batch is
untestable batch — the fix was to stop being clever (node emits the
version to a temp file, set /p reads it). Verified live: commit 517719b
"v0.24.5", tagged, pushed. History tells the truth from here.

STARTUP FOLDER HAS TWO BOT LAUNCHERS: market-radar.vbs (ours, 17/07) AND
start-bot-on-boot.vbs (25/08 05:52 — NOT created by the agent, NOT in the
repo; provenance unknown, presumably the operator). Currently exactly one
cmd+node pair is running (verified via CHECK-STATUS), so no live double
instance — but if both scripts start run-hidden.bat, the NEXT REBOOT runs
two loops: getUpdates 409 fight + state.json races on one machine.
Cutover checklist updated: step 5's check is now "Startup folder EMPTY of
bot entries", not "no market-radar.vbs". ASK THE OPERATOR what
start-bot-on-boot.vbs is before deleting it.
STARTUP MYSTERY RESOLVED (27 Aug): start-bot-on-boot.vbs launches
Desktop\infoxchange-bot\run-bot-forever.bat — a DIFFERENT project of the
operator's, not a market-radar duplicate. No getUpdates/state hazard.
Machine last booted 13 Aug, so the file has never executed. The hazard
FLIPPED: the decommission rule "Startup empty of bot entries" would have
deleted the OTHER project's launcher. Corrected to "no MARKET-RADAR
launcher remains" — scope removal rules precisely; an over-broad cleanup
breaks a neighbour. (Also confirmed: 14 days uptime, consistent with
sleep-never working — the machine sleeps, it does not reboot.)

## THE SCHEDULED RE-MEASURE, RUN ON TIME (27 Aug) — the $5 gate, answered

Nearly skipped the gate built to gate this exact decision — the migration
was scheduled without the measurement that was scheduled to justify it.
Run before the 30th as directed.

CLEAN-ERA RESULT (rows since 13 Aug, sleep-never config, 13 full days):
  overall hour-coverage 88.1% · worst hours 77% (08:00, 10:00)
  vs the mixed-era profile's ~50% coin flip: the free fix took expected
  FULL-stage misses from ~14 of 28 to ~3 of 28.
PROXY CAVEAT, stated: row density varies 1.2-9.4/hr by day, so hour-
coverage UNDER-counts uptime on quiet days. True availability is somewhat
above 88%.
BUT THE HEADLINE INCIDENT IS REAL, not proxy noise: Aug 23 04:32 ->
Aug 24 06:15, ~26 HOURS DARK, corroborated by the run-hidden restart
marker at 06:15:56. Cause almost certainly UNPLUGGED -> battery -> sleep
(sleep-never is AC-only; wake timers are enabled on DC but nothing
scheduled fired in that window). The T-7 survived by four hours of luck:
it fired ~00:00, the machine died ~04:32. Had the emission or T-3 fallen
in that window, the module's first calendar run would have carried a miss.

VERDICT, honestly framed: the desktop is NOT a coin flip anymore and NOT
99% either. The free fix solved the systematic problem (S0 idle naps);
what remains is the HUMAN one — a laptop is sometimes a laptop. ~12%
expected stage-miss risk, concentrated in exactly the windows nobody
plans. The VPS is now OPTIONAL on uptime grounds alone: it buys the last
~12%, freedom from the machine's other uses (a second bot now shares it),
and the streaming option. The 25 Aug principle stands re-ordered as
applied: loss measured, free fix exhausted AND VERIFIED, spend now a
choice rather than a necessity. DECISION IS THE OPERATOR'S; the 31st
window remains open either way.

## UPTIME RESIDUAL CLOSED FURTHER + TWO REFRAMES (27 Aug, Session A pt3 preamble)

DC SLEEP-NEVER SET (was AC-only — the exact hole the Aug 23-24 26h outage
fell through). Expected: 88.1% clean-era coverage into the mid-90s, free.
Cannot fix: lid-close, battery exhaustion, true shutdown.

STAGE-vs-EVENT REFRAME (operator's): "3 of 28 stages at risk" OVERSTATES
the loss. Each unlock event emits FOUR stages; a missed T-3 still leaves
T-0 and T+3, macro's T+5m/T+30m both cover a print. The honest residual is
"occasionally one fewer reminder on an event you are still told about" —
which moves the VPS case almost entirely OFF uptime and onto the two real
grounds: independence from a machine that also runs the infoxchange bot,
and streaming later. The post-30th decision is made on THOSE grounds.

NEW SAFEGUARD-CLASS VARIANT, named: A FILTER WHOSE JUSTIFICATION HAS
EXPIRED STILL RUNS. The 12-token unlock list came from gate-passing ∩
has-schedule, built when unlocks were going to be TRADE SIGNALS. The
FACT/CALL split made the gate an annotation — tradeability stopped being
the constraint — and nothing announced that the list no longer matched
its own rationale. It did not break; it quietly kept enforcing a dead
premise. Same shape as the contingent bypass; same countermeasure: RECORD
WHY A FILTER EXISTS NEXT TO THE FILTER, so an architectural change trips
over the stale premise instead of inheriting it. The real constraint for
unlock coverage is VERIFICATION COST, which is what discovery automation
attacks.

## SESSION A PART 2 — five promotion attempts, ONE qualified (27 Aug)

ZRO PROMOTED (verified count now 4: EIGEN, ARB, STRK, ZRO): monthly on the
20th, derived from the LayerZero FOUNDATION'S OWN published rule (TGE
2024-06-20 + 1yr lock + monthly over 2yrs => 20th; fully vested
2027-05-20) — the day follows from the project source arithmetically, not
from aggregators. Bucket-D backtest ATTEMPTED and honestly recorded as
non-confirming, non-contradicting: the three top GnosisSafes show
irregular ops movements, no monthly cadence — the emission path was not
located. Demote-trigger written into the note: no market-visible event on
Sep 20 => back to estimated.

FOUR STAY ESTIMATED, reasons recorded:
  OP  — the docs page that carried the unlock chart was reorganised away;
        no project source reachable in minutes. Retry later.
  SUI — official schedule EXISTS (sui.io/token-schedule + circulation
        API) but publishes monthly AMOUNTS, not the day; aggregators
        split (1st vs 3rd); foundation reserves adjustments. PATH: the
        API's month-step observed at the boundary would pin the day
        empirically — an automation candidate.
  SEI — aggregator-tier only (15th monthly per trackers). No project src.
  ENA — PROBED (the brief's requirement): the 1.19B contract is an EIP-
        1167 clone of an UNVERIFIED implementation, OZ selectors null,
        irregular small outflows => bucket D custody, no readable
        schedule, no project-published calendar found. Estimated.
Aggregator dates did not ship. One of five is what the standard costs;
the alternative was four guessed days feeding T-3s that mistime.

## PART 3 PRE-REGISTRATION (before discovery runs — falsification lines stated)

Universe: 135 distinct gate-passing symbols. Discovery v1 is ETHEREUM-ONLY
(Blockscout+Etherscan); non-EVM chains (Sui/Sei/Aptos/Solana/Cosmos) are
out of v1 scope and stated as such in every report it emits.
PREDICTIONS:
  1. 50-70 of 135 resolve to a canonical Ethereum ERC-20 (>$500k DEX
     liquidity guard against symbol-squatters).
  2. Of resolvable tokens, 15-30% return bucket A/B readable vesting.
     FALSIFICATION: <10% => the selector battery is too narrow (per the
     brief), not "the ecosystem is unreadable". >50% => the classifier is
     too loose and is matching non-vesting contracts.
  3. Bucket D (custody/safes) will be the LARGEST bucket among tokens
     that have locked supply at all — modern launches custody their
     vesting (EIGEN pattern).
  4. Validation: EIGEN reproduces bucket D/custody with the 0xa7198f48
     WalletFactory family; INJ yields a retirement proposal; ENA
     reproduces bucket D (unverified clones).

## DISCOVERY BUILT, VALIDATED, FIRST BATCH RUN (27 Aug) — pre-registration honoured

discover-vesting.js automates the EIGEN sequence: holders -> contracts ->
1167-clone impl lookup -> selector battery -> bucket. Ethereum-only v1,
read-only, report to data/vesting-discovery.json.

VALIDATION CAUGHT THREE REAL DEFECTS before any new token was trusted:
 1. DexScreener symbol resolution sent EIGEN to a SYMBOL-SQUATTER (a fake
    EIGEN with >$500k liq). Fix: authoritative KNOWN_TOKENS map for known
    tokens; search-resolution is a flagged fallback only. (AAVE later
    failed to resolve at all — the fallback is weak both ways.)
 2. BRIDGED TOKENS show their escrow as a 50% holder (INJ). Fix:
    NON_NATIVE map -> honest verdict "vesting lives on <chain>; v1 cannot
    read this token — do NOT mistake for NO-LOCKED-SUPPLY". My
    pre-registration #4 was WRONG on mechanism: INJ's retirement cannot
    be machine-proposed from Ethereum; it came from public docs.
 3. Pools/staking/OFT-bridges polluted verdicts -> skip classes added.

RESULTS (12 tokens through v2):
  D-CUSTODY: EIGEN, ENA, ZRO, LINK, UNI — prediction #3 (custody
    dominates) STRONGLY confirmed. Bonus: ZRO's custody family fully
    enumerated (27 contracts, GnosisSafes + BitGo WalletSimple clones —
    the same BitGo pattern as EIGEN); LINK shows the known 30M-chunk
    Chainlink safes.
  NON-NATIVE: INJ (honest).
  NO-LOCKED-SUPPLY + retirement proposal: CRV, DEXE, PENDLE, ONDO.
    ONDO is the live caveat-in-action: it HAS locked supply per its
    published schedule — held in EOAs or below-threshold contracts, so
    invisible here. The proposal text's warning ("absence of readable
    locks is not proof of full unlock") is not boilerplate; ONDO is the
    example. NEVER auto-retire from this signal alone.
  A/B READABLE: ZERO of 12 — BELOW the pre-registered 10% line.
    Stated interpretation applies: the selector battery is too narrow
    (no live Sablier/stream probe validated, no custom-vesting selector
    set) AND the sample skewed to majors where custody dominates. Next
    battery expansion: Sablier stream lookup validated against a known
    Sablier token, plus common custom selectors (cliff(),
    getVestingSchedule(), vestingSchedules(address)). Do not conclude
    "the ecosystem is unreadable" until the wider battery has run over
    the mid-cap range where OZ-shaped vesting actually lives.

QUEUE (next sitting): battery expansion -> full 135-symbol sweep ->
generic reader for whichever bucket surfaces -> stage tiering BEFORE bulk
addition. Stage tiering is not yet needed: verified count is 4 and daily
unlock-fact volume is ~0.3/day.

## 2026-08-28 — Zero-A/B diagnostic answered; cadence detection built; ENA promoted

**Three-way diagnostic (asked before widening the battery):**
1. Wrong chain? NO — 10 of 12 scanned were Ethereum-native ERC-20s (INJ correctly
   excluded as NON-NATIVE, AAVE failed resolution). The falsification line fired on a
   sample that DID test the claim.
2. D-by-nature? YES — every scanned token that has locked supply at all came back
   custody (EIGEN, ZRO, LINK, UNI, ENA: BitGo WalletSimple / GnosisSafe / EOA sets).
   Zero OZ-shaped vesting among large caps. D dominates by nature at this size.
3. Narrow battery? Untested for mid-caps, but irrelevant to the zero: the scanned
   set's locked supply was all custody. Battery widening DEFERRED, not refuted.

**Conclusion → built `detect-cadence.js`** (the bucket-D backtest as a discovery
method): family wallets from data/vesting-discovery.json → Blockscout outbound
transfers (date-span-driven pagination, >=14mo) → dominant-class cadence detection
(MONTH-END or FIXED-DAY, >=4 consecutive months, cv<1.0, off-schedule moves reported
not fatal) → data/cadence-report.json. Never promotes; a human confirms.

**Validation defects caught by the EIGEN gate (the tool's real curriculum):**
- Pagination is a failure mode, not a knob: 4 pages = 3 months of a batched emitter
  → INSUFFICIENT on the known metronome. Depth must be date-span-driven.
- Largest-per-month clustering broke on ONE off-schedule treasury move (Nov 19 8.53M
  outsized Nov 30) → dominant-CLASS detection; ad-hoc moves become an offSchedule
  honesty line.
- FIXED-DAY tolerance-center reported day "7" for a wallet that NEVER emitted on the
  7th (ENA: 6th, weekend→Monday) → modal observed day.

**Results:**
- EIGEN: reproduced hand-derived schedule AND resolved it finer — TWO metronomes,
  0x34BcF805 7.82M/mo + 0x3De6b6b1 1.69M/mo, both MONTH-END day 30 x11mo (≈9.6M
  family total, matching the manual sum). No Aug emission yet — Aug 30 watch stands.
- ZRO: 14-wallet family scan, NO cadence anywhere (most lockups dormant, actives
  irregular). Manual top-3 non-confirmation now confirmed at family scale. Caveat:
  Ethereum outflows only (ZRO is omnichain). Sep 20 demote trigger now the sole leg;
  cadence rescan is its on-chain arm.
- LINK: top custody wallets fully dormant (NO-OUTFLOWS). UNI: irregular (governance
  treasury, no metronome).
- **ENA: PROMOTED (5th verified token).** 0x54B8c65f06: 13 consecutive months,
  ~12.07M/mo, cv 0.26, day 6 with weekend→Monday roll (3/3 observed). Old estimated
  row said day 2 — behaviour says 6. Caveats in row note (busy ops wallet, 23
  off-schedule moves, largest holder irregular — metronomic tranche only). DEMOTE
  TRIGGER: no ~12M emission Sep 4–9 → rescan and demote.

**Verified:** EIGEN, STRK, ARB, ENA, ZRO. Suite ALL GREEN.
**Watches:** Aug 30 EIGEN (~9.5M, closes first calendar loop) · Sep 4–9 ENA demote
window · Sep 20 ZRO demote trigger · ARB/STRK T-7s ~Sep 8–9.
**Deferred with reasons:** battery widening (mid-caps only, after cadence method
proves out on watches) · OP/SUI/SEI cadence scans (non-Ethereum-native, need chain
support in outflow reader first).
**Operator action:** run PUSH-TO-GITHUB.bat (new tool + unlocks.json change; DR rule).
Bot hot-reloads unlocks.json within 1h — no restart needed for the ENA row.

## 2026-08-28 (later) — v0.25.0: the demote trigger runs itself; provenance class named

Reviewer: a prose demote-trigger is memory-dependent (the quarantine-lapse shape,
fourth recurrence prevented rather than fixed this time), and cadence provenance is
INDUCTIVE — a contract is a commitment, a metronome is a habit; they fail differently
and the message must say which one it rests on.

**Shipped (v0.25.0):**
- `src/sources/calendar/cadence-watch.js`: after each expected emission window
  (expectDay + weekend roll, or monthEnd clamp; grace 3d) closes, reads the custody
  wallet's actual outflows. Qualifying (>=50% of mean) -> CONFIRM stamped; empty ->
  row DEMOTED automatically + operator DM ("coverage change, not a market event").
  Demotions are an OVERLAY in data/cadence-watch.json — unlocks.json keeps its single
  human writer; re-promotion with newer evidence supersedes. Previous-month windows
  checked too (restart straddling a close must not skip it forever).
- Enforced BY SHAPE at both ends: promoteRow refuses onchain-cadence events without a
  machine-checkable `cadence` spec, and verifiedRowProblems re-asserts it at boot.
  Behavioural verification cannot exist without its automatic falsifier.
- Message provenance class: cadence-verified rows now say "schedule inferred from N
  months of observed emissions (behavioural, not contractually enforced; auto-demotes
  if the pattern breaks)" instead of letting "verified" imply contract grade.
- Heartbeat line `Cadence watch: ...` — the falsifier's own pulse (demoted rows 🚨,
  stale confirms ⚠️, per the lapse-indistinguishable-from-success rule).
- ENA re-promoted with the spec (wallet 0x54B8c65f0635... — first promotion carried a
  FABRICATED address tail, second time that defect appeared today; always copy
  addresses from the report, never from memory).

**Defect during bootstrap (fixture-pinned):** first pollCadence run FALSELY DEMOTED
ENA — a 3-page fetch of the busy ops wallet never reached the Aug window, and
truncated data was indistinguishable from an empty window. Fixed: date-span-driven
pagination + `windowObserved()` evidence gate ("we did not look" must never demote).
Same pagination lesson as detect-cadence.js, same day, different fetcher — page caps
on busy wallets are a defect class, not a tuning choice. Re-run: ENA Aug window
CONFIRMED (Aug 6, 13.32M). Suite: +19 fixtures (section 31), ALL GREEN. Version gate
caught the config/package drift on the bump (built for exactly that).

**First real windows:** ENA Sep 7 (6th is a Sunday), auto-checked ~Sep 11. EIGEN Aug 30
remains announcement-provenance — candidate for a cadence spec after the Aug 30
emission confirms (would give it the auto-falsifier too).
**Operator actions:** FORCE-RESTART (bot must load v0.25.0 for the watch to run) then
PUSH-TO-GITHUB.bat.

## 2026-08-28 (later still) — address provenance by construction; absence-class sweep; v0.25.0 LIVE

- `resolveWalletRef()` (unlock-promote.js): promotion wallet args are now REFERENCES
  resolved against addresses discovery/cadence tools actually wrote (103 currently).
  Prefix resolves if unique; ambiguity refuses; a fabricated address — including
  today's actual fabrication, now a fixture — cannot be promoted. EIP-55 rejected as
  the fix (lowercase fabrications pass checksum); provenance-by-construction is it.
- Named class: ABSENCE OF OBSERVATION ISN'T OBSERVATION OF ABSENCE (windowObserved()
  is the prototype). Swept the "nothing happened" signals:
  * unclassified/excluded zero lines now carry `feedWasLooking()` companions — zero
    with no live text feed says "not looking, not clean" instead of reading clean.
  * accumulator STALLED now distinguishes "rows flowing, recorder problem" from
    "zero rows 48h — check collectors, not accumulators".
  * already covered: collector pulse ages, backup NONE FOUND, digest pool line.
- Suite +12 fixtures (sections 32–33), ALL GREEN.
- FORCE-RESTART executed via Run dialog (history-click pattern; typing still blocked
  at click tier — dropdown + zoom-verify before OK). Log confirms: "Market Radar
  v0.25.0 starting", no boot refusals, cadence watch state intact (ENA Aug CONFIRM).
- Operator: PUSH-TO-GITHUB.bat still pending for today's work (v0.25.0 tag).

Next calendar points: EIGEN Aug 30 (~9.5M, first calendar-loop close; then consider
cadence spec for EIGEN too) · ENA window Sep 4–9, auto-checked ~Sep 11 · ZRO Sep 20.

## 2026-08-28 (final) — v0.25.1: enforcement decides the falsifier, not the label

Reviewer: EIGEN was the most-verified-sounding token with the least ongoing
falsification — 'announcement+onchain-backtest' verified the PAST; custody enforces
nothing forward. Rule generalized past the provenance string:

**Any schedule not contract-enforced carries an automatic falsifier** (boot-refused
otherwise, `forwardFalsifierProblems()`):
- cadence spec — where emissions are observable (reviewBy is refused as a downgrade
  on cadence-discovered rows);
- reviewBy dead-man's switch — where they are not: past the date without deliberate
  re-promotion, the row demotes via the overlay + operator DM. No network needed —
  the calendar is the evidence.
- enforcement:'contract' may be declared only for genuinely on-chain-enforced rows
  (none currently qualify — we have read no vesting contract end-to-end).

**Rows updated (all via promote-unlock.js; addEvent/keepEvents added for attaching
falsifiers without fabricating provenance):**
- EIGEN: cadence spec (0x34BcF805A503..., monthEnd day 30, mean 7.82M, 11mo; wallet
  resolved from report by prefix — resolver's first production use). onchain-cadence
  event PREPENDED, announcement event retained as history. The Aug 30 emission is now
  the first LIVE auto-check (window Aug 29–Sep 2, evaluated ~Sep 3).
- ZRO: reviewBy 2026-09-22 — the Sep 20 prose trigger is now structural. No cadence
  spec on purpose: omnichain, no Ethereum emission path; a spec would false-demote
  by construction.
- ARB / STRK: reviewBy 2026-11-30 (announcement path, enforcement unverified by us;
  quarterly re-attestation or self-demotion).

Suite: +12 fixtures (section 34) incl. live-file assertion; two section-28 fixtures
updated to the new constructibility rule. ALL GREEN. v0.25.1 restarted via Run dialog
(pre-filled from last use, zoom-verified), boot clean.

**Standing:** verified = EIGEN·STRK·ARB·ENA·ZRO — every one now carries a live
falsifier. Watches: EIGEN Aug 30 (auto ~Sep 3) · ENA Sep 4–9 (auto ~Sep 11) · ZRO
Sep 22 dead-man · ARB/STRK T-7s ~Sep 8–9, reviewBy Nov 30.
**Operator:** PUSH-TO-GITHUB.bat (v0.25.1 tag) covers today's three sessions.

## 2026-08-28 (v0.25.2) — the dead-man's switch warns before it bites
Reviewer: a switch that fires without warning makes demotion a discovery, not a
decision (restore-drill shape). cadenceStatus reviewBy rows now show days remaining,
⚠️ at T-14, 🚨 at T-3. +4 fixtures, 251 PASS. Restarted; v0.25.2 live — warning path
active well before ZRO's T-14 (Sep 8). PUSH-TO-GITHUB.bat still pending (one tag,
whole day).

## 2026-08-29 — BULK SCAN PRE-REGISTRATION (written before the scan ran)

UNIVERSE RULE (recorded, deterministic): base symbols (quote suffix stripped)
with >=3 unsuppressed gate-passing outcome rows, taxonomy EXCLUDE dropped (4
leveraged), minus already-scanned (12) and unlocks.json rows = QUEUE 156
(data/scan-queue.json). The historical "135" was an Aug 21 count; corpus grew.
Queue visibly contains memecoins, majors (BTC/ETH/SOL), and xStock bases —
resolution is expected to shed those, and their verdicts are triage noise,
not signal.

PREDICTIONS + FALSIFICATION LINES:
 1. RESOLUTION: 55–85 of 156 resolve to a canonical Ethereum ERC-20 via the
    CoinGecko top-mcap rule. <40 ⇒ the resolution layer itself is broken/too
    strict — diagnose resolution before concluding anything about vesting.
 2. LOCKED SUPPLY: 20–40% of resolved tokens show a non-skip contract holding
    >=0.3% supply. <10% ⇒ discovery mis-tuned for mid-caps (NOT "ecosystem
    unreadable"); >60% ⇒ classifier matching non-vesting contracts.
 3. CADENCE: 15–40% of locked-supply tokens yield a detectable consecutive-
    month cadence. If DeFi-infra cadence yield is near ZERO ⇒ the detector is
    narrower than EIGEN/ENA suggested (brief's line, adopted).
 4. PROMOTIONS this session: 3–8.
 5. CHAIN SPLIT (brief's priors, adopted to beat or falsify): DeFi-infra good
    yield (ERC-20, Ethereum custody) · L2 ~half reachable · L1 near-zero
    (native-chain vesting, Ethereum tooling structurally blind — ONDO finding
    generalised). L1 yield materially >0 ⇒ chain assumption WRONG — stop and
    understand before trusting any L1 result.

## 2026-08-29 — BULK SCAN RESULTS: 156/156 scanned, ZERO promotions, 3 of 5
## falsification lines fired. The measurement is the deliverable.

SCAN COMPLETE: 156 queued, 156 done, 0 outstanding errors. Two passes
(bulk-scan.js discovery → cadence-pass.js) both checkpointed per token.

PRE-REGISTERED vs ACTUAL — honoured, not rationalised:
 1. RESOLUTION 55–85 predicted → **39**. Below the <40 line ⇒ the line's own
    instruction is to DIAGNOSE RESOLUTION before concluding anything about
    vesting. Diagnosis: the resolver is NOT broken — 63 UNRESOLVED-LOWCAP are
    genuine sub-top-2000 microcaps, and 54 NON-NATIVE are correctly classified
    (BSC 20, own-chain 15, Solana 6, **Robinhood 5 = xStock equities**, Base 4).
    The low count is QUEUE COMPOSITION, not resolver failure. THE REAL FINDING:
    the gate-passing universe is dominated by MEXC-listed microcaps and
    tokenised equities — it is NOT the universe where unlock alerts matter.
    Selecting the scan queue from gate-passers was itself the mis-step.
 2. LOCKED SUPPLY 20–40% predicted → **97% (38/39)**. Above the >60% line ⇒
    "classifier matching non-vesting contracts", and that reading is correct:
    GROVE 94.3%, CAP 93.1%, RIF 90% held is UNDISTRIBUTED TREASURY on a
    microcap, not vesting. The 0.3%-threshold + skip-classes do not separate
    "contract holds supply" from "contract vests supply" at the low end.
 3. CADENCE 15–40% of locked → **0 of 30**. Families: INSUFFICIENT 15,
    NO-OUTFLOWS 8, IRREGULAR 7. Combined with #2 the honest reading is NOT
    "detector too narrow" alone — most of this population never had a vesting
    schedule to detect.
 4. PROMOTIONS 3–8 predicted → **0**. Stated plainly.
 5. CHAIN SPLIT: L1 near-zero CONFIRMED. **DeFi-infra "good yield" FALSIFIED**
    — BAL, LRC, DODO, OGN, SKL, SPELL, EUL, GTC, SYN all tested, zero cadence.
    The cadence method works on large-cap professionally-custodied treasuries
    (EIGEN, ENA) and does not generalise downward.

NOTABLE FINDS (logged, not chased — coverage-session rule):
 - **WLD is the only A-READABLE**: three sequential OZ VestingWallets
   (2026-07-24→2029, 2029→2032, 2032→2038, 1096d each, same GnosisSafe
   beneficiary), 72.5% of supply, genuinely CONTRACT-ENFORCED — the first row
   that could ever claim enforcement:'contract'. NOT PROMOTED, and the reason
   is an inversion worth keeping: **OZ VestingWallet releases CONTINUOUSLY,
   so there is no dated event to alert on.** Zero release calls to date. For a
   date-alerting system, bucket A is WORSE than bucket D: custody batches
   produce dated events, contracts produce a smooth curve. "A-READABLE is the
   gold standard" was backwards for this use case.
 - B-STREAM x2: GTC (Hedgeys), TREE (Sablier V2 Lockup Dynamic) — the first
   live stream contracts the battery has seen; both sub-1% of supply.
 - Tool defects fixed as BLOCKERS only: unguarded CLI IIFEs (importing either
   tool ran its CLI), no fetch timeout (one stalled connection ate a whole
   slice), no per-token deadline (a monster family livelocked the pass),
   FETCH-FAILED frozen into the checkpoint as if settled (retryable ≠ done).
 - Logged NOT fixed: 0.3% threshold does not distinguish treasury from
   vesting; Blockscout ~7s/page under load makes truncation a real
   false-negative risk on busy wallets; taxonomy passes xStock BASES
   (SAMSUNG, SONY, BRKB, EBAY, GEV) that the equity classifier catches only
   in announcement text.

PART 5 — L1 DECISION (recorded, not drifted past): **(a) + (c)**.
 (a) ACCEPT that unlock coverage is an Ethereum/EVM feature — now stated in
     the module's own coverage line, so absence never reads as "no unlocks".
 (c) ANNOUNCEMENT PATH for individually high-pressure L1s only, manual, with
     reviewBy switches (the STRK pattern, already proven).
 (b) per-chain readers REJECTED for now: this scan found no evidence the L1
     pile contains alertable schedules we would otherwise miss — 15 own-chain
     symbols are mostly microcaps. Revisit only if a top-20 L1 by pressure
     needs it.

STAGE TIERING LIVE (before any bulk promotion, as ordered): STAGES
FULL[14,3,0,-3] / STANDARD[3,0] / LOGGED[]. Assigned: EIGEN+ENA FULL
(cadence-verified, largest observed emissions), ARB/STRK/ZRO STANDARD.
**Deliberate behaviour change**: the old fixed [7,3] is gone — STANDARD rows
lose T-7 and gain T-0; FULL rows get T-14/T-3/T-0/T+3. T+3 required a new
backward-looking date helper (lastMonthlyDate) — negative leads were
structurally dead code as first wired, caught by fixture, never shipped.
Bands PROVISIONAL until ADV matures (~Sep 7).

NEXT SESSION'S DECISION IS NOW DATA-BACKED: do NOT widen the selector battery
for this universe (the population lacks schedules, not readability). The
higher-yield question is whether to scan a DIFFERENT universe — top-200 by
mcap rather than gate-passers — where professional custody vesting actually
lives, i.e. the EIGEN/ENA/ZRO/LINK/UNI population the first 12-token pass
already sampled at 5/5 custody.

## 2026-08-29 (post-scan) — two corrections the scan forces

**1. THE BUCKET PRIORITY IN REMAINING-WORK.md WAS WRONG — CORRECTED IN PLACE.**
That document ranked A (OZ VestingWallet) as the clean prize and D
(multisig/custody) as "NOTHING TO READ". The scan refutes it structurally:
bucket A releases CONTINUOUSLY, so it emits no dated event; WLD's three
contract-enforced VestingWallets have made zero release calls. Bucket D
batches monthly, and a batch IS the event — all five verified rows are D.
For a date-alerting system D > A. Taxonomy kept, implied priority discarded.
A dated ⛔ correction block now sits above the ordering so a future session
cannot follow the dead plan (expired-filter class: the justification died
while the document still read as authoritative — third instance in this
project, and the first one caught in a PROMPT rather than in code).

**2. CANDIDATE PROVENANCE ≠ DATE PROVENANCE — the rule I over-generalised.**
"Aggregator dates never qualify as verified" is about the provenance of the
DATE. I generalised it to "no aggregators at all", and that is what aimed
this scan at the wrong universe: 156 gate-passers, mostly MEXC microcaps and
tokenised equities, 0 promotions. The gate never selected for schedules —
the original 12 were tokens ALREADY KNOWN to have schedules that also passed
the gate. Prior knowledge was doing the selecting all along.
  ILLEGITIMATE: shipping an aggregator's date as verified. Unchanged.
  LEGITIMATE:   using an aggregator's list of tokens-with-upcoming-unlocks
                as a CANDIDATE INDEX — where to point discovery. Dates still
                established independently (contract read / observed cadence /
                project announcement), and every row still needs a forward
                falsifier. Discipline intact; population problem solved.

**NEXT SESSION'S QUEUE (decided, not deferred):** rebuild scan-queue.json from
a candidate index of tokens with KNOWN upcoming unlocks (CryptoRank's free
unlock calendar list = names only, never dates; CRYPTORANK_API_KEY already in
.env), intersected with nothing — the gate is not a filter for this purpose.
Fall back to top-200-by-mcap if the list is paywalled. Then: discover →
cadence → promote with falsifier + stage. Expect a materially higher hit rate
than 0/30 because the population is selected for having something to find;
pre-register that expectation with a falsification line before running.
Do NOT widen the selector battery — this scan showed the limit was population,
not readability.

## 2026-08-29 (v0.26.1) — PREMISE headers: the countermeasure for "documents get obeyed"

Reviewer: the doc set is now large enough that expired premises are a standing
hazard, and the countermeasure is the rule already applied to code — record WHY
next to WHAT. Every .md now opens with a machine-checked PREMISE block:
version-written-against, review date, and the assumptions it depends on.
Fixture 36 auto-discovers *.md (never a hardcoded list — that is the
CRYPTO_EXCEPTIONS defect, and the point is a NEW document is covered the moment
it exists) and asserts: block present · version parses · at least one non-empty
assumption. Both guards carry self-tests proving they can fail.

Honest correction to the brief: UNLOCK-EXPANSION.md and FACTS-ENGINE-ROADMAP.md
do not exist as files — they were session briefs pasted into chat, so their
premises were never on disk to expire. The real doc set is five files, now all
headed. This is itself the argument for the mechanism: a plan that lives only in
a chat transcript cannot be audited at all.

Header verdicts recorded: NEXT-SESSION.md marked mostly EXECUTED/SUPERSEDED (its
section 5, the bucket-D announcement path, survives and was vindicated);
REMAINING-WORK.md carries the corrected bucket priority and the candidate-index
rule; VPS-MIGRATION.md unchanged in substance (still valid, migration on/after
31 Aug); NOTES marked append-only, read bottom-up for current state.

## 2026-08-29 (final) — Part 0 corrected in place; brief files not reachable

**Part 0 fixed, not flagged.** Reviewer's argument accepted: a KNOWN-STALE marker
depends on the reading session noticing it, and Part 0 is the one block pasted
VERBATIM into every session — precisely where a warning gets skimmed. Corrected:
"Alpha Radar at v0.16.3" -> "Market Radar at v0.26.1"; "Storage is node:sqlite /
%LOCALAPPDATA%\alpha-radar / VACUUM INTO" -> JSON files under data/, whole-file
daily snapshots to data/backups/, restore-verified by restore-drill.js, with an
explicit "the sqlite migration was planned and never done — do not migrate a
database that does not exist" (the exact failure mode the reviewer predicted: a
future session helpfully migrating a nonexistent DB). Also pointed the reading
instruction at files that exist (REMAINING-WORK-NOTES.md bottom-up,
test-delivery.js) instead of regression-fixtures.js. Part 0's remaining v0.17-era
figures are now labelled SNAPSHOTS. Larger rewrite still deferred.
RULE: known-false facts in the most-pasted document get FIXED, not marked.

**Brief files: NOT REACHABLE from this session, so not copied.** Searched the
mounted outputs folder (holds only a 2 Jul market-radar snapshot), the Desktop,
and uploads: none of UNLOCK-EXPANSION.md, FACTS-ENGINE-ROADMAP.md,
FIX-SYMBOL-CLASSIFIER.md, FACTS-AND-CALLS.md, SHIP-v0.20.0.md are present. Each
session mounts only its OWN outputs directory; earlier sessions' folders are
outside the connected paths and the file tools refuse them by design.
OPERATOR ACTION (worth doing — these shaped shipped architecture): copy the
worth-keeping briefs from the Cowork outputs folders into the repo, e.g. a
docs/briefs/ subdir. They inherit fixture 36 automatically, so each will need a
PREMISE header (version written against + assumptions) or the suite fails —
which is the intended forcing function: importing a document means stating what
it assumed. Spent ones can be let go.

## 2026-08-29 (v0.26.3) — brief import staged; fixture 36 scope corrected

**MY OWN CLAIM WAS WRONG AND THE FIX IS SHIPPED.** I told the operator imported
briefs would "inherit fixture 36 automatically". They would not have: the check
read `readdirSync('.')` — TOP LEVEL ONLY — so anything in docs/briefs/ would have
escaped it silently. A guard whose coverage is narrower than its advertised scope
is worse than none, because the advertisement is what gets trusted. Now a
recursive walk (skipping node_modules/.git/data/fixtures/backups).

The wider walk immediately caught a real omission: `src/sources/cex/README.md`,
undiscovered by the top-level check, described the PUMP detector as if live. It
is LADDER-RETIRED (22 of 30 PUMP-HIGH reverted in 24h, n=30). Now headed with
that status — a module doc that reads as live behaviour for retired machinery is
the documents-get-obeyed problem in miniature.

**docs/briefs/ created and staged.** The brief files still are NOT reachable from
this session (uploads empty; each session mounts only its own outputs). So
docs/briefs/README.md now carries the OPERATOR IMPORT STEP plus the exact PREMISE
header to paste on each of the eight briefs, written from the operator's own
status table — which is the part a future session could not reconstruct:
  FACTS-AND-CALLS.md         v0.22.x  EXECUTED, STILL GOVERNING (import first)
  FACTS-ENGINE-ROADMAP.md    v0.24.3  PARTLY STALE (import second — holds the
                                      current priority ordering; its step-10
                                      plan superseded by the bulk scan)
  ALPHA_RADAR_BUILD_SPEC.md  pre-0.11 HISTORICAL (§11 superseded; §8 anti-pattern
                                      list is why it is worth keeping)
  FIX-SYMBOL-CLASSIFIER.md   v0.23.3  EXECUTED as v0.23.4 (its ticker-list
                                      assumption was incomplete — GMX)
  UNLOCK-EXPANSION.md        v0.24.5  PARTLY REFUTED (bucket A/B priority)
  UNLOCK-BULK-SCAN.md        v0.25.2  EXECUTED (priors beaten three ways)
  FIX-DELIVERY-AND-TIERING /
  SHIP-v0.20.0.md            v0.19.3  EXECUTED, SPENT
Vocabulary fixed so status means the same thing across the set. Standing rule
written into that README: **briefs are historical record, never instructions** —
Executed describes what was done, Refuted is kept so the refutation stays
traceable, and neither is a plan. Plans live in REMAINING-WORK.md.

## 2026-08-29 (v0.26.4) — brief STATUS taxonomy corrected: DESCRIPTIVE is its own kind

My "briefs are historical record, never instructions" rule was wrong in a way that
would have destroyed the most valuable document in the set. FACTS-AND-CALLS.md is
not history — it is a still-accurate DESCRIPTION of the live architecture, and the
only place explaining WHY the dispatcher is shaped as it is (facts carry no
conviction; catalysts never defer). A future session obeying "historical, do not
follow" would have discarded the rationale for the code it was editing.

Four statuses now, and the distinction is load-bearing:
  DESCRIPTIVE  accurate account of the LIVE system — FACTS-AND-CALLS.md alone.
               If it ever stops matching the code, one of the two is wrong and
               that is worth discovering (it is a de facto invariant, not prose).
  ACTIVE PLAN  still directs work — FACTS-ENGINE-ROADMAP.md (Sessions B and D
               queued). Becomes EXECUTED when they run.
  REFUTED      kept so the refutation stays traceable — UNLOCK-EXPANSION.md.
  EXECUTED     done and spent — SHIP-v0.20.0, FIX-DELIVERY-AND-TIERING,
               UNLOCK-BULK-SCAN, FIX-SYMBOL-CLASSIFIER.
ALPHA_RADAR_BUILD_SPEC.md carries a PER-SECTION status (§11 superseded as a plan,
§8 anti-patterns still descriptive) — one verdict per file was itself too coarse.
Status is restated ON IMPORT, never from memory, because category changes.

GENERALISABLE: "is this document still true?" and "should this document still be
obeyed?" are DIFFERENT questions. A doc can be accurate and not a plan
(descriptive), or a plan and no longer accurate (refuted). Collapsing them into
one axis is what made the blanket rule wrong.

TRANSFER STILL BLOCKED: the brief files remain unreachable from the agent session
(uploads empty across four checks; chat-card downloads land in the operator's
folder, not the sandbox mount). Headers are staged in docs/briefs/README.md and
apply unchanged whenever the copy happens.

## 2026-08-29 (v0.26.5) — DESCRIPTIVE gets a testable definition: cite a fixture per claim

"A descriptive document is closer to an invariant than to prose" — invariants can
be tested, so DESCRIPTIVE now MEANS: every claim names the fixture that fails if
code and document diverge. Not "accurate today" — checked.

Shipped: docs/briefs/CLAIMS-FACTS-AND-CALLS.md (12 claims of the FACT/CALL
architecture, each carrying `[fixture: <exact suite section title>]`), plus
fixture 37 which enforces the bar on ANY doc whose PREMISE says DESCRIPTIVE:
  - a "## Claims" section must exist;
  - every claim line carries a citation or an explicit [UNENFORCED: reason];
  - EVERY CITED SECTION TITLE MUST REALLY EXIST in test-delivery.js — a renamed
    or fabricated fixture leaves a dangling reference that still READS as proof,
    which is the safeguard-whose-lapse-looks-like-success shape again;
  - at least one UNENFORCED claim is expected, not penalised.
Both guards self-test.

**Writing the citations found a real hole, which is the point of the exercise.**
Eleven of twelve claims cite live fixtures. One does not:
  "Multipliers and the ladder apply to CALLS only; the ladder never gates a fact."
No fixture asserts that NEGATIVE. The fact path returns before ladder evaluation,
so it holds BY CONSTRUCTION today — but a refactor could route a fact through
evaluateLadder() and nothing would object. Marked [UNENFORCED] with exactly that
reasoning rather than quietly cited to a nearby-looking test. This is the
distinction the mechanism exists to expose: "we believe this" vs "we check this".
NEXT: write that assertion (a fact whose type is ladder-DISABLED must still admit
and push) and convert the marker to a citation.

GENERALISABLE: a doc claim is either backed by a test or it is a promise nothing
keeps. Any document asserting how the system behaves can be held to this bar; the
ones that cannot meet it are not descriptive, only accurate so far.

UPDATE (same session): the UNENFORCED claim is now ENFORCED. Fixture 38 asserts
the negative directly — LISTING/FUNDING/UNLOCK facts admit and carry no
tier/score with `withLadder({...ALL DISABLED})` injected — plus a CONTROL that
the SAME disabled ladder still suppresses a PUMP call. Without the control the
fixture could have passed because the injection never took effect, which is the
"asserts environment while appearing to assert logic" class. 14 claims now: 13
cited, 1 newly-declared UNENFORCED (per-fact delivery accounting — fixture 1
covers the broadcast layer, but nothing asserts messageCounts() cannot over-count
a partially-delivered batch). The mechanism keeps producing work, which is the
correct behaviour for it.

## 2026-08-31 — EIGEN's 11th landed; falsifier widened to match the CLAIM (v0.27.0)

**THE LOOP CLOSED.** Aug 30 emission: 0x34BcF805 7,920,090 (spec mean 7,822,556 —
within 1.3%) + 0x3De6b6b1 1,364,336 = **9,284,426 family**. Eleventh consecutive
month-end. The watch correctly reads PENDING today (window Aug 29–Sep 2; "we did
not look yet" is not a verdict) and CONFIRMs on a Sep 3 clock — verified by
dry-running the pure decision against real data, which writes nothing.

**GAP FOUND BY THE NUMBERS, NOT BY A FAILURE.** The spec watched ONE wallet while
the message claimed the FAMILY figure (~9.6M). Per-wallet 50%-of-mean cannot see
a 15% family shortfall: if 0x3De6b6b1 stopped entirely, the primary would still
clear its bar, the row would stay verified, and the alert would keep asserting a
number nothing checks. Chose to WIDEN THE SPEC rather than narrow the message —
narrowing to 7.9M would understate the supply actually hitting the market, which
is its own accuracy failure.

Family specs (`cadence.wallets[{addr, meanAmount}]`, `familyMean`, `tolerance`):
  CONFIRM  every wallet emits >=50% of its own mean AND family total within ±25%
  PARTIAL  some wallet silent, OR all emit but the family total falls below the
           band — demotes, because the claim just went unverified even though the
           schedule did not stop. Distinct message and reason from DEMOTE.
  DEMOTE   nobody emitted.
Any uncovered fetch aborts the whole family decision — a partial VIEW of a family
would read as a silent WALLET (the windowObserved class, applied at family scale).
Single-wallet specs still validate: the shape is right when the claim is
single-wallet too.

EIGEN re-promoted with both metronomes (familyMean 9,515,075, tolerance 0.25,
stage FULL); note now states exactly what is checked and why.

Fixture 39 (13 checks) pins it, including the load-bearing one:
**"the OLD single-wallet spec would have missed it"** — same silent-wallet data,
old spec returns CONFIRM. The regression is demonstrated, not asserted.

Also fixed: fixture 34 asserted `cadence.wallet` specifically and failed the
moment EIGEN widened — a test pinning an implementation detail blocked the
improvement it was meant to guard. Now shape-agnostic.

GENERALISABLE: **a falsifier must cover the claim the MESSAGE makes, not the
claim that was convenient to check.** Verifying a component while asserting an
aggregate is a gap that stays invisible while the component behaves.

VPS window is OPEN (calendar loop closed cleanly; migration was gated on "on or
after the 31st"). Steps 1-4 operator-side, stop at 5 and paste drill output.

## 2026-08-31 (v0.27.1) — CLAIM-COVERAGE SWEEP: all five rows, claim vs falsifier

EIGEN's gap was found by ACCIDENT (both numbers happened to sit in one report), so
the class got swept deliberately. DATE, AMOUNT, CADENCE and SCOPE are four separate
claims; a falsifier usually covers one.

  ROW    DATE        AMOUNT             SCOPE          FALSIFIER
  EIGEN  observed    observed           family         cadence family x2, ±25% band
  ENA    observed    observed-PARTIAL   tranche        cadence, one wallet
  ARB    announced   UNCHECKED          announcement   reviewBy 2026-11-30
  STRK   announced   UNCHECKED          announcement   reviewBy 2026-11-30
  ZRO    announced   UNCHECKED          announcement   reviewBy 2026-09-22

**ENA — measured, and it is NOT EIGEN's bug but it is EIGEN's shape.** The watched
metronome 0x54B8 holds 71.6M; holder 0x2146 holds 1.185B and, checked today, ALSO
emits on the 6th (2,909,505 on 2026-08-06) — irregularly. So the true monthly
distribution EXCEEDS the 12.07M the row cites. ENA's note already scoped to "the
metronomic tranche", so the message was not lying — but the scoping lived in prose
that could drift. DECISION: do NOT fold 0x2146 into a family spec — an irregular
emitter inside a family band would false-demote the row every quiet month. Instead
the row now says the figure is A FLOOR, NOT A TOTAL, and that other holders emit
uncovered. Recorded in the row note with the measurement and the date.

**ARB / STRK / ZRO — reviewBy falsifies the DATE'S FRESHNESS, never the amount.**
92.65M ARB and 127M STRK are announcement-stated and nothing on-chain checks them.
Accepted as a DECISION rather than left as an oversight (per the brief): these are
announcement-path rows on chains we cannot read, so amount verification is not
available at $0. The message now SAYS SO: "The AMOUNT is announcement-stated —
nothing observes it on-chain."

MECHANISM: claimCoverage(row) in unlocks.js, DERIVED FROM ROW SHAPE (a stored
coverage field would drift from the spec it describes — the same defect one level
up). Its line is rendered into every unlock message, so the disclosure reaches the
channel and not just the audit. Fixture 40 (10 checks) asserts every live verified
row states date AND amount coverage, and that any row whose amount is unchecked
says so explicitly.

GENERALISABLE (now the standing rule): **every claim in a message needs a falsifier
that covers it, or an explicit note that it does not.** Silence about coverage
reads as coverage.

FIXTURE-DESIGN LESSON (recorded separately because it will recur): fixture 34
asserted `cadence.wallet` — the SHAPE that happened to satisfy the invariant — and
so failed the moment EIGEN widened to a family spec, i.e. the test obstructed the
improvement it existed to protect. ASSERT THE INVARIANT ("this row has a forward
falsifier"), NOT THE SHAPE CURRENTLY SATISFYING IT.

## 2026-08-31 (v0.27.2) — PREDICT THE FLOOR, REPORT THE TOTAL: stages have different epistemics

The stages do not make the same KIND of claim. T-14/T-3/T-0 are forward and can only
assert what is predictable, so an irregular co-emitter must stay out (inside a cadence
band it would false-demote every quiet month) and the figure is honestly a FLOOR.
T+3 is RETROSPECTIVE: it reports what actually moved, carries no falsification risk,
and understates if it omits the irregular emitter.

Shipped:
 - Row field `alsoObserve[]` — addresses that emit near the date but IRREGULARLY.
   Explicitly NOT in the falsifier; summed only for the retrospective stage.
   Addresses resolved through resolveWalletRef (fabrication guard applies).
 - `observedAround(addrs, sym, date, grace)` in cadence-watch: sums the real window;
   returns NULL when the fetch did not cover it. `retrospectiveLine()` is pure and
   fixture-tested; a failed read SAYS SO rather than falling back to the forward
   floor (absence-of-observation rule, third application).
 - `claimCoverage(row, lead)` is now stage-aware: lead<0 => amount 'observed-actual',
   scope 'retrospective'.
 - Fixture 41 (11 checks) incl. "does not understate by omitting the irregular
   emitter" and "uncovered read says so instead of claiming a total".

**MEASURED against the real August window — the gap was bigger than the estimate
suggested.** ENA's T+3 line now reads:
  "Observed on-chain: 14,496,186 from the tracked schedule + 3,439,024 from other
   holders = 17,935,210 total."
The forward floor quotes 12.07M. Reporting only the floor at T+3 would have
understated actual distribution by ~33%, not the ~24% the single-day sample implied
(the window sums 5 days, the earlier figure was one peak day).

GENERALISABLE: **a claim's epistemics depend on WHEN it is made, not only on what is
watched.** The same row can honestly say less before an event than after it. Auditing
"claim vs falsifier" per row (v0.27.1) is necessary but not sufficient — the audit is
per row PER STAGE.

Also kept visible per the reviewer's note: claimCoverage is DERIVED FROM ROW SHAPE,
never stored. A stored coverage field describing a spec would drift from the spec it
describes — the same drift already fixed at three levels (prose version strings,
premise headers, fixture citations). It would have been the easiest thing to write.

## 2026-08-31 (v0.27.3) — STATIC MEAN + RECORDED RATIO: drift without false demotion

DECISION (recorded before the fourth data point, as advised): the cadence mean stays
**STATIC**. A rolling mean re-centres on whatever the treasury now does, so a real
schedule change is absorbed silently — a falsifier that tracks a moving target is not
a falsifier. Static risks eventually false-demoting a legitimate change, and the
resolution is NOT to loosen the falsifier but to record WHERE IN THE BAND each
confirmation lands:
  - cadenceDecision CONFIRM now stamps `ratio` (observed / mean).
  - driftStatus(months): >=3 consecutive same-side deviations beyond ±10% => DRIFT.
  - Heartbeat shows `⚠️ DRIFT +12% x3 windows`, or the single-reading position
    `(+10% vs mean)`. **Drift is REPORTED, never acted on** — it is a question for
    the operator ("did the schedule change?"), not grounds for automatic silence.
    Fixture asserts drift does not demote.

**UNITS CATCH — the metric could have lied on its first use.** The reviewer's +20%
(14.5M vs 12.07M) compared the RETROSPECTIVE 5-DAY WINDOW SUM against a mean derived
from PEAK DAY PER MONTH. The decision-relevant ratio is peak-day 13,318,135 /
12,069,436 = **1.103, i.e. +10.3%** — inside the band and half the apparent
deviation. Different denominators, Part 0's units rule, and precisely the shape that
makes a drift metric produce confident nonsense. The ratio is computed from the same
measure the mean was derived from, with a fixture pinning it
("ratio compares peak-day to a peak-day mean, not the window sum").

So: ONE observation at +10.3%, not +20%, and one point is not a trend. EIGEN's stamp
on 3 Sep is the second (family ratio: 9,284,426 / 9,515,075 = 0.976, i.e. −2.4%).
Fixture 42 (13 checks) covers run-length, threshold breaks, sign flips, downward
drift, and the no-demotion guarantee.

## 2026-08-31 (v0.27.4) — DRIFT DETECTOR BACKTESTED: 24 real windows, 0 false positives

The detector's first LIVE signal is ~November, so it would have sat unexercised
outside its own fixtures for two months — the untested-premise shape (CASCADE's
lesson). EIGEN has 11 historical windows and ENA 13: backtested today, incrementally
(at each month the detector sees only data up to that month — what it WOULD have
said, not hindsight). backtest-drift.js.

PRE-REGISTERED: no fire on EIGEN (metronome by construction); possible fire on ENA
(cv 0.26, noisier). If it fired on EIGEN, the threshold was too tight.

RESULT — fired 0 of 24, and the reason matters:
  EIGEN  range 0.885..1.123, mean |dev| 5.6%. Tight, as expected.
  ENA    range 0.531..1.659, mean |dev| 18.7% — WILD, yet no fire, because the
         deviations alternate sign (+3,+66,+9,−15,+7,+15,−12,+6,+5,−34,−14,+10).
         The detector wants SUSTAINED ONE-SIDED change, and ENA is noisy, not
         drifting. That distinction is the whole design working.
  NEAR-MISS worth recording: EIGEN Dec–Feb ran −7%, −8%, −11% — three consecutive
         negatives, then recovered to ~0.99. Only the third breached 10%, so the run
         broke and no drift was claimed. A 5% threshold WOULD have fired on this
         transient. Evidence the 10% bar is not too tight, and now a fixture.

"NEVER FIRES ON HISTORY" IS ONLY GOOD NEWS IF IT CAN FIRE, so the other half:
injected permanent step changes, months-to-detect —
  EIGEN  −50%/−35%/−25%/−15%: 3mo · −8%: NEVER · +15%/+25%/+50%: 3mo
  ENA    same, except +steps detect in 2mo (its last real window is already +10.3%,
         so one fewer same-side reading is needed — correct behaviour, not a bug).
So: blind below ~10% by design, catches any real step change within 2–3 windows.
That is calibrated, not dead.

Fixture 43 FREEZES the 24 real ratios and the latency bounds, so changing the
threshold shows its cost instead of silently re-calibrating — the same standard the
detector enforces on the schedules it watches.

DATA CAVEAT: ENA's first window (2025-08, ratio 0.531) is a partial first month —
the schedule was ramping. Left in rather than trimmed; it makes the series harsher,
not kinder.

## 2026-08-31 (v0.28.0) — BAND WIDTH DERIVED PER ROW: the constant fit one row by luck

±25% was written when EIGEN was the only family spec, and it fits EIGEN (natural
range ±12%) BY COINCIDENCE. Measured against ENA's real 13 windows (range
0.531–1.659), the SAME constant would demote it in 2 of 13 months for behaving
exactly as it always has. The second row a constant meets is the one it does not fit.

`deriveTolerance(ratios)` = 3 x MEDIAN absolute deviation, floor 0.15, cap 0.60.
MAD not mean/max SO ONE OUTLIER CANNOT INFLATE THE BAND (ENA's 1.659 month would do
exactly that to a max-based rule; fixture proves adding a 3.5x month moves the
derived band <=0.05).
  EIGEN  MAD 3.4% -> raw 10.2% -> FLOORED to ±15%  (tighter than the old constant:
         more sensitive, and still 0 breaches across its 11 windows)
  ENA    MAD 11.8% -> ±35%                          (wider: 1 breach instead of 2,
         and the remaining one is the partial ramp-up month, not normal behaviour)
So the derivation is better in BOTH directions — the constant was simultaneously too
loose for the steady row and too tight for the volatile one.

`tolerance=auto` in promote-unlock derives from the row's own emission history and
records `toleranceBasis` alongside the number. **cadenceSpecProblems now REFUSES a
tolerance without a basis** — a band with no stated derivation is exactly the thing
that just went wrong, so it cannot be written again silently. EIGEN re-promoted:
±15%, basis recorded; its Sep 3 verdict under the tighter band is still CONFIRM
(ratio 0.976).

SECOND INSTANCE OF THE FIXTURE LESSON: fixture 39's spec carried a bare tolerance and
failed the moment the basis requirement landed. Correct outcome — the fixture's DATA
was now genuinely invalid, so the data was updated, not the rule. Distinguish this
from the fixture-34 case, where the ASSERTION pinned an implementation shape and had
to be loosened. Rule of thumb: if the new invariant makes the fixture's world
impossible, fix the fixture's world; if it makes the fixture's ASSERTION wrong, the
assertion was over-specified.

GENERALISABLE: **a threshold calibrated on one instance is a constant, not a
parameter.** Derive per subject from that subject's own history, floor and cap it
against degenerate inputs, and make the derivation travel with the number so the next
reader can see what it was fitted to.

## 2026-09-01 (v0.28.1) — band is STATIC; and the last intuited constant discharged

TWO open questions closed.

**1. STATIC vs RE-DERIVED — decided STATIC, enforced structurally.** Re-deriving as
windows accrue inherits exactly the failure rejected for the mean: a drifting
schedule produces wider deviations -> wider MAD -> wider band -> the falsifier
accommodates the drift instead of catching it, one level up from where that was
closed. So: derive ONCE at promotion, re-derive only by explicit re-promotion. The
spec now records `toleranceN` (window count) and `toleranceAt` (date), so a band from
n=11 is visibly weaker evidence than one from n=30 and widening it is a decision, not
a slide. FIXTURE, not a promise: the watch module must contain exactly ONE occurrence
of deriveTolerance — the definition, zero call sites. Re-derivation lives only in the
promotion path.

**2. THE 0.15 FLOOR WAS INTUITION, AND EIGEN'S BAND WAS THE FLOOR** — so the
most-watched row was not actually derived from anything. Discharged: the band must
exceed the WORST SHORTFALL THE ROW HAS ACTUALLY EXHIBITED (x1.1), i.e.
tolerance = clamp(max(3xMAD, worstShortfall x 1.1), 0.05, 0.60).
That second term is load-bearing, not decoration: 3xMAD ALONE would have
false-demoted EIGEN once in 11 windows AND ENA once in 13. Measured.
  EIGEN  ±13%  (worst shortfall 11.5% x1.1) — derived, no longer the floor. 0/11.
  ENA    ±52%  (worst shortfall 46.9% x1.1) — 0/13.
The residual 0.05/0.60 clamps are degenerate-input guards ONLY (flat history, chaos);
a fixture asserts neither binds on any real row, so no live band rests on a guess.

HONEST CAVEAT ON ENA: ±52% is wide because its worst shortfall is the 2025-08 RAMP-UP
month (ratio 0.531), a known artifact rather than normal behaviour. Excluding it would
give ~±38%. Not excluded, because ENA has no family spec today and silently trimming
inconvenient history is how a band gets fitted to a story. If ENA is ever given a
family spec, the exclusion must be EXPLICIT and its reason recorded in the basis
string — the caller controls which ratios are passed, so the capability exists without
new machinery.

GENERALISABLE: **a derived parameter must state what it was derived from, how many
observations, and when — and must not re-derive itself from data it is judging.**

## 2026-09-01 — rescan brief written; VPS provisioning is operator-side

docs/briefs/RESCAN-CANDIDATE-INDEX.md — ACTIVE PLAN, the corrected successor to
UNLOCK-BULK-SCAN.md (EXECUTED; its population premise refuted at the root, so it is
superseded rather than amended — patching a spent brief into an active one blurs the
STATUS distinction that exists to stop exactly that).

Pre-registration is written INTO the brief now rather than at session start, so the
numbers are binding rather than fitted after early data: resolution materially above
39/156; cadence on ~a quarter to a third of locked-supply tokens; and the line that
matters — **under ~10% on a population CHOSEN for having unlocks indicts the METHOD,
not the queue.** Post-mortem hypothesis stated in advance so it is checkable rather
than retrospective: EIGEN and ENA may be detectable only because they are (a) large
enough for institutional custody, (b) professionally managed, (c) batching rather
than continuous. If the line fires, examine which leg the failures lack — do NOT
widen a detector that is already correct on what it covers.

Standing order carried into the brief: FIX BLOCKERS, LOG THE REST (a blocker is a
defect that stops the scan or produces wrong verdicts — nothing else), and DO NOT
TOUCH ANOTHER PARAMETER. E_SCALE and floorFor(n)'s thresholds are logged as known
constants-fitted-to-one-case; real, and not worth a session at five tokens.

## 2026-09-04 — RESCAN PRE-REGISTRATION (written before any API was touched)

Milestone first, for the record: EIGEN's August window CONFIRMED autonomously at
2026-09-02T05:06 — family 9,284,426, ratio 0.976, both metronomes present, inside
the ±13% band the row derived from its own history. Nobody looked. Eleven consecutive
month-ends, the eleventh verified by the system. The drift detector now has its first
real data point.

PRE-REGISTERED for the candidate-index rescan (per docs/briefs/RESCAN-CANDIDATE-INDEX.md):
 1. RESOLUTION: materially above 39/156 (25%). Expect >=60% of the index to resolve
    to an Ethereum ERC-20. Under 40% ⇒ the index is not the population it claims to
    be — diagnose the index before anything downstream.
 2. LOCKED SUPPLY among resolved: 40–70% (a chosen population should skew high).
 3. CADENCE among locked-supply tokens: 25–33%.
    **FALSIFICATION LINE: under ~10% ⇒ THE METHOD DOES NOT GENERALISE.** The
    population is chosen, so a null cannot be blamed on the queue. If it fires, do
    NOT widen the detector; test the triple (large enough for institutional custody ·
    professionally managed · batch not continuous) against the failures, leg by leg.
 4. PROMOTIONS this session: **3–6** (each with cadence spec, derived tolerance
    with basis, stage, and a replaying backtest).
 5. Aggregator dates never ship. Names only from the index. Every date established
    independently.

## 2026-09-04 — RESCAN RESULT: the line FIRED (3/65 = 4.6%). Zero promotions.
## Post-mortem refines the triple: the decisive leg is TEMPORAL.

POPULATION: FALLBACK. CryptoRank key returned 401 on v1 AND v2; the public page timed
out. Per the brief, top-250 by mcap (CoinGecko), filtered to 175 with the rule
recorded in data/scan-queue.json. STATED AT QUEUE TIME: a mcap index is NOT chosen
for having unlocks, so this population is weaker than the one the pre-registration
assumed. That caveat is load-bearing below.

PRE-REGISTERED vs ACTUAL:
 1. RESOLUTION  >=60% expected, <40% line  → 85/175 = 49%. Below expectation, above
    the line. The top-250 holds more L1s (90 NON-NATIVE) than assumed.
 2. LOCKED SUPPLY 40–70% of resolved       → 72/85 = 85%. Above range, same reason as
    29 Aug: >=0.3% contract-held reads as "locked" whether it vests or not.
 3. CADENCE 25–33% of locked-supply tokens → **3/65 = 4.6%. THE LINE FIRED.**
    Family verdicts: INSUFFICIENT 36 · IRREGULAR 22 · NO-OUTFLOWS 4 · CADENCE 3.
 4. PROMOTIONS 3–6                          → **0** meeting the standard.

INSTRUMENT CHECK BEFORE ACCEPTING THE LINE (absence-of-observation class): 36
INSUFFICIENT verdicts came from a pagination-capped bulk pass, so they could be
truncation rather than absence. Re-ran FULL-DEPTH detect-cadence on four of the
highest-held INSUFFICIENT rows — VIRTUAL (83.8%), KITE (80.3%), DRV (67.1%), SNX
(63.1%): all stayed INSUFFICIENT/NO-OUTFLOWS. The instrument was not blind. The three
hits at full depth: FLOKI 4mo day~27 cv 0.32 zero off-schedule; CHZ 5mo day~17-19
with 24 off-schedule moves (an ops wallet, ENA-shaped, n too small); ETHFI 4mo at
~144k/mo, immaterial. None promotable under the EIGEN/ENA bar (>=~10 clean months).

POST-MORTEM AGAINST THE TRIPLE (large · professional · batch):
 (a) LARGE — every top-250 token satisfies it. NOT the discriminator.
 (b) PROFESSIONAL custody — 47 D-CUSTODY rows say most have it. NOT the discriminator.
 (c) BATCH vs continuous — necessary (MANA/RAIL A-READABLE = continuous = no event,
     the WLD finding again) but not sufficient: dozens of batch-capable custody
     treasuries showed no cadence.
 THE MISSING LEG IS TEMPORAL: **the token must be INSIDE an active monthly-tranche
 vesting schedule right now.** The failures sort cleanly by it —
   fully vested, treasury dormant:  SNX, GNO, CVX (NO-OUTFLOWS / INSUFFICIENT)
   too new, schedule not started:   KITE, DRV (<4 months of history)
   continuous release, no event:    MANA, RAIL (A-READABLE)
   irregular ops treasuries:        22 IRREGULAR
 EIGEN, ENA, and the two weak hits (FLOKI, CHZ) are all 2024–25 launches currently
 mid-schedule. That property is exactly what a "tokens with UPCOMING unlocks" index
 selects for and a mcap index does not.

SO THE HONEST READING IS NARROWER THAN "THE METHOD DOES NOT GENERALISE": the method
does not generalise to CUSTODY TREASURIES BROADLY, and the population that would
test it properly — tokens known to be mid-schedule — is the one the dead API key
denied us. The line fired on the fallback; the intended population is still
untested. Refined addressable set: custody-held tokens inside an active monthly
tranche schedule. That is a smaller set than hoped and a precise one.

WATCH CANDIDATES (logged, not promoted — n too small for the bar):
  FLOKI 0x2b9d5c7f2E day~27, 4 months, clean. Re-run detect-cadence when >=8
        months exist (~Dec 2026). Promote only if the run holds.
  CHZ   0x2F1d275439 day~17-19, 5 months, busy ops wallet. Same re-check, ~Nov 2026.
NOT added to unlocks.json: no add-row tool exists and hand-editing is forbidden;
building one is machinery this brief forbids. The cadence report keeps their series.

DEFECTS LOGGED, NOT FIXED (per standing order — none blocked the scan or produced
a wrong verdict): NO_VEST regex missed several RWA treasury tokens (USTB, JTRSY, JAAA,
OUSG, USTBL — all resolved and scanned harmlessly to INSUFFICIENT); junk symbols
(PC0000031, 币安人生, USELESS) passed taxonomy; the 0.3% held threshold still cannot
tell treasury from vesting (third scan to say so).

NEXT: get a real known-upcoming-unlocks index. Options at $0: a valid CryptoRank
key (theirs is dead), or Tokenomist/DefiLlama unlock pages as NAME sources only, or
hand-curate ~30 names from public unlock calendars (names, never dates). Then
re-run this exact pipeline. The pre-registration for THAT run: cadence >=25% among
locked-supply tokens, because mid-schedule is now the stated necessary condition
and the index selects for it directly. Under 10% there would indict the method
without the fallback caveat.

## 2026-09-05 — PRE-REGISTRATION for the INTENDED population (hand-curated index)

The addressable-set claim is now precise and testable: **custody-held, batch-
distributing, and inside an active tranche schedule today.** The temporal leg
retroactively explains the original 5-for-5 — those twelve came from a list of tokens
with UPCOMING unlocks, the temporal filter applied by accident. SNX/GNO/CVX are as
large and custodied as EIGEN and have nothing to detect because their schedules ended.

POPULATION: ~30 names hand-curated from public unlock calendar pages. NAMES ONLY —
no date is read, copied, or stored. This is the one population that tests the
hypothesis directly, because it is selected for the temporal leg.

PRE-REGISTERED (binding):
 1. RESOLUTION: >=70% resolve to an Ethereum ERC-20 (the list skews to 2024-25
    launches, which are mostly EVM). Under 50% ⇒ the curated list, not the method.
 2. LOCKED SUPPLY among resolved: >=60%.
 3. CADENCE among locked-supply tokens: **>=25%**. This is the number the whole
    hypothesis rests on. **Under 10% ⇒ THE METHOD DOES NOT GENERALISE, with NO
    population caveat available this time** — the population is selected for exactly
    the property the hypothesis names.
 4. PROMOTIONS: 2–5, each with a replaying backtest of >=8 clean months.
 5. If it lands between 10% and 25%: the method works but the addressable set is
    smaller than "mid-schedule" alone predicts — examine which mid-schedule tokens
    fail and why, before touching anything.

## 2026-09-05 — RESCAN ON THE INTENDED POPULATION: the temporal leg holds. MOVE promoted.

INDEX: hand-curated from DefiLlama's unlocks list (mcap-sorted), taking rows with an
upcoming event PRESENT and skipping rows at 100% unlocked with none. NAMES ONLY — no
date, amount or percentage read. 48 names; minus 4 verified = 44 queued. Estimated
rows kept (upgrading them is the point); already-scanned names deliberately
re-scanned (hypothesis test — prior verdicts stay in the denominator).

The index itself exhibits the temporal leg: Synthetix, Convex, Compound, ENS, Pendle,
Lido, Curve, Aave, Uniswap, NEAR sit at 100% with no next event. That is the
fully-vested class the method correctly finds nothing in.

PRE-REGISTERED vs ACTUAL:
 1. RESOLUTION  >=70%, line <50%  → **16/44 = 36%. LINE FIRED — "the list, not the
    method."** Diagnosis: 25 of 44 are non-EVM BY CONSTRUCTION (Solana, Sui, Aptos,
    TON, Cosmos, own-chain L1s). Mid-schedule tokens in 2026 mostly do not live on
    Ethereum. This is the binding constraint on coverage now — see below.
 2. LOCKED SUPPLY >=60% of resolved → 15/16 = 94%. Met.
 3. CADENCE >=25% of locked-supply tokens; line <10% →
    **3/12 = 25%. MET EXACTLY. THE METHOD LINE DID NOT FIRE.**
    Versus 3/65 = 4.6% on the mcap fallback the day before: a ~5x lift from
    selecting on the temporal leg alone. n=12 is small and stated as such, but the
    direction is unambiguous and matches the hypothesis written before the run.
 4. PROMOTIONS 2–5 → **1** (MOVE). Below range. Reason: the >=8-clean-months bar.
    Two more hits are parked at n=4 (ONDO, GMT) and qualify around December if
    their runs hold. The bar is not lowered to hit the number.

**MOVE promoted — first promotion from the temporal-leg population.** Custody
0xE67A9E94bf (786.6M held): 8 consecutive months on the 9th, Dec 2025–Jul 2026,
mean 9.46M, cv 0.31. August ALSO emitted (3.8M on the 9th + 5.1M on the 10th) but
was hidden from the detector — see defect below — so nine months in practice.
Single-wallet spec (floor, not total), stage STANDARD, forward falsifier armed,
first live window Sep 9 (grace to the 12th). Same shape as ENA: a busy treasury
with large off-schedule moves (73M across Jul 26–27), recorded in the row note.

PARKED (n=4, coincidence not pattern): ONDO 0xEA5785E172 day~18 — notable because
ONDO was the ORIGINAL false-negative example (NO-LOCKED-SUPPLY on 27 Aug); the
rescan's holder read now surfaces its custody. GMT 0x2D8880Bc day~11-12, cv 0.71.
Re-check both when n>=8.

DEFECT LOGGED, NOT FIXED (it did not block or falsify a verdict, but it hid one
month): the SIGNIFICANCE FLOOR in detectCadence is 10% of the single largest daily
outflow. One giant off-schedule move (MOVE's 52.8M on Jul 26) lifts the floor above
the regular emission (5.1M), which then reads as absent. A percentile-based or
median-based floor would be robust to a single outlier — the same MAD lesson as the
tolerance band, one level down. Fix in a non-coverage session.

STRATEGIC FINDING (the real output): the DETECTOR is not the constraint on coverage
any more — 25% on the right population says the method works where it can look.
THE CHAIN IS. Two-thirds of the tokens with active schedules vest off-Ethereum, and
the Part-5 L1 decision (accept + announcement path) is now what bounds the verified
count. Growing past ~10 verified rows means either per-chain readers (rejected on
29 Aug for lack of evidence — that evidence now exists) or the announcement path at
scale. Decide that deliberately next; do not re-run scans expecting a different
answer.

## 2026-09-05 — DECISION: a `sourced` provenance tier (recorded as a decision, not a loosening)

The operator wants 30 tokens in the bot with a week's notice. The project rule is
that ESTIMATED never alerts. Both are right; they are reconciled by a distinction the
system had not needed until now:
  VERIFIED   we independently confirmed the schedule (on-chain cadence, or an
             announcement backtested against the chain)
  SOURCED    a NAMED third party publishes the date, and the message says so
  ESTIMATED  a recurrence guess with no external source — silent, unchanged

The never-alert rule was written against the original bot's "🔴 Close now — the
days before an unlock are where the drift shows": an IMPERATIVE on a GUESS. A
sourced notice is a different object — "DefiLlama's schedule lists a cliff unlock
for X on [date]. Not independently verified." That is a TRUE statement about what a
calendar says. Under FACTS/CALLS it is a fact about the SOURCE, not about the chain,
and it carries no imperative, no severity band, no directional claim.

Sourced rows: push at STANDARD (T-7/T-3/T-0) with the source named in every message
and a visibly different header (📅 UNLOCK LISTED vs 🔓 UNLOCK). They carry their own
falsifier — the source itself: a weekly recheck refreshes, revises, or demotes; a
source not re-read in 21 days is STALE and stops pushing (a source you have not
re-read in three weeks is a memory, not a source). Boot refuses a sourced row
without source + sourceFetchedAt, exactly as it refuses a verified row without a
forward falsifier.

Index provenance for this session: DefiLlama's __NEXT_DATA__, captured via the
browser pane because the sandbox gets HTTP 403. fetch-unlock-index.js is the
repeatable path and fails LOUD (exit 2, nothing written) rather than emit an empty
index that would demote every sourced row at once.

THE APPROVAL FILE (UNLOCK-CANDIDATES-FOR-APPROVAL.md) DID NOT REACH THIS SESSION —
same transfer gap as the briefs. The 30 were RECONSTRUCTED from the same DefiLlama
index by the brief's own tiering: the 14 `ethereum:` entries with active batch
schedules (FORT HFT ORDER CARV CYBER YB FXN H L3 REZ MAV ACX CFG ZETA), the 6 named
unconfirmed (ASTER FF LISTA STO SOLV RE — all present with coingecko: IDs, which
confirms the approval list came from this index), and 10 own-chain by salience
(ZORA KAITO TIA SUI SEI APT ZK W WAL XPL). The list is in data/unlock-index.json and
is open to veto; any removal is one demotion through the sanctioned path.

PRE-REGISTERED VOLUME: 30 sourced rows × STANDARD (3 pushes per batch event) × ~1
batch event per token per month ≈ 90/month ≈ 3/day at peak. If unlock facts exceed
5/day SUSTAINED, the fix is same-day dedup or a pressure floor on sourced rows —
never a cap. Same-day events are merged at ingest (HFT lists three within one day).

## 2026-09-05 — TIER-1 PRE-REGISTRATION (onboarding brief Part 4, written before the run)

Population: the 17 Ethereum-primary sourced rows — the 14 `ethereum:` index entries
(FORT HFT ORDER CARV CYBER YB FXN H L3 REZ MAV ACX CFG ZETA) plus FF, STO, RE, which
Part 8 resolved to Ethereum-primary. Every one has an ACTIVE batch schedule per the
index, so the temporal leg is satisfied by construction. The queue excuse is gone.

BINDING:
 - LOCKED SUPPLY found on >=70% (they are mid-schedule; locked supply should exist).
 - CADENCE found on >=25% of Tier-1 tokens WITH locked supply.
   **Under 10% indicts the METHOD, not the queue.**
 - PROMOTIONS to VERIFIED: 2–4 (the >=8-clean-months bar still applies; several of
   these launched in 2025 and may have fewer than 8 windows — that is a bar
   limitation to be recorded, not a method failure).
 - HFT is a known prior: D-custody, no cadence on 27 Aug. It stays in the denominator.

## 2026-09-05 — ONBOARDING SESSION RESULT: 30 sourced rows live; Tier-1 line FIRED (0/14)

DELIVERED (brief Parts 1, 8, 3, 2, 6, 7):
 - fetch-unlock-index.js — repeatable, fails LOUD (exit 2, nothing written) on 403 /
   missing embed / implausible data. Sandbox gets 403; index captured via browser
   pane and written to data/unlock-index.json (30 protocols, 220 batch events).
 - Six chains resolved (data/chain-resolution.json, CoinGecko /coins/{id}): FF, STO,
   RE are Ethereum-primary (join Tier 1); ASTER, LISTA are BSC; SOLV is BSC-primary
   with a BRIDGED Ethereum address that must never be read as locked supply.
 - STAGES: FULL [14,7,3,0,-3] · STANDARD [7,3,0] · LOGGED []. Fixture asserts every
   non-LOGGED stage contains T-7.
 - SOURCED tier: sourceRow() whitelist constructor; boot gate refuses without
   source + sourceFetchedAt, refuses events[] on a sourced row, refuses FULL, refuses
   a missing chain. promote-unlock.js provenance=sourced reads the index file (fetch
   time comes from the file, never typed), merges same-day events, resolves chain.
   ALL 30 INGESTED. Coverage: 53 tracked · 6 verified · 30 sourced · 16 estimated.
 - Source recheck: sourceRecheckDecision() pure — NO-LOOK / DEMOTE / REFRESH / REVISE,
   fixtured for all four. pollSourceRecheck() weekly, writes an OVERLAY
   (data/source-recheck.json) — unlocks.json keeps its single human writer.
   Stale at 21 days ⇒ silent; fixtured at the 20/22-day boundary. Heartbeat coverage
   line carries sourced, STALE and retracted counts.
 - Message: 📅 UNLOCK LISTED · SYM — cliff in 7 days (date) / "fact · per DefiLlama's
   schedule — NOT independently verified" / source figure / chain / "Source last
   confirmed N days ago · goes silent if not re-confirmed within 21 days" / explorer
   link. Prose lint passes. Sourced rows never look backward.
 Fixture 45: 32 checks. Suite green.

TIER 1 (Part 4) — pre-registered: locked >=70% · cadence >=25% of locked · <10%
indicts the METHOD · promotions 2–4.
  ACTUAL: locked 17/17 (100%) · **cadence 0/14 (0%) — THE LINE FIRED** · promotions 0.
  The single detector hit (STO, day 3, 6 months, cv 0.09) was StakeStoneLayerZero-
  Adapter — a BRIDGE ADAPTER. Bridge flow read as custody emission: the INJ
  bridged-escrow class producing a WRONG verdict, therefore a blocker, therefore
  fixed (BRIDGE_RX widened to adapter$/connector/layerzeroadapter; STO re-discovers
  with the adapter as skip-bridge). ZETA's 10% holder ZetaConnectorEth is the same
  class. Instrument check on REZ and L3 at full depth: still IRREGULAR/INSUFFICIENT.
  The reads are real.

  RESULTS TABLE (token · locked · cadence · promoted):
   FORT A-READABLE(continuous) · — · no   CYBER A-READABLE · — · no
   HFT D · IRREGULAR · no                 ORDER D · IRREGULAR · no
   CARV D · INSUFFICIENT · no             YB D · IRREGULAR · no
   FXN D · IRREGULAR · no                 H C · INSUFFICIENT · no
   L3 D · INSUFFICIENT · no               REZ D · IRREGULAR · no
   MAV D · INSUFFICIENT · no              ACX D · IRREGULAR · no
   CFG D · INSUFFICIENT · no              ZETA D(connector) · IRREGULAR · no
   FF B-STREAM · — · no                   STO D · bridge artifact · no
   RE D · INSUFFICIENT · no

THE MECHANISM FINDING — sharper than the temporal leg: DefiLlama lists REZ at
83.3M every month, L3 at 45.4M, ZETA at 44.3M, ACX at 3.1M — clean monthly cliffs
that EXIST. Their custody wallets show no batch cadence. Because for most 2024–25
launches insider/investor vesting is enforced by VESTING CONTRACTS where each
beneficiary CLAIMS individually and irregularly — the schedule is real, the
distribution is not a custody batch. The triple's leg (c) "batch-distributing" is
the true discriminator and it is RARER than mid-schedule: EIGEN, ENA, MOVE are
treasuries that push batches; most projects let claimants pull.

CONSEQUENCE: the cadence method's addressable set is custody-batch distributors, a
minority even among tokens with active schedules. That is exactly why the SOURCED
tier is the right instrument and not a compromise — for the majority whose schedule
is contract-claimable, the named calendar IS the best available claim, labelled as
such, and the chain cannot improve on it without per-contract claim tracking (a
per-chain-reader-class build, rejected for this session and probably next).

TIER 2 (Part 5) — DEFERRED, DELIBERATELY: 0 of 10 own-chain tokens attempted this
session. Reason: all ten already push at T-7/T-3/T-0 as SOURCED, which delivers the
operator's ask; an announcement-path promotion needs a project-published DAY plus a
reviewBy switch and cannot be backtested on-chain from here, so its marginal value
over sourced is the provenance label, not the notice. Worth ten minutes each in a
quiet session; not worth rushing at the end of this one.

LOGGED, NOT FIXED: contract 0xA9D1e08C77 appears as a "custom, unverified" holder
across L3, ZETA and CHZ — a shared custodian/exchange contract; candidate for the
EXCHANGE skip class once identified. The A-READABLE finding recurs (FORT, CYBER):
continuous release, no dated event — sourced rows are the right tier for them too.

PRE-REGISTERED VOLUME (~3/day at peak) — compare against actuals after 7 days
(2026-09-12). First sourced pushes: check the log for "UNLOCK LISTED".

## 2026-09-05 (v0.29.0 live) — first sourced pushes, and two operational facts

Restart at v0.29.0: within the first poll the sourced tier pushed FORT (today), FORT
(T-7) and HFT (T-3). 53 tracked · 6 verified · 30 sourced. Working as built.

1. PRESSURE FLOOR, applied by hand for the one obvious case: FORT's index events are
   WEEKLY 50,000-token farming cliffs (0.005% of max supply each). At STANDARD that is
   three pushes a week for a ~$700 drip — noise. Re-ingested at stage LOGGED
   (tracked, never pushed). The general rule the brief anticipated — a pressure floor
   on sourced rows, never a cap — is now a concrete need, not a hypothetical: derive
   it from the index's own figures (tranche ÷ max supply) with a floor recorded per
   row, in a non-coverage session. Until then: volume watch against the
   pre-registered ~3/day, compare on 2026-09-12.

2. THE RECHECK CANNOT FETCH FROM THE DESKTOP EITHER. The first weekly recheck ran at
   boot and got HTTP 403 from defillama.com — the same Cloudflare block as the
   sandbox. It did exactly what it should (nothing changed, operator line logged),
   but the consequence is hard: **with no working fetch, every sourced row goes STALE
   on 2026-09-26 and the tier goes silent** — honestly, by design, and visibly in the
   heartbeat. Before then the index must be refreshed by the browser-pane capture
   (the path used today) or a fetch that passes Cloudflare. This is the sourced
   tier's real dependency and it is not yet automated. Flagged as the next blocker.

Labelling quirk, logged: an event ~9h ahead reads "today" (Math.round on days). Fine.

## 2026-09-05 — REFRAME after Tier-1's 0/14: two verification routes, one per mechanism

**Solana/per-chain reader recommendation WITHDRAWN** (reviewer, agreed). It was made
when the constraint looked like chain reachability. Tier 1 says the constraint is
DISTRIBUTION MECHANISM: insider vesting on 2024–25 launches is contract-claimable,
each beneficiary pulls individually, no treasury batch. A per-chain reader looks for
batch cadence; if batches are rare on EVM they are rare everywhere. The evidence for
the reader evaporated in the run that was meant to justify it.

**Contract-claimable vesting IS verifiable — by a different method.** REZ, L3, ZETA
list clean monthly cliffs. If the cliffs are contract-enforced, the CONTRACT is the
verification source, not custody outflows. So the method now has two routes:
  CUSTODY-BATCH        → cadence detection on custody wallets (EIGEN, ENA, MOVE)
  CONTRACT-CLAIMABLE   → cliff-schedule read + claimable-balance backtest
                         (most 2024–25 launches; the fourteen Tier-1 rows)
Tier 1's zero is a ROUTING signal, not a ceiling. The sourced tier is the PRIMARY
instrument while route two is built — not a permanent default; its exit path is
contract reads, not cadence.

DESIGN NOTE for the contract-cliff reader (next build, one session):
 - Target the C-bucket proxies discovery already surfaced (L3 0x8E02d37b6C
   ERC1967Proxy 9.24%; REZ 0x9706128269 TransparentUpgradeableProxy 4.83%), not the
   SafeProxies — the vesting contract holds the unvested balance.
 - Custom vesting contracts have no standard selector, so the BACKTEST should not
   depend on ABI: claims CLUSTER in the days after a cliff. Point detect-cadence at
   the vesting CONTRACT's outflows with a wider post-cliff window (claims spread over
   ~3–5 days), and require the cluster to replay on past cliff dates from the index.
   That reuses the existing detector with a different address and window, and it
   verifies the SCHEDULE (the cliff date) even though no single batch exists.
 - Where an ABI is readable (OZ-style getters, or a verified custom contract), read
   the schedule directly and treat the claims cluster as the backtest.
 - Promotion provenance: 'contract-cliff' — the first rows that could honestly carry
   enforcement:'contract'. Forward falsifier: the next cliff's claims cluster (same
   windowObserved discipline), plus the source recheck as a second leg.

PRESSURE FLOOR — now concrete, to encode: a sourced event goes LOGGED by default when
tranche ÷ maxSupply is below a floor DERIVED from the index's own distribution (not
a guessed constant — same rule as tolerance bands), or when its category is
farming-only. FORT (0.005%/week, farming) is the type specimen. Encode in a
non-coverage session with the derivation recorded per row.

THE 403 IS IP-CLASS: realistic browser headers do not pass (sandbox now times out
entirely; desktop gets a clean Cloudflare 403). Bridge until fixed: browser-pane
__NEXT_DATA__ capture → data/unlock-index.json, before 2026-09-26 or the sourced
tier goes stale and silent (visibly). Reviewer has offered the first refresh.
Sustainable fix candidates: a residential-IP fetch from the operator's browser
profile, or a scheduled browser-pane refresh; the heartbeat's stale count is the
alarm either way.

## 2026-09-05 — ROUTE 2 PRE-REGISTRATION (contract-cliff via post-cliff claim clustering)

Population: the 14 Tier-1 tokens with no custody cadence. From the discovery report,
BEFORE any network call: contracts in bucket C holding >=2% and NOT bridge/shared:
  ORDER  ERC1967Proxy 13.9% + LockedTokenVault 13.2%   past cliffs 8
  L3     ERC1967Proxy 9.2%                             past cliffs 4
  REZ    TransparentUpgradeableProxy 4.8%              past cliffs 4
  ACX    unverified 7.9%                                past cliffs 4
  RE     TokenLockupPlans_Bound (Hedgey) 34.0%          past cliffs 3
  YB / FXN have real VestingEscrow contracts but ZERO past cliffs in the index —
  untestable by backtest this session. HFT's only C is 0xA9D1e08C, a contract shared
  with L3 and CHZ — suspected exchange custody, excluded. CARV, H, MAV: no C >=2%.
  ZETA, STO: bridges. CFG: 0 past cliffs.

BINDING (reviewer's priors in brackets, mine from the report):
 - contract identified with >=2% AND >=3 past cliffs: 5–6 of 14  [8–11]
 - clustering on >=2/3 of past cliffs among identified: >=50%     [>=50%]
   under 25% ⇒ window or baseline is wrong, not the hypothesis
 - promotions with enforcement:'contract': 2–4                    [4–7]
 - EIGEN degenerate check: the tool with a 1-day window on EIGEN's custody wallet
   must reproduce the cadence result (cluster on every month-end).
PARAMETERS ARE DERIVED, NOT ASSERTED: window ∈ {3,5,7}d, ratio ∈ {2,3,5}, chosen by
what separates cliff dates from non-cliff dates across the identified contracts;
basis recorded on the spec and pinned by fixture.

## 2026-09-05 — ROUTE 2 RESULT vs PRE-REGISTRATION (v0.30.0)

MEASURED (binding lines in brackets):
 - identified (>=2%, >=3 past cliffs, not bridge/shared): 5 of 14  [mine 5–6; reviewer 8–11]
   ORDER (2 contracts), L3, REZ, ACX, RE.
 - clustering on >=2/3 of past cliffs among identified: 1/5 = 20%  [>=50%; <25% ⇒ window/baseline wrong]
   ORDER LockedTokenVault 6/8 at w5/r3; grid 7/8 6/8 5/8 7/8 6/8 5/8 6/8 5/8 4/8
   (never below half, >=2/3 at 5 of 9 parameterisations). ORDER ERC1967Proxy 1/8.
   L3 1/4 (max 2/4 anywhere in the grid; 2,367 recipients claim DAILY — no cliff
   signal exists to find). REZ 0/4 at every setting, but off-index clusters Apr 30
   (14x, 23 recipients), May 5/10/25 — the CONTRACT clusters, the INDEX dates are
   wrong. RE 0/3: the Hedgey vault holds 340.4M RE and has never emitted RE (shared
   vault, token-filtered). ACX: the contract never emits.
 - promotions enforcement:'contract': 1 (ORDER)                     [2–4; 4–7]
 - EIGEN degenerate check: 1-day window, 10/10 month-ends at 24–29x, 3 off-index
   clusters = the known ad-hoc moves. PASSED.

THE <25% LINE FIRED. Pre-registered reading: "window or baseline is wrong". The
parameter sweep was run to honour that reading and REFUTES it: no setting in
w{3,5,7} x r{2,3,5} rescues L3 or REZ, and ORDER passes under most. So the refined
hypothesis, stated AFTER the data and marked as such: post-cliff clustering replays
only where claims are CLIFF-GATED (a beneficiary can claim nothing until the date).
Continuous-vesting contracts with a claim() that is always callable (L3) produce a
daily smear with no cliff signal — they are verifiable by ABI read or not at all.
The detector's second output is real: it AUDITS the index (REZ's listed dates do not
match where the claims are). Neither of these was predicted; both are logged as
findings, not results.

ENFORCEMENT:'contract' IS NOW EARNED, NOT DECLARED: forwardFalsifierProblems refuses
the bare label (fixture 46 flips the v0.28 fixture that accepted it). ORDER carries
contract, clusterSpec {w5 r3 recips5 baseline 19,488/day, n8 hits6, basis}, 8 past
cliffDates with verdicts, 3 future with cluster:null, upgradeable:false. Stage
LOGGED by pressure (0.05%/tranche, farming) — verified, tracked, silent; the row
exists to prove the tier, not to alert.

FORWARD FALSIFIER: pollCliffWatch — after each future cliff + windowDays, token-
filtered contract outflows with recipients (resumable cache); CONFIRM/DEMOTE on
PRESENCE (ratio >= minRatio AND recipients >= minRecipients), never on amount-in-band;
uncovered fetch -> no verdict, retried; DEMOTE is an overlay + operator DM. Heartbeat:
"ORDER cliff 0/0 confirmed · next 2026-09-19". Index says 2026-09-19 is the next
cliff; the vault emits weekly, so the 20th–24th window will show a cluster whether
or not the index date is exact — a CONFIRM there is weaker evidence than it looks,
and the off-index count is the honest companion figure. Logged, not fixed.

PRESSURE FLOOR (Part 6) ENCODED: SOURCED_PRESSURE_FLOOR = 0.061% of maxSupply per
tranche, the 25th percentile of 180 sourced events across 30 rows (p10 0.005 · p50
0.539 · p75 1.511), recorded static with basis; fixture re-derives from the live
file and fails if the index is refreshed without re-recording. Rule: row median
below floor OR every tranche farming/staking-only -> LOGGED. Applied at ingest
(default stage) and at runtime (overlay — the file keeps one writer). Silenced now:
FORT (by hand already), TIA (staking-only), FXN (farming-only), ASTER 0.028%, CFG
0.059% (borderline by 0.002 — the rule is the rule; recorded). EIGEN/ENA/MOVE-scale
tranches sit 10–40x above the floor.

SOLANA READER WITHDRAWN (reviewer, 2026-09-05): mid-schedule non-EVM tokens are not
reachable at $0 without a per-chain reader, and per-chain readers are out of scope.
TWO ROUTES stand: custody-batch -> cadence (EIGEN, ENA, MOVE and the four before);
contract-claimable -> cliff-cluster (ORDER; next candidates need >=3 past cliffs and
cliff-gated claims). SOURCED IS PRIMARY until route 2 covers more than one row.

INDEX REFRESH DEPENDENCY (Part 7): data/unlock-index.json fetched 2026-09-05T08:27;
every sourced row goes STALE and silent on 2026-09-26 without a browser-pane
recapture (403 is IP-class). Refresh procedure: capture __NEXT_DATA__ -> run
fetch-unlock-index.js trim -> re-run derivePressureFloor and re-record the static
if it moved -> re-ingest changed rows via promote-unlock.js. REZ's dates should be
re-checked against the off-index clusters at that refresh.

RESULTS AGAINST PRIORS, PLAINLY: identified matched my range, not the reviewer's;
clustering failed the shared line; promotions below both ranges. The method works
on one contract class and fails on another — a smaller claim than the brief made.

## 2026-09-05 — REVIEW OF ROUTE 2: MECHANISM, NOT FAILURE (v0.30.1)

Reviewer's reading, adopted: the 20% is a THIRD MECHANISM. Route 1 finds custody
batches; Route 2 finds cliff-gated claims; L3 is neither — a continuous-claim
contract where tokens accrue and beneficiaries pull at will. THERE IS NO UNLOCK
EVENT. The index's "cliff" for L3 is DefiLlama discretising a stream, and until now
the sourced row was pushing a date that corresponds to nothing on chain. The finding
reached the row.

MECHANISM FIELD on sourced rows: pending | continuous-claim | index-contradicted |
cliff-gated | custody-batch. Stamped ONLY through promote-unlock.js from the
cliff-cluster report (mechanismEvidence: each label has a rule that can refuse), with
a basis sentence built from the numbers. Unverifiable-by-mechanism rows MUST be
LOGGED — the constructor and the boot gate both refuse otherwise.
 - L3 → continuous-claim: 2,367 claimants pull on 100% of covered days (activeDayFrac
   now recorded by the detector); best replay 0.50 of 4 at 9 parameterisations.
 - REZ → index-contradicted: 0/4 on-index at every parameterisation; the contract
   clustered 4x off-index (Apr 30 13.97x/23r, May 5, May 10, May 25). DIRECT CHECK,
   as asked: the off-index clusters are NOT a periodic set of real dates — they are
   one May burst (initial plan funding, by shape) then a trickle. So there are no
   observed dates to correct the row TO; the row demotes to LOGGED with the
   contradiction recorded. If a later refresh moves REZ's dates, the sourced
   recheck path will show it as a REVISE and the mechanism stamp should be re-run.
Not stamped: RE (never emits — silence proves nothing; rule refuses), ACX (same).

ORDER'S CAVEAT IN THE ROW, NOT THE NOTES: falsifier strength is now DERIVED —
chanceRate = clusters(on+off) x windowDays / spanDays; WEAK at >= 0.5. ORDER: 13
clusters in 113 days, w5 → 0.58; its 6/8 = 0.75 replay is barely above chance. The
claimCoverage line, the coverage line ("[1 weak falsifier]") and the heartbeat all
say both: verified, weak falsifier. My first threshold (offIndex >= n) was wrong by
one and wrong in kind; replaced before it shipped.

CORRECTION to the previous entry: ORDER's next index cliff is 2026-09-07, not 09-19
(the row's cliffDates are authoritative; I read the wrong line).

RE-PROMOTION DROPPED sourceHistory once (promoteRow only carried it when the OLD row
was sourced). Fixed: a re-promotion keeps it; fixture 48 pins it; ORDER restored
from the pre-run copy and re-promoted.

REVISED PICTURE, RECORDED PLAINLY: of 14 Tier-1 tokens both routes together verified
ONE. Custody-batch is rare, cliff-gated is rare, the rest is continuous-claim or
index-mismatched. For most mid-schedule tokens SOURCED IS NOT A BRIDGE — IT IS THE
HONEST CEILING, and "don't let it become the default" carries that qualification.
The coverage line now splits sourced into "pending verification" (a route could
still reach it) and "unverifiable by mechanism" (no discrete event exists), so the
difference is visible rather than inferred: 29 sourced = 27 pending · 2 unverifiable.
Next candidates for mechanism stamps need a cluster run first — the label is
never applied from an impression.

## 2026-09-05 — FALSIFIER STRENGTH ON EVERY VERIFIED ROW (v0.30.2)

Reviewer: every falsifier has a chance rate; only ORDER's was on record, so the
others were IMPLICITLY strong because nobody computed the number. Same move as
tolerance bands — a derived field on the row.

derive-falsifier-strength.js (report) → promote-unlock.js SYM strength=auto (stamp).
  chanceRate = qualifying days x windowDays / spanDays, where a qualifying day is one
  on which the watch's OWN confirm bar would have been met regardless of date
  (cadence: outflow >= 50% of the wallet's mean; family: any wallet clears its bar;
  contract: a cluster). windowDays is the width the watch actually accepts (grace+2).
  replayRate = the falsifier's own record. margin = replay - chance.
  Boot now REFUSES a verified row without derived strength (a weak falsifier nobody
  flagged is worse than ORDER's, because ORDER's says so).

MEASURED — and the "implicitly strong" rows are not negligible:
  EIGEN  24% → 100%  (17 qualifying days in 354: 11 month-ends + ~6 ad-hoc treasury
                      moves that clear the 50% bar; margin 0.76)
  ENA    33% → 100%  (30 in 449; the ops wallet is busier; margin 0.67)
  MOVE   36% → 100%  (20 in 275; the 52.8M off-schedule class counts against it;
                      margin 0.64)
  ORDER  58% →  75%  WEAK (margin 0.17)
  ARB / STRK / ZRO   none — a dead-man switch tests freshness, not the claim.
The coverage line shows all seven as chance→replay; every claimCoverage line ends
with its strength clause, or the word UNDERIVED.

UNDISCHARGED CONSTANT, DECLARED: WEAK_CHANCE = 0.5 is a chosen cut, not derived.
The numbers on the row are the fact; the label is a summary. A better statistic is
the margin (replay - chance) against what a random date would score; not built —
three of four rows sit at 100% replay so the margin ranks them the same way.

FUNDING vs CLAIM (REZ, for the mechanism notes): the off-index clusters the detector
found on REZ's vesting contract were the plans being FUNDED (one May burst: Apr 30
14x/23 recipients, then May 5/10/25), not beneficiaries claiming. Funding events and
claim events are different shapes on the same contract — many recipients receiving
plan balances at once vs many beneficiaries pulling after a date — and the detector
saw one while looking for the other. Its cluster test is shape-agnostic by design;
the mechanism stamp (index-contradicted) is still right, because the index dates
matched neither shape. A future refinement, if a second case appears: split
clusters by whether recipients are NEW to the contract (funding) or returning
(claims). Logged, not built.

Week ahead: ENA window opens Monday 09-07 (evaluated ~11th); ORDER's first live
cluster check, 09-07 cliff, closes 09-12 — with a 58% chance rate a CONFIRM there is
weak evidence and is labelled so; MOVE 09-09..12.

## 2026-09-05 — COMPOUND: THE SERIES IS THE WEIGHT (v0.30.3)

Reviewer: a 24% per-window chance makes any single EIGEN stamp modest evidence,
but eleven consecutive at 24% is ~1.5e-7 by chance. The field as displayed invited
reading the weaker number. Reading rule, now on the row: CHANCE RATE = how much each
new stamp adds; REPLAY SERIES = how much the row has earned. compound = binomial
tail P(>= hits of n by chance alone) — covers misses, so ORDER's 6/8 at 58% reads
p≈0.28: weak on both. EIGEN 11/11 at 24%: 1.5e-7. ENA 13/13 at 33%: 5.5e-7. MOVE
8/8 at 36%: 2.8e-4. Line format: `EIGEN 24%/window · 11/11 consecutive · p≈1.5e-7`.
WEAK cut stays declared at 0.5 — deriving a threshold from seven points would be a
constant wearing a derivation's clothes.

## 2026-09-06 — CHANNEL SPLIT: public facts only, telemetry to operator DM (v0.31.0)

WHAT MOVED (confirmed in code, not assumed):
 - Heartbeat was ALREADY DM-only (toChannel:false since its introduction). Unchanged.
 - Digest went to the CHANNEL — now DM via sendTelemetry; its sent-marker checks DM
   recipients (hasRecipients(false)), so a channel-only config no longer marks a
   digest "sent" that nobody received.
 - DEMOTE / PARTIAL / review-expired / source-retracted were already DM.
 - CONFIRM verdicts (cadence window, cliff cluster) were never SENT anywhere — only
   summarised in the heartbeat. Now DM'd as LOW SYS with the ratio and the row's
   chance rate ("this window passes by chance 24% of the time"); a cliff CONFIRM
   on a WEAK row says so in the message.
 - Stale-source and review-date escalations ride the heartbeat's cadence line, which
   is DM — satisfied without new message types.
 - "public pushes 24h: N" added to the DM heartbeat from a persisted channel-delivery
   ledger (telegram.js notePublicPush/publicPushes24h, pruned to 24h) — the only place
   the public channel's health is readable now that its silence is unwatched.
 - Tier-route boot assertion: DIGEST tier still has a reader (rerouted, not removed);
   passes without config edits. messageCounts() unaffected (telemetry was never a
   fact or a call) — checked, fixture 50.
 - Fixtures 3/4 were pure (no delivery asserted); untouched. Section 50 asserts the
   destination invariant from source, same instrument as the prose lint: every
   broadcast() in telemetry.js and cadence-watch.js is DM-only.
ACCEPTANCE pending observation: next 18:00Z heartbeat + digest in DM, nothing in
public; a full day of facts-only on @radaralert22.

## BUG CLASS — "the branch that agrees with the prior generates no friction" (2026-09-06)

General form of a family found four times now, always by asking, never by breaking:
 - exclusion log dark, rejection log lit (v0.2x)
 - write-only accumulators: recorded, never read (v0.21.5)
 - cadence/cliff CONFIRM stamped and summarised, never SENT — every negative verdict
   had a destination, the positive one had none (v0.31.0)
 - a sent-marker settable with nobody having received the message (v0.19.2, again at
   the digest reroute)
Mechanism: the outcome that matches expectation produces no error, no retry, no
operator line — so it is never looked at, and its absence is indistinguishable from
its presence. Test for it: for every decision with a "bad" branch that reaches a
reader, ask where the "good" branch goes. If the answer is "nowhere, it's fine",
that is the finding. Sits alongside the safeguard ("asserts the environment while
appearing to assert logic") and bypass ("unconditional bypass wearing a
justification") classes; unlike those it hides in code that is CORRECT.

## 2026-09-07 — HARD RESTRICTION: no Telegram access for Claude

Claude must not read, fetch or open any Telegram chat, channel or DM belonging to
this project, by any route (browser pane, computer-use, Bot API, pasted content).
The chat holds confidential material. Written into PART 0 of REMAINING-WORK.md,
which is pasted verbatim at the top of every session — a note only in this file
would be read late or not at all.

SCOPE, stated so a future session does not over- or under-apply it:
 - Restricts CLAUDE, in this and every later session on this machine.
 - Does NOT restrict the bot. It keeps delivering to @radaralert22 and the operator
   DM with its own token; stopping that is a different change and has not been asked
   for. If it ever is, note that the alerts would then have nowhere to go.
 - Claude may still work from code, unlocks.json, data/*.json, bot.log and any
   report the operator shares, provided none of it carries chat content.

CONSEQUENCE for the verification loop: every observational check is now the
operator's. The 18:00Z heartbeat/digest destination check, ENA's window verdict,
ORDER's cliff verdict, every CONFIRM and DEMOTE — Claude cannot confirm any of them
and must not claim to. Where a check needs an eye on Telegram, the honest output is
"operator to confirm", not an inference. bot.log and data/cadence-watch.json remain
readable and are the substitute where they suffice: watch verdicts are stamped in
state before they are sent, so the DECISION is auditable locally even though the
DELIVERY is not.

Set after a session (2026-09-07) in which Claude opened the DM and channel to
complete the channel-split acceptance check. That was permitted at the time; it is
not permitted from now on.

## 2026-09-07 — INDEX REFRESH, PRESSURE-FLOOR CORRECTION, FIRING COUNT, STALENESS LADDER (v0.31.1)

CRYPTORANK QUESTION CLOSED (from the brief, recorded so nobody re-debugs it): the
401 was never a broken key. /v3/currencies/upcoming-token-unlocks, /vesting/events
and /vesting/schedule are Pro tier, $4,750/year; the free Sandbox plan's 33
endpoints contain no unlock data. DO NOT RETRY THE KEY. The public page
cryptorank.io/token-unlock is a separate, keyless route — that is the Part 3 path.

PART 1 — REFRESH DONE, ahead of the Sep 26 cliff.
 - Re-tested the direct fetch from the sandbox first rather than assuming: still
   HTTP 403, 5.7KB Cloudflare page, no __NEXT_DATA__. Browser pane loads it fine.
 - 370 protocols in the page; trimmed to the 53-symbol keep set -> 49 protocols,
   529 batch events, fetchedAt 2026-09-07T15:59.
 - TRANSFER: the pane emits a COMPACT encoding (events as [t,typeCode,n,catIdx,rd]
   with a category dictionary), gzipped and base64'd — 46KB raw -> 8.5KB carried.
   New script import-unlock-index.js expands it back to the exact schema
   fetch-unlock-index.js writes. Two fail-loud properties: gzip's CRC rejects any
   truncated or mistyped slice (nothing is written at all), and the same
   plausibility gate as the direct fetch (>=20 protocols, >=50 events) refuses a
   suspiciously empty import. A first attempt at carrying the blob by hand WAS
   corrupted (self-inflicted truncation) and the CRC caught it — the guard is not
   theoretical.
 - All 29 sourced rows re-ingested through promote-unlock.js. Stale count 0.
 - MECHANISM CARRY: re-ingest now preserves a non-pending mechanism (a stream is a
   fact about the contract, not the snapshot) but prints a LOUD operator line if the
   index dates MOVED under a mechanism-stamped row — 'index-contradicted' in
   particular can be invalidated by a refresh. L3 and REZ: dates unchanged, stamps
   still valid, checked explicitly rather than assumed.

PRESSURE FLOOR WAS DERIVED FROM THE WRONG POPULATION — found by the refresh.
The floor moved 0.061% -> 0.014% on a snapshot whose population had not changed.
Cause: the percentile was taken over every sourced EVENT, so TIA (155 daily
183,562-token drips) contributed 47% of the sample and set the floor for everyone.
The deeper error: pressureStage compares a row's MEDIAN tranche to the floor, so
the floor must be derived from the distribution of ROW MEDIANS — the old version
compared two different quantities. Per-row is stable across both snapshots
(p25 0.2775, p50 0.824, n=29 on each). Now: 15th percentile of per-row medians =
0.0688%. The PERCENTILE (15) is a DECLARED choice, chosen to hold the reviewed
silence set constant across the statistic change — same status as WEAK_CHANCE=0.5,
and labelled as such. Silence set reproduced exactly: FORT, TIA, ASTER, CFG by
size; FXN by category; L3, REZ by mechanism. Fixture pins the INVARIANT, not the
number: adding 200 tiny events to one row must not move the floor.

PART 2 — THE SUSPICION WAS NOT CONFIRMED. Every sourced row has a future event:
29/29 after the refresh AND 29/29 before it, so the Sep 5 snapshot was not hiding
mute rows. Measured, not assumed, and now permanent: heartbeat line
"Sourced firing: N rows · M with a future event · K firing in 7d (…) · J silent by
design · index age Xd". "Firing in 7d" means a push is actually SCHEDULED — some
(event, lead) pair lands inside seven days, using the EFFECTIVE stage. Today: 12 of
29 fire within 7d, 7 silent by design. Fault-mute (events exhausted / stale /
retracted) raises 🚨; silent-by-design does not, so the alarm cannot cry wolf.

PART 5 — LADDER: ⚠️ at 14d, 🚨 at 18d, silent at 21d, with the ACTION in the
sentence ("browser-pane refresh required (see NEXT-SESSION.md)"). The worst row
sets the level, so a partial refresh cannot be masked by a fresh row.
FOUND WHILE PINNING IT: sourceIsStale and the new ladder disagreed at exactly 21
days — two implementations of one rule, the class this project keeps removing. The
cliff now DELEGATES to the ladder; a fixture asserts the old expression is gone.
NEXT-SESSION.md gains the refresh as a standing monthly chore with the exact
commands, including step 7: re-derive and RE-RECORD the floor, because fixture 47
fails until you do — which is the point of it.

STILL OPEN from this brief: Part 3 (CryptoRank as a second index) and Part 4
(sourceAgreement). Neither is deadline-bound now that the refresh is done.

## 2026-09-07 — PUSH-TO-GITHUB.bat REPORTED SUCCESS ON A PUSH THAT NEVER HAPPENED

Found while verifying the v0.31.1 push. A git process crashed on 6 Sep 14:20 and
left `.git/index.lock` behind. Every push after that failed at `git commit` with
"Another git process seems to be running" — but nothing in the script checked an
exit code after `commit` or `push`, so it printed "Pushed as v0.31.1 (tagged)" and
"DONE" regardless. The tag WAS pushed (tagging needs no index), so GitHub showed a
v0.31.1 tag pointing at the v0.31.0 commit, with the actual changes uncommitted.
Only the local files were right, which is why the bot ran the new version fine.

THE SAME CLASS AS THE 2026-09-06 ENTRY, from the other side: there, the branch that
AGREED with the prior had no destination. Here the branch that DISAGREED had none —
the script could only say success. Both are "a decision with one reachable
outcome". Test: for every step that can fail, ask what the script prints when it
does; if the answer is the same thing it prints on success, it is not a check.

FIXED, and deliberately not by checking exit codes: `commit` legitimately returns 1
for "nothing to commit", so exit codes here are ambiguous. The script now ASSERTS
THE OUTCOME — re-fetches after pushing and compares origin/main to local HEAD,
printing "PUSH FAILED: origin/main does not match local HEAD" when they differ.
Same principle as the fixtures: assert the invariant, not the mechanism. Also added
a pre-flight guard that ABORTS LOUD if `.git/index.lock` exists rather than deleting
it — a lock is sometimes real, and a script that silently removes other processes'
locks is a worse failure than a refused push.

Re-pushed clean: 166d067 v0.31.1, tag force-moved to it. Verified from outside the
script (origin/main == HEAD, no .env or data/ in the commit).

## 2026-09-07 — PARTS 3 & 4: CRYPTORANK AS A SECOND INDEX, AND AGREEMENT (v0.31.2)

REACHABILITY, TESTED NOT ASSUMED — and it inverts the expectation. The brief warned
CryptoRank might 403 from the desktop like DefiLlama. It does not: the sandbox
fetches cryptorank.io/token-unlock at 200 with __NEXT_DATA__ intact. So the SECOND
source is the one that can run unattended, and the PRIMARY is the one needing a
browser pane. Recorded as the standing dependency: DefiLlama = manual/monthly,
CryptoRank = automatable.

THE ENDPOINT WAS FOUND BY LOOKING, NOT GUESSING. Four guessed API paths returned
404 (the ABI-archaeology shape). Loading the page in the browser pane and watching
what it requested gave it in one step: api.cryptorank.io/v0/app/consolidated-vesting
— keyless, no account, the public table's own endpoint.

PAGE SIZE IS LOAD-BEARING, not a tuning knob. Same 382 rows either way, but at
limit=100 only 19 carry BOTH symbol and date; at limit=20 it is 81. The server
returns fuller records for smaller pages. The first version of the fetcher used 100
and would have silently indexed a quarter of the calendar — which is precisely the
"silently empty second source is worse than none" failure the brief named. Caught by
cross-checking the row count against what the page itself displays.

WHAT THE FREE SURFACE ACTUALLY GIVES (382 rows): 81 identified + dated; 78 with a
schedule but identity WITHHELD (isHidden:true — CryptoRank's Pro boundary; the
schedule is shown, the coin is not); 223 identified but with no next date. Counts
are written into the index file (withheld, undated) so a shrinking identified set is
visible rather than inferred from a smaller file.

OVERLAP WITH OUR POPULATION IS THIN: 3 of 53 tracked symbols carry a dated next
unlock — APT, MANTA (not sourced), FF. That is the honest measure of how much
redundancy this buys today: it does NOT cover the 29 sourced rows if DefiLlama
disappears. It is a cross-check, not a failover. Recorded plainly because the brief
asked for redundancy and this does not deliver it.

PART 4 — AGREEMENT, and it earned itself immediately:
  APT  DefiLlama 2026-09-11 · CryptoRank 2026-09-12 -> both-agree (1 day, tolerance)
  FF   DefiLlama 2026-09-29 · CryptoRank 2026-10-01 -> BOTH-DIFFER, 2 days apart
  27 others -> single-source
A real disagreement on the first run, on a row that is currently STANDARD and will
push. The message shows both dates and picks no winner; a fixture asserts it names
neither as correct.
DELIBERATE DEVIATION FROM THE BRIEF: sourceAgreement is derived at RUNTIME, not
stamped on the row. The value is a function of two index files that refresh
independently, so a stored copy is stale the moment either moves, and unlocks.json
would gain a second writer. Overlay, like effectiveSourced. The intent — every
sourced row carries a state, visible in its message and in coverage — is met.
AGREEMENT NEVER PROMOTES: fixtures assert an agreeing row is still provenance
'sourced', that the path writes nothing to the row, and that the message still says
NOT independently verified. Comparison is on DATES only — CryptoRank states amounts
as % of CIRCULATING supply, DefiLlama as tokens against maxSupply, and reconciling
them would invent precision neither source gives.
Coverage line: "2nd source: 1 agree · 1 DISAGREE · 27 single-source".

CRYPTORANK PAID API — CLOSED, DO NOT REOPEN. /v3 unlock endpoints
(currencies/upcoming-token-unlocks, vesting/events, vesting/schedule) are Pro tier,
$4,750/year; the free Sandbox key's 33 endpoints carry no unlock data. August's 401s
were plan-gating, not a broken key.

## 2026-09-07 (later) — TAGS VERIFIED, PAGINATION SWEPT, REDUNDANCY STILL UNRESOLVED

1. TAGS — all 26 verify. v0.31.1 was repaired as a side effect of the corrected
re-push (the script does `git tag -f` + `git push -f`, so the second run moved it to
7ce11b4, whose config.js says 0.31.1). No EARLIER tag was wrong: the lock was left at
6 Sep 14:20 but the v0.31.0 push at 18:29 still committed, so only v0.31.1 was ever
mis-pointed. Checked rather than assumed — each tag's own tree compared against its
src/config.js VERSION. Kept as `verify-tags.js`, and wired into PUSH-TO-GITHUB.bat so
EVERY push re-checks EVERY tag: the push script can only see the tag it just made,
which is exactly why this went unnoticed.

2. PAGINATION CLASS — swept, one latent dependency found, no live defect.
`probe-pagination.js` runs the reviewer's test (same query, two page sizes, diff the
DERIVED result rather than the row count) against both verdict-bearing readers.
 - Blockscout (cadence AND cliff): there is NO page-size knob to get wrong —
   items_count accepts only its default 50 and returns HTTP 422 for 100 or 200.
   Refused, not silently degraded. That is the opposite of CryptoRank's behaviour and
   is now pinned so nobody "optimises" it later.
 - Etherscan v2 tokentx (whale facts): offset=100 vs offset=1000 give one identical
   field set and identical shared rows. No degradation.
 - WHAT DEPTH DOES CHANGE: a truncated fetch holds a PARTIAL sum for its OLDEST day
   (3 pages of the EIGEN wallet = 150 transfers, 8 pages = 400; 2026-06-30 differed).
   Correct behaviour — the fetch stopped mid-day — and safe ONLY because every reader
   pages until its oldest day is STRICTLY older than the window it evaluates
   (`oldest < untilDate`, and the cliff reader adds a 2-day margin). Nothing asserted
   that. Flipping one `<` to `<=` would put a half-counted day at the start of a
   cadence window; fixture 54 now pins the guard in all three readers and
   demonstrates the consequence — the same day, half-counted, flips CONFIRM to
   DEMOTE.
 - THE PROBE HAD THE BUG IT WAS HUNTING, twice: the first version printed "PAGE SIZE
   DOES NOT CHANGE THE ANSWER" while one side had returned zero rows and the other
   probe had been skipped for a missing key, and it compared the boundary day where a
   difference is expected. A skipped or empty side is now a FAILURE, not a pass.

3. REDUNDANCY IS **NOT ACHIEVED** — recorded as UNRESOLVED, not addressed.
CryptoRank covers 3 of 53 tracked symbols with a dated unlock (APT, MANTA, FF). So
DEFILLAMA REMAINS A SINGLE POINT OF FAILURE FOR THE OTHER 50: a permanent block
there still silences them at the 21-day cliff, and the second index would not carry
them. What Part 3 delivered is a CROSS-CHECK — which earned itself immediately by
finding FF's 2-day disagreement — not a FAILOVER. A future session must not read
"second source exists" as "there is a fallback".
What would actually resolve it, unexplored: a third aggregator with better coverage
of our population; per-project vesting pages (per-chain work, out of scope); or
accepting that the sourced tier is inherently single-sourced and making the 21-day
silence the honest failure mode it already is. NOT a $0 problem with a known answer.

## 2026-09-07 (later still) — PAGINATION GUARD BY DISCOVERY; THE PROBE CLASS (v0.31.4)

FIXTURE 54 ENUMERATED ITS READERS — the hardcoded-list shape, caught by review one
version after it shipped. It named three; `discover-vesting.js` already existed and
was not in the list. This project has auto-discovered its way out of the same shape
three times (doc premises, prose lint, classifier wiring) and still wrote it a
fourth. The list is not the defect — writing one when discovery is available is.

NOW: `src/core/pagination.js` holds ONE `spanCovered(oldest, target)` — strict, so
reaching the target day is never covering it — and all three date-span readers call
it instead of open-coding `oldest < untilDate`. Readers are DISCOVERED by marker
(`next_page_params`), and `checkPaginationGuards()` requires each to either call the
guard or carry `// PAGINATION-EXEMPT: <why>` in the file. Wired into boot beside the
tier-route and classifier-wiring assertions: a reader added later either uses the
guard or the bot refuses to start. The fixture pins the BEHAVIOUR (a half-counted
day flips CONFIRM to DEMOTE); the boot check pins the COVERAGE.
`discover-vesting.js` is the one exemption and states its reason: holder traversal
is BALANCE-ordered, not date-bounded, so it has no boundary day that any window
scores. An exemption that must be written down is worth far more than silence.

## BUG CLASS — "the test is the thing under test" (2026-09-07)

Next to "a green check that cannot go red is decoration". Three instances now, two
of them this month:
 - probe-pagination.js printed "PAGE SIZE DOES NOT CHANGE THE ANSWER" while one side
   had returned ZERO rows and the other probe had been SKIPPED for a missing key. A
   probe that passes on an empty side is the decoration defect one level up.
 - the same probe then compared the truncation BOUNDARY day, where a difference is
   expected by construction, and reported a defect that was its own.
 - checkPaginationGuards()'s self-test — the check that proves the check can go red —
   went GREEN for the wrong reason: `walk()` measured relative paths against the
   module's ROOT rather than the directory being scanned, so scanning a temp dir
   found nothing, and "nothing found" happened to also be a failure. The self-test
   passed while testing nothing.
THE TEST: every probe needs a case where it MUST fail, run in the same breath as the
case where it must pass. "Skipped" and "empty" are failures, never passes. If a
self-test can only be satisfied one way, it is not a self-test.

SEP 26 MOVED, IT DID NOT CLEAR. The refresh reset the clock: sourceFetchedAt is
2026-09-07T15:59, so the next cliff is 2026-09-28 with ⚠️ on 09-21 and 🚨 on 09-25.
This is a RECURRING deadline, not a resolved one — the 14/18-day ladder exists so it
announces itself instead of being remembered. NEXT-SESSION.md carries the chore.

## 2026-09-08 — EXEMPTIONS NAME THEIR OWN FILE; WATCH WEEK (v0.31.5)

THE EXEMPTION WAS COPY-PASTEABLE. `// PAGINATION-EXEMPT:` is a comment, and a new
reader started from an exempt one would inherit a reason that was never about it —
silently, with the boot line still reading "1 declared exempt". Fixed by binding the
tag to a filename: `// PAGINATION-EXEMPT(discover-vesting.js): <why>`. A copied
comment names the wrong file, the new reader counts as UNGUARDED, and boot refuses.
Fails closed rather than relying on anyone noticing a count tick from 1 to 2.
Belt and braces, per the review: the count is now on the HEARTBEAT too, naming the
exempt files — "Paginated readers: 4 · 3 guarded · 1 exempt (discover-vesting.js)",
with 🚨 UNGUARDED if the check ever fails. Fixture covers the copied-exemption case
explicitly, since that is the accident being defended against.

WATCH WEEK — first time all three routes report on live data in one week, and the
first exercise of the DEMOTE path on anything. State at 2026-09-08 04:33Z:
  MOVE   custody-batch, fresh promotion · expected 09-09, window closes 09-12
         falsifier STRONG 36%/window, 8/8 consecutive · PENDING
         KNOWN SOFT SPOT: the 10%-of-peak significance floor hid August's emission
         after a 52.8M off-schedule move. Logged, not fixed. If MOVE DEMOTEs, check
         that first — it is the likeliest false negative in the set.
  ENA    custody-batch, 13/13 behind it · expected 09-07 (roll rule fired: the 6th
         was a Sunday), window closes 09-10, evaluated ~09-11
         falsifier STRONG 33%/window · PENDING
  ORDER  contract-cliff · cliff 09-07, window closes 09-12
         falsifier WEAK 58%/window, 6/8 replay, p≈0.28 · PENDING
No demotions have ever been recorded (data/cadence-watch.json demotions: {}).
READ AS A SET, not three stamps: three CONFIRMs would be custody-batch,
contract-cliff and a fresh promotion all validated in one week. A DEMOTE would be
the first the system has produced on live data and is the MORE informative outcome —
nothing has exercised that path outside fixtures, so it tests the demotion machinery
(overlay write, operator DM, coverage line, re-promotion supersession) as much as it
tests the row. Neither reading is a market call.
Then 09-21 index ⚠️, 09-22 ZRO decision and FF's T-7 push carrying both source dates,
09-25 index 🚨, 09-28 the cliff.

## 2026-09-08 — MOVE FLOOR REPLAY, RUN BEFORE THE WINDOW CLOSES (v0.31.6)

Run offline as asked, read-only, changing no detector mid-window:
`replay-move-floor.js` (new; writes nothing, touches no live file).

ANSWER TO THE QUESTION ASKED — the artifact is NOT in front of this verdict.
The 10%-of-peak significance floor lives in detect-cadence.js's DISCOVERY path
(line ~70, "significant emission days only: >= 10% of the largest daily outflow").
The WATCH — cadenceDecision — applies NO significance floor at all: it takes the
peak day inside the window and compares it to 50% of the spec mean. Verified on
MOVE's real series, not by reading the code: replaying every closed month through
the live function gives the same verdict with and without the floor applied to its
input, in six of seven months.
The seventh is AUGUST, and it is instructive: raw CONFIRM 0.543 vs with-floor
DEMOTE, because August's 5,138,889 sits just under the floor of 5,277,778 (which the
52.8M off-schedule day set). That disagreement is COUNTERFACTUAL — it shows what
would happen if anyone wired the discovery floor into the watch. It is an argument
for keeping them apart, not a risk to this month's verdict.
DISCOVERY ITSELF IS ALSO UNAFFECTED for MOVE: under a median-based floor
(50% of the median active day = 277,778 instead of 5,277,778) detectCadence returns
an IDENTICAL result — CADENCE day 9, 8 months, mean 9,461,497, cv 0.31, 8 emissions
counted either way. The floor drops 34 small days but none of them are emission days.

THE REPLAY FOUND SOMETHING WORSE THAN THE ARTIFACT — MOVE IS DECLINING, MONOTONICALLY:
  2026-02  6,387,817  0.675      2026-06   9,462,897  1.000
  2026-03  7,878,237  0.833      2026-07   6,436,929  0.680
  2026-04 12,182,342  1.288      2026-08   5,138,889  0.543
  2026-05 10,034,692  1.061      bar (0.5 x mean):  4,730,749
Five consecutive months down from the April peak, and August cleared the bar by
8.6%. A September emission any smaller than August's by more than ~8% DEMOTES MOVE.
PRE-REGISTERED, before the window closes: the peak day in 2026-09-08..09-12 must be
>= 4,730,749 MOVE. If it demotes, that is a TRUE demotion — the schedule really is
shrinking — NOT the floor artifact, and the notes say so in advance rather than
after the overlay is written.
Second-order: the emission day is drifting later inside the grace window (09th, 09th,
09th, 09th, 09th, 11th, 10th). Still inside grace; worth watching.

GAP THE REPLAY EXPOSED — THE DRIFT DETECTOR STARTS BLIND. driftStatus reads the
ratios the WATCH has stamped in data/cadence-watch.json, and MOVE has none (promoted
2026-09-05; the heartbeat says "no window closed yet"). So a row can be promoted on a
history whose ratios decline five months running and the drift detector cannot see
any of it — it only begins accumulating from the first post-promotion window. The
promotion evidence and the drift baseline are two separate memories, and only one of
them is consulted.
NOT FIXED, DELIBERATELY: seeding the drift baseline from the promotion series would
change what a verdict means during an open window, which is exactly what this replay
was run to avoid. Queued as the first thing after 09-12. The candidate fix is to
carry the promotion's per-month ratios onto the row at promote time (they are already
computed by detectCadence) so drift has a baseline from day one.

## 2026-09-13 — ITEM 0: THE SUITE WENT RED WITHOUT A CODE CHANGE (environment-vs-logic, 4th instance)

The correctness queue opens with a suite run on an untouched tree. It was RED — four
failures, no code change since v0.31.6 (commit 3079344, green when pushed on 09-08).

  FAIL  LIVE: no sourced row is mute by fault
  FAIL  LIVE: every sourced row still has a future event
  FAIL  heartbeat carries the weak flag with the chance rate
  FAIL  heartbeat lists ORDER with its next cliff

CAUSE 1 — three rows ran out of runway. SEI's last listed event was 2026-09-13,
APT's 09-11, CARV's 09-10. All now past, so faultMute = [SEI, APT, CARV]. The two
fixtures asserted "all 29 rows can fire", which was true when written on 09-07 and
is falsified by the calendar, not by a defect.
CAUSE 2 — ORDER is demoted (on the void verdict, queue item 5), and cadenceStatus
short-circuits demoted rows to "🚨 demoted", so the two fixtures pinning ORDER's
live heartbeat line cannot match.

THE CLASS, 4th instance: a fixture that asserts the ENVIRONMENT rather than the
LOGIC. Previous three: the mtime fixture, the live-table fixture, the pushed-only
multiplier corpus. A fixture pinning today's data reddens with the calendar, and a
suite that reddens on schedule trains people to ignore red — the inverse of "a green
check that cannot go red is decoration", and just as corrosive.
RULE ADOPTED: `LIVE:` is not a valid fixture prefix. Facts about today belong on the
HEARTBEAT, where drift is supposed to be visible; fixtures assert invariants.

FIXED — the four rewritten as invariants over synthetic rows, fixed `now`, no
Date.now() in any of them, each with a MUTATION check that proves it can go red in
the same run:
  - a row with zero future events is fault-mute and says which fault; a row with one
    is not; giving the exhausted row an event removes it from faultMute
  - withFuture counts exactly the rows with an event after now (2 live -> 2, 2 dead -> 0)
  - a non-demoted WEAK contract row renders its chance rate; a DEMOTED one renders the
    demotion and NOT the chance rate; a strong falsifier renders no WEAK clause
  - a contract row reports its EARLIEST unobserved cliff, never an observed one; with
    every cliff observed it claims no next cliff
Suite: 573 checks, ALL GREEN. Deliberately NOT fixed by refreshing the index — that
would have made them pass today and fail again on whatever date the next row runs
out, masking a fixture-design error with data.

LOGGED, NOT FIXED: 17 other `check('LIVE: ...')` fixtures remain. They pin live rows
(ORDER's promotion, FORT's floor position, the six resolved chains, the 30 sourced
ingests). Each will redden when its row legitimately changes. Converting them is a
larger piece of work than item 0 and is queued rather than done mid-item — but the
rule above means no NEW one may be written.

THE REAL PRODUCT OF ITEM 0 — THE LADDER MEASURES THE WRONG THING.
The staleness ladder answers "how old is the index file": today it reads FRESH,
6 days old, 15 days of slack, no warning at any level. Meanwhile three rows had
ALREADY gone silent because their listed events ran out. The question that actually
mattered was "how much runway does each ROW have", and the ladder was assumed to
cover it because both feel like staleness.
Same shape as the falsifier that watched ONE wallet while the message claimed a
FAMILY: an instrument built to answer one question, trusted for a neighbouring one it
never asked. Queued as item 8 with N pre-registered before it is chosen.

## 2026-09-13 — ITEM 1: ENA's DEMOTION STANDS, AND IT IS NOT A MIGRATION

`node detect-cadence.js ENA` — 4 wallets scanned.
  0x54B8 (watched)  CADENCE FIXED-DAY day~6 x13mo mean 11,972,127 cv 0.28
                    lastSeen 2026-09-07, emission 5,148,798
  0x2146 (alsoObserve, 1,185M bal)   NOTHING in September, nothing since August
  0xdeDc (alsoObserve, 62M bal)      NOTHING in September, nothing since August
  0xA7eE (NOT in alsoObserve, 57M)   2 days of history, INSUFFICIENT, emitted nothing

VERDICT: the wallet emitted ON THE CORRECT DAY (09-07; the 6th was a Sunday, roll rule
fired) and SHORT — 5,148,798 against a 12,069,436 mean, ratio 0.427, bar 0.5. Both
co-emitters silent. The ~6.9M shortfall was not distributed anywhere; it was not
distributed at all. The single-wallet scope caveat resolves cleanly: the verdict could
not distinguish stop from migration, and the co-emitter read settles it. Demotion
stands on evidence rather than on the absence of a check. NOTHING RE-PROMOTED.

FINDING A — THE TWO INSTRUMENTS DISAGREE ON THE SAME DATA, BY DESIGN.
The watch DEMOTED; detect-cadence re-read today still says CADENCE x13mo. Not a
conflict: discovery is LENIENT (finds a pattern despite noise, dominant-class logic
absorbs one low month), the watch is STRICT (falsifies on one miss). They answer
different questions. The hazard is that "detect-cadence still says CADENCE" READS as
re-promotion evidence when it is only the same pre-demotion history re-read leniently.

RULE ADOPTED — RE-PROMOTION AFTER A DEMOTION REQUIRES POST-DEMOTION EVIDENCE.
At least one on-schedule emission AFTER the miss, before the row may be re-promoted.
Re-analysing pre-demotion history is not new evidence however the tool classifies it.
Corollary, and the reason this also closes a slower leak: the spec mean may not be
re-derived from a window containing the emission that caused the demotion. Today's
scan already shows the ratchet — mean has moved 12,069,436 -> 11,972,127, which would
lower the bar to 5,986,063. Each such cycle walks the bar toward whatever the schedule
is drifting to, until a row that has halved is still "verified". Requiring a fresh
window bounds it: the mean can only move through a re-promotion, and a re-promotion
now needs evidence that post-dates the demotion.
QUEUED as item 10 (encode in promoteRow's gate, not as a note).

FINDING B — A FOURTH WALLET, AND IT MAY BE THE ACTUAL STORY.
0xA7eEA194794D1BEe1067C8fA7D8dbC8ca94A907a holds 57M ENA with TWO DAYS of history —
funded at almost exactly the moment the main wallet short-paid by 6.9M. That is the
shape of a distribution being RESTRUCTURED, not one stopping. It emitted nothing, so
it does not change the September verdict, and it is NOT in alsoObserve.
THE TEST IS 2026-10-06. If 0xA7eE emits on the 6th, it is the migration target and the
co-emitter set was incomplete — which would also mean September was the handover month
rather than a shortfall. Read the October window with that wallet included regardless
of whether it has been added to the row by then.

## 2026-09-13 — CORRECTNESS QUEUE ITEMS 2-7 (v0.31.7)

2.  routes.js gate-input. Both loaders distinguished "absent" from "unparseable" only
    for the calendar, and not at all for unlocks.json. A corrupt file made the tier-route
    and classifier-wiring assertions trivially TRUE — nothing left to route or classify —
    so the bot booted with the thing the gate protects entirely absent. Now a present-but-
    unparseable file pushes a problem and refuses boot. CAL_PATH moved from a module-load
    constant to calPath() at point of use: frozen at import it could not be pointed
    anywhere, so the corrupt branch was UNTESTABLE, and an untestable branch is how a gate
    ends up never having been shown to fail. Fixture 56, real temp dirs, both-absent and
    both-valid mutations prove a fresh install still boots.

2b. Fixture 37's status selector was FAIL-OPEN (/Status:\s*DESCRIPTIVE/, case-sensitive).
    STATUS:, status:, "Status : X" all escaped the cite-a-fixture-per-claim rule silently;
    MESSAGE-FIELD-INVENTORY.md slipped through by typo on the day it was written. Replaced
    with a parser: case-insensitive, word-boundary, exactly one of DESCRIPTIVE / ACTIVE
    PLAN / REFUTED / EXECUTED / STRADDLES. Briefs must carry one; docs/briefs/README.md is
    the one principled exception (an index, not a brief). Self-tests show it REJECTING —
    DESCRIPTIVEE refused, two statuses in one line refused — and qualifiers surviving
    ("mostly EXECUTED", "EXECUTED TWICE", "STRADDLES — per-section"). STRADDLES had to be
    in the known set or ALPHA_RADAR_BUILD_SPEC.md would have broken on the first run.

3.  loadWatchState now QUARANTINES. A corrupt file is renamed to
    cadence-watch.corrupt-<ts>.json, [OPERATOR] logged, historyResetAt + historyResetFile
    stamped into the fresh state, and demote DMs suppressed for one cycle. Semantics:
    the first post-reset cycle re-derives everything at once, so those verdicts were
    almost certainly already delivered — they are marked delivered WITHOUT sending (the
    duplicate that actually happened on 09-12), and the heartbeat banner carries the
    disclosure until an operator clears it. No timeout. Fixture 57 drives the real path
    against a temp file: absent -> empty, valid -> untouched, corrupt -> quarantined with
    the original bytes intact.
    SWEEP: taxonomy.js. The empty-set default did not disable the xStock rule, it
    INVERTED it — an uncorroborated trailing-X symbol falls through to UNRECOGNISED,
    which PUSHES. A corrupt ticker file silently converted the EXCLUDE path into the push
    path: the exact mechanism that put TSLAX and CRCLX in the channel, found from the
    other side. Missing/corrupt is now detected and excludes on the convention alone,
    with the reason stating it was uncorroborated so it cannot be mistaken for a match.

4.  Determinism fixture (59). The 09-12 reset accidentally re-derived three verdicts
    exactly; now that property is tested on purpose, per row shape, twice over frozen
    input with fixed now, with the three live values pinned as the regression case and
    five mutations proving each can disagree. Nothing can be safely re-scored if scoring
    can disagree with itself.

5.  Cliff cache staleness — the cause of ORDER's void demotion. rangeCovers(oldest,
    coveredTo, from, to) added beside spanCovered, with coveredTo recorded as FETCH-START.
    THE TRAP, caught in review before it shipped: had coveredTo come from the newest ROW
    found, a genuinely silent vault would read as UNCOVERED and sit PENDING FOREVER —
    making a dead vault indistinguishable from a stale cache, with the case that matters
    never resolving. A stale cache is discarded WHOLESALE, not resumed: resuming pages
    backwards and would never reach the recent end, and re-paging into an existing byDay
    would double-count. pollCliffWatch now states needUpTo = latest due cliff + window.
    Every cache entry on disk predates coveredTo and self-discards; no cache surgery.

6.  annotate-verdict.js — the sanctioned write path. Refuses without a >=20-char reason,
    records the ORIGINAL into data/verdict-annotations.json BEFORE touching state,
    round-trips the JSON before renaming, and RE-READS afterwards to report loudly if the
    poller raced it. Core extracted as pure voidVerdict(); CLI guarded, because importing
    it was executing it — the lesson detect-cadence.js already carried.
    ORDER 2026-09-07 VOIDED through it: stamp cleared, demotion removed, ENA's real
    demotion untouched, original preserved with its reason. The window is re-scorable and
    the next poll fetches it for the first time.

7.  Void exclusion turned out to be the WRONG DESIGN and was not built. The brief said
    "exclude void entries from every consumer" — which means every consumer must learn a
    new state, and the first one that does not is the leak. Instead the correction REMOVES
    the verdict from state and records it in the audit log: state holds live verdicts, the
    log holds corrections, and nothing downstream needs to know corrections exist. The
    derived-not-stored move applied to corrections. Its one cost is invisibility, so
    verdictCorrections() puts the count and the latest entry on the heartbeat, and an
    unreadable log says so rather than reading as zero.

WHAT ITEM 0 PRODUCED THAT WAS WORTH MORE THAN THE FOUR FAILURES: the staleness ladder
measures index AGE, not row RUNWAY. Queued as item 8. And a near-miss worth its own rule:
a scripted replace() with no assertion silently did nothing, leaving suppressNotify
referenced but never declared. node --check PASSED — a syntax check is not an execution.
Both rules now in CLAUDE.md.

STILL OPEN: item 8 (ladder coverage arm), item 9 (index refresh — SEI/APT/CARV have
genuinely exhausted their events), item 10 (re-promotion requires post-demotion evidence).

## 2026-09-15 — ITEM 9: INDEX REFRESH (v0.31.8, data + docs only)

Browser-pane route, as the chore describes. 370 protocols on the page -> 49 kept, 526
events, fetchedAt 2026-09-15T03:49. THE CRC CAUGHT A TRANSCRIPTION SLIP on the first
carry — one of four base64 slices had a run of characters drifted by hand — and wrote
NOTHING. Per-slice SHA-256 localised it to slice 1; re-carried in two verified halves.
The guard is not theoretical: 2 for 2 hand-carries have needed it.
All 29 sourced rows re-ingested through promote-unlock.js. No mechanism-row dates
moved (L3, REZ stamps still valid). Pressure floor re-derived: 0.0688 / n=29,
UNCHANGED — the per-row statistic holding across snapshots is what the 09-07 fix was
for. SEI, APT and CARV fire again.
NEW MUTE: YB. DefiLlama lists exactly one YB event (2026-09-15, today) and nothing
after. Genuinely out of runway per the source, on a 0-day-old index — item 8's case
arriving before item 8 is built. The fault-mute line reports it; the ladder does not.
VERSION: bumped to v0.31.8 for a data-only change, because PUSH-TO-GITHUB.bat re-tags
the CURRENT version on every push and would otherwise have moved v0.31.7 off the
commit it names. That re-tag behaviour is worth revisiting alongside the queued
version-bump item. The parked demoteScope patch — which had been re-labelled
"intended v0.31.8" — collided a SECOND time and is now deliberately unnumbered: a
parked patch must not name its version, because every intervening release falsifies
it.

## 2026-09-15 — ORDER: THE THRESHOLD CHOICE IS THE VERDICT, AND THE NUMBERS DID NOT MAKE IT

Review asked whether r3 was chosen over r2 for a recorded reason — presumably r2's
chance rate being too high to falsify. Computed margin (replay − chance) across the
whole grid ORDER was promoted on (span 113d, n=8):

  w3/r2  0.88 − 0.61 = 0.26   <- best in the grid, and not chosen
  w3/r3  0.75 − 0.56 = 0.19
  w3/r5  0.63 − 0.42 = 0.20
  w5/r2  0.88 − 0.71 = 0.17   <- IDENTICAL margin to the chosen point
  w5/r3  0.75 − 0.58 = 0.17   <- chosen
  w5/r5  0.63 − 0.53 = 0.09
  w7/r2  0.75 − 0.81 = −0.06  <- chance EXCEEDS replay: worse than random
  w7/r3  0.63 − 0.74 = −0.12
  w7/r5  0.50 − 0.62 = −0.12

FINDING: at w5, r2 and r3 are indistinguishable by margin. There was no reason in the
numbers to choose r3, so none was recorded — and the choice that could not be
justified is exactly the one that flipped ORDER's 09-07 verdict (2.74 CONFIRMs at
r2, DEMOTEs at r3). A derivation that ran and a choice that was not recorded is
indistinguishable, to a future reader, from no derivation. Sharper than the addendum's
premise, and it survives the premise being wrong.

SECOND FINDING, larger: NO parameterisation separates ORDER from chance by more than
0.26, and a third of the grid is below zero. The WEAK label was right, but the grid
says something the label does not — the row's evidentiary weight is thin at EVERY
setting, not just the chosen one. A single-window verdict on ORDER is close to a
coin flip whichever bar is used.

NOT ACTED ON HERE, deliberately. Voiding the 09-07 DEMOTE as "parameter-
indeterminate" (the third kind of void) is defensible, but so is reading the grid as
"this row should not be verified at all". That is a decision about the tier, not a
correction to a verdict, and it belongs to the reviewer with these numbers in hand.
Queued ahead of item 10: the spec basis must record WHY a grid point was chosen, or
state that the choice was arbitrary — and a row whose best margin is ≤0.26 should
say so on the row, not only in a notes entry.

## 2026-09-15 — v0.31.9: ORDER → SOURCED, THE VERIFIED TIER GETS AN ADMISSION BAR, WEAK IS RETIRED

Reviewer's decision on the grid above: ORDER does not belong in the verified tier,
and the grid is the evidence. Four parts, all shipped here.

1. ORDER → sourced, as a TIER CORRECTION, not a verdict correction. Through
   promote-unlock.js (`ORDER provenance=sourced source=defillama reason="..."`):
   sourceRow now refuses a verified row WITHOUT a reason (≥20 chars) and, with one,
   records what was retracted — events, note, enforcement, contract, clusterSpec,
   falsifier, cliffDates, upgradeable — as `tierHistory {from, retractedAt, reason,
   retracted}`. Nothing deleted; the row can be read as "was verified, why it isn't".
   Re-ingested from the 2026-09-15 index (10 events, stage LOGGED by the pressure
   rule, mechanism pending). ORDER's 09-07 DEMOTE stays in data/cadence-watch.json as
   history: activeDemotions() now skips a row whose provenance is sourced — the tier
   the demotion applied to no longer exists. Without that line unlocks.js would have
   skipped the sourced ORDER as "alerts as nothing" (line 337) — a corrected row
   silenced by the verdict against the tier it left. Fixture + mutation.

2. enforcement:'contract' is claimable by nobody again. forwardFalsifierProblems
   returns CONTRACT_ENFORCEMENT_RETRACTED for any row carrying the label, evidence or
   not; the provenance=contract-cliff CLI path refuses up front. The METHOD stands:
   clusterVerdicts, chanceRate, clusterMargin (new: hits/n − chance), cliffClusterDecision
   and clusterSpecProblems remain and are tested — it has simply not produced a row
   that clears the bar. The claimCoverage contract branch is deleted, not left as a
   dead branch that agrees with the prior.

3. MIN_FALSIFIER_MARGIN = 0.40, declared, with MIN_FALSIFIER_MARGIN_BASIS naming the
   observed distribution (EIGEN 0.76, ENA 0.67, MOVE 0.64 admitted; ORDER 0.17, grid
   best 0.26, retracted). Enforced twice: stampStrength derives the verdict from the
   margin — never copies the report's — and REFUSES below the bar naming the sourced
   tier; falsifierProblems (boot) refuses a stored margin below the bar, a stored
   margin that disagrees with replay−chance, a stored WEAK, and a missing replayRate.
   derive-falsifier-strength.js reports STRONG / BELOW-BAR / NONE. The bar rides the
   heartbeat coverage line with the LOWEST live margin beside it (`margin bar 0.4
   (lowest MOVE 0.64)`) so drift toward it is seen, not remembered.

4. WEAK retired as a verified-tier state. WEAK_CHANCE, falsifierWeak, the
   weakFalsifier count, the "WEAK on both" clause, the CONFIRM-message "WEAK test"
   sentence, and cadenceStatus's inline chance-rate copy (a second implementation of
   chanceRate that rendered its own label) are gone. Below the bar a row is sourced;
   above it verified; there is no middle.

SIDE EFFECT, recorded: ORDER re-entering the sourced population moved the derived
pressure floor 0.0688/n29 → 0.0585/n30 (ORDER's median tranche 0.05% is the 4th
smallest). Re-recorded with basis. CFG (0.0585) now sits exactly AT the floor; its
stored LOGGED stage is unchanged (pressureStage keeps a stored LOGGED), a re-ingest
would default it STANDARD. The percentile was declared to hold the silence set
constant and a tier change just moved the set by one row at the boundary — the
percentile is fitted to the set it decides. Logged, not fixed: the floor is not this
change's subject.

Suite 680 green on a tree copy (the mount run died on EACCES renaming
data/excluded-symbols.json — the live bot holds it; environment, not logic). Boot on
the copy: all four gates OK, no sends, coverage line `6 verified (3 cadence-watched ·
0 contract-cliff · 3 review-dated) … 30 sourced`, ORDER absent from activeDemotions,
ENA still demoted (genuine).

Item 10 (re-promotion requires post-demotion evidence) now has its second key: a
re-promotion must ALSO clear the bar, which stampStrength already enforces — the
remaining work is the post-demotion-evidence half.

## 2026-09-17 — THE EVIDENCE TRAVELS WITH THE DECISION; AND A BOOT CHECK THAT SENT

Reviewer on the write path: the demotion to sourced must keep the grid and the cluster
history on the row, the way a sourced row superseded by a verified one keeps its
source events — otherwise a future session re-derives the same grid, reaches the same
margin, and has no record the question was settled. Shipped in v0.31.9 before it went
live:

- `clusterGridMargins(res)` (pure, unlock-promote.js): the report's grid with a margin
  per point and the best named. `sourceRow` REFUSES a tier correction on a row that
  held a clusterSpec unless `tierCorrection.evidence.grid` is present; promote-unlock.js
  builds it from data/cliff-cluster-report.json for the row's own contract (never
  typed) and refuses if the report lacks it. Recorded as
  `tierHistory.evidence {bar, grid {spanDays, points[9], best}, stampedMargin}` beside
  the reason; `tierHistory.retracted` keeps events, note, enforcement, contract,
  clusterSpec (with the 8-cliff backtest basis), cliffDates (8 backtested + 3 future),
  falsifier, upgradeable. ORDER re-run from the committed v0.31.8 row (the /tmp
  backup died with the sandbox; unlocks.json is committed, so `git checkout HEAD --
  unlocks.json` restored the exact pre-correction file, ORDER the only row differing).

- Found by doing it: `clusterMargin` rounded TWICE (rounded replay − rounded chance)
  and drifted 0.01 at three of nine points against the 2026-09-15 table (0.27 for
  0.26 at the best point). Now rounded once from raw quantities; the nine margins on
  the row match the table exactly. Fixture pins w3/r2 0.26 · w5/r3 0.17 · w7/r5 −0.12.

- retractedAt is 2026-09-17 (the write), reason text says "decided 2026-09-15". Both
  true; the field records the write.

Suite 686 green on a copy. Boot on the copy: four gates OK, v0.31.9 banner.

INCIDENT, mine: the boot-on-copy `--once` run carried `.env` and SENT — SOLV and RE
"cliff today" reminders left from /tmp/mr with its own data/ (so nothing suppressed
them), and the live bot will have sent its own. Duplicates in the channel: operator
to confirm; I cannot look. The v0.31.8 boot check on 2026-09-15 almost certainly did
the same and nobody checked the `reminders sent` line. Rule added to CLAUDE.md: every
boot on a copy runs `TELEGRAM_BOT_TOKEN= node src/index.js --once` — the empty-but-
present variable beats the .env loader (`!(name in process.env)`), and the banner
must read `telegram OFF (console-only)`. Verified on the copy. Same class as the
2026-09-07 "push reported success on a push that never happened": a check that has
side effects is not a check.

ZK's 173M tranche (2026-09-16) alerted T-3 and T-0 from the live bot per bot.log;
ARB's 16th-of-month announcement row has no on-chain read (amount not observed).

## 2026-09-18 — A COPY CANNOT SEND, BY CONSTRUCTION (v0.31.9, before it went live)

Reviewer: "TELEGRAM_BOT_TOKEN= node src/index.js --once" is the memory-dependent kind
of fix, and two-for-two on duplicates is the same evidence that justified the carry
guard. Structural version shipped:

- `boot-check.js` is the only way a tree copy is made. `makeCopy` skips `.env`
  (NEVER_COPIED, also refused by name in `withDataCopy`), `.git`, `node_modules`, and
  writes `.copy-marker` into the copy. It then runs the suite there with
  COPY_STUB_TOKEN and a `--once` boot with no token, and reports the banner.
- `src/config.js` `copySendGuard`: a tree carrying `.copy-marker` with any token other
  than the declared stub REFUSES to load (exit 3), whatever put the token there.
  Verified: `TELEGRAM_BOT_TOKEN=realtoken node src/index.js --once` inside the copy →
  `[boot] REFUSED … a tree copy must not send`, exit 3. The live tree (no marker)
  is untouched; `.copy-marker` is gitignored so it can never be committed into it.
- The suite needs a token PRESENT (it stubs fetch; skips without one) — so the copy
  admits exactly one sentinel, `COPY-SUITE-STUB-NOT-A-TOKEN`, which Telegram would
  401 if anything reached the network with it. Nothing does: fetch is stubbed.
- Fixture 63: guard refuses marker+token, admits marker+stub and marker+nothing,
  ignores the live tree; makeCopy on a synthetic tree leaves .env behind and writes
  the marker; and the suite asserts, wherever it runs, that it is not itself the
  incident (marker present ⇒ loaded token is stub or empty).

`node boot-check.js`: suite 694 green in the copy, boot banner `telegram OFF
(console-only)`, four gates OK.

DUPLICATES CONFIRMED FROM DISK (not from the channel — I cannot look): live
data/bot.log 2026-09-17 shows SOLV and RE "cliff today" sent (`2 reminders sent`, no
delivery failure), and the copy's own run reported `2 reminders sent` with no failure
line. Both senders succeeded; the channel holds each twice. Same shape on 2026-09-15
is likely but that copy's output is gone with the sandbox — unconfirmed.

SEEN IN PASSING, not fixed: the live `[unlocks]` line's "estimated-only" count climbs
17 → 51 → 68 → 85 across cycles — `estimatedSkipped` looks cumulative across the
loop rather than per-cycle. Display counter only; queued.

## 2026-09-18 — THE PREMISE BLOCK HAS A LENGTH BUDGET

The PREMISE check (test-delivery.js ~line 876) reads only the first 1,600 characters
of each .md and looks for the `-->` inside them. A five-line annotation appended to
MESSAGE-DIET.md's PREMISE pushed the close past the window, and the doc read as
having NO premise at all — "every .md declares a PREMISE block" went red on a file
that plainly had one. Second time in a week the parser has caught its own author
(fixture 37's status word was the first). Trimmed to two lines; green.

The budget is undeclared in the file it constrains. Two honest fixes, either fine:
raise the window and say why in the fixture, or have the fixture report "PREMISE
opened but not closed within N chars" as its own failure rather than "missing" —
because those are different mistakes and the second one is a doc that has grown,
not a doc that forgot. Annotations belong SHORT and the history belongs in these
notes; a PREMISE that narrates its own revisions is a changelog wearing a header.

## 2026-09-18 — v0.32.0: THE MESSAGE DIET, PER PART

Operator ask: "some english is not necessary — just state what's happening and let
every trader decide." Rendering only; no threshold, tier, falsifier or firing rule
changed (the diff to what fires is zero by construction: builders return the same
dispatch keys and leads).

PREREQUISITES (done first, as the brief demanded)
- claimCoverage() returns PARTS — `public[]`, `operator[]` — and `line` is their join,
  so every existing reader of the sentence still gets it. Derived, never stored.
- `note` → `operatorNote` for all 53 rows, through `promote-unlock.js note-split`
  (pure `splitNote`, idempotent; second run "nothing to move"). Every live note was
  operator prose; `note` is now the PUBLIC field and starts empty everywhere. Both
  fields whitelisted on verified and sourced rows; every write path carries them.
  Sourced ingest's default sentence ("Sourced from X's schedule; N upcoming…") moved
  to operatorNote too — it was a build-log line.

PART 1 — disclaimer to the channel bio. formatAlert renders NO subtitle for a FACT;
"Fact only — no directional call" bullets removed from listings.js and
announcements.js. The prose lint (fixture 30) is untouched and still green. Channel
description is the operator's, set once by hand: "Scheduled and observed crypto
events. Facts only — no trade calls. Every date states its source."
  RENDER-LINT: fixture 64 lints renderFact(row,'public') — the OUTPUT — on seven row
  shapes. Banned: bucket A–D, falsifier, cadence spec, cluster spec, by construction,
  demote*, promote*, dead-man, provenance tier, overlay, quarantine, claim coverage,
  chance rate, binomial, replay series, enumerated by us, tierHistory, margin bar,
  auto-demotes, re-attest*, reviewBy, operator note. Compound forms where the bare
  word is English. SELF-TEST in the same run: `note: 'bucket C not enumerated by us'`
  on a synthetic row → public FAILS; same phrase as operatorNote with a safe public
  note → PASSES; and the phrase arriving through the TITLE is caught too.
  Mid-diet reviewer additions, done: two prediction-shaped lines in announcements.js
  ("expect wider swings", "Possible precursor to a delisting… watch for a follow-up")
  became the bare fact; the no-direction-words assertion names them.

PART 2 — budget. PUBLIC_MAX_LINES 6, PUBLIC_MAX_CHARS 420, declared in unlocks.js and
asserted on every shape. Measured: sourced 4 lines/219–250 chars, family 2/141,
single 2/151, announcement 1/81, T+3 2/194.

PART 3 — templates. sourcedMessage and the new verifiedMessage return
{title, lines (public), operatorLines, url}; renderFact(row, audience, ctx) is the
one entry point. Public sourced: amount · kind · % unlocked / categories / chain ·
source, unverified (age) / second-source state in one of THREE forms ("DefiLlama +
CryptoRank agree", "sources disagree: DefiLlama 20 Sep, CryptoRank 29 Sep", "DefiLlama
only"). Public verified: amount from the cadence spec (family sum or single-wallet
floor) · "Verified on-chain · 11 consecutive months · 2 wallets" / "Project-announced
· amount not observed on-chain" / T+3 observed total. Everything else — batch count,
silence rule, paid-tier note, source event, auto-demote, falsifier strength, stage
epistemics, operator note — is operatorLines. The dead contract-cliff alert branch is
deleted (tier claimable by nobody).
  ageLine (reviewer's mid-diet spec): src/core/lag.js `lagDisclosure(lagMs, what,
  threshold)` is the ONE rule; macro.js's two T+5m/T+30m call sites use it (their
  `⏱` literals and lagMin locals are gone; 5-minute default unchanged and pinned), and
  the alert footer uses it at DATA_AGE_DISCLOSE_SEC = 120: silent when fresh, "⏱ data
  4m old" when not. "(REST poll)" is gone — an implementation note, not a fact.

PART 4 — coverage obligations, asserted per row shape: 🔓 vs 📅; source NAME and AGE
on sourced rows; "amount not observed on-chain" on announcement rows; "chain
unconfirmed — no on-chain read attempted"; single-wallet "a floor, not a total"; and
the mutation — a sourced row stripped of its source name fails the obligation, so
silence about coverage cannot read as coverage.

PART 5 — field preservation. Fixture 64 carries the inventory as a TABLE: 40 IDs
(A1–A8, B1–B17, C1–C14, D1–D7 as one). 34 are PUBLIC/OPERATOR/SPLIT and each must
match a regex against the rendering it claims; 6 carry a declared destination and a
reason: A3 CHANNEL BIO; C5 DROP (generic advice, the inventory's own proposal); C3,
C12, C13 UNREACHABLE (pctOfMcap fails boot on a verified row; estimated rows are
skipped before a message is built — those clauses never rendered); D RETIRED with the
tier. operator ⊇ public asserted on every shape, by construction (operator = public +
operatorLines). Delivery: broadcast(text, {operatorText}) — DM subscribers (the
operator surface since v0.31.0) get the superset, the channel the public text; absent
operatorLines both get the same (CEX types, calls). The console/bot.log record is the
OPERATOR rendering, so every figure sent in either audience is on disk first.

ACCEPTANCE — replay on the live rows at a fixed now (13 Sep had only two unlock FACTs,
CYBER and RE, both sourced; EIGEN T-14 and STRK T-0 from 15–16 Sep cover the verified
shapes): public 4/4/2/1 lines at 24%/22%/12%/11% of the operator rendering — well past
the ~60% target; lint-clean; operator carries every pre-diet sentence. Coverage-
obligation, field-preservation, cap, and prose lint (with the new no-direction-words
assertion) all green. Suite 739 green via boot-check.js; boot banner v0.32.0, four
gates OK, console-only.

SCOPE STATED, NOT HIDDEN: the inventory covers the four unlock FACT builders (its
section F names funding/listing/suspension as TODO). Those templates are NOT re-
rendered here beyond the disclaimer bullet and the two prediction lines; the brief's
FUNDING/LISTING mock-ups wait on their inventory. Part 5's guarantee holds for what
was inventoried.

ALSO, while in unlocks.js: `estimatedSkipped` moved from module scope to per-cycle
(it climbed 17 → 51 → 68 → 85). Two consecutive cycles now report the same count for
the same rows. No fixture drives two cycles of pollUnlocks (it fetches); the change is
a declaration moving three lines — recorded, not asserted.

## 2026-09-18 — ITEM 8, PRE-REGISTRATION (written BEFORE measuring the rows)

Coverage arm N = 14 days. Basis: the age ladder's first warning fires at 14 days of
index age (SOURCE_WARN_DAYS), i.e. the operator is asked to refresh on a 14-day
cadence. A row whose last LISTED event is fewer than 14 days away can exhaust its
schedule before the age arm would say anything — on a fresh file the age arm is
correctly silent and the row goes mute anyway (YB, 0-day-old index). So the coverage
arm must lead by the same interval the age arm trusts: runway < 14d ⇒ warn.
Runway = days from now to the row's LAST sourceEvent (not the next). A row with no
future event is already "no future event" in faultMute — the coverage arm is the
arm BEFORE that state. Expectation, stated in advance: on today's file at least one
row (YB) is already exhausted, and I expect 0–4 rows inside 14d runway. Measured
after this entry, not before.

## 2026-09-18 — v0.32.1: ITEM 8 (COVERAGE ARM) + THE COUNTER

ITEM 8 — measured AFTER the pre-registration above, and the expectation was WRONG in
an informative way. Expected 0–4 rows inside 14d runway; found 14 of 30, and the
index's own horizon is 26–27 days from a 2026-09-15 fetch. The DefiLlama snapshot
carries ~30 days of listed events. So "runway" is a property of the SNAPSHOT, not
the row, for every row whose period is ≥ the horizon: YB's last listed event was
the fetch date, its next is presumably ~30d out, and the index cannot see it. YB,
ZK, RE, SOLV (and FXN, LOGGED) are "no future event" on a 3-day-old index for that
reason alone — the age arm is correctly FRESH and the row is correctly mute, and the
remedy is a refresh that EXTENDS THE HORIZON, which the age arm would not ask for
for another 11 days.

Shipped: `sourceCoverage(rows, now)` (pure, unlock-promote.js) — horizon = latest
listed event across sourced rows; levels OK / SHORT (< COVERAGE_WARN_DAYS = 14,
pre-registered) / PASSED / NONE; names the rows without a listed event inside the
horizon with the remedy. Rides the "Sourced firing" heartbeat line beside the age
arm: `index age 3d · coverage horizon 26d · 5 rows without a listed event inside it
(ZK, YB, FXN, SOLV, RE) — a refresh extends the horizon, age does not`.
Fixture (section 51): a FRESH file with a 9d horizon fires the coverage arm while the
age arm reads FRESH on the same file; N at exactly 14 is OK; every-event-behind-us is
PASSED, its own state; no rows is NONE, not OK. Two older fixtures asserted "no siren"
on single rows 3–9 days out and now needed a 30-day horizon to keep asserting the AGE
arm — they were never about coverage, and said so once the arm existed.

Not on the list: the refresh cadence is really bounded by the horizon, not by the
21-day staleness rule. A 30-day snapshot refreshed every 14 days keeps ≥16 days of
horizon; refreshed at 21 it keeps 9. The chore's trigger should be the coverage line
as much as the age line — NEXT-SESSION.md's chore text updated to say so.

THE COUNTER — `rowSilence(t, ctx)` (pure) names why a row does not alert this cycle;
`cycleCounts(tokens, ctx)` sums it; pollUnlocks consults the SAME classifier for its
skips and logs the sums. No module-scope counter remains (fixture greps for the
shape). Fixture: two consecutive cycles over the same rows give identical counts
(estimated 2 = one estimated row + one cadence-demoted; demoted 1; stale 1;
alertable 3). The 2026-09-17 log will read 17 every cycle from here.

Suite 751 green via boot-check.js.

## 2026-09-18 — v0.32.2: ITEM 10, RE-PROMOTION REQUIRES POST-DEMOTION EVIDENCE

`repromotionProblems({spec, demotion, largestSeen, emissions})` (pure,
unlock-promote.js), consulted by promote-unlock.js whenever a cadence spec is attached
to a row under an ACTIVE DEMOTE (activeDemotions semantics — a superseded demotion
does not bind). Inputs are the watch's own record (window, largestSeen) and the
cadence report's emission series for the spec's wallet(s). No override flag exists;
the fixture greps the code (not the comments — it caught its own author's comment
saying "no override flag", third parser-on-author this week) to keep it that way.

  R1  monthsObserved may not exceed the qualifying emissions OUTSIDE the demoting
      window. detect-cadence counts ENA's 09-07 emission (5.15M, on the day) as the
      13th month; it is the miss. Re-analysing the history that contained the miss
      is not new evidence however it is classified.
  R2  ≥1 on-schedule (≥ bar) emission dated AFTER the window; ≥2 for a deep miss.
      bar = QUALIFY_FRACTION (0.5, the watch's CONFIRM threshold) × mean. Near miss =
      largestSeen/bar ≥ NEAR_MISS_RATIO = 0.90 — DECLARED on n=2 (ENA 0.85, ORDER
      0.91), basis on the constant and repeated in every refusal.

ENA is the test row and the gate fires on exactly its input: R1 (13 > 12 outside the
window, names 2026-09-07 5,148,798 as the miss) and R2 (0 after the window, 2
required, 0.85 of the 6,034,718 bar → deep). Run end-to-end on a copy: `node
promote-unlock.js ENA wallet=… monthsObserved=13 …` → REFUSED, both reasons, nothing
written. Fixture 65: the ENA case, both rules named; dropping the miss without a
post-window month still fails R2; one post-window month fails a deep miss, two pass
(with monthsObserved 14 = 12 + 2); a below-bar post-window emission does not count;
0.93 of bar → one suffices; 0.89 → deep; unknown largestSeen → deep, said so; no
series → refused naming detect-cadence; family spec judged on the family mean; no
active demotion → nothing to satisfy. LIVE: ENA's real record + real report refuse
today.

What ENA needs to come back: Oct 6 and Nov 6 both ≥ 6.03M from 0x54B8 (or the
schedule re-appearing on the 4th wallet 0xA7eE, which would be a NEW spec, not a
re-promotion — and would still need its own two months).

Not on the list: the demotion record has no `largestSeen` on the `demotions` entry —
it lives on `months[sym][month]`; the CLI joins the two. Fine, but a demotion that
survives a history reset would lose its month entry and R2 would then read "unknown
→ deep miss" — which is the safe direction, and stated in the refusal.

Suite 768 green via boot-check.js.

## 2026-09-18 — v0.32.3: THE DIET REMAINDER — one rendering discipline across every FACT type

Inventory first: MESSAGE-FIELD-INVENTORY.md section F, 34 IDs (F1 funding 11, F2
listings 6, F3 announcements 10, F4 Upbit 7) cited to the v0.32.2 tree BEFORE the
edit, each with a destination; F5 adds three coverage obligations (executable size
where computed; unrecognised product flagged; a suspension says whether a
resumption was stated).

Then the builders: fundingMessage, listingMessage / listingBatchMessage,
announcementMessage / announcementBatchMessage, upbitMarketMessage /
upbitNoticeMessage — pure, exported, returning {title, lines, operatorLines, url};
the pollers spread them into dispatch. renderMessage(msg, audience) in dispatcher.js
is the ONE entry point (unlocks' renderFact delegates to it), so fixture 66 lints the
same output shape fixture 64 does. gateLine shortened to the brief's form
(`Executable ~$922 @50bps · spread 30.7bps — not sizeable at your range`).

What moved or went, by class:
- Predictions wearing a fact's clothes → gone from public, quoted in operator as the
  detector's reading: "⚡ Squeeze BUILDING", "real money entering, not just noise",
  "extreme positioning is where reversals fire", "product-line rollout — not N
  catalysts". The FIGURES they decorated (velocity Δ, OI Δ, positioning %) stay public.
- Frequency claims with no sample → DROP: "Korean retail concentration makes the open
  violent".
- Advice → DROP: "this is your lead time".
- Mechanism → operator: threshold value, detector reason, reminder schedule, why a
  routine suspension was reported, batching rationale, "detected from the live
  market list".

Fixture 66: render-lint on 13 CEX shapes with the fixture-64 list PLUS the CEX
vocabulary (squeeze, precursor, expect wider swings, lead time, violent, reversal,
catalyst, surge rule, velocity, detector); SELF-TEST plants each of the three pre-diet
lines the reviewer named and shows the lint catching them; cap on every shape —
funding at full decoration is EXACTLY six with the executable line, never over;
obligations both ways (a suspension with a stated resumption carries no ⚠️; strip the
clause and it fails); field preservation over all 34 IDs (33 rendered, F4.3 declared
DROP with reason); operator ⊇ public; formatAlert routes operatorLines for CEX types;
and a source-level check that no `lines: [` survives in any CEX poll path.

Suite 809 green via boot-check.js. Channel now ships ONE rendering discipline —
unlock, funding, listing, announcement, Upbit — with the operator DM the superset
of every one.

Not on the list: funding's `severity` still keys on `building || oiConfirm` (HIGH),
i.e. the detector reading that no longer renders publicly still decides the badge.
Behaviour, not rendering — out of this scope; recorded. And the digestPool
UNRECOGNISED title (announcements.js:341) is operator-only telemetry already.

## 2026-09-18 — v0.32.4: THE VERSION BUMP ASKS EACH PREMISE WHAT IT CLAIMS (item 5)

`bump-version.js X.Y.Z [--dry]`: moves src/config.js and package.json together
(aborts if they disagree, if the target equals the current, or if the target is not
a semver triple), then walks every .md and reads its FIRST PREMISE block. A doc moves
only if that block declares `Tracks: live`; everything else is a historical claim
and is left as written, listed in the report. Only the block moves — a "Written
against" quoted in a body (docs/briefs/README.md's index) stays.

Declared `Tracks: live`: README.md, REMAINING-WORK.md, src/sources/cex/README.md,
docs/briefs/README.md. Not declared, deliberately: CLAUDE.md (its PREMISE says
version-independent), NEXT-SESSION.md, REMAINING-WORK-NOTES.md (append-only log), the
two VPS docs, and every brief. Dry run before the real one showed 4 moved / 12 left,
which is what the sed on 2026-09-13 could not tell apart.

Used on itself for this release (0.32.3 → 0.32.4): the four living docs went from
v0.31.8/v0.31.7 — they had fallen three releases behind because the sed-of-two-files
bump never reached them — to v0.32.4; the twelve claims stayed. Fixture 67: the pure
classifier (moved / historical-claim / no-premise / already-current); a synthetic
tree where the dry run changes nothing and the real run moves config, package and
only the tracking doc; the three aborts; and LIVE: config == package, the living docs
declare it, and every tracking doc is AT the live version — which is only true if
the tool is what bumps.

Found by the fixture: the package.json replace assumed `"version": "` with a space;
the synthetic file had none and the tool threw. Formatting assumption in an exact-
string edit — the class CLAUDE.md's "scripted edits assert their own match" is
about, caught by the assertion, fixed with a whitespace-tolerant pattern.

Suite 821 green via boot-check.js. This is the last item before the VPS brief.

## 2026-09-20 — ITEM 10 CLARIFICATION: RE-PROMOTION AND MIGRATION ARE DIFFERENT PATHS

Written now because Oct 6 will raise it. ENA's demoted spec watches 0x54B8. Two
things can happen on Oct 6:

  - 0x54B8 emits ≥ 6.03M on Oct 6 AND Nov 6 → the OLD spec re-promotes through the
    item-10 gate (R1 with monthsObserved = 12 + 2, R2 satisfied: deep miss, two
    post-window emissions). Same wallet, same schedule, resumed.
  - 0xA7eE (the 4th wallet, 57M, funded ~09-11) emits on Oct 6 instead → that is NOT
    evidence for the old spec. It is evidence for a NEW spec on a NEW wallet: a fresh
    promotion with its own backtest (detect-cadence on 0xA7eE; monthsObserved starts
    at 1, which cadenceSpecProblems and the falsifier margin will refuse until it has
    a history). The item-10 gate does not apply to it — and the old spec's demotion
    stays active; it is not lifted by another wallet doing the job.

The gate keys on the SPEC'S wallet(s): promote-unlock.js reads the report series for
`cadence.wallet` / `cadence.wallets[]` only. Passing 0xA7eE's emissions to lift the
0x54B8 demotion is therefore refused by construction ("no emission series for the
watched wallet" if the addresses differ) — but the point is worth stating in words,
because the temptation on Oct 6 will be to read "ENA emitted" as "ENA is back".

Also beside item 1: the refresh cadence is now a DERIVED number, not a rule — a
30-day snapshot refreshed every N days keeps (30 − N) days of horizon; N = 21 keeps
9, N = 14 keeps 16. If the VPS gets 200 from DefiLlama, fetch-unlock-index.js on a
timer keeps the horizon full and both arms of the ladder go quiet for good; if 403,
the chore stays manual and the coverage line is what calls it.

## 2026-09-21 — VPS STEP 1 READ; THE BRIEF'S PREFLIGHT WOULD HAVE STARTED THE BOT

Step 0 on the desktop: 821 green, 38 tags verified, HEAD == origin/main at v0.32.4.
Brief amended: it was written at v0.32.0; the banner expectation now says "whatever
the desktop's config.js says at cutover".

Step 1 as found (operator's paste, read by the reviewer): Contabo Germany, Ubuntu
22.04, Node 20.20.2, Europe/Berlin, root by password, IPv6-first, and a NEIGHBOUR —
pm2-root.service with `node /root/pump` on localhost. Three plan changes recorded in
the brief: Node 22 via nvm for the radar user only with ABSOLUTE paths in the unit
and in preflight.sh (system 20 stays for pump); `Environment=TZ=UTC` in the unit,
system clock untouched; PM2 left alone, radar under systemd as its own user. Key
login confirmed in a second terminal before password auth goes. Smoke test twice
(as written, then `curl -4`); disagreements are the finding.

FOUND WHILE AMENDING: the brief's preflight layer 2 imported `src/index.js?preflight=1`
— a query nothing reads. index.js runs main() on import, so ExecStartPre would have
booted the bot, polled, and hung on setInterval; the unit would never have started.
A `--once` in its place would have polled on the live tree and marked cooldowns the
real instance then honours — a preflight that eats alerts. The brief warned about
exactly this class two paragraphs later. Fix: a real `--preflight` flag in index.js
(v0.32.5): load read-only, four gates, banner, exit 0, before startBot/pollAll/any
write. Fixture 68 on a marked copy: exit 0 with four gates and no "starting"/[cex]/
[telegram]; data/ + unlocks.json digest identical before and after; a real-looking
token still refused by the copy guard (exit 3); MUTATION: corrupt unlocks.json →
exit 1 at the tier-route gate; and the flag is read from argv, not an import query.
Suite 827 green.

## 2026-09-23 — VPS STEP 2 PASSED; THE PREDICTION LANDED ON 403; CRYPTORANK'S ROUTE IS DEAD

Box 84.247.179.76 (Contabo, Germany, dual-stack). Smoke test run twice (default, then
`curl -4`): nineteen identical lines. Every exchange and chain endpoint 200 — Binance
spot + futures from a German datacenter IP; geo-block concern closed. Telegram root 302
is the docs redirect. Hard gate passed.

`defillama.com/unlocks` 403 on both stacks. The prediction recorded before the box
existed (2026-09-18) said this line decided half the migration's value; it landed on
the side where the VPS buys independence and streaming, not the automated refresh.
The browser-pane chore stays; the coverage arm keeps calling it.

CRYPTORANK, found by testing the endpoint the CODE uses rather than the page a human
reads: the brief listed `cryptorank.io/token-unlock` (HTML, 403 — a page challenge,
proves nothing). `fetch-unlock-index-cryptorank.js` reads
`api.cryptorank.io/v0/app/consolidated-vesting` with a browser UA + referer. Re-run
with those headers: 403 on v4 AND v6 from the VPS — and 403 from the sandbox the
same hour, which fetched it successfully on 2026-09-07 (81 protocols, 78 withheld).
So the keyless endpoint has closed or now blocks datacenter ranges generally; it is
not a VPS property. Not migration-blocking: the bot never fetches CryptoRank at
runtime (`loadSecondIndex` reads data/unlock-index-cryptorank.json; the file travels
by scp). But the second index is FROZEN at the 7 Sep snapshot with no known refresh
route, and `sourceAgreement`'s lines ("DefiLlama + CryptoRank agree") are comparing
against a 16-day-old claim without saying so.

QUEUED after migration: (1) the agreement line carries the second index's fetch date
— "CryptoRank (7 Sep snapshot)" — and the heartbeat's "2nd source" figure carries its
age with the same ladder the first index has; (2) a `both-agree` older than the
staleness window degrades to `not-checked`, not to a silent stale agreement;
(3) the refresh route: try the endpoint from the desktop's residential IP once (a
browser-pane fetch of the API URL) before concluding it is closed rather than
datacenter-blocked. Whichever it is, the line says which.

The brief's Step 2 list is amended to test the API endpoint, not the page. Testing
the URL a human would open instead of the one the code opens is the same class as
the preflight that imported a query nothing read.

## 2026-09-25 — VPS CUTOVER EXECUTED; THE COPY PROVED ITSELF BY FAILING THE SAME WAY

The bot runs on 84.247.179.76 as user `radar` under systemd (`market-radar.service`,
Node 22.12.0 at a fixed path, TZ=UTC in the unit only). Desktop stopped, autostart and
the 54 wake timers removed, offsite pull scheduled. Full record in
docs/briefs/VPS-MIGRATION.md "Step 6 result"; its status is EXECUTED.

THE SECOND READER'S CHECK, restated: restore-drill on the VPS printed one FAIL —
expectancy drift 0.0604 on REVIVAL against the 24 Sep snapshot. The desktop's run,
minutes earlier on the same files, printed the same FAIL with the same four decimals
(precision 0.0113, expectancy 0.0604, oldest-snapshot drift 0.0634 / 0.1219, 7593
rows). A migration that corrupts data does not reproduce a failure this exactly. The
FAIL itself is 20h of rows past the snapshot plus the REVIVAL ladder flip of 24 Sep —
pre-existing, and it clears on the next snapshot, which the VPS wrote in its first cycle.

THE NEAR-MISS, recorded because it is the class the brief warned about: the first
desktop-stop command died on a PowerShell regex (an unrecognised escape in the .NET
pattern) and the script went on to copy the data with the bot still writing. The
process listing that followed showed both PIDs alive; stop redone by PID, copy
redone, checksums compared on both sides. Lesson for the next scripted stop: assert
the process count is zero BEFORE the copy, in the same script, not after. The
stop-then-copy sequence must refuse to copy if the stop did not happen.

TWO NEW LINES IN THE VPS LOG, neither in the desktop's:
- Moralis 401 "Free usage is paused" — account-side, not the VPS. The arbitrum whale
  path is dark until the plan is resolved or the source replaced. Operator item.
- bls.gov 403 on v4 and v6 — datacenter block, DefiLlama's class. Calendar unaffected;
  re-verification is now a browser-pane chore. (The "every cycle" worry was wrong —
  the verifier is weekly. Resolved the same day in v0.32.6, below.)

THE SECOND NEAR-MISS, same day, worse: the v0.32.6 deploy was "pull, boot-check, stop,
clear a state marker, start" as one ssh command, and the marker-clearing step was an
inline `node -e` whose quotes broke in transit. `set -e` did what it was told: the
sequence died after "stop" with the bot down until the script was written to a file
and run. Rule promoted to CLAUDE.md: write the file, run the file — and a
stop-edit-start sequence asserts the stop and the edit before the start.

CLOSED BY THE MOVE: the analyze-uptime.js re-measure (there is no sleeping machine to
measure); PENDING-launcher-preflight.pending (EXECUTED-ELSEWHERE as preflight.sh).
NOT DONE, operator's call: sshd password auth and root login are still on.

TRUTH MOVED: unlocks.json, watchlist.json and data/ are now authored on the VPS. The
desktop tree is the push origin and the offsite target and nothing else. Data comes
back by scp before a push; code goes out by git pull after one. A desktop that
"just runs it once" is two bots and a 409 — the ownership split now has a third
party, and it is a machine.

## 2026-09-25 — v0.32.6: FIVE WRONG CALENDAR DATES; WHALE SOURCES RE-ROUTED; THE VERIFIER PARSES

Started as "what do the two VPS log lines affect" and ended with the calendar.

THE CALENDAR. Loading the five official pages in the browser pane and comparing by
hand against data/macro-calendar.json:

    cpi-2026-10   file 10-13   BLS 10-14      FULL tier — stages would have fired a day early
    cpi-2026-11   file 11-12   BLS 11-10      FULL tier — two days LATE, the real print unwarned
    pce-2026-09   file 09-25   BEA 09-30      "today" — T-24h had already fired on the 24th for
                                              nothing; T+5m would have posted a reaction at
                                              12:35Z to a release five days away
    pce-2026-10   file 10-30   BEA 10-29
    (pce-11, pce-12, ppi ×3, nfp ×3, fomc ×2: correct)

The old verifier had been saying "CPI 2026-10-13 not found on BLS schedule page —
hand-entered date may be wrong or page reformatted" for weeks. It was right, and it
was read as "page reformatted". A warning that offers the benign reading in its own
text will get it. The replacement names the official date next to the wrong one.

THE CLASS, named: AMBIGUOUS FAILURE — one message covering two causes of very different
weight ("date wrong" vs "page changed"), where the reader picks the boring one because
nothing in the message ranks them. It will recur wherever a check can fail for a
boring reason: a fetch that 403s, a parser that misses, a source that moves. The rule:
when a check can fail two ways, the message says WHICH — or, if it cannot tell, it says
"cannot tell which" and names both, so the benign reading is a choice the reader makes
in the open, not one the message made for them. The replacement verifier does this:
"mismatch" (with the official date), "unchecked" (with the reason the source was
unreachable), and "unlisted" (the source answered and has no such entry) are three
different words for three different situations.

Fixed in the file (truth) on the VPS and the desktop copy, every checked event stamped
`verifiedOn: 2026-09-25` + `verifiedAgainst: <page>`. cpi.js's own hardcoded SCHEDULE
already had the right CPI dates — two calendars, one wrong, which is its own finding.
At deploy, with the bot stopped, state.macro['pce-2026-09'] was cleared so the T-24h
for the 30th can fire (it was marked fired for the 25th; a live-bot edit of state.json
is the lost-update class, so stopped first).

THE VERIFIER (macro.js). Three pure parsers — parseBlsSchedule ("Oct. 14, 2026"),
parseFomcCalendar (panel per year, statement = last day of "27-28", notation votes
skipped, year from heading or a statement link, else the panel is skipped), and
parseBeaSchedule ("Year 2026" + row-scoped "October 29 / Personal Income and Outlays,
September 2026") — then compareCalendar (PCE matched on release-month-minus-one) and
verifyReport. bls.gov 403s from the VPS on v4 and v6 (the schedule page AND the .ics;
api.bls.gov, which the CPI-number fetch uses, answers 200), so CPI/PPI/NFP come back
UNCHECKED; the Fed and BEA pages answer. Unchecked is loud only within 14d of an
event that has no verifiedOn stamp or one older than 45d, and then it says which
page to open. One summary line a week. Fixture 70 feeds saved HTML to all of it and
runs verifyCalendar with a per-URL fetch stub, asserting the calendar file is not
written.

WHALE SOURCES (whale.js). Tested from the VPS with real watchlist tokens: Etherscan
V2's free key answers arbitrum and polygon (the comment "free plan is ETH-only" was
wrong), refuses bsc/optimism/avalanche; base.blockscout.com answers keyless with the
same record shape; Moralis has paused its whole free tier — 401 "Your Moralis Free
usage is paused" — which is why bsc/base/arbitrum were dark, on the desktop before
the migration too (the same three "key rejected" lines are in its log). Routing is
SOURCE_BY_CHAIN, tested not believed. bsc stays on Moralis so a paid plan revives it
with no code change; until then it is DARK, and the heartbeat now carries a
"Whale coverage:" line naming dark chains with the reason, daily. Coverage after:
ethereum 59 + arbitrum 2 (etherscan), base 22 (blockscout), solana 43 (helius) =
126 of 163 watched; bsc 37 dark. Fixture 69.

OPERATOR: bsc whale coverage needs a paid Etherscan or Moralis plan, or acceptance.
The heartbeat line will keep saying so.

v0.32.7, forty minutes later — THE FIRST DEPLOY FIRED 22 BASE TOKENS IN ONE POLL AND
EVERY ONE CAME BACK 429. Measured from the VPS: Blockscout keyless is x-ratelimit-limit
10 per ~300s window per IP, and its refusal says "Too many requests" in the body, which
the /429/ test in the catch did not match — so the chain never backed off and every
token retried on its own interval. Two fixes, both with fixtures: (1) a per-source
WINDOW BUDGET (9 per 300s for blockscout) that skips a token this poll WITHOUT marking
it checked, so the next poll picks it up — a sleep long enough to respect 10/5min would
have blocked the DEX poll for minutes; 22 tokens now cycle in ~12 min. (2) a 429
response honours the server's x-ratelimit-reset instead of a guessed 5 min, and
"too many requests" counts as a 429. A free Blockscout API key (dev.blockscout.com)
would lift the limit; that is an account the operator would have to create.

The class: a route tested with ONE call is a route tested for reachability, not for
rate. The Step 2 smoke test and the 2026-09-25 source test both proved "answers",
neither proved "answers 22 times in a minute". Rate is a property of the loop, not
the endpoint; test it with the loop's shape.

## 2026-09-25 — v0.32.8: THE DESKTOP CANNOT RUN THE BOT (brief item A); RELAY SPIKE (item B)

THE DESKTOP'S ROLES, stated so anything else it does is an accident: (1) git push
origin — code goes desktop → GitHub → VPS; (2) offsite backup target — the daily
pull of data/backups into OneDrive; (3) fetch relay, once item B ships — a separate
tree, radar-relay/, that fetches what the VPS cannot and ships files. It holds no
bot credential (.env deleted today), and it cannot run the bot: MIGRATED-TO-VPS at
the root makes all five launchers and src/index.js refuse (exit 4), gitignored so it
never reaches the VPS, with verify-tags asserting origin/main is clean on every push.
Fixture 71. The rule was a sentence in a chat; it is now a file, a guard, and a test.

THE SPIKE, pre-registered as "if Playwright also gets 403 the relay is dead": it is
not, but only headed. Headless Chrome is 403 everywhere (Cloudflare challenge on
DefiLlama, outright refusal on BLS); the installed Chrome with a window gets
DefiLlama (370 protocols, the same __NEXT_DATA__ the hand-carry reads) and all three
BLS pages. CryptoRank is 403 from every route tried this month and leaves B. Headed
means an interactive session: the nightly task must run when the desktop is logged
on and unlocked, which is a scheduling constraint B did not have on paper. Recorded
in the brief under item B; B itself is not started.

Suite 865. v0.32.8 deployed to the VPS (the guard is inert there; the tree matches).

## 2026-09-25 — v0.32.9: THE TZ CLAIM, CORRECTED A SECOND TIME; A DEAD FIELD REMOVED

While fixing "the heartbeat is at 18:00 UTC" I wrote "the digest is the TZ check". It
is not: the digest window is Date.UTC + getUTCHours, and nothing under src/ calls a
local-time Date method (the toLocaleString hits are number formatting). TZ=UTC in the
unit guards code that does not exist yet; no message the bot sends can confirm or
refute it. Fixture 72 asserts the property that makes TZ irrelevant, which is the
only honest form of "verified". The lesson is one line: a correction is a claim too,
and I checked the second one less carefully than the first because it was a
correction. Results for the record: first VPS heartbeat stamped 09:42:39Z (31 s
after the 24h mark — interval-based, as now documented); the digest for the 25th
began evaluating at 18:00Z. Delivery of both: operator to confirm.

Also: `[outcomes][OPERATOR] field '__movePct' … DISCARDED` fired once per boot on the
VPS — twice today across the two restarts, never in the desktop's recent log because
that process had not restarted in weeks. pump.js supplied it since v0.8.0 and nothing
ever read it. Removed at the supplier rather than silenced in NOT_PERSISTED: a field
nothing reads is not transient, it is dead.

## 2026-09-26 — v0.32.10: THE BLOCKSCOUT WINDOW IS AN HOUR; I READ "TIME LEFT" AS "LENGTH"

Overnight, base whale checks ran exactly ten, hit a 429, backed off 53 minutes, ran
ten, hit a 429 — fifteen times. The v0.32.7 budget (9 per 5 min) was built on one
reading of x-ratelimit-reset ≈ 300 000 ms, taken as the window length. It is the
time LEFT in the window; a later reading said 2 118 690. The window is an hour, the
limit is ten. Budget is now 9 per 3600 s, and every Blockscout response's headers are
read: remaining 0 pauses the source until the server's reset without waiting for a
429 to teach it. 22 base tokens cycle in ~2.5 h on the free tier. A Blockscout API
key would change that; that is an account, the operator's.

The class: a header read once is a sample, not a spec. The v0.32.7 note already said
"a route tested with one call is tested for reachability, not rate"; this is the
same mistake one level down — the rate was measured, but from one sample of a
countdown. Read a rate limit twice, minutes apart, before writing a number into code.

Also: `operatorLines` (the diet's operator-audience rendering field) warned once per
boot as "not in the row whitelist"; declared transient. And a note on the digest:
`lastDigestDay` stays on the last day a digest was SENT, so an empty day logs
"nothing to report" once per poll from 18:00 UTC to midnight — pre-existing on the
desktop, by design ("heartbeat still carries liveness"), left alone.

## 2026-09-29 — v0.33.0: HYPERLIQUID — LISTINGS, FUNDING, OPEN INTEREST

Operator asked for perp-DEX coverage, Hyperliquid only for now. New module
src/sources/perp/hyperliquid.js, one POST per minute (metaAndAssetCtxs), source
PERPDEX so it is not mislabelled as an exchange spot book. Fixture 73.

WHAT THE BOT COVERED BEFORE, established by reading, not remembering: perp LISTING
announcements from Binance/OKX/Bybit/Bitget/KuCoin (38 delivered in 30 days — found in
state.lastAlert, NOT in outcomes, because announcement facts carry no track and never
become rows; "zero PERP rows" nearly got reported as "zero perp alerts"); funding
extremes and OI confirmation on Binance USDT perps only; the OI-drop cascade on five
Binance majors. Nothing reads perp PRICES — pump/dump/volume are spot tickers.

DESIGN, each choice borrowed from a lesson already paid for:
- LISTINGS diff the live market list against a baseline PERSISTED in state
  (st.hlMarkets). listings.js keeps its baseline in memory and re-baselines on every
  restart, so a listing that lands while the bot is down is lost — six chances on
  2026-09-25. The CEX path still has that gap; this one does not. Queued: move
  listings.js and the announcement `seen` map to persisted baselines too.
- FUNDING is hourly on Hyperliquid. The floor is Binance's CONVERTED (0.5%/8h =
  0.0625%/h), not a new number; the market's own 90d p99 on top (2160 hourly records,
  5 pages, cached 7d); fundingDecision reused so a parked extreme fires once; a $1M
  notional OI floor. Live at deploy: 0 candidates (top |f| 0.034%/h; APEX's own p99
  0.040%/h, so the floor governs). Quiet by design — volume is bounded by the floor.
- OI has no borrowable threshold and Hyperliquid serves no OI history, so the
  percentile is EARNED: hourly 1h-change samples in CONTRACTS (price cannot masquerade
  as positioning), per market ≥$2M notional (99 at deploy). A market pushes only with
  168 samples (7 days) of its own; before that, crossings go to the digest pool as
  "would have fired". First OI pushes possible from ~2026-10-06. New FACT type OI with
  a declared route.
- Executability reads Hyperliquid's l2Book (POST, object levels); outcomes can price a
  hyperliquid track via allMids, so listing/funding/OI rows are scoreable. Hyperliquid
  FUNDING rows share the FUNDING type with Binance in module stats; the track's
  exchange separates them when that matters.

NOT covered, by decision: HIP-3 builder-deployed exchanges (10 today, mostly equities
and commodities, which the classifier would drop anyway), other perp DEXs (Aster,
Lighter, edgeX, dYdX, Paradex, GMX — all reachable from the VPS, 2026-09-26 probe),
perp price moves on any venue.

## 2026-10-01 — v0.33.1: MACRO MESSAGES IN FULL NAMES AND PLAIN LANGUAGE (Cowork brief)

Every macro stage now renders through one pure builder, macroMessage(ev, stage, ctx),
and the public rendering carries the FULL NAME of the event plus one plain sentence
saying what the number IS. "NFP in ~24h — 2026-10-02 08:30 ET (12:30 UTC)" became:

    📊 TOMORROW · Non-Farm Payrolls (US jobs report)
    Fri 2 Oct · 12:30 UTC · 08:30 ET
    How many jobs the US added last month, plus the unemployment rate — the Fed's
    main labour-market input.
    Prior: not entered · consensus: not entered
    Date verified against the official schedule on 2026-09-25.

The calendar file carries `name` and `plain` on all 22 events (added on the VPS and
the desktop copy, identical checksums); KIND_NAMES / KIND_PLAIN in macro.js are the
fallback so an event added without them still renders in full. `prior`, `consensus`
and `consensusAsOf` are the operator's to enter, dated; absent reads "not entered".
Nothing scrapes or guesses a number — and the T+5m line now says so: "actual figure:
not fetched by this bot (the reaction is measured, the print is not)". The old line
promised "figure follows at T+30m if available" and nothing ever fetched one.

THE LINT MOVED HOME. Fixture 30's DIRECTION/FREQ/EVIDENCE regexes lived inline in the
fixture and linted SOURCE strings only; `plain` is prose arriving from a DATA file,
so the same rules had to reach it without a second copy of the regex. They now live
in core/prose-lint.js, used by fixture 30 (which also lints the live calendar's
name/plain and plants "Soft print → cut odds rise → BTC bid" to prove it fires) and by
macro.js at render time: a `plain` that fails never renders — the built-in sentence
does, and the operator hears once per boot. "frequently" joined the FREQ list; it was
the word the old T-60m line used ("the first move frequently reverses" — a frequency
claim with no sample, plus "consider reducing", an instruction). Both gone; the
hand-entered FOMC note with the same claim renders to the operator only.

The second CPI path (cpi.js, its own schedule) said "US CPI", "CPI days", "YoY/MoM";
all full names now, and the CAL:CPI label is "US INFLATION PRINT". Fixture 74 renders
every kind through every stage with and without the calendar fields and asserts: full
name in the title, no bare abbreviation anywhere in the public rendering including the
header (the abbreviation may appear once, in parentheses), ≤6 lines / ≤420 chars,
lint-clean, operator ⊇ public, and that a directional `plain` falls back.

First live rendering in the new shape: NFP T-24h on 2026-10-01 at 12:30 UTC.

## 2026-10-01 — v0.33.2: THE HEARTBEAT WAS UNDELIVERABLE FOR TEN HOURS, BECAUSE OF WHAT IT WAS SAYING

Found by the v0.33.1 deploy: the first poll after restart logged "[telegram][OPERATOR]
broadcast: 0/1 sends succeeded", and bot.log held 574 of them since 09:45Z — one per
poll, because a heartbeat that fails is retried every cycle. The cause was one line:
"Sourced firing: … 🚨 coverage horizon 13d < 14d — listed events run out before the
…". Messages go out as HTML; Telegram read "< 14d" as a tag and refused the whole
message: "can't parse entities: Unsupported start tag". The line appeared the moment
the unlock index's coverage horizon dropped under 14 days — the reminder that the
index needs refreshing was itself the thing that made the heartbeat undeliverable.
The last heartbeat that landed was 2026-09-30T09:46Z; nothing in the channel or DM
said anything was wrong, because the message that would have said so was the one
failing. The "0/1 sends" line was on disk from the first failure; the deploy was
the first time anyone read the log at the right minute.

Fix is structural, not textual: safeHtml() in core/telegram.js escapes every '<' that
does not open one of OUR tags (<b> <i> <a href> <code> <pre> <u> <s> and closers),
applied inside tg() — the one function every sendMessage and editMessageText passes
through — so no renderer has to remember it and the next "<" in a reason string, a
symbol or a threshold cannot repeat this. Fixture 75, including the live heartbeat
built from state and escaped. The reminder line keeps its wording; it now arrives.

THE CLASS, named: a liveness message that depends on its own content being
well-formed is not a liveness message. The heartbeat exists to make silence
falsifiable; a heartbeat that can be silenced by a character in one of its lines
fails at exactly the moment it has something to say. The escape at the exit is the
fix; the lesson is that the delivery layer must not trust the rendering layer.

AND THE CHORE IS DUE: "coverage horizon 13d < 14d" is RECURRING CHORE 1 (NEXT-SESSION.md),
the unlock-index refresh via the browser pane. Not done in this session; the first
delivered heartbeat after this deploy will say so, legibly.

## 2026-10-01 — v0.33.4: INDEX REFRESH (RECURRING CHORE 1) — AND THE RE-INGEST DROPPED A ROW'S HISTORY

The heartbeat's "coverage horizon 13d < 14d" was right (and undeliverable, v0.33.2).
Refreshed the same evening, by a NEW ROUTE: the installed Chrome driven by Playwright,
HEADED, from the desktop (radar-relay/fetch-defillama.mjs) — 370 protocols, generated
19:04Z, 8.9 MB raw with a sha256 sidecar — then the bot's OWN trim() over the VPS's
keep-set, then the file to the VPS. No base64 slices, no browser-pane transcription,
same output schema as fetch-unlock-index.js. The pane route in NEXT-SESSION.md stays
documented as the fallback; this one takes two minutes and cannot mistype a byte.

RESULT: 49 protocols (same set), 522 events, horizon 13.0d → 29.8d. Fourteen sourced
rows that had gone "no future event" (MAV, ZK, H, L3, REZ, ACX, ZORA, KAITO, WAL, XPL,
ASTER, FF, SOLV, RE) regain an October cliff. YB, FXN, LISTA have no listed event in
the window; HOOK, RLS, SCR, TAIKO are not on DefiLlama at all (unchanged).

RE-INGEST (30 sourced rows through promote-unlock.js): all clean. CFG LOGGED → STANDARD,
exactly as the floor's own basis note predicted ("sits exactly AT the floor — a
re-ingest would default it STANDARD"). Floor re-derived 0.0585 → 0.0587 (n 30) and
re-recorded; CFG's median 0.0585 is now just under it again, so the NEXT re-ingest
flips it back — a row on the floor flips with the floor. L3 and REZ flagged "index
dates MOVED, re-run": both re-run against eth.blockscout.com (which allows 180 calls
per window from the VPS — the base instance allows 10; per-instance limits) and
re-stamped. REZ: 0/4 cliffs cluster, still index-contradicted. L3: 1/4 (the 2026-07-30
cliff at 15.95x/193 recipients), 2,367 claimants on 100% of days — still a stream.

THE LOSS, caught by the suite an hour later on the desktop, not on the VPS: the sourced
re-ingest rebuilt ORDER through sourceRow() and DROPPED tierHistory — the 2026-09-17
tier correction with its grid, margins and retracted spec. sourceRow writes tierHistory
only when a VERIFIED row is being corrected; a plain sourced row carrying one from an
earlier correction got a fresh row with none. Restored from the pre-chore copy (kept
at /tmp/chore/unlocks.pre.json for exactly this), then fixed where it belongs: a
sourced row keeps its tierHistory through every re-ingest, fixture beside it. History
is a property of the row, not of the snapshot that rebuilt it.

Two lessons for the chore text: (1) keep a pre-chore copy of unlocks.json and diff
KEYS, not just stages and dates — the diff I ran first compared six fields and said
"23 changes, all expected"; (2) run the suite on the VPS tree BEFORE the restart, not
only on the desktop after the scp back. Both added to RECURRING CHORE 1.

## 2026-10-04 — QUEUED: THE PRINT BESIDE THE REACTION (small, not urgent)

The first full-words macro message (NFP T+5m, 2026-10-02 12:35Z) carried the reaction
(BTC +0.25% · ETH +0.11%) and said honestly that the print was not fetched. The print
is the number a reader most wants next to the move. Operator review asked for it.

FOUND WHILE CHECKING: src/sources/calendar/cpi.js — its own CPI schedule, T-24h/T-1h
reminders, and fetchCpiNumbers() against api.bls.gov — is DEAD CODE. pollCpi is not
in index.js's pollAll and never has been since macro.js took over the calendar; no
CAL:CPI stamp exists in state.lastAlert. So "actual figure: not fetched by this bot"
is accurate, and the BLS fetch that would make it untrue already exists, unused.

TESTED 2026-10-04 from the VPS, no key: api.bls.gov v2 answers CES0000000001 (total
nonfarm, level — the headline is the month-on-month CHANGE: Sep 159,044 − Aug 159,015
= +29k), LNS14000000 (unemployment rate, Sep 4.2%, Aug 4.1%) and CUSR0000SA0 (CPI,
seasonally adjusted). Keyless v2 is limited to 25 queries/day — enough at one retry
every 5 min for an hour after a release, not enough for retrying all day.

THE ITEM: for NFP and CPI (BLS-published), fetch the print after release and put it
in the T+30m message ("Non-Farm Payrolls: +29k · unemployment 4.2% (prior 4.1%)").
If the figure is not yet published at T+30m, say so, and post nothing later — no
second message, the T+30m line carries whatever was known. PPI is DIGEST tier and
can share the fetch. PCE is BEA (keyed API) and FOMC has no keyless source; both
keep "not fetched". Reuse fetchCpiNumbers' period logic, then DELETE cpi.js rather
than leave a second CPI schedule that can drift from the calendar (it already had the
right dates while the calendar had wrong ones — two sources of truth, one wrong).
Fixtures: the headline is a CHANGE for NFP and a RATE for CPI (an NFP message that
prints 159,044 is the bug to prevent); a missing print renders as "not yet published
at T+Nm", never as zero; the 25/day cap is respected. Respect the first-estimate
caveat: NFP is revised twice; the message says "first estimate".

THE FIXTURE, specified (operator review 2026-10-04): feed TWO REAL CONSECUTIVE LEVELS —
CES0000000001 Aug 159015, Sep 159044 — and assert the rendered headline is "+29k". A
check that a number appears passes with 159,044; this one cannot. Same units-rule
family as pressure_vs_book against ADV. Mutation: swap the two months and assert
"-29k"; feed only one month and assert "not yet published", not a figure.

AND THE DELETION IS NOT OPTIONAL: the dead cpi.js had the right dates while the live
calendar had the wrong ones, and nothing compared them. A second hand-kept schedule
nothing reads is right only by luck; the next drift goes the other way and someone
revives it "because it already has the schedule". Reuse the period logic, delete the
file, and let the calendar verifier remain the only thing that checks dates.

Before the 14 Oct CPI if a session happens to be open; otherwise the CPI renders as
NFP did, honestly without the figure.

## 2026-10-06 — v0.33.5: THE UPBIT NOTICE DETECTOR HAD DRIFTED TWICE, AND THE LOG THAT SAW IT COULD NOT SAY SO

Operator: "a new listing on Upbit, my bot didn't catch it, others already announced it."
Numeraire (NMR), notice 6642 at 11:36:26Z, "뉴메레르(NMR) KRW, USDT 마켓 디지털 자산 추가".
The notice detector read it and skipped it; the market-list detector alerted when trading
opened at 11:40:57Z — 4.5 minutes behind every channel reading the notice.

THE DRIFT. Upbit titles a KRW market added to a coin it already lists as "X 마켓 디지털
자산 추가"; the pattern knew only "마켓 추가" with nothing between. Seven skipped since
25 Jul (NMR, BFC, NCT, LIT, CRV, PROM, MORPHO); KMNO and EUL matched only by accident,
through "추가" in their amendment suffix. And warnings had drifted identically: Upbit
writes "거래 유의 종목 지정" (spaces), the pattern wanted "유의종목 지정" — BLAST, SOPH,
EGLD and INJ designations never alerted (no stamp in state.lastAlert). Plus a form the
bot never knew: "유의 촉구 안내" (call for caution, SAND, HBAR).

PART 1 — DID THE LOG SEE IT? Yes, and could not say so. The announcement poller also
reads Upbit and logged every one of these as unclassified — under the shape "<sym>",
because shapeOf stripped every non-ASCII character: a Korean title collapsed to its one
Latin token ("KRW"). Six sightings, Upbit and Bithumb merged, one example kept (LIT's);
a Korean title with no Latin token outside parentheses became "" and was not recorded
at all. The heartbeat line read "Unclassified announcements: 209 shapes · 21 recurring ·
7 seen 24h · ⚠️ review: node review-unclassified.js" — and that ⚠️ has been on since
2026-08-18, when recurring first reached 5. A flag that is always on is not a flag.
Nothing in the line could distinguish "seven missed Upbit listings" from venue noise.

FIXES. (1) classifyUpbitNotice(): one pure classifier — LIST, MARKET_ADD, DELIST, WARN,
WARN_FOLLOWUP (released/extended: not a new warning), CAUTION — matched on the title
with its trailing "(… 안내)" amendment suffix peeled off (balanced, so a nested
"(헤미(HEMI) 거래지원 취소 안내)" comes off whole). Over 100 real trade notices: 98 matched
before CAUTION was added, 100 after. (2) MARKET_ADD renders "Upbit adds a KRW market for
NMR (Numeraire)" — the coin is already on Upbit; and the market-list detector now says
the same when a KNOWN ticker gains a quote. (3) Amendments: Upbit edits IN PLACE (same
id, new title, later listed_at — 6450 KMNO, 6560 REZ, 6580 PYUSD), so id-dedupe already
prevents a second alert; a NEW-id amendment for a ticker already announced is skipped and
logged; one for a ticker the bot never announced is sent (still news here); a
cancellation suffix is never treated as harmless. (4) An Upbit TRADING notice that
matches nothing is logged as "[UPBIT_TRADE_UNMATCHED] …" — its own shape — and the
heartbeat names it with 🚨 and the title, separate from the always-on review flag.
(5) shapeOf keeps Unicode letters and folds "이름(TICKER)" into one placeholder, so the
seven become two readable shapes ("<sym> <sym> 마켓 디지털 자산 추가", one per market set)
instead of one "<sym>". Old collapsed rows stay in the file and age out.

PART 4 — CADENCE, measured from the VPS against api-manager.upbit.com (Cloudflare,
cache-control max-age=1): 1/s → 429 after 11; 1 per 3 s → 429 at the 14th; 1 per 5 s →
24/24 over 2 min; 1 per 10 s → 12/12. ≈12 requests per minute per IP. Notices now poll
every 15 s on their OWN timer (4/min, a third of the budget; announcements.js also reads
this feed every 10 min), started after the bot, never in --once, backing off 60 s on a
429. Every other poller is unchanged, including the Upbit market list (120 s). From a
2-minute worst case to 15 s.

NOT DONE, worth knowing: an IN-PLACE cancellation (HEMI, 6558: listing announced, then the
same notice edited to "(헤미(HEMI) 거래지원 취소 안내)") is never re-read, because the id
is already seen. Detecting it means tracking listed_at per id. Queued, small.
Fixture 77 (31 checks at runtime: 972 → 1003); suite 1003.

## 2026-10-06 — v0.33.6: COINBASE, AND A BOOT GATE FOR THE CLAIM IT WAS MISSING

Coinbase sat in LISTING_TIER1 ("a listing here reprices the asset globally — push
immediately") while nothing polled Coinbase. A tier-1 entry with no source behind it is
a coverage claim that reads as coverage. Now: src/sources/cex/coinbase.js, and a FIFTH
boot gate, checkVenueCollectors — every tier-1 venue must name its collector file, a
host string proving the file reads that venue, the poll function index.js calls and,
where configurable, the config that includes it. Before this version the gate fails on
coinbase; fixture 78 proves that state fails. preflight's banner is "five gates OK".

SOURCE, tested from the VPS like the Step 2 smoke test: api.exchange.coinbase.com/
products — 200 on IPv4 and IPv6, identical 354 KB bodies, 839 products (512 online, 327
delisted). Cloudflare-cached, max-age=5. Rate: every 1 s ×20, 0.5 s ×30, 0.2 s ×40,
0.1 s ×40 — all 200, no limit reached at 10 req/s (Coinbase documents 10/s for public
endpoints). INTERVAL: 60 s in the existing poll loop. [CORRECTED in v0.33.7 — the
bandwidth figures first written here (354 KB a call, ≈510 MB/day) were the UNCOMPRESSED
size; Node's fetch sends accept-encoding gzip and the list is ~26 KB on the wire. See the
v0.33.7 entry for the measured numbers and the reasoning that is actually true.]

STAGES. A new product in auction / post-only / limit-only (or not yet enabled) →
"Coinbase is opening a market for X (limit-only stage)"; its move to full trading EDITS
that thread ("Full trading open from HH:MM UTC"); online → delisted is one delisting
fact; a coin already on Coinbase gaining a crypto or USD quote → "Coinbase adds a USD
market for X", never "lists"; GBP/EUR/INR/… skipped unless the base is new. LIMIT-ONLY
IS NOT ONLY A LAUNCH STAGE: 20 established products sat in it on the day (stablecoin
crosses, INR pairs, SYND-USD), so stage alerts fire for NEW products only; an old
limit-only product going full is edit-or-log, never a fresh alert. Baseline persisted
(st.coinbase) — a restart cannot swallow a listing. Fixture 78, from 7 real, unmodified
products saved in fixtures/; the single simulated change is SYND-USD's limit_only →
false for the full-trading step.

THE FLAG LESSON (operator, 2026-10-06), recorded as a rule: the unclassified-announcements
⚠️ had been on since 2026-08-18, when "recurring ≥ 5" was first crossed, and a flag that
is always on reads exactly like one that is off — nobody reads it on day 49. ANY WARNING
FLAG SHOULD BE KEYED TO NEW ITEMS SINCE THE LAST REVIEW, not to a running total crossing a
threshold once. "21 recurring shapes" says nothing; "3 new shapes since your last review
(e.g. …)" says what to look at, and goes quiet when reviewed. The v0.33.5 Upbit 🚨 is the
first flag built that way (unmatched trading notices in the last 24 h, with the title);
the unclassified ⚠️ itself still counts a total — QUEUED: key it to a review stamp
(review-unclassified.js writes one, as review-exclusions.js already does for the
exclusions line) and list the new shapes by name.

## 2026-10-06 — v0.33.7: COINBASE BANDWIDTH CORRECTED, CONDITIONAL FETCH ADDED, AND WHY IT RARELY FIRES

Operator correction: 354 KB is the uncompressed size. MEASURED from the VPS:
  identity  353,803 bytes on the wire
  gzip       25,858 bytes on the wire (content-encoding gzip; Node's fetch sends
             "accept-encoding: gzip, deflate" — checked against a local echo server)
  ETag       weak, e.g. W/"6502-ktP4…"; If-None-Match with it → HTTP 304, 0 bytes;
             Node's fetch sees status 304, res.ok false, empty body.
So 60 s polling costs ≈26 KB × 1,440 ≈ 37 MB/day, not ≈510 MB. Bandwidth is not a
constraint at any sensible interval (15 s would be ≈150 MB/day).

ADDED: the last ETag is stored WITH the products it describes (st.coinbase.etag), sent as
If-None-Match, and a 304 is a SUCCESSFUL look — the pulse is noted, so feedWasLooking stays
true; no diff, no warning, state untouched. A 503 is still a failure (logged, no pulse).
coinbaseCycle() is the testable core; fixture 78 runs 200 → 304 → 200 → 503 against a
stub and proves the third response diffs against the STORED baseline, not the 304.

WHY IT RARELY FIRES, measured the same evening: two bodies 8 s apart had the SAME 839
product ids and NO field changed in any product — only the ORDER differed. Coinbase
returns the list in varying order, so the ETag changes on almost every response:
  60 s conditional polls  0 of 6 were 304
   5 s conditional polls  0 of 12 were 304
  immediately after a 200, inside the 5 s CDN window: 304
The ETag path is correct and harmless; today it saves almost nothing at 60 s, and it pays
off by itself the day Coinbase orders the list stably. The diff is keyed by product id,
so the reordering cannot produce a false event (checked: self-diff of a reordered real
list is empty).

THE INTERVAL, with reasoning that is true: 60 s, unchanged. Neither the rate limit (no
429 at 10 req/s) nor bandwidth (≈37 MB/day) binds. It is 60 s because that is the
existing poll loop — no separate timer — and because a Coinbase opening is seen in its
pre-trading stage, which is itself the lead time; the move to full trading edits that
message. If seconds turn out to matter here as they do for Upbit notices, 15 s costs
≈150 MB/day and needs only its own timer (the Upbit pattern).

## 2026-10-07 — v0.33.8: COINBASE TRUNCATION GUARD AT THE PRODUCTION FLOOR

Operator: the fixtures lowered the under-100 guard to fit 7 products; test the real floor.
Doing so showed the guard protected the wrong thing. A missing product is never read as
delisted (only status "delisted" is), so a short list cannot produce mass delistings —
but a short list ABOVE the floor (150 of 839) would have been ACCEPTED, overwritten the
baseline, and made the next full list announce 689 "new" coins (fixture 78 mutation,
exact). Now two parts: the absolute floor (100), and a list that shrank more than 10%
against the stored baseline is refused ("shrank from 839 to 150 — treated as truncated,
baseline kept"). Coinbase does not remove products; delisted ones stay listed. Fixture
78 at the production floor, 839 shape-cloned real products: 50 and 150 are failed looks
(warning, no events, no pulse, baseline and ETag unchanged), the next full list diffs to
zero events. Suite 1035.

## 2026-10-07 — v0.33.9: THE WATCH TESTS THE WINDOW TOTAL; THE DETECTOR'S FLOOR IS A MEDIAN; ENA'S SEPTEMBER VOIDED

Both from the 2026-10-07 ENA report (October window: 0x54B8 paid 9.63M on the 5th and
186.39M on the 6th to 26 recipients, after 395.5M arrived from 0xdeDc; 0xA7eE has done
nothing since 1 Sep; the schedule resumed on the original wallet, not migrated, not
stopped — and one month cannot say whether 16x is the old schedule, a batch, or a new
one). Three changes, each demonstrated by a fixture against the real figures, none
re-promoting anything.

1. cadenceDecision, single-wallet: CONFIRM when the WINDOW TOTAL >= 50% of the mean, not
   the largest day. ENA 2026-09 paid 15,539,489 over five days (1.80M · 5.15M · 3.67M ·
   4.60M · 0.32M) against a 12.07M mean — 1.29x — and was DEMOTED because no single day
   reached 6.03M. The message claims a monthly distribution; the T+3 line already sums
   the window; the test now tests the same quantity. Fixture 79: the real September
   window CONFIRMs at ratio 1.288 under the new rule and DEMOTEs with largestSeen
   5,148,798 under `rule: 'peak-day'` (kept for exactly this demonstration); the
   day-level figures stay on the stamp (days, peakDay, peakAmount, peakRatio). UNITS,
   stated rather than hidden: the spec mean is PEAK-DAY-derived, so total/mean reads
   >= the old peak/mean every month (August's five-day window is 1.201 against a peak
   ratio of 1.103). The verdict is therefore strictly more permissive, never less; and
   driftStatus reads peakRatio where the stamp carries it, so the units shift is not
   read as drift. QUEUED: derive meanAmount from window totals at the next spec
   derivation, then retire peakRatio. EIGEN's family path already summed per-wallet
   peaks and is byte-identical under both rules.

2. detect-cadence significance floor: 10% of the MEDIAN of the top-k days (k = months in
   the span, >= 4), not 10% of the single largest day. The soft spot logged 2026-09-08
   became blocking on 2026-10-06: the 186M day lifted the floor to 18,638,786 and the
   13-month metronome read INSUFFICIENT (3 months cleared it). Fixture 80, on the real
   14 months (fixtures/ena-0x54B8-outflows-2026-10-07.json, 62 days): old floor →
   INSUFFICIENT/3; new floor 1,302,282 → FIXED-DAY, day 6, 14 consecutive months, verdict
   DAY-STABLE-AMOUNT-UNSTABLE (cv 1.84, emissions 5.1M..186.4M) — which is the TRUE
   reading: the day held, the amount did not. The same data through September gives
   CADENCE, 13 months, mean 11,972,127 — the recorded spec to the token. `now` is now
   injectable; "the run must be current" used the wall clock, which would have rotted
   every fixture built on real dates.

3. ENA 2026-09 DEMOTE voided through annotate-verdict.js, reason "rule artifact: peak-day
   test on a multi-day payout; window total 15.54M = 1.29x mean". The original stays in
   data/verdict-annotations.json. The void clears demotions.ENA (the tool's existing
   semantics, as for ORDER on 09-13), so the row stands as it was before 12 Sep —
   verified, same spec, no new promotion — and the poller re-scores September under the
   corrected rule on its next pass. Deployed BEFORE the void on purpose: voided first,
   the running bot would have re-derived September under the old rule within a minute
   and demoted it again.

4. October: not pre-empted. The window closes 2026-10-09; the watch scores it on the
   10th under the corrected rule — the total (~196M) CONFIRMs and driftStatus flags the
   peak ratio (~15x). That is the right outcome: the schedule paid, the amount changed
   enormously, and a human decides what it means. Report what the 10th produces.

## 2026-10-09 — v0.33.11: COINBASE TITLES LIKE EVERY OTHER VENUE; THREE LIVE FIXTURES THAT HAD FROZEN A DATE

Operator: the Coinbase listing read "Coinbase is opening a market for WHUF (cancel-only
stage)" while every other venue reads "🆕 LISTING · X on VENUE". Now "🆕 LISTING · WHUF on
COINBASE — USD market" with the stage as the first line ("Not trading yet: cancel-only
stage · orders can only be cancelled"), "Now trading on Coinbase" for a product first
seen online. (WHUF was the detector's first catch — in cancel-only, before MEXC listed it.)

v0.33.10 was tagged and REFUSED by the VPS suite — the rule "suite on the VPS before
restart" earned its keep. Three LIVE fixtures read the real cadence state and asserted
September's: "ENA is under an active DEMOTE", "re-promoting ENA is REFUSED today", "the
annotation log reports ORDER (latest)". The 2026-10-07 void changed all three, and the
desktop suite passed only because its data/ copy was stale. Same class as the coveredTo
fixture on 2026-10-01: a live-shaped fixture that pins a date's state fails on progress.
Rewritten as rules — the gate's answer must agree with whatever the live state is (an
active DEMOTE refuses; none means nothing to satisfy AND the log names who cleared it);
the real September case is frozen as its own fixture so it keeps proving the refusal;
the log check asserts append-only permanence (ORDER and ENA both present, every entry
with a reason and its original) and names the latest, whichever that is. The desktop
data/ copy of cadence-watch.json, verdict-annotations.json and cadence-report.json was
pulled from the VPS first, so the desktop reproduced the failure before the fix.
v0.33.10's tag stays on its untested commit; 0.33.11 is the tree that shipped.

## 2026-10-10 — v0.33.12: FORWARD STAGES CARRY "LAST WINDOW PAID" WHEN THE LAST CONFIRMED WINDOW LEFT THE BAND

Forward unlock stages (T-14/T-7/T-3/T-0) of a cadence row add one public line when the
last CONFIRMED window's ratio is outside the row's tolerance band (the row's own
`tolerance`, ±25% when unset): "last window paid <windowTotal> (<ratio>×)". It is the
stamp's own figures as the verdict recorded them — no re-derivation, no change to the
spec, no directional claim. Inside the band the line is absent (the mean already says it).
Only CONFIRM stamps count; T+3 does not carry it (the retrospective line reports what
moved). The watch state is loaded once per poll and the row's months map is handed to
`verifiedMessage` / `renderFact` (ctx.months), so the builder stays pure. Fixture 81:
ENA's real October stamp → "last window paid 207,259,731 (17.17×)" at every forward
lead, 4 public lines; EIGEN's 0.976 inside ±13% → nothing; EIGEN at 1.14 would carry
it from familyTotal; a later DEMOTE is not "the last window"; latest CONFIRM by month
key, not object order. ENA's next forward stage is T-14 on 2026-10-23 for 2026-11-06.

## 2026-10-10 — v0.33.13: THE LINE REFUSES A PEAK-DAY STAMP

v0.33.12's read-only render against the live state showed MOVE at T-14 carrying "last
window paid 19,376,705 (2.05×)" — MOVE's only stamp is September's, written under the
peak-day rule before v0.33.9: `amount` is a peak day and there is no windowTotal. The
first version fell back to `amount`, so "window paid" labelled a peak day. Units
mislabel, the ambiguous case: refused, not approximated. A single-wallet row now
requires windowTotal on the stamp (every stamp the window-total rule writes has it);
a family row reads familyTotal, the quantity its verdict tests. Fixture 81 freezes
MOVE's real September stamp as the refusal and the same stamp with the rule's fields
as the carry. MOVE's October verdict (expectDay 9, scored by ~13 Oct) will be the
first stamp that can produce the line for it. Live after 0.33.13: ENA carries
207,259,731 (17.17×); EIGEN (last CONFIRM 0.925, inside ±13%) and MOVE do not.

## 2026-10-21 — DECISION: FIRST PAID DEPENDENCY (twitterapi.io, cap $40/month)

Operator-approved 2026-10-21: twitterapi.io for the builder-follows module, capped at
$40 per month. The first paid dependency in the project. The cap lives in
builder-follows.json (capUsd, approved) and is enforced in code, not by reminder:
every call is metered at the MEASURED price before it is made, a call that would cross
the cap is never made, 80% sends one operator DM per month, and at 100% the module stops
until the month rolls and the heartbeat says so with the resume date. A config without
capUsd or approved does not run. Raising the cap is an operator decision recorded here.

## 2026-10-22 — v0.34.0: BUILDER FOLLOWS (deployed dormant: no key on the VPS yet)

When a watched X account follows a FRESH account (≤90 days old OR ≤5,000 followers,
declared constants with basis lines), post it as a FACT:
"👀 FOLLOW · @toly followed @newproject" / "Account 3 days old · 412 followers" /
"<bio, 100 chars> · <website>". Everything else is recorded only
(data/builder-follows.jsonl). A second watched account following the same fresh account
within 7 days EDITS the original ("also followed by @mert, seen 2h later"); never a
second alert. Lint adds "backed by", "backing", "endorsed", "invested"
(prose-lint.js followProblems, wired as the module's classifier in routes.js EMITTERS).

MEASURED FROM THE VPS, 2026-10-21: api.twitterapi.io answers on IPv4 (188.114.96.3) and
IPv6 (2a06:98c1:3120::3) in ~0.11 s, Cloudflare-fronted. No key: HTTP 403 "API key
required". A rejected key: HTTP 401 {"error":"Unauthorized","message":"API key is
invalid"} (fixture 82's 401 case is that body). NOT MEASURED: the per-call cost.
TWITTERAPI_KEY is not in the VPS .env, so no billed call could be made. Documented
figures: followings at pageSize 20 = 3 credits each = 60 credits = $0.0006 (the
per-call minimum); 200 = 1 credit each = 200 credits; batch_info_by_ids 18 credits per
user under 100; 100,000 credits = $1. At 60 credits, hourly looks at 20 accounts are
~$8.93 for a 31-day month. The pricing page also lists "List function calls: 150
credits per call (effective October 1st)"; if that applies to followings, ~$22.3/month.
Both under the cap; the measurement decides which.

PRICE IS MEASURED, NOT TYPED IN. With a key and no data/twitterapi-price.json, the first
cycle reads the credit balance, makes each call type twice with a balance read after
each, and requires both deltas to agree (each delta = the call + one balance read; the
balance read's own cost is measured first). Disagreement refuses the measurement
(retried daily) rather than averaging it; no price file means no polling. The
measurement's own spend is metered. The log line "[follows] price MEASURED: …" and the
heartbeat's "price N credits/call (measured DATE)" report the figures.

Design calls the spec left open, made and stated:
- Handles change; followings takes only a handle. Accounts are keyed by numeric ID
  (resolved once via /twitter/user/info), the handle is refreshed from the ID daily
  (one batch call), and a SATURATED page is checked against the ID before anything
  alerts: a handle that now belongs to another account would otherwise show twenty
  "new" follows and alert on them. Moved handle: zero alerts, re-baseline.
- Saturated (every returned ID new) is logged, shown on the heartbeat for 24h, and the
  page is still processed. The window is not pretended complete.
- The first look per account reads 200, not 20 (once, ~200 credits each): a deeper
  baseline is what makes "re-follows: ignore" true for an account that was further down
  the list. The seen set is a union of every ID ever seen, so unfollow/re-follow of a
  known account is nothing.
- Convergence says "seen 2h later": the times are hourly detection times. X does not
  publish when a follow happened.
- An account bio that trips the lint is WITHHELD (the operator line says why), not
  quoted. A bio saying "backed by X" next to a follow would read as backing.
- A failed call is metered as billed: the conservative side of a cap.
- A fresh follow whose delivery failed stays "new" and is retried on the next look.
- Own timer (5-minute check, hourly cycle, 6 s between calls). Twenty spaced calls take
  ~2 minutes and must not stall the 60 s poll loop. lastCycleAt is persisted, so a
  restart does not re-poll and re-pay early.
- Failure (401/403 key, 429, network, every account failing): nothing committed, no
  baseline touched, flagged on the heartbeat ("🚨 source failing since …, silent by
  design"; the day's counts read "not looking", never "no new follows").

Fixture 82 (37 checks): baseline silent; one fresh follow, one alert in the spec's
words; a second watcher edits, no new alert; a position change is nothing;
established recorded only; unfollow/re-follow ignored; saturated flagged after the ID
check; a moved handle re-baselines with zero alerts; cap reached means zero requests;
a call that would cross the cap is not made; 80% DMs once; the month rolls; 401 (the
real VPS body) silent, flagged, cleared on the next good look; lint words; bio withheld;
escaping; classic and ISO dates; send failure retried once; measurement agrees →
60/200/18/18/0, disagrees → refused. The followings user objects in the fixture are the
DOCUMENTED shape: replace them with a real response once the key exists.

OPERATOR, to switch it on: add TWITTERAPI_KEY to /home/radar/market-radar/.env (fund
the account first), then `systemctl restart market-radar`. The first cycle measures the
price, resolves the twenty handles, and baselines; alerts start from the second cycle.

## 2026-10-22 — v0.34.1: THE BALANCE IS EVERY POOL (the first live price measurement read zero)

The operator added TWITTERAPI_KEY and restarted at 18:27 UTC. The first cycle's price
measurement finished at 18:28:49 and reported every call type at 0 credits: "deltas
equal" at 0 = 0. /oapi/my/info answers {"recharge_credits":1000000,
"total_bonus_credits":119408}: calls draw on the BONUS pool first, and v0.34.0 read
recharge_credits alone, which did not move. The module did NOT poll on the zero price
(checkPrice refuses a zero followings price), so nothing was resolved, baselined or
alerted and the meter stayed at 0 — but the invalid file was written to
data/twitterapi-price.json before the refusal, and the refusal held the retry off for
24 h. Same class as the gate that passes because it read nothing: an instrument reading
the one pool that cannot move.

Inference, NOT a measurement: if the bonus pool started at 120,000 (+12% on a 1,000,000
recharge), the measurement spent 592 credits, exactly 2 x (18 userInfo + 60 followings@20
+ 200 followings@200 + 18 batch) at the documented prices.

Fixed: the balance is the sum of every *credits field; a followings price of 0 is refused
inside measurePrices ("billing not observable"); the poller validates BEFORE writing; the
measurement records method: 2, and a refusal made under an older method does not hold off
the retry. Fixture 82 now feeds the real my/info shape with the bonus pool draining, and
freezes the regression (recharge_credits alone → refused, not written).

## 2026-10-22 — v0.34.2: BILLING POSTS LATE (the second live measurement read zero too)

v0.34.1 summed every credit pool and STILL read every price as 0 (refused correctly: no
polling, meter at 0). A balance watch on the VPS, one /oapi/my/info read per minute,
showed why: that measurement's charges landed after it had finished, in pieces.

  18:31  bonus 119,408   (after measurement 1)
  18:35  measurement 2 ends (8 calls), refused at 0
  18:35:52  bonus 118,834   -574
  18:36:52  bonus 118,816   -18
  18:37:52  bonus 118,816   0  (settled; a balance read costs 0)

Measurement 2 cost 592 credits, the same as measurement 1 (120,000 - 119,408, if the
bonus pool started at +12% of 1,000,000). 592 = 2 x (18 user info + 60 followings@20 +
200 followings@200 + 18 batch): the documented prices, in total. Not yet a per-type
measurement.

v0.34.2 measures in SETTLED WINDOWS: one call, then a balance read every 60 s until two
consecutive reads agree at least 3 min after the call (never settled in 20 min →
refused). Each type is measured in two windows that must agree; a 0 followings price is
refused. A balance read costs 0, shown by the settle rule itself (consecutive reads
could not agree otherwise). The measurement takes ~30 min, once, on the module's own
timer. Fixture 82 now runs it against a lagging biller shaped on the watch above
(charges post 45 s and 90 s after the call, into the bonus pool), and freezes v0.34.1's
failure: the same biller read 2 s apart gives no price and is refused.

Three measurements so far have cost 1,184 credits ($0.012) in total, all outside the
module's meter, because no price was ever accepted to meter them at. The meter starts
from the first accepted measurement, which charges its own spend.

## 2026-10-22 — v0.34.3: METER FROM THE FIRST CALL, RECONCILE DAILY (operator review of v0.34.2)

Two checks the operator asked for before the first cycle:

1. A stored price of 0 must never load. v0.34.2's checkPrice already refused the v0.34.0
   zero file (it required followings20 > 0), but only that entry: a file with a valid
   page price and userInfo 0 would have loaded and metered user lookups as free. Now
   every metered entry (followings20, followings200, userInfo, batchPerUser) must be a
   finite number > 0, or the file is "no price". Fixture: the v0.34.0 file on disk at
   boot does not load, the published price applies, and the first cycle is charged at
   it from the first call.

2. The measurement gated polling, and every restart before it completed restarted a
   ~30-minute blind window (three restarts on 2026-10-22, zero polls). Replaced:
   - The meter starts at the PUBLISHED price (60 / 200 / 18 / 18 credits), labelled
     "published, unverified" on the heartbeat, from the first call.
   - Once a day, before a cycle (~1 h after the last call, so it settles in ~1 minute),
     a SETTLED balance read (v0.34.2's logic, kept: reads 60 s apart until two agree,
     at least 3 min after the last metered call, bounded at 10 min) is compared with the
     meter over the window since the last anchor.
   - More than 20% apart: operator DM, every price scaled by drop/metered and written to
     data/twitterapi-price.json as "reconciled". Within 20%: the label becomes
     "published, reconciled ±N%". A drop over 3x the meter (bonus-credit expiry, another
     user of the key) is ANOMALOUS: DM, not adopted. A balance that rose (recharge) makes
     the window unreadable: re-anchor. Under 5,000 metered credits: too small, keep the
     anchor. In every readable window the meter is corrected UP by any shortfall.
   - measurePrices and the per-type windows are gone. The first anchor is taken at the
     second cycle, so the first cycle after a deploy polls at once.

The v0.34.0 zero file stays on the VPS and is ignored (it fails checkPrice); the first
adoption overwrites it. The three measurements of 2026-10-22 drew ~1,776 credits ($0.018)
outside the meter; the first anchor is taken after they settled, so they are in no window.

## 2026-10-22 — v0.34.4: FIRST LIVE CYCLE; A PAGE IS SATURATED ONLY IF IT CAME BACK FULL

v0.34.3 deployed 18:56 UTC; the first cycle ran 18:57:20-19:02:25: 20/20 handles resolved
to IDs, 20/20 baselined, 41 calls, 0 failures, 0 alerts. Metered 4,720 credits at the
published price (20 x 18 user info + 20 x 18 batch + 20 x 200 baseline pages), $0.05.
Heartbeat: "price 60 credits/call (published, unverified)". The reconciliation anchor is
taken at the second cycle (~19:57), the first reconciliation ~24 h after it.

The baseline showed a real shape the saturation rule had not met: @ethereum follows
nobody (0 IDs), @Pumpfun 3, @HyperliquidX 9. Their first new follow is a page where
every ID is new, which v0.34.3 would have called "saturated" (a false flag plus a
verification call). Saturation now requires a full page (at least 20 IDs).
Fixture 82: an empty baseline that makes one follow alerts once, no saturation, no
verification call.

## 2026-10-27 — BUILDER FOLLOWS EXPANSION, BUILT, AWAITING OPERATOR REVIEW (branch follows-v2, not deployed)

Operator spec 2026-10-27: every 3 hours; cursor overflow up to 10 pages; a KIND per watched
account shown as a fact about the watcher; 56 more accounts, each resolved and VERIFIED;
bio evidence quoted; lint + "partner", "partnership", "in the ecosystem", "backed"; show
the list, the spend projection and a pre-registered alert volume BEFORE deploying.

LIVE BASIS (20 accounts, hourly, 22-27 Oct): 34+ cycles all ok; 55 new follows recorded;
full days 23-26 Oct: new 10/10/15/13, alerts 6/3/2/8 (4.75/day); fresh share 42% (20 of
48); 14 of those 20 alerts were fresh by followers only (old personal accounts under 5,000
followers); about 1/day would pass "age <= 30 days". First reconciliation 25-26 Oct:
balance fell 26,208 vs 29,160 metered, ratio 0.899, agree: a page of 20 costs ~54 credits.
The bonus credits (120,000 with the top-up) ran out by 27 Oct; 993,414 purchased credits
($9.93) remain.

VERIFICATION (2026-10-23 and 27, ~1,700 credits outside the meter): /twitter/user/info for
every candidate (badge: verifiedType Business = gold organisation check; affiliation label
granted by the organisation; followers; creation date; profile site), official sites
fetched for the X handles they link. 56 accepted, pinned by numeric ID in
builder-follows.json with the evidence per account. Rejected or replaced: Arbitrum
Foundation (no account found), Aptos Foundation (@AptosFndn is a 0-follower personal
account; @AptosFoundation moved to @Aptos), @BaseEcosystem (unrelated; @buildonbase used),
Drift (@DriftProtocol, the handle drift.trade links, is SUSPENDED), @a16zcrypto (2026
squatter; the firm's site links @a16zfrontier), @leptokurtic_ (not Guy Young; @gdog97_
carries the Ethena affiliation and is followed by @ethena). Renamed: EigenLayer is
@eigencloud, Ethena is @ethena, Jito is @jito, Raydium is @Raydium, Kamino is @kamino,
Celestia is @Celestia, Multicoin is @multicoin, Dragonfly is @dragonfly. Founders without
an affiliation label, accepted on verified long-standing accounts and their bios: Rune
Christensen, CZ, Kyle Samani (bio: has left Multicoin), Arthur Hayes.

PRE-REGISTERED (recorded before go-live): 11-16 alerts/day for the 76 accounts. Basis:
lifetime follow rate (following / account age) is 8.34/day for the 20 and 26.6/day for
the 76; live ran 1.44x lifetime; fresh share 42%. 26.6 x 0.42 = 11; 26.6 x 1.44 x 0.42 =
16. Founders are ~48% of the follow rate. Rule decided in advance: over 15 alerts on each
of 3 consecutive full UTC days -> tighten the fresh-account bar (e.g. age <= 30 days),
never cap alerts. The heartbeat flags it (volumeReview).

PROJECTED SPEND at 3 h (published price; x0.899 for the reconciled figure):
  76 accounts x 8 looks x 60 credits x 31 days   1,130,880 credits   $11.31
  daily ID refresh, 76 x 18 x 31                     42,408           $0.42
  overflow allowance, 1 extra page/account/day      141,360           $1.41
  one-time: 56 baselines x 200                       11,200           $0.11
  total                                           ~1,325,848          ~$13.26 (~$11.92 reconciled)
Live has shown no overflow in 4.5 days at hourly windows. Worst case (every look hits 10
pages) is 10x the base and is stopped by the $40 cap, with the 80% DM first.

## 2026-10-27 — BUILDER FOLLOWS GOES DAILY: 76 ACCOUNTS, ONE MESSAGE A DAY (operator: ship)

Operator decisions, 2026-10-27, on top of the expansion entry above:
1. Interval once daily (13:00 UTC, the fixed slot chosen here: 14:00 WAT, 09:00 New York);
   handle-ID refresh weekly.
2. Delivery: ONE daily message listing the day's fresh follows. Convergence first
   ("@x — followed by @solana (chain), @paradigm (fund)"; a watcher from an earlier day
   carries its date: "@toly (founder, 22 Oct)"), then single follows. Six-line cap per
   entry, 3,500-character cap on the message; on overflow "+N more" in the channel and the
   full list, in chunks, to the operator DM. Facts only; the lint is unchanged and runs
   per entry and on the whole message. The per-follow alerts and the edit-the-original
   convergence path are gone. An undelivered message is kept and retried on the 5-minute
   tick for up to 20 h; a follow is never re-detected to be re-sent.
3. Kyle Samani: kind founder (it already was; his bio says he has left Multicoin).
4. Spend, on the operator's dashboard figures: $10 paid 2026-10-22, both bonuses used,
   993,410 credits left, burn 18,084 credits/day.
5. The 23 Oct report task's fixture-82 edit: the task first ran at 08:32 UTC today, stalled
   at a permission prompt without changing main, and was stopped so it could not deploy
   main in parallel with this ship. Its fixture work was done here instead: one real
   followings response (@solana, pageSize 20, ~54 credits outside the meter, captured
   09:05 UTC) is fixtures/twitterapi-followings-2026-10-27.json, and fixture 82's user
   records are now built from it. The real records carry the documented field names
   except entities: a listed website arrives as the t.co link in `url`.

SPEND PROJECTION at the observed rate, daily, 76 accounts. The 18,084/day burn was made
by the hourly 20-account schedule: 480 followings calls + one 20-user batch (360) a day,
so (18,084 - 360) / 480 = 36.9 credits per followings call.
  76 accounts x 1 look x 36.9 credits x 31 days       ~87,000 credits   $0.87
  weekly handle-ID refresh, 76 x 18 / 7 x 31           ~6,000           $0.06
  overflow allowance, 10 extra pages/day x 36.9 x 31  ~11,400           $0.11
  one-time: 56 first reads of 200 (x 36.9/60)          ~6,900           $0.07
  total                                              ~111,000 credits   ~$1.11 a month
At that rate 993,410 credits last about 9 months.
CAVEAT, recorded, not acted on: 18,084 is exactly the total drawn since the top-up
(120,000 bonus + 6,590 purchased = 126,590 credits) divided by 7 calendar days, while the
module ran ~4.6 of them; its own reconciliation measured 26,208 credits for 25-26 Oct
(~54 per followings call). On that rate the same projection is ~$1.60 a month. Both are
far under the $40 cap; the meter still charges the published price (60) until the daily
reconciliation adopts the observed one.

RE-REGISTERED (before the 76-account daily schedule went live) as FOLLOWS PER DAY in one
message: 27-38 new follows/day, of which 11-16 fresh accounts are listed. Same basis as
the expansion entry (lifetime rate 26.6/day for the 76, live 1.44x lifetime, fresh share
42%). Rule unchanged: over 15 LISTED entries on each of 3 consecutive full UTC days ->
tighten the fresh-account bar (e.g. age <= 30 days), never cap entries.

Fixture 82 now: the real-response shape and records; the daily slot; one message with one
entry; convergence across days (dated) and on the same day, listed first; a day with
nothing fresh sends nothing; 60 entries stay under the cap with "+N more" and every entry
reaches the DM's full list; the six-line cap enforced; an undelivered message retried
once; the empty-baseline (@ethereum) case restored (it had been dropped by the overflow
rewrite on the branch).

## 2026-10-29 — CORRECTION: FOMC HAS A KEYLESS SOURCE (the 2026-10-04 entry was wrong)

The 2026-10-04 entry "QUEUED: THE PRINT BESIDE THE REACTION" says "PCE is BEA (keyed API)
and FOMC has no keyless source; both keep 'not fetched'". The FOMC half is wrong. The
Fed's monetary press feed (https://www.federalreserve.gov/feeds/press_monetary.xml) lists
"Federal Reserve issues FOMC statement" at 14:00 ET, and the linked statement page carries
the decision sentence, the vote count ("by a 10 – 2 vote") and each dissent's stated
preference. Both answered from the VPS on IPv4 and IPv6 on 2026-10-29 (HTTP 200, ~0.14 s).
The PCE half stands: BEA's API needs a (free) key.

## 2026-10-29 — MACRO MESSAGES STATE THE OUTCOME, NOT JUST THE REACTION

Operator spec 2026-10-29. New module src/sources/calendar/figures.js; macro.js renders the
figure at T+5m, or says it is not out and carries it (or its absence) at T+30m. No later
separate message.

- FEDERAL RESERVE: the feed item for the meeting date (ET), then the statement page, parsed
  for the decision sentence ("decided to maintain/raise/lower the target range for the
  federal funds rate at/to X to Y percent", the Fed's fractions read exactly: 3-3/4 = 3.75),
  the vote ("by a 10 – 2 vote") and each "who preferred to ..." clause. The dissenter names
  are counted and must equal the vote's minority, or the message says "dissents not
  parsed". A decision sentence that does not parse sends "decision published, not parsed"
  with the statement link. Only federalreserve.gov links are followed.
- THE REAL 28 OCT STATEMENT (fixtures/fomc-monetary20261028a.htm) renders "Held at
  3.75–4.00% · vote 10–2 · two dissents preferred a 0.25 point hike". The brief expected
  "one dissent": the statement reads "Voting against the monetary policy action were Lisa
  D. Cook and Beth M. Hammack, who preferred to raise the target range for the federal
  funds rate by 1/4 percentage point at this meeting." One clause covers both dissenters,
  and the vote is 10–2. Rendered as the statement says, not as the brief guessed.
- CPI · PAYROLLS · PPI from api.bls.gov v2, keyless (one query per release stage, budget 24
  of the 25 a day kept in state). Payrolls are a LEVEL, the headline is the CHANGE: real
  Aug 159,015 → Sep 159,044 renders "+29k jobs in Sep (first estimate)"; swapped months
  render "-29k"; one month alone is "not yet published". CPI and PPI final demand: monthly
  change from the seasonally adjusted index, yearly from the unadjusted, from the published
  3-decimal levels (BLS's own method), one decimal: real Sep CPI "+0.6% in Sep, 3.7% over
  the year", PPI "final demand +1.3% in Sep, 6.3% over the year". Real response saved:
  fixtures/bls-timeseries-2026-10-29.json.
- PCE: BEA_API_KEY in .env (free, apps.bea.gov/API/signup). Without it the message keeps
  "Actual figure: not fetched by this bot." and the heartbeat line "Macro figures: ... PCE
  ⚠️ not fetched: no BEA_API_KEY in .env". With it: NIPA table T20807, built against BEA's
  documented row shape, NOT yet exercised live (no key exists).
- MESSAGE: "📊 Federal Reserve rate decision: held at 3.75–4.00%" · "Vote 10–2 · two
  dissents preferred a 0.25 point hike" · "BTC +x% · ETH +y% from just before the release
  to T+5m" · "Source: federalreserve.gov". STANDARD events (payrolls, PPI, PCE) gained a
  conditional T+30m stage: sent only when T+5m lacked the figure; with a key-less PCE the
  answer is final and nothing is owed. A failed send is retried without re-fetching every
  poll ("not out" is re-asked at most every 5 minutes).
- "not fetched by this bot" is gone wherever a figure is fetched; it remains only for PCE
  without a key. cpi.js (the dead second CPI schedule) is DELETED, as the 2026-10-04 item
  required: the calendar is the only schedule and figures.js the only fetch.
- Fixture 83 on the real statement, feed and BLS response; fixture 74 updated.

## 2026-10-29 — v0.36.1: BOOT-CHECK COPIES A TREE THAT IS BEING WRITTEN

The v0.36.0 deploy was refused on its first attempt before the suite ran: boot-check's copy
threw "ENOENT: no such file or directory, lstat
'/home/radar/market-radar/data/state.json.164938.tmp'". On the VPS boot-check copies the
tree while the live bot writes it; store.js saves state.json through a per-PID temp file and
renames it (cadence-watch and builder-follows do the same), and cpSync lists a directory
before copying each entry. The gate did the right thing (no restart); a retry passed. A copy
race should not fail a deploy, so makeCopy is now an explicit walk:
- in-flight temp files are never copied: `*.<digits>.tmp` anywhere, any `*.tmp` under data/
  (half-written by definition; the file they become is copied in its own right);
- a file that vanishes between listing and copying is skipped with a note;
- any other error still aborts the copy.
Checked against the real tree: a copy-only run holds all 219 source files but one, a stale
data/state.json.248892.tmp left on the desktop (exactly the class skipped). Fixture 63:
in-flight temps not copied, real files and a non-pid .tmp outside data/ copied, a vanishing
file skipped with the copy completing (marker written, no .env), an EACCES still aborting.

## 2026-10-29 — v0.36.2: THE COPY COUNTS WHAT IT SKIPS; LEFTOVER TEMP FILES ARE SWEPT AT BOOT

Operator follow-ups to v0.36.1:
1. boot-check prints "copy: N files, skipped M tmp, V vanished". One file vanishing during a
   live write is normal; more than MAX_VANISHED (3) means something other than a save is
   deleting files mid-deploy, so boot-check refuses before the suite and names the files.
   Fixture 63: 1 vanishing file passes, 4 refuse, every name in the refusal.
2. At boot (after the preflight exit, which promises no write), every *.<digits>.tmp under
   data/ older than an hour is deleted and the operator told ("[OPERATOR][boot] N leftover
   temp file(s) ... deleted"). Each is an interrupted save. More than 5 in 24 hours puts a
   line on the heartbeat: repeated interrupted saves are a bug, not housekeeping. Sweeps are
   kept in state (tmpSweeps, 7 days). The desktop's data/state.json.248892.tmp (2.6 MB, last
   written 2026-08-27, the desktop bot disabled since the migration) was deleted by hand; the
   VPS had none.

## 2026-10-29 — v0.37.0: US SPOT ETF FLOWS, ONE DAILY FACT (SoSoValue)

Source decision (operator approved): SoSoValue's official API over Farside. Farside's pages
return Cloudflare's challenge (HTTP 403 "Just a moment...") from the VPS and would need the
desktop headed-Chrome relay daily; SoSoValue answers from the VPS on IPv4 and IPv6 and has
per-fund daily net inflow with an explicit "not settled" state (null). Key SOSOVALUE_KEY in
.env (operator registered; the value is never printed or logged). Limits: 100,000 requests a
month, 20 a minute; no rate-limit headers come back, so calls are spaced 3.2 s.

REAL FETCH, 2026-10-29 09:52 UTC (fixtures/sosovalue-etf-2026-10-29.json, no key in it): 32
US funds listed (12 BTC, 11 ETH, 9 SOL: spot SOL ETFs ARE trading, read from the source, not
assumed). Every fund's 28 Oct figure had settled by then. A real zero comes back as 0, an
unsettled day as null. The BTC funds sum to SoSoValue's own 28 Oct total: IBIT 136,009,040 +
BITB 1,321,258.95 = 137,330,298.95.

SETTLEMENT TIMING: a self-stopping timer (systemd unit soso-settle-timing on the VPS, as
radar, stops when all 29 Oct rows settle or at 2026-10-30 20:00 UTC) logs when each fund's 29
Oct row appears and settles: /home/radar/soso-capture/settle-2026-10-29.log. Until it has
run, the windows are set from the one observation (28 Oct complete by 05:52 ET next day):
open 17:00 ET on day D, send by 08:00 ET on D+1 with whatever has reported, edits until 16:00
ET on D+1. Revisit the three constants in src/sources/etf/flows.js against the log.

THE MESSAGE: "📈 ETF FLOWS · Wed 28 Oct" · per asset "BTC: +$137M net · largest in IBIT
+$136M" (largest in/out only when there is one) · "Not yet reported: N funds" while any is
pending · "Source: SoSoValue". Sent at once when every fund has reported, else at the 08:00
ET deadline; a fund reporting later EDITS the original (the line replaced), never a second
message. A fund with null, or no row yet while it has earlier rows, is NOT reported, never
zero; a fund with no row on or before the day is not trading yet and is left out. No
session (weekend, NYSE holiday from the rules, Good Friday included; or no fund with any
row for the day) -> no message.

MISSED DAYS: the history goes back a month. Trading days the bot misses while down are
recorded and shown on the heartbeat ("not messaged" if still within the month, "missing"
beyond it), never filled in as zero and never sent late. Fixture 84 on the real table.

## 2026-10-29 — v0.37.1: THE ETF SCHEDULE ACROSS THE CLOCK CHANGE (checks after v0.37.0)

1. DST (US clocks change Sun 1 Nov 2026): the ETF schedule was already wall-clock. All three
   times (17:00 ET start, 08:00 ET cutoff, 16:00 ET end of edits) go through macro.js's
   etToUtc, which picks the offset that round-trips through America/New_York; there is no
   fixed offset in flows.js. No code change. Fixture 85 runs the schedule across 30 Oct to 4
   Nov in 5-minute steps: Fri 30 Oct opens 21:00 UTC (sends by 12:00, edits to 20:00 UTC Sat),
   Mon 2 Nov opens 22:00 UTC (sends by 13:00, edits to 21:00 UTC Tue), no weekend window; the
   spring change (12/15 Mar 2027) is checked the other way.
2. The v0.36.2 follow-ups DID ship (commit 2bc9bde, deployed 2026-10-29 09:43 UTC): the copy
   line ("copy: N files, skipped M tmp, V vanished", refusal above 3 vanished) printed on the
   v0.37.0 deploy; the boot sweep found nothing to delete. Nothing redone.
3. The settlement timer (soso-settle-timing) is still running: at 14:43 UTC on 29 Oct all 32
   funds had NO row for 29 Oct yet (SoSoValue's docs say a null row exists during the
   session; observed: no row before the close). The report on when each fund appeared and
   settled, any schedule change, and the removal check follow when it stops.
4. FOUND ON THE WAY: fixture 53's "LIVE: at least one real disagreement was found" pinned a
   date's state. The one real disagreement, FF (DefiLlama 2026-10-29 vs CryptoRank
   2026-10-01), dropped out when 29 Oct passed, and the suite failed on the desktop and the
   VPS alike (it would have blocked this deploy). Same class as the coveredTo and cadence
   fixtures: rewritten as a rule (the coverage line prints the count the split holds), with
   the real FF case frozen as its own fixture (both-differ by 28 days while ahead,
   single-source once past).

## 2026-10-30 — SWEEP FOR CHECKS THAT PIN LIVE DATA (after the FF fixture)

METHOD. Not by reading alone: boot-check made a copy (--copy-only) and the suite ran in it
with the wall clock shifted by +1, 3, 7, 14, 30, 60, 90, 180, 365 and 730 days (a preload
that moves Date.now() and new Date(); explicit dates untouched), on the desktop's data and on
the VPS's live data. Then every LIVE/FROZEN check that reads a data file was traced to the
file's writer, because a clock shift cannot show a check that fails when a file is rewritten.

FOUND, FAILS BY DATE: none left in the suite. FF (v0.37.1) was the last; nothing else
failed at any offset up to two years. (One check, the boot tmp sweep, fails under the shifted
clock only because file mtimes do not shift; it is correct in real time.)

FOUND, FAILING NOW, IN THE BOOT GATE: the admit() self-test injected multipliers and the
ladder but read the LIVE 24h budget. The bot spent its 12 B-tier slots by 02:44 UTC on 30 Oct
(the first frees at 20:38 UTC), so the provisional case came back budget-denied: on the VPS
boot-check was red (suite 1217/2, no --once banner) and the preflight, systemd's
ExecStartPre, would have refused any restart for those 18 hours. The running bot was not
affected; a crash or deploy in that window would have left it down. Fixed: budget.js
withSpent(n, fn), injected by the hermetic wrapper. Fixture 86: preflight passes with an empty
budget, a full one, and the real 30 Oct log rebased to now (all three fail with the old
wrapper); withSpent(0) admits the provisional case and withSpent(12) refuses it for budget.

FOUND, FAILS ON PROGRESS (no date; the next detector run): two checks labelled FROZEN read
regenerable reports. Fixture 46 read data/cliff-cluster-report.json (detect-cliff-cluster.js,
last run 2026-10-01); fixture 65 read ENA's entry in data/cadence-report.json
(detect-cadence.js / cadence-pass.js / bulk-scan.js, last 2026-09-13). Both reports are now
fixtures (fixtures/cliff-cluster-report-2026-10-01.json, byte-identical;
fixtures/cadence-report-ENA-2026-09-13.json), and the live reports get rules (verdicts the
tool writes, 9-point grids with hits <= n; absent file tolerated).

NOT CONVERTED, ON PURPOSE: checks that pin rows or counts of unlocks.json (the 6 verified rows,
the 30 sourced ingests, EIGEN tolerance 0.13 n=11, ENA's two co-emitters, the four replay rows,
ORDER/L3/REZ records). unlocks.json is git-tracked and nothing but promote-unlock.js writes it
(the bot writes overlays under data/), so none of these can fail by date or by the bot; each
fails only in the commit that edits that row, which is when it should be looked at. The
append-only verdict-annotations.json record checks are the same.

## 2026-10-30 — BUILDER-FOLLOWS TWICE DAILY (01:00 and 13:00 UTC), ONE MESSAGE AT 13:00

COST, MEASURED BEFORE SWITCHING (state.follows.spend and the [follows] log on the VPS). Since the
switch to daily with 76 accounts there have been two looks:
  28 Oct 13:00  76 calls, 0 overflow pages: 56 first looks at 200 (200 credits) + 20 at 60 = 12,400
                credits ($0.124). One-off: a new account's first look is its baseline.
  29 Oct 13:00  76 calls, 0 overflow pages, 76 x 60 = 4,560 credits ($0.0456). The steady state.
Plus the weekly ID refresh, 76 x 18 = 1,368 credits (last 26 Oct). Reconciliation agreed both days:
the balance fell 0.901x and 0.889x what the meter charged, so the meter (published price) runs
~10% high and every figure below is conservative.
PROJECTION at twice daily, 31-day month: 62 x 4,560 + 4.4 x 1,368 = 288,778 credits = $2.89/month.
Theoretical worst case (every account overflowing the full 10 pages on every look, plus its ID
check): 2,918,074 credits = $29.18/month. Under the $30 bar either way; the $40 cap still stops calls.
BALANCE: 973,711 credits at the 29 Oct 13:01 reconciliation, ~969,151 after that look. At 9,315
credits/day (metered) it lasts ~104 days, to about 11 Feb 2027; at the reconciled rate ~116 days,
to about 23 Feb 2027.

THE CHANGE. LOOK_AT_UTC_HOURS = [1, 13]; DAILY_AT_UTC_HOUR = 13 is now the message slot only.
The 01:00 look detects, records and commits seen IDs as before, and HOLDS its entries in
state.follows.held (persisted, so a restart between the looks loses nothing). The 13:00 look
starts from the held entries, adds its own (a second watcher of a held account joins that entry:
convergence across the two looks), and sends the ONE daily message. A follow is detected once
(the seen set), so it is listed once. A 13:00 look that fails still delivers what was held; a
look after a missed 13:00 delivers instead of holding a stale day. Reconciliation stays daily
(RECONCILE_EVERY_MS 20 h). The first look after this deploy is a catch-up of the 01:00 slot: it
holds, and the 13:00 message today carries both. Fixture 87.

## 2026-10-30 — THE 29 OCT CONFLUENCE BURST; EVERY BUDGET ENTRY LINKED TO A ROW; BUDGET REFUSALS COLLAPSED

THE BURST (report only, CONFLUENCE scoring unchanged). 11 of the 12 B-tier slots 29 Oct 20:38 -> 30 Oct
02:44 UTC were CONFLUENCE "accumulation + activity" on Ethereum; five (SUPER, BEAM, SHIB, EIGEN, FET)
inside 2 minutes from 20:38. Not five signals: two shared inputs.
  ACCUMULATION: ONE transaction. 0x53bd38b816c23e74134786c29a8c18d792777998a3b9326047b583100e88e2f3,
  block 26300770, 20:24:23 UTC: Binance 14 (0x28c6c062...1d60) sent 63 tokens in one call to
  0x5227f603c1ee34ce3c06efe6477003bdfccb2f8c, an address with no history before that block, which began
  forwarding USDT six minutes later. 10 of the 11 calls (all but EPIC) rest on that transaction. EPIC
  rests on the second batch, 0x4a4aed83...ad6b at 22:39:35 UTC: 122 tokens to another fresh address
  (0xa97bf783...8d10), same operator key (nonce 11, then 16). Consistent with exchange wallet operations
  (a sweep or rotation), not with buyers accumulating. The whale module (itself ladder-DISABLED; every
  WHALE row says so) noted all ten at 20:29 UTC.
  ACTIVITY: the DexScreener feed, not the market. Between two consecutive DEX polls ~20:36 UTC the 1h
  change on Ethereum pairs flipped from negative everywhere (PEPE -4.8, SUPER -3.0) to positive
  everywhere (Neiro +19, SUPER +10.6, BEAM +12, then FLOKI +23, SUPER +20). Binance spot over the same
  minutes fell 3-7% (BTC -2.5%, ETH -3.2% 19:38 -> 20:38). The DEX priceUsd stamped on the calls was
  9-22% ABOVE Binance spot (SUPER +14.4, SHIB +9.4, EIGEN +13.2, FET +16.4, PEPE +21.7). So the h1/h6
  outcomes on the 20:38-20:49 calls (DEX -6 to -17% at +1h) mostly measure the feed correcting
  (Binance -1 to -3% at +1h). The 02:19-02:44 calls (NMR, G, RED) were different: real volume
  (22-24x, i.e. a day's volume in one hour on $100-260K pools) during a real sell-off (NMR -9%, RED -9%
  1h), still riding the 20:24 transaction, six hours old. CONFLUENCE fires on falling prices too.
  OUTCOMES: the bot's checkpoints are h1/h6/h24; there is no h72. Report-only scheduled tasks read them
  at 24h and 72h (72h from Binance 1m candles and DexScreener, stated as such).
  WHAT THE EVIDENCE SUPPORTS (not done; operator to decide): not a scoring change, input fixes:
  (a) one transaction is one accumulation event, however many tokens it moves; a single transfer of
  dozens of assets out of an exchange wallet is wallet management, not accumulation; (b) DEX priceH1 is
  not trusted when the chain's whole watchlist moves together, or is checked against the CEX price the
  bot already polls; (c) "accumulation + activity" with price falling is not the revival footprint the
  engine describes. A score cut would have let these same 11 through at a lower number.

THE 20:59 SLOT (29 Oct 20:59:23.793 UTC) was a MULTIEX call: "Q moving UP on 4 exchanges at once"
(mexc, gate, kucoin, bitget), B 72. MULTIEX was dispatched with no track, so recordAlert skipped it and
the slot pointed at nothing; it also meant the taxonomy, universe and executability gates that
GATED_TYPES lists MULTIEX under never ran on it, since each keys on the track. FIX: MULTIEX carries the
first confirming venue's track (monitor.js multiexAlerts, pure). Its thread key is now the venue symbol
(QUSDT:UP), the same thread as a pushed PUMP of that symbol, so a MULTIEX on a live PUMP thread is an
update, not a second call. RULE, structural: a budget-charged row carries `charged` = the budget
entry's timestamp (the row's ts is the same instant); dispatch refuses a charge-bearing call with no
track price as a counted [OPERATOR][BUG]; budgetAudit() is the check (fixture 88: FROZEN real log
names exactly 20:59:23.793; end to end through the real dispatcher in a boot-check copy; LIVE: every
entry of the last 24h accounted for). Entries older than the first linked row are reported as pre-link,
not failed; the Q entry ages out at 20:59 UTC on 30 Oct. Boot logs the audit, non-fatal.

THE DROP-LOG FLOOD. 30 Oct: 246 of the 3,000 drop-log entries were budget refusals of two CONFLUENCE
candidates, one a minute (OCEAN 167 from 03:12, VIRTUAL 79 from 03:19 UTC). A budget refusal is now one
entry per candidate per 24h window with count and lastTs, printed once; dropStats still counts
refusals, so heartbeat numbers keep their meaning. Fixture 89: 50 polls -> 1 entry, count 50, 1 line.

## 2026-10-30 — BUDGET AUDIT, PRE-LINK RULE FROM THE MEASURED GAP (correction to the entry above)

The first budgetAudit() matched pre-link rows to budget entries by EQUAL ms, on an assumption that was
not checked; fixture 88's FROZEN case encoded it with rows invented at the entries' own timestamps. The
deploy's boot diag showed the assumption false: all 12 live entries came back unmatched (reported as
pre-link, so nothing failed and the LIVE check passed for the wrong reason). Measured on the VPS table:
each of the 11 rows landed 239-302 ms AFTER its charge (openThread saves state twice before
recordAlert); Q has no row within 60 s. The rule is now: a pre-link entry is accounted for by the first
unclaimed pushed CALL row within 2 s after it, one row per entry (the closest entries, BEAM and SHIB,
are 1.08 s apart). FROZEN now uses the real row timestamps, and on them the audit names exactly one
entry, 20:59:23.793 UTC. Rows written from now on carry the explicit link and do not need this rule.

## 2026-10-31 — CONFLUENCE INPUT FIXES: ONE TX ONE EVENT, EXCHANGE-INTERNAL, DEX 1h CHECKED, EVENTS PERSISTED

Scoring unchanged. Fixtures 90-92.

1. ONE TRANSACTION, ONE EVENT. Whale events are keyed by tx hash and list every watchlist token the tx
   moved; an event fires CONFLUENCE at most once, and consumption is a mark, so a later token of the same
   tx cannot revive it. A withdrawal whose destination had no token transfer, transaction or internal
   transaction before the tx block (whale.js addressHistory: three Etherscan/Blockscout calls, cached per
   address and block) is labelled exchange-internal and is not accumulation. Read 31 Oct: 0x53bd38b8…
   (20:24:23 UTC, Binance 14 -> 0x5227f603…, 63 tokens, 12 on the watchlist) and 0x4a4aed83… (22:39:35
   UTC, Binance 14 -> 0xa97bf783…, 122 tokens, 6 on the watchlist): both destinations fresh. No history
   route for Solana (Helius) or the Moralis chains: 'unknown', which keeps the old behaviour.
2. DEX 1h CHECKED AGAINST CEX (core/cexref.js). The CEX poll records one hour of quotes for the symbols
   the DEX watchlist resolves to; the reference is the venues' consensus (a venue >25% from the median is
   another asset on the ticker: MEXC's BEAMUSDT was 2.2x Bybit's and Bitget's). The DEX 1h is not used if
   the DEX price is >5% above the reference or the 1h directions disagree; logged once per event and
   reason. A CEX quote 2x from the DEX price is another token, not a reference. Chain flip: >60% of a
   chain's watchlist (min 5 tokens) changing 1h sign in one poll distrusts that chain's DEX 1h for that
   poll. THE 20:36 POLL IS NOT ON DISK IN FULL: bot.log kept the top three movers per poll, so fixture 91
   freezes those lines as a record and tests the rule on constructed polls. Every poll now logs its flip
   count, and a distrusted poll logs every token's prev -> now, so the next one will be on disk.
3. EVENTS ARE STATE (state.json whaleEvents, 12h window, 500 cap). Fixture 92: three processes on one
   copy (event, restart, event: both seen, both fire; consumed stays consumed across a second restart).

REPLAY of the 11 calls through the fixed engine (real inputs, real dispatch, hermetic):
before the fix 11/11 (reproduces what happened) · all fixes 0/11 · item 1 alone 0/11 · one-tx-one-event
without the label 2/11 (SUPER, EPIC) · CEX check alone 6/11 (SHIB, CVX, EPIC, NMR, G, RED: these fired
on volume, which the check does not touch; SUPER, BEAM, EIGEN, FET, PEPE were the price branch).

NOT DONE, operator to choose: falling price as "activity" (wording vs exclusion; with exclusion, CVX,
NMR, RED and SHIB would not have fired, and NMR and RED had the best 24h outcomes of the 11), and
whether the ladder-off WHALE module may keep feeding CONFLUENCE.

## 2026-10-31 — BUILDER FOLLOWS: EVERY ACCOUNT A LINK TO ITS X PROFILE

Telegram turns a bare "@handle" into a link to the TELEGRAM user of that name. Every account in the
follows message (followed account, watchers, earlier watchers, @mentions inside a quoted bio and in
"Bio mentions") is now <a href="https://x.com/HANDLE">Display name</a>. Display names: the followed
account's from the API's `name` (present on the real response; the 27 Oct fixture was trimmed to the
fields then read and has none, so it renders with the handle, no @, as the spec's fallback); watchers'
from builder-follows.json. Names are HTML-escaped (& < > "), handles URL-encoded in the href. A bio cut at
100 characters inside a mention drops the stub rather than linking a different account. The operator
line reads "(handle X, ID N)" and no longer carries a bare x.com URL.

Parse mode was already HTML on every send; nothing to switch. Previews were already off on every send via
disable_web_page_preview, the field Bot API 7.0 replaced; all three send paths now use
link_preview_options { is_disabled: true } (same effect, the current field). The lint now reads the
visible text (tags removed, entities decoded), per entry and for the whole message. Length: the channel
message stays under its 3,500 cap with markup counted (Telegram's 4,096 counts visible text, so this is
conservative), overflow is "+N more" with the full list in DM chunks split at entry boundaries; an entry,
and so a link, is never split. There is no edit path for this message since the daily message (v0.35);
convergence and late (01:00) additions render inside it, and a delivery retry resends the stored lines.

Not changed: the heartbeat's follows flags still name accounts as @handle (a different DM message);
routes.js still describes FOLLOW as "a second watcher within 7d EDITS the original", stale since v0.35.
No website or example card exists in this repo.

## 2026-11-02 — THE HEARTBEAT THAT WAS TOO LONG FOR TWO DAYS; SPLITTING, NO SAME-TEXT RESEND, A LOUD ALERT

Found 31 Oct while checking the v0.37.7 deploy: Telegram refused the DM heartbeat "message is too long"
on every poll from 29 Oct 19:34 UTC (210 refusals on 30 Oct, 755 by 11:22 UTC on 31 Oct). The only sign
was the generic "N sends failed" fallback line, 17 times. The longest line was "Sourced firing" at 911
characters (a 30-row MUTE list).

Fixed at the send layer (core/telegram.js), so it holds for every message, not only the heartbeat:
- tgLength() is Telegram's count: UTF-16 code units after HTML parsing. Over SPLIT_AT (4,000) a message
  goes in parts, split between top-level lines only (never inside a tag), labelled (k/n); a single line
  too long for a part is shortened with "…" and its tags closed.
- A text refused as too long is never sent again: that part is re-split at three quarters of its length
  at once, and the split point drops for every later message (state.tgSplitAt, persisted). A text too
  short to split is reported failed, not resent. An edit over the split point is not attempted (an edit
  cannot be split); the caller re-sends in parts.
- A message TYPE (its [TAG]) that reaches no recipient for an hour sends one plain DM line naming the
  type, how long, since when and the error, once, until it is delivered again ("delivered again after").
  The clock is in state.undeliverable, so a restart does not reset it.
- "Sourced firing" lists are a count plus the first 5. heartbeat() logs "[heartbeat] sent to N
  recipient(s) in K part(s), L characters by Telegram's count", so delivery-by-parts is on disk.
- Suite length gate (fixture 94): heartbeat at the tree's own state and at a worst case, builder follows
  at 80 entries (channel, operator, every DM chunk), ETF flows with all 32 funds both pending and
  reported: every piece under 4,096 by Telegram's count.

Also in this patch (operator decisions on the 31 Oct CONFLUENCE items):
- Item 3, option A: a volume call on a falling price fires and says "accumulation + selling volume" with
  the drop ("into a -9.05% 1h drop"); the price is the DEX 1h if it passed the CEX check, else the CEX
  consensus 1h, and the line says which (fixture 95, real CVX/NMR/G/RED/SHIB inputs).
- Item 4: the whale feed to CONFLUENCE stays while WHALE is ladder-off; the reason and the stop condition
  (the feed stops when the ladder switches CONFLUENCE off) are written at the noteWhale call.
- The heartbeat's builder-follows line links accounts instead of @handle; routes.js's FOLLOW description
  no longer describes the per-follow edit removed in v0.35.

## 2026-11-02 — A CHECK INSIDE A MUTED BLOCK FAILS OUT LOUD; check() PRINTS ITS DETAIL

Sweep of test-delivery.js for checks run while console.log/console.error was muted or redirected. By
source: 10 blocks reassign console.log (fixtures 89, 91, 94), and every check() in them already ran
after the restore (v0.37.8 moved the last ones). At runtime: check() instrumented in a boot-check copy
to record any call made while either console was not the suite's own — 0 of 1,348. The two child
fixtures (88, 92) mute themselves but run no check(); they print a RESULT line the parent checks.

That was true by convention only. check() printed through whatever console.log was at call time, so a
check placed inside a muted block counted its failure but printed the FAIL line into the void, and
under a capturing redirect its own PASS/FAIL text landed in the capture a later regex reads. Now:
- check() prints through the console captured at the top of the suite, so muting cannot hide a result;
- its third argument, passed by many call sites (raw child output, the audit JSON, hbLog) and silently
  dropped by the two-argument definition, is printed on failure;
- a last check asserts the suite ends with both consoles as it started (a forgotten restore hides
  every section header after it), and the final verdict line prints through the captured console.
Proof (copies): fixture 94's tiny-text check moved inside its void-muted try, the same-text guard
deleted. Old check(): "1 FAILURE(S)", exit 1, and no FAIL line anywhere in the output. New check():
"FAIL  a text too short to split, refused as too long, is not resent as it was", exit 1.

## 2026-11-02 — HEARTBEAT ITEMS: EIGEN/ZRO/ENA REPORTED; THE UNLOCK LIST STOPPED CARRYING EVENTS; CLIFF CLI STALE CACHE; DRILL

REPORT ONLY, NOTHING VOIDED OR RE-PROMOTED (operator reads first):
- EIGEN 2026-10 PARTIAL is REAL, not an artefact. Both metronomes paid on the 30th, single-day
  batches (peak day = window total on each wallet, so not the ENA peak-day class): 0x34BcF805
  7,215,987 to 56 recipients (63 in Aug, 64 in Sep), 0x3De6b6b1 992,189. Family 8,208,175 vs the
  8,278,115 floor (tolerance 0.13 on 9,515,075): short 69,940. Third falling month (9.28M, 8.81M,
  8.21M). detect-cadence EIGEN: family MONTH-END x14 through 2026-10-30, both wallets CADENCE x14.
  The schedule neither stopped nor moved; it is shrinking (fewer recipients). No transfers on 11-02.
- ZRO is not a cadence demotion: type review-expired (reviewBy 2026-09-22, demoted 2026-09-23), no
  window, no largestSeen. detect-cadence ZRO --top 27: family FIXED-DAY day 20 x14 (mean 1.32M,
  cv 0.40), one wallet 0x637ca60D CADENCE day~20 x14 (mean 1.31M) — a metronome the 2026-09
  operator note said did not exist ("NO observable emission cadence"), likely because the old
  peak-day significance floor hid it. ~1.3M/mo is a floor, not the published schedule.
- ENA 2026-10 (+1444% = peakRatio 15.443): one real distribution, not a migration. 0x54B8 was
  topped up 395.5M from 0xdeDc (278M 10-02, 117.5M 10-05), then paid 186,387,859 on 10-06 in 28
  transfers to 26 recipients, none a family wallet. 23 of 26 had been paid monthly Jun-Sep and
  carried 103.8M; eleven got EXACTLY 18.00x their usual month (81.0M) — reads as 18 months released
  at once. Three new addresses carried 82.6M; two forwarded within hours to exchanges: 0x399FE0E5
  (56.2M) -> 0x947Ca841 -> Binance 14 hot wallet by 08:52, 0x7d8cd3D7 (21.2M) -> 0xE9293cC4 -> OKX
  154 in 5M lots over 10-06..10-09. The duplicated-looking row on 10-08 is nine real logs in one tx.
- FOUND: the window's LAST day is scored while it is still running. end = expected + grace at
  00:00, PENDING only while now <= end, but the window includes that day. ENA's October stamp was
  written 10-09T03:59 and counted 887,353 for 10-09; 0x54B8 sent two more that day (06:07, 20:12).
  EIGEN's stamp was written 11-02T05:22 (nothing moved on 11-02). Not changed: operator decides.

THE UNLOCK LIST STOPPED CARRYING EVENTS (index 31d old, 0 future events of 522):
- Route A (headed Chrome) returned 371 protocols and NO events. The per-protocol relay variant then
  tripped Cloudflare's interactive challenge after ~50 quick loads; stopped, not worked around.
- Route B per-protocol in the browser pane, one page every 2s: 49 protocols (same set as 10-01),
  1,416 events, 970 future, 38 with a future event (the list carried ~30 days; pages carry the full
  schedule). PARITY on events both captures saw (07-05..10-01): 47 identical, APT +1 event, BERA
  revised amounts. MOVE and INJ list slugs 404; their pages are /unlocks/movement and
  /unlocks/injective-orderbook (tokens match the list entries).
- Re-ingest: 30 sourced rows, no key dropped, no stage changed, 29 gained future events.
- Floor re-derived 0.0587 -> 0.0597 (n 30), re-recorded. CFG (median just under 0.0597, now
  STANDARD) defaults LOGGED at the next re-ingest — operator call.
- GUARD: fetchIndex() refuses a list carrying events for < 20 protocols (embedProblem). Without it
  the weekly pollSourceRecheck — 403 today — would, the day the VPS gets through, DEMOTE every
  sourced row "source lists no upcoming batch events", one DM each. Fixture 96, real capture.
- L3/REZ "dates MOVED": re-run and re-stamped, then UNDONE — both were scored from caches ending
  2026-09-05 (pages 0, 0x/0r on 09-29 and 10-29/30): detect-cliff-cluster's CLI passed no needUpTo
  and cacheSatisfies() reads that as "no requirement". Fixed (needUpTo = newest cliff + 7d, capped
  at today; fixture 97). Re-run and re-stamp after this deploy.

RESTORE DRILL: all checks passed against outcomes-2026-11-02.json (12,636 rows, 109.9d); the
previous drill was 2026-08-16. Drift/week 0.0074 at n 2,951 (0.0921 at n 1,677).

keep-set.mjs:
```js
// The keep-set exactly as fetch-unlock-index.js builds it: every unlocks.json sym + every symbol in
// the current index. Read-only.   node keep-set.mjs <unlocks.json> <unlock-index.json> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
const [u, i, out] = process.argv.slice(2);
const k = new Set();
for (const t of JSON.parse(readFileSync(u, 'utf8')).tokens) k.add(t.sym);
for (const p of JSON.parse(readFileSync(i, 'utf8')).protocols) k.add(p.symbol);
writeFileSync(out, JSON.stringify([...k].sort()));
const idx = JSON.parse(readFileSync(i, 'utf8'));
console.log(`keep-set ${k.size} symbols · current index: ${idx.protocols.length} protocols, ${idx.protocols.reduce((s, p) => s + p.events.length, 0)} events, fetchedAt ${idx.fetchedAt}`);
```

The pane job (paste in the browser pane on any defillama.com/unlocks/<protocol> page; set KEEP):
```js
// Poll window.__P until done; then window.__B64 holds the gzip+base64 blob. SLUGS overrides list slugs that 404.
const KEEP = new Set([/* the keep-set array */]);
const SLUGS = { MOVE: 'movement', INJ: 'injective-orderbook' };
window.__P = { done: false, n: 0, stop: null, failed: [], noSlug: [] };
window.__job = (async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nd = async (path) => {
    const r = await fetch(path, { credentials: 'same-origin' });
    const html = await r.text();
    const title = (html.match(/<title>([^<]*)/) || [])[1] || '';
    if (r.status !== 200) return { status: r.status, title };
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { status: 200, noNext: true, title };
    return { status: 200, j: JSON.parse(m[1]) };
  };
  const challenged = (d) => [403, 429, 503].includes(d.status) || /just a moment/i.test(d.title || '');
  const list = await nd('/unlocks');
  if (!list.j) { window.__P.stop = 'list: ' + JSON.stringify(list); window.__P.done = true; return; }
  const data = list.j.props.pageProps.data, g = list.j.props.pageProps.generatedAtSec;
  const now = Math.floor(Date.now() / 1000), LO = now - 130 * 86400, HI = now + 410 * 86400;
  const cats = [], ci = (c) => { let i = cats.indexOf(c); if (i < 0) { cats.push(c); i = cats.length - 1; } return i; };
  const P = [];
  for (const p of data) {
    const sym = (p.tSymbol || '').toUpperCase();
    if (!KEEP.has(sym)) continue;
    const slug = SLUGS[sym] || p.protocolSlug;
    if (!slug) { window.__P.noSlug.push(sym); continue; }
    const d = await nd('/unlocks/' + slug);
    if (challenged(d)) { window.__P.stop = `challenge at ${sym}: ${d.status} ${d.title} — stopped, not retried`; break; }
    const ev = d.j?.props?.pageProps?.emissions?.events;
    if (!Array.isArray(ev)) { window.__P.failed.push(`${sym}(${slug}): ${d.status}${d.noNext ? ' no __NEXT_DATA__' : ''}`); await sleep(2000); continue; }
    const E = ev.filter((e) => e.timestamp >= LO && e.timestamp <= HI).map((e) => [e.timestamp, e.unlockType, Array.isArray(e.noOfTokens) ? Number(e.noOfTokens[e.noOfTokens.length - 1] || 0) : Number(e.noOfTokens || 0), ci(e.category), e.rateDurationDays ?? null]);
    P.push([p.name, sym, p.token, p.gecko_id ?? null, p.circSupply ?? null, p.totalLocked ?? null, p.maxSupply ?? null, E, ev.length]);
    window.__P.n++;
    await sleep(2000);
  }
  window.__C = { f: new Date().toISOString().slice(0, 16), g, cats, P, listed: data.length, slugs: SLUGS };
  const gz = await new Response(new Blob([new TextEncoder().encode(JSON.stringify(window.__C))]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  let s = ''; const u8 = new Uint8Array(gz); for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  window.__B64 = btoa(s);
  window.__P.done = true;
})().catch((e) => { window.__P.stop = 'threw: ' + e.message; window.__P.done = true; });
// Per-piece hashes, to check each carried piece as it lands:
//   const h = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
//   for (let i = 0; i < __B64.length; i += 2900) console.log(i, await h(__B64.slice(i, i + 2900)));
```

build-index.mjs (desktop; argv: pane.b64[,more.b64] keep.json old-index.json out.json):
```js
// Desktop half of the per-protocol pane route (2026-11-02). Decodes the pane's gzip+base64 (the gzip
// CRC fails loud on any slip), rebuilds the raw DefiLlama shape, and runs the BOT'S OWN trim() from
// fetch-unlock-index.js over the keep-set — the pane only pre-filtered dates to a superset window.
// Then validates against the previous index. Writes only <out>.
//   node build-index.mjs <pane.b64> <keep.json> <old-index.json> <out-index.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
const [b64, keepF, oldF, outF] = process.argv.slice(2);
const { trim } = await import(pathToFileURL('C:/Users/bloom/OneDrive/Desktop/market-radar/fetch-unlock-index.js').href);
// <pane.b64> may be several comma-separated blobs (each with its own cats table); the first sets fetchedAt.
const blobs = b64.split(',').map((f) => JSON.parse(gunzipSync(Buffer.from(readFileSync(f, 'utf8').replace(/\s+/g, ''), 'base64')).toString()));
const C = blobs[0];
const data = [];
for (const B of blobs) {
  console.log(`decoded: ${B.P.length} protocols (${B.P.map((p) => p[1]).join(',').slice(0, 80)}…) from a list of ${B.listed}, fetched ${B.f}, generatedAtSec ${B.g} (${new Date(B.g * 1000).toISOString()})${B.slugs ? ' · slugs ' + JSON.stringify(B.slugs) : ''}`);
  for (const [name, tSymbol, token, gecko_id, circSupply, totalLocked, maxSupply, E] of B.P) {
    if (data.some((d) => d.tSymbol === tSymbol)) { console.error(`REFUSED: ${tSymbol} in two blobs`); process.exit(2); }
    data.push({ name, tSymbol, token, gecko_id, circSupply, totalLocked, maxSupply,
      events: E.map(([timestamp, unlockType, n, ci, rd]) => ({ timestamp, unlockType, noOfTokens: [n], category: B.cats[ci], ...(rd !== null ? { rateDurationDays: rd } : {}) })) });
  }
}
const keep = new Set(JSON.parse(readFileSync(keepF, 'utf8')));
const out = trim(data, C.g, keep);
out.fetchedAt = C.f;
out.source = 'defillama.com/unlocks/<protocol> __NEXT_DATA__ props.pageProps.emissions.events via browser pane (the list stopped embedding events 2026-11) — INDEX ONLY: every field is a CLAIM attributed to DefiLlama, never a verified fact';
out.note = 'events merged by (timestamp,type), categories joined, past window 120d, future 400d; trimmed by fetch-unlock-index.js trim(); carried from the browser pane as gzip+base64 (CRC-checked)';
const nEv = out.protocols.reduce((s, p) => s + p.events.length, 0);
if (out.protocols.length < 20 || nEv < 50) { console.error(`REFUSED: implausibly small (${out.protocols.length} protocols, ${nEv} events)`); process.exit(2); }
const old = JSON.parse(readFileSync(oldF, 'utf8'));
const now = Date.now() / 1000;
const horizon = (ix) => { const ends = ix.protocols.map((p) => Math.max(0, ...p.events.filter((e) => e.t > now).map((e) => e.t))).filter((t) => t > 0).sort((a, b) => a - b); return ends.length ? ((ends[Math.floor(ends.length / 2)] - now) / 86400).toFixed(1) : 'none'; };
const fut = (ix) => ix.protocols.reduce((s, p) => s + p.events.filter((e) => e.t > now).length, 0);
console.log(`OLD ${old.fetchedAt}: ${old.protocols.length} protocols, ${old.protocols.reduce((s, p) => s + p.events.length, 0)} events, ${fut(old)} future, with a future event: ${old.protocols.filter((p) => p.events.some((e) => e.t > now)).length}`);
console.log(`NEW ${out.fetchedAt}: ${out.protocols.length} protocols, ${nEv} events, ${fut(out)} future, with a future event: ${out.protocols.filter((p) => p.events.some((e) => e.t > now)).length}`);
const os = new Set(old.protocols.map((p) => p.symbol)), ns = new Set(out.protocols.map((p) => p.symbol));
console.log('symbols only in OLD:', [...os].filter((s) => !ns.has(s)).join(', ') || 'none', '· only in NEW:', [...ns].filter((s) => !os.has(s)).join(', ') || 'none');
// PARITY: events both captures could see — after the new past-window start, before the old fetch.
const lo = now - 120 * 86400, hi = Date.parse(old.fetchedAt + 'Z') / 1000;
let same = 0, diff = 0; const diffs = [];
for (const p of out.protocols) {
  const q = old.protocols.find((x) => x.symbol === p.symbol); if (!q) continue;
  const key = (e) => `${e.t}|${e.type}|${e.n}`;
  const a = new Set(p.events.filter((e) => e.t >= lo && e.t < hi).map(key)), b = new Set(q.events.filter((e) => e.t >= lo && e.t < hi).map(key));
  const eq = a.size === b.size && [...a].every((k) => b.has(k));
  if (eq) same++; else { diff++; diffs.push(`${p.symbol}: new ${a.size} / old ${b.size}`); }
}
console.log(`PARITY (events between ${new Date(lo * 1000).toISOString().slice(0, 10)} and the old fetch, ${new Date(hi * 1000).toISOString().slice(0, 10)}): ${same} protocols identical, ${diff} differ${diffs.length ? ': ' + diffs.join(' · ') : ''}`);
writeFileSync(outF, JSON.stringify(out));
console.log('wrote', outF);
```

L3/REZ AFTER v0.37.10 (deployed 20:27:41Z, VPS suite 1,359 ALL GREEN): re-run under needUpTo, detection only.
- L3: both contracts UNVERIFIED — eth.blockscout.com did not answer for 0x8E02's history (the
  desktop's own request timed out at 25s too). Correctly "not evidence". Stamp: the pre-chore one,
  restored. Retry when Blockscout answers, then re-stamp continuous-claim if the report supports it.
- REZ: fresh fetch (1 page, data 07-21..10-29): 0/4 index cliffs cluster on REAL data now (09-29
  0.13x/2r), but the span no longer reaches the Apr-Jun off-index clusters the index-contradicted
  label rests on, so the stamp cannot be re-earned on this span (and the 10-30 window closes 11-04).
  Stamp: the pre-chore one, restored. Operator: keep it, or let it lapse to pending.
- First effect of the refreshed index on the live bot: a 7-day reminder for CARV's 9 Nov cliff
  (sourced row, 0.98% of max supply). Delivery: operator to confirm.

## 2026-11-03 — A WINDOW IS SCORED AFTER ITS LAST DAY; ENA OCTOBER A CATCH-UP; ZRO OBSERVED; REZ LAPSED

Operator decisions on the 2026-11-02 report, as implemented:
- WINDOW TIMING. cadenceDecision scored once now passed the window's LAST day at 00:00, so that day
  was counted for however many hours had run (ENA October stamp 10-09T03:59: 887,353 of the day's
  1,540,407). One rule now, windowScoreableAt(lastDayStart) = last day's end in UTC + 2h
  (WINDOW_SCORE_MARGIN_MS, the explorer's indexing lag): cadenceDecision, cliffClusterDecision, the
  cliff watch's due filter, and detect-cliff-cluster's loadCliffs (a cliff is past only once its
  7-day grid window has closed; between, OPEN — the 10-29/30 cliffs scored on 11-02 were open).
  The poller's fetch-and-decide is exported as scoreWindow() and shared with the re-score.
- annotate-verdict.js gains --exclude [--kind catch-up] (the verdict stays stamped and CONFIRM, and
  is marked outside drift, the spec mean in detect-cadence, and promote-unlock tolerance=auto) and
  --rescore (re-scored by scoreWindow under the current rule; notified/excluded carried; refused if
  the action would change — that is --void). Both log the original first.
- promote-unlock.js gains observe="..." (operatorNote only; refused if anything else would change —
  the verified promote path rebuilds the row and would have dropped ZRO's reviewBy) and
  mechanism=pending reason="..." (a stamp LAPSES through sourceRow: pending, pressure-rule stage, the
  old mechanism and basis recorded in operatorNote).
- Fixture 98 on real data (ENA's October days, ZRO's and REZ's rows); five mutations caught.
- EIGEN stays demoted; a one-time report after its 30 Nov window. L3: one-time report-only cliff runs
  daily 4–10 Nov (stop at the first covered run); the stamp is the operator's.

## 2026-11-03 — DEPOSIT/WITHDRAWAL NOTICES MUTED (operator); REZ LIVE FIXTURES FOLLOW THE LAPSE

- SUSPENSION notices are no longer sent, to the channel or the operator DM, unless
  config.suspensionNotices (SUSPENSION_NOTICES=1). Every detection — open-ended, routine with
  interest, routine without (review log, as before) — goes through processSuspension(): recorded in
  state.suspensionLog (cap 500) with venue, asset, which, routine, interest and action, logged to
  bot.log when muted, and counted on the heartbeat: "Deposit/withdrawal notices: muted · N seen 24h".
  suspensionInterest still runs, so the cross-venue memory keeps working while muted.
- Dependencies checked: nothing reads a suspension. Delistings write pendingDelists and suspensions
  read it, not the reverse; CONFLUENCE, listings and the digest take no suspension input; SUSPENSION
  appears elsewhere only as a FACT type (budget), a label (dispatcher), a route (routes.js) and the
  boot admit self-test. Pure resumption notices were never a message type: eight phrasings classify
  as null (unclassified review log) or operational noise.
- Fixture 99 (12 checks); three mutations caught (default on, muted still dispatched, muted not logged).
- MY MISS, fixed here: the 2026-11-03 data commit (REZ lapse, f0406dd) was pushed without re-running
  the suite, and three LIVE fixtures pinned REZ as index-contradicted — the tree failed its own suite
  until this patch. The LIVE checks now pin the lapse; the stamp's behaviour is tested on REZ's row
  frozen at v0.37.10 (fixtures/rez-row-2026-11-02.json). A data commit runs the suite like a code commit.

## 2026-11-04 — ARB ON ARBITRUM ONE AND STRK ON ETHEREUM: WHAT THE CHAIN CAN AND CANNOT CHECK

v0.37.14 ships the Arbitrum One reader (discover-vesting --chain arbitrum by genesis trace;
detect-cadence --chain arbitrum via Etherscan V2). The cadence watch is NOT extended: nothing found
matches ARB's claim. Report to the operator before any further build.

ARB (claim: 92.65M on the 16th, team/advisors/investors):
- Discovery (2026-11-04T10:14): 246 addresses — 160 vesting wallets (A), 54 Safes (D), 10 other
  contracts (C), 22 EOAs — 32.4% of supply. Genesis matches the published allocation: airdrop
  TokenDistributor 1,162.2M, DAO FixedDelegateErc20Wallet 3,527.0M, four GnosisSafeL2 5,310.8M
  (team 2,694.0M · investors 1,754.0M · foundation 750.0M · 112.8M).
- detect-cadence over 224 wallets, all covered: NO cadence on the 16th (16 Sep 258k, 16 Oct 395k).
  Family MONTH-END x30, cv 1.12. Two month-end metronomes, neither the claim:
  ArbitrumFoundationVestingWallet 0x15533b77 (funded 699.5M by the foundation Safe), mean 14.40M,
  cv 0.07, 30 months; a GnosisSafe 0xd6c8a4e7 exactly 10.00M at month end for 27 months.
- WHY no 16th: ArbitrumVestingWallet (159 wallets, start 2024-03-16, duration 1,095d) overrides
  OZ's linear curve — a quarter vests at start, the rest "proportionally each month"
  (SECONDS_PER_MONTH = 365d/12). The monthly unlock is a CONTRACT STEP; tokens move only when a
  beneficiary claims. The claim's arithmetic is the allocation's: (2,694M + 1,753M) x 3/4 / 36 =
  92.65M. The trace found 793.3M of it; 3,306M of team+investor ARB went through EOA 0x9db4e304,
  which the trace does not follow past hop 1.
- A check that can fail EXISTS in principle: vestedAmount(ARB, t) (OZ view) on every
  ArbitrumVestingWallet just before/after each monthly step, summed vs 92.65M — after following the
  distribution EOA to the remaining wallets. Not built (operator decision).

STRK (claim: 127M on the 15th through 2027-03-15):
- The vesting is NOT on Starknet L2. The L2 token's first 6,000 transfers (blocks 505,964-556,867)
  carry ~205M across 3 large recipients, none of which sent anything on 09-15 or 10-15. Supply
  originates on Ethereum (CoinGecko platforms.ethereum, confirmed by the token's own name/symbol):
  holders include StarknetERC20Bridge 4,384.7M, ten GnosisSafes 1,007.3M, 104 LockedTokenGrant
  contracts 405.5M, 1,279 EOAs 4,054.9M (holders down to ~98k STRK).
- Grant outflows Jun-Oct 2026 (all 104 covered): 4.37M, 4.89M, 6.85M, 49.18M (one 38.6M day on
  09-05), 7.31M — against 127M a month. Pull-based claims: outflows cannot test the claim, and the
  ~635M still to unlock exceeds what the grants hold.
- Starknet readers: starknet-rpc.publicnode.com answers starknet_getEvents keyless (keys = [Transfer,
  from, to]); Nethermind free RPC failed to connect; OnFinality public 429s without a key; dRPC and
  1RPC public do not serve the methods; Voyager's API has /token-transfers with a free key by form.
  None is needed: there is no STRK vesting on L2 to read.
- No transfer-based check of the 127M claim exists. A contract read of the grants' unlock state
  might; not investigated. Per the operator's rule, the 2026-11-20 task recommends a lapse unless an
  on-chain check that can fail is shown.

## 2026-11-05 — ARB TEAM+INVESTOR TRACE PAST THE DISTRIBUTION EOA: INCOMPLETE

Step 1 of the operator's 2026-11-05 ARB decision (report only). Probes, not repo code: the trace
(Etherscan V2, chain 42161) followed the team and investor Safes outward, at most 400 addresses and
5 hops, classifying 2,778 addresses in 3,905 calls (2026-11-05T10:18Z, no truncated history). A replay
then re-read the 400 followed addresses (93,160 transfers, 489 calls) and moved team ARB through them
in chain order. Every number below comes from deduplicated transfers, never the discovery file's
`received` field. That field double-counted genesis Safes, and v0.37.15 fixed it.

DENOMINATOR, the on-chain genesis: team Safe 0x148440e0 2,693,961,299 + investor Safe 0x33225c65
1,753,992,622 = 4,447,953,921 ARB. The row's and the index's 92,645,833/month is the published round
split (26.94% + 17.53% = 4,447M) x 3/4 / 36. On-chain genesis gives 92,665,707 (+19,874/month, 0.02%).
Not corrected: the monthly figure that matters is what the vesting wallets were funded with (step 2).

THREE BUCKETS. The main figure is pro-rata. The range is team-first to team-last at the 322 mixed
addresses that received both team and outside ARB.
  1. in identified vesting contracts   810.7M  18.2%  (18.2–18.3%)  220 ArbitrumVestingWallets
  2. reached, not in vesting           859.6M  19.3%  (19.2–19.9%)  held at followed EOAs, largest 0x1190cea3 112.9M
  3. not reached                      2,777.6M 62.4%  (61.9–62.5%)  2,110 queued-not-followed addresses
CALL: INCOMPLETE (not reached 62.4% > 10%). This is not "under 90%". The range is narrow because the
vesting wallets were funded from pure team/investor addresses: ordering at mixed addresses barely
matters. Exchange 0.0M is not "no exchange": exchange wallets on Arbitrum are mostly plain EOAs, and
EOAs are not classified.

WHAT DRIVES IT. The distribution EOA 0x9db4e304 sent its whole 3,436.8M in 22 transfers to ONE EOA,
0x1e7016f7. That EOA took in 4,947.0M of team ARB and 7,048.0M of outside ARB, sent 4,923.4M of the
team ARB on, and sent 0.6M of it straight to vesting. Below it, team ARB is spread over EOAs at
hops 3–4. Not reached by address: top 10 593.3M, top 50 1,334.8M, top 200 2,392.8M. The largest are
0x0659fb78 215.5M and 0x98c7f1db 104.8M (both EOAs, hop 4).

COST TO FINISH (trace pace ~0.48 s/call; ~9.8 calls per followed address including classifying its
~7.9 new recipients >= 1,000 ARB):
- getting not-reached under 10% needs 2,332.9M resolved, which the top 180 addresses carry:
  ~1,800 calls, ~15 min. That moves the mass one hop. It ends the flow only if those addresses pay
  into vesting contracts. None below the hub has so far.
- the whole queue (2,148): ~21,000 calls, ~2.8 h. It yields ~17,000 new addresses, and the next
  hop costs ~166,000 calls (~22 h). Each hop is ~8x the last. Check the free key's daily quota
  before any such run.
No decision taken. Step 2 (the contract-schedule check) is not reached.

The 2026-11-04 "trace found 793.3M" was a sum of `received` and is superseded: 810.7M pro-rata
(813.1M raw edges).

Probes kept in the session scratchpad: probe-arb-eoa-trace.mjs, probe-arb-partition.mjs (stub-tested:
INCOMPLETE and AMBIGUOUS worlds, denominator derived from genesis).

## 2026-11-05 — ARB AND STRK LAPSE AT THE 30 NOV REVIEW; DISCOVERY PRINTS PROGRESS

OPERATOR DECISIONS (2026-11-05):
- ARB lapses to sourced at the 2026-11-30 review, with no further trace hops. ARB's operatorNote
  records, as OBSERVED, NOT CLAIMED, that EOA 0x1e7016f7 received ~4.9B of team ARB alongside
  ~7.0B from elsewhere and looks like a custodian, so on-chain vesting cannot be verified.
  Written through promote-unlock.js observe=; only operatorNote changed.
- STRK: the 2026-11-20 task recommends the lapse; the operator confirms then. The task was
  rewritten to recommend the lapse for both rows, with no new probes.

THE TWO LAPSES ARE NOT THE SAME. From 2026-12-01 (reviewBy < today) the cadence watch records a
review-expired demotion and DMs the operator. The row then goes SILENT (cadence-demoted), not
sourced. "Lapse to sourced" is a separate step: promote-unlock.js provenance=sourced
source=defillama reason="..." rebuilds the row from data/unlock-index.json as a tier correction.
That breaks two LIVE checks that pin ARB/STRK as verified dead-man rows (the "no verified row is
WEAK" and "coverage line ... all six" checks), so it ships with fixture updates and a suite run.
The 20 Nov task writes the commands out and does not run them.

v0.37.16: discover-vesting.js prints progress (CLAUDE.md "Long probes print progress"). Every
phase gets a start line, then a line every 100 items or 2 minutes; each line carries the UTC time,
done/total and API calls. The 2-minute line comes from a timer, so a hanging item still prints with
an unmoving count. Phases: Ethereum, holder pages and classify contracts; Arbitrum, genesis
transfers, trace and classify the rest; the CLI, tokens when more than one. Silent unless a log is
given, so bulk-scan's imported discover() stays quiet. Fixture 101 checks count, time and timer;
fixture 100 checks the Arbitrum phase order and silence. A mutation (timer disabled, trace phase
line removed) fails exactly those 2 checks. Suite 1,403.

ALSO 2026-11-05: the ARB discovery re-run with v0.37.15 (VPS data/vesting-discovery.json, backup
at /tmp/vesting-discovery.before-0.37.15.json) reads each genesis Safe's single transfer (team
2,693,961,299, was 5,387,922,598). Only the 6 genesis-funded addresses changed; bucket A is
unchanged at 1,492,827,525.

## 2026-11-05 — ARB RETURNS TO SOURCED NOW; STRK HELD VERIFIED (THE INDEX DOES NOT CARRY ITS CLAIM)

Operator decision: convert ARB and STRK to sourced now rather than wait for 30 Nov, with a check
that both rows keep their dates and amounts after the rebuild. ARB passed it; STRK did not.

ARB, tier correction verified -> sourced (promote-unlock.js provenance=sourced source=defillama
reason="verified claim not checkable on-chain: team ARB passed through custodian-like
0x1e7016f7; see 2026-11-05 notes"):
- Amount kept: 8 index events, every one 92,645,833.
- The day is settled by the index: 07-16, then the 15th Aug–Dec 2026 and the 14th Jan–Feb 2027
  (DefiLlama steps ~30.44 days). The retired verified claim said the 16th. That discrepancy is
  recorded twice: in tierHistory.retracted.monthlyDay, and as an OBSERVED, NOT CLAIMED line on
  operatorNote.
- Stage STANDARD by the pressure rule (median 0.9265% of max supply). Chain arbitrum.
- The custodian observation in operatorNote was carried over.

CODE: sourceRow's tier correction now retracts monthlyDay and date along with events, reviewBy,
falsifier and the rest. Before this, a verified row's day claim vanished without trace on the
way back to sourced. There is a fixture for it.

STRK, HELD VERIFIED (operator's call after the check failed). The index carries 226,356,431 a
month on the 14th (13th from November) across insiders+liquidity+privateSale, where the row claims
127M on the 15th. The 127M is visible inside the index: 190,523,098 − 63,523,098 = 127,000,000,
ending March 2027. But a sourced row cannot split categories, so it would alert the full 226M.
STRK's review lapses on 2026-11-30: from 2026-12-01 the dead-man check demotes it and it goes
silent. The 2026-11-20 task is now STRK-only and recommends that lapse.

FIXTURES:
- ARB's and STRK's verified rows are frozen in fixtures/arb-row-2026-11-05.json and
  fixtures/strk-row-2026-11-05.json. The dead-man checks run on both.
- The STRK T-0 acceptance replay reads the frozen row, so it stays the verified shape whatever
  the live row becomes.
- LIVE checks pin exactly 5 verified rows (EIGEN, STRK, MOVE, ENA, ZRO); the heartbeat's
  coverage line now reads "5 verified".
- ARB is pinned as sourced: the custodian reason, retracted 16th/reviewBy/NONE, 92,645,833 on the
  15th, and both observations.
- Sourced ingests: 30 -> 31.

PRESSURE FLOOR re-derived with ARB in the sourced population: value unchanged at 0.0597, n 30 ->
31, no stage flips. With STRK it would also have stayed 0.0597 (n 32).

INDEX: fetched 2026-11-02T20:02; SOURCE_STALE_DAYS 21, so it goes stale about 2026-11-23T20:02.
A report-only reminder is scheduled for 2026-11-18 to run NEXT-SESSION.md's per-protocol
browser-pane refresh (Route B). Steps 5 and 7 of that chore are still written as inline node -e,
which CLAUDE.md forbids: write them as files.

## 2026-11-05 — STRK RETURNS TO SOURCED AT THE INDEX FIGURE; THE REFRESH CHORE RUNS FILES

Operator decision, later the same day as the hold: convert STRK to sourced, and let the index
figure become the claim.

STRK, tier correction verified -> sourced (promote-unlock.js provenance=sourced
source=defillama reason="vesting on Ethereum LockedTokenGrants, outflows 4–7M/month vs claimed
127M; no on-chain check can fail"):
- The claim is now the index's: 226,356,431 a month on the 13th–14th through Dec 2026, then
  190,523,098 (Jan–Feb 2027), then 63,523,098 (from 2027-03-15, insiders+liquidity). There are
  17 events. Stage STANDARD (median 0.6355% of max supply); chain starknet.
- The retired claim (127M on the 15th through 2027-03-15) is in tierHistory.retracted with
  monthlyDay 15, reviewBy and falsifier NONE.
- operatorNote records, as OBSERVED, NOT CLAIMED, where the 127M sits inside the index. The
  arithmetic was checked against the row's own events before writing:
  - the Jan–Feb 2027 total, 190,523,098, minus the 63,523,098 that continues from March is
    exactly 127,000,000;
  - that step ends after 2027-02-13, when privateSale leaves the event categories;
  - the Jul–Dec 2026 total, 226,356,431, carries a further 35,833,333 that ends after December.
  "The index total minus 63,523,098" holds only for the Jan–Feb total, not for 226,356,431.
- Fixtures: LIVE pins exactly 4 verified rows (EIGEN, MOVE, ENA, ZRO), and the heartbeat's
  coverage line reads "4 verified". STRK is pinned as sourced, with its history and the
  observation. Its frozen verified row (fixtures/strk-row-2026-11-05.json) still feeds the
  dead-man checks and the T-0 acceptance replay. Sourced ingests 31 -> 32.
- Pressure floor re-derived: 0.0597 unchanged, n 31 -> 32, no stage flips.
- The 2026-11-20 review task is cancelled (disabled, kept for the record): neither row has a
  review left to lapse.

THE REFRESH CHORE RUNS FILES. NEXT-SESSION.md steps 5 and 7 were inline `node -e`, which
CLAUDE.md forbids. They are now committed root scripts:
- reingest-sourced.js (step 5): copies unlocks.json aside to data/chore/unlocks.pre-<stamp>.json,
  re-ingests every sourced row (or the named ones) through promote-unlock.js with a progress
  line per row, then diffs every row's KEYS (the 2026-10-01 ORDER loss) and prints stage
  flips, moved first events and [OPERATOR] lines. Exit 1 on a lost key, a missing row or a
  failed run.
- derive-pressure-floor.js (step 7): read-only. Prints recorded vs derived, the rows nearest
  the floor, and the stage flips recording would cause. Exit 0 unchanged, 2 moved.
- Run on a boot-check copy against the 2026-11-02 index: no row lost a key, and ARB and STRK
  came through byte-identical. The one change was CFG STANDARD -> LOGGED: CFG sits exactly
  on the floor (median 0.0597), as the floor's basis already says.
- Fixture 102 covers rowKeyDiff (the ORDER loss, a missing row, a stage flip, a moved first
  event; a value change alone is not a loss), floorReport (live unchanged; a stale record
  reads MOVED), and NEXT-SESSION.md steps 5 and 7 carrying no inline command.
- promote-unlock.js printed "TIER CORRECTION verified -> sourced" on every re-ingest of a row
  that already carried tierHistory. It now prints only when the run made the correction.
- The 2026-11-18 reminder now points at both files and runs derive-pressure-floor.js as a
  read-only baseline.

## 2026-11-06 — THE COVERAGE LINE SPLITS VERIFIED INTO ACTIVE AND DEMOTED

The heartbeat's coverage line read "4 verified" while two of the four were demoted: EIGEN
(cadence watch PARTIAL, 2026-11-02) and ZRO (review expired 2026-09-22). Both are silent until
re-verified, so the count overstated what alerts.
- unlockCoverage now reads "4 verified (2 active · 2 demoted: EIGEN, ZRO) (3 cadence-watched ·
  0 contract-cliff · 1 review-dated)". The total stays 4, because a demoted row keeps its
  verified tier in unlocks.json. The mechanism breakdown is kept and still counts all four.
- Demotions come from activeDemotions over data/cadence-watch.json, the same set the alert
  loop skips. A demotion on a sourced row (ORDER) or one superseded by a newer event does not
  count. With no demotions the line reads "(N active · 0 demoted)", counted not omitted.
- Called with rows (fixtures), unlockCoverage is pure and counts only the demotions passed in.
  Called bare (the heartbeat), it loads the watch state.
- Fixture 103: synthetic split, the pure call, and LIVE "2 active · 2 demoted: EIGEN, ZRO"
  against the mirrored VPS cadence-watch.json.

## 2026-11-11 — PERP-LIST WATCHER (BYBIT, BINANCE) AND THE TRADFI CATEGORY

THE MISS. DANGOTEUSDT appeared on Bybit futures (symbolType stock, PreLaunch, launchTime
09:22:26Z, auction 11:00Z, trading 11:30Z). The announcement poller saw the notice at
09:22:15Z, 11 s before the contract existed. Its title contains "Tradfi", which matched the
equity text rule, so classify() returned null. Null also means "matched no pattern", so the
notice was filed in data/unclassified.json. It had been recognised and dropped, not missed.
Nothing read Bybit's linear instrument list except loadDerivStockSymbols (a 6-hourly
stock-symbol cache). The default list call returns Trading rows only: 930 rows, without
DANGOTE.

OPERATOR DECISIONS (2026-11-11):
- TradFi perps are POSTED, as their own category (TRADFI, header "🏛 TRADFI PERP · <venue>").
  - This covers Bybit symbolType stock/ETF and Binance TRADIFI_PERPETUAL × EQUITY (plus HK_,
    KR_, CN_EQUITY and PREMARKET = pre-IPO).
  - Commodity and forex contracts stay excluded (noteExcluded).
  - TradFi perps never take the tier-1 bypass, and are never counted as crypto listings in
    outcomes or the ladder.
  - At most 5 messages per UTC day; the rest share one digest line. The prose lint applies.
- The watcher is built for Bybit and Binance USD-M first. OKX and Bitget follow, one per session.
- Equity announcement drops go to noteExcluded. TradFi notices route to the category.
  loadDerivStockSymbols also reads the PreLaunch list.

WHAT SHIPPED:
- src/sources/cex/perp-watch.js polls each venue every 60 s.
  - Bybit: the default list plus status=PreLaunch, paginated, with a 5-page cap. A list still
    holding a cursor at the cap is cut off and refused.
  - Binance: exchangeInfo, which carries PENDING_TRADING in the one list.
  - The baseline is persisted (st.perpLists) and seeded silently on the first run.
  - 90% shrink guard plus a 300-row floor.
  - A missing symbol is never a delisting. It is carried forward for 30 days, so a short
    list cannot make the symbols it dropped look new later.
  - Pre-launch is alerted. The move to trading EDITS that message.
  - New means a perpetual contract on a base the venue has not listed. Dated futures (24
    Bybit expiries in 30 days) and a second quote for a known base (Binance HYPEUSDC) are
    logged, not alerted.
  - Instrument types the watcher does not know are recorded unclassified and never pushed.
- Crypto perps from the watcher are PERP facts under PERP:<venue>:<BASE>. Announcements now
  give their PERP alerts the same key and asset, so a perp seen by both alerts once (fixture
  104 runs this through the real dispatch).
- src/sources/cex/tradfi.js holds the message, the cap, the lint (TRADFI_CLAIM: no
  "opportunity" framing; a hit is refused) and the hold.
  - On a watched venue a TradFi notice is held 10 min so the watcher's fuller message wins.
    If the watcher does not claim it, it is posted from the notice.
  - On any other venue the notice is posted at once.
- A published start time is shown only while it is ahead. Binance GAIBUSDT has sat in
  PENDING_TRADING with an onboardDate of 2025-11-20.
- The heartbeat carries one line per venue.

BYPASS AUDIT, trigger 3 (re-run, comment beside LISTING_TIER1):
- Binance is tier-1, and its PERP facts now also come from the instrument list.
- Over the 30 days to 2026-11-11 there were 15 new Binance bases: 1 crypto (PREDICT) and 14
  TradFi. The TradFi ones never take the tier-1 route. Added tier-1 volume is about one crypto
  perp fact a month, deduplicated against the notice.
- Bybit, in the same 30 days: 37 new bases (30 stock, 3 ETF, 1 forex, 2 innovation, 1 crypto).

MEASURED LIVE (desktop, read-only, outputs stubbed): Bybit 938 contracts (8 pre-launch;
627 crypto, 303 TradFi, 8 excluded); Binance 944 (3 pending; 709 crypto, 226 TradFi, 9
excluded). No unknown types. About 1.3 s and 0.7 s per poll.

KNOWN LIMITS:
- On venues with no watcher (OKX, Bitget, KuCoin), a TradFi notice cannot be told from a
  commodity one; both post as TradFi until those watchers exist.
- The display name keeps everything but the legal suffix: "Dangote Petroleum Refinery and
  Petrochemicals", not the operator's shortened "Dangote Petroleum Refinery".
- DANGOTE itself is in the seeded baseline as pre-launch. When it opens at 11:30Z today
  there is no opening message to edit, so it is logged, not posted late.

## 2026-11-11 — THE COVERAGE-LINE LIVE CHECK DERIVES THE DEMOTED SET

v0.37.20 was tagged and pushed, then the pre-deploy mirror of the VPS cadence-watch.json
turned one LIVE fixture red. The cadence watch DEMOTED ENA at 2026-11-10T02:03Z (kind DEMOTE,
window 2026-11-05..2026-11-09). The v0.37.19 check had hard-pinned the demoted names as
"EIGEN, ZRO". The live line now reads "4 verified (1 active · 3 demoted: EIGEN, ENA, ZRO)",
which is the split doing its job. The gated deploy would have refused, correctly.

The demoted set is the bot's to change, so a hard pin breaks on every verdict. The LIVE check
now derives the expected line from activeDemotions over the live rows, and requires every
name to be a verified row. The format stays pinned by fixture 103's synthetic checks. The tag
does not move, so the fix ships as the next version and v0.37.20 is deployed only as part of it.

Delivery of the ENA demote notice is not verifiable from disk: operator to confirm.

## 2026-11-13 — MACRO RELEASES SHOW ACTUAL · FORECAST · PREVIOUS (CPI, PPI)

SOURCES TESTED FROM THE VPS (2026-11-11, report first):
- ForexFactory's weekly file (nfs.faireconomy.media/ff_calendar_thisweek.json) is the only
  keyless source that answered with consensus forecasts. It covers the current week only (the
  next-week file is a 404), with forecast and previous and no actual.
- Trading Economics guest API: 410, discontinued. Nasdaq: timed out 4x. FXStreet 401,
  TradingView 403, Investing 403, MarketWatch 401 (captcha redirect). Not worked around.
- Myfxbook RSS carries Previous/Consensus/Actual for the current day only.
- The Cleveland Fed nowcast is a model, not a consensus; not used.
- Finnhub, FMP and FRED need keys (FRED has no forecasts).

OPERATOR DECISIONS (2026-11-12):
- ForexFactory, named "forecast: ForexFactory"; matched on country + title, never title alone.
- A T-60m snapshot into state, stamped; only that snapshot is used.
- Yearly lines show actual and previous with no forecast field. "forecast: not available"
  appears only where a series normally has one. No Cleveland Fed figures.
- Core CPI and core PPI actuals from BLS. Previous from BLS, revisions included.
- Lint: hotter, cooler, beat, miss, surprise, dovish, hawkish.
- NFP, PCE and the Fed are mapped only after each one's week is read and reported:
  PCE 25 Nov, NFP 4 Dec, Fed 9 Dec.

WHAT SHIPPED:
- src/sources/calendar/forecasts.js
  - FORECAST_MAP: CPI and PPI only, monthly lines only.
    - CPI: "CPI m/m" and "Core CPI m/m"; PPI: "PPI m/m" and "Core PPI m/m"; all country USD.
    - A row must also sit within 10 min of the release time.
    - No row, two rows, or a value that is not a plain percentage: left out and named in the
      snapshot's problems.
  - The snapshot (rec.forecast) is due from T-60m to the release; a failed fetch is retried at
    most every 5 min.
  - It is stamped with when the fetch started. A snapshot at or after the release is refused
    by buildSnapshot, and usableForecast will not read one, whatever its status says.
- figures.js
  - The BLS query adds CUSR0000SA0L1E/CUUR0000SA0L1E (core CPI) and WPSFD49104/WPUFD49104 (core
    PPI), and reaches two years back.
  - blsFigure returns rows: headline y/y, core y/y, headline m/m, core m/m, each with actual
    and previous recomputed from the same response, so a revision is in it.
  - A yearly change with no base-year index says so: October 2025 CPI was never published, so
    October 2026 CPI y/y reads "not computable (BLS has no Oct 2025 index)".
- macro.js: the T+5m (and T+30m, when it carries the figure) message for CPI and PPI renders
  "📊 <full name> · Oct", the four lines, the market line, and "Source: BLS · forecast:
  ForexFactory". The operator sees when the snapshot was taken, or why there was none.
  - The full name stays in the title; the no-bare-abbreviation rule (fixture 74) still holds.
- prose-lint.js: MACRO_SPIN and macroProblems. They are separate from DIRECTION, so an
  operator basis line's "near miss" (unlock-promote) is not caught by a macro rule. The
  bot's own "missed" stage word does not match.
- Heartbeat: one "Macro forecasts:" line.
- Fixture 105, on the two real captures (fixtures/ff-thisweek-2026-11-11.json,
  fixtures/bls-cpi-ppi-2026-11-13.json):
  - PPI renders with the real saved forecast (taken 47h before the release). Its October
    index points are SYNTHETIC, appended to the real response, because October PPI was not
    out at capture time.
  - The capture taken after the 10 Nov CPI is refused as a CPI snapshot.
  - Also covered: the Swiss "PPI m/m" in the same file, and "hotter than expected".

FOLLOW-UPS (report only):
- After the 13 Nov PPI: freeze the real October PPI and the real T-60m snapshot as fixtures,
  replacing the synthetic points. Check Myfxbook's RSS for consensus and actual on the day.
- PCE 25 Nov, NFP 4 Dec, Fed 9 Dec: read that week's file and report the mapping before
  enabling each.

## 2026-11-17 — FUNDING-RATE NOTICES MUTED (operator)

Operator: no funding-rate messages to the channel or the operator DM. Detection and logging
continue, so the history is kept. FUNDING_NOTICES=1 (config.fundingNotices) re-enables them,
the same pattern as SUSPENSION_NOTICES. Default off.

- THE GATE is in dispatcher.js, after admit and before both the escalation edit and the send:
  type FUNDING, both sources (CEX:FUNDING from Binance funding.js, PERPDEX:FUNDING from
  Hyperliquid). No funding message leaves by any path while muted, including an edit of a
  thread opened before the mute.
- DETECTION unchanged: percentile threshold and state-entry machine. Every admitted extreme is
  recorded in state.fundingLog (cap 500, action muted|send) and logged to bot.log ("[funding]
  extreme muted (config.fundingNotices off) · venue SYMBOL rate · reason") BEFORE dispatch.
- Heartbeat line: "Funding-rate notices: muted · N seen 24h" (ON when the flag is set).

WHAT USES FUNDING AS AN INPUT (checked, left working):
- OUTCOMES: yes. A dispatched funding fact writes a tracked outcomes row, used for the 24h
  measurement and the pushed-vs-suppressed comparison per module. Muted, the row is still
  written, suppressed 'muted:config', kind FACT.
- EXECUTABILITY: yes, as a side effect. Each funding notice ran the depth check and seeded the
  universe verdict for its pair. Muted, the check still runs and still seeds the verdict.
- CONFLUENCE: no (whale withdrawals + DEX/CEX activity only).
- DIGEST: no (it reads only 'listing-deferred' rows, so a muted row never enters it).
- The cooldown is still marked on a muted alert, so the detector's rhythm is unchanged.
- The /start welcome lists "⚡ funding" only while funding notices are on.
- Not affected: Hyperliquid OPEN INTEREST messages (type OI). They quote the market's funding
  rate in a line but are not funding notices, so they still send.

Fixture 106 runs the real dispatch with sending off. Muted: false, no thread, cooldown set,
outcomes row written. Flag on: sent. Also covered: the log line and the heartbeat count, and
that the gate sits before both the escalation edit and the send.

## 2026-11-21 — YEARLY LINES: BLS-PUBLISHED, ELSE COMPUTED, ELSE LEFT OUT; THE 13 NOV PPI

THE 13 NOV PPI (v0.37.22, from disk):
- The snapshot was taken at 12:30:47Z (T-59m): PPI m/m 0.4%, Core PPI m/m 0.3%, nothing left
  out.
- T+5m was sent at 13:35:57Z, and bot.log has it verbatim:
  - "📊 Producer Price Index (wholesale inflation) · Oct"
  - Headline y/y: 6.5% · previous 6.3%
  - Core y/y: 5.0% · previous 5.0%
  - Headline m/m: 0.3% · forecast 0.4% · previous 1.4%
  - Core m/m: 0.3% · forecast 0.3% · previous 0.8%
  - BTC +1.08% · ETH +1.00% to T+6m
  - Source: BLS · forecast: ForexFactory
- No T+30m (figure out at T+5m). Delivery: operator to confirm.
- BLS revised September between ForexFactory's file and the release (headline 1.3 -> 1.4, core
  0.7 -> 0.8). The message showed the revised BLS figures, as designed.
- Myfxbook's RSS on the day carried previous, consensus and actual for 7 US PPI lines. PPI MoM
  consensus 0.4%, actual 0.3%; Core PPI MoM 0.3%/0.3%; PPI YoY 6.6%/6.5%; Core PPI YoY
  5.0%/5.0%. Its m/m consensus equals ForexFactory's. It is a possible same-day backup, and it
  alone has y/y consensus. Not wired.

BLS CALCULATIONS (operator, 2026-11-13/21):
- Keyless, BLS answers "Calculations have been disabled for this request".
- BLS_API_KEY was added to the VPS .env on 2026-11-13 by a streamed script; never read or
  printed.
- The real keyed capture (fixtures/bls-calc-2026-11-21.json, key not in it) shows that October
  2026 CPI has NO published 12-month change, headline or core (October 2025 index missing). It
  has published 1-month changes (0.4%, 0.3%). October PPI is published: 6.5% headline, 5.0% core.

WHAT SHIPPED:
- figures.js
  - With the key: calculations=true. Yearly lines in order: BLS's published 12-month change,
    else computed from both index levels, else no figure.
  - A refused keyed request (status, HTTP or network) is retried ONCE without the key, so a
    key problem only ever drops to "computed".
  - The key is in the POST body only, never logged, and never in a figure or a note.
  - Heartbeat: "BLS key: published 12-month changes, computed where BLS has none" or
    "no BLS key: …".
- macro.js: a line with no figure is LEFT OUT of the public message. The operator lines (in the
  bot.log disk record) say "<line> omitted: <reason>", and which yearly lines were published or
  computed. "not computable" is gone.
- Fixture 105 is now all real:
  - October PPI from the after-release BLS capture (fixtures/bls-ppi-2026-11-13-after-release.json).
  - The bot's own snapshot (fixtures/ppi-2026-11-snapshot.json, from VPS state).
  - It reproduces the 13:35Z message line for line and the stored figure rows value for value.
  - The synthetic October points are gone.
- Fixture 107 covers each path:
  - Published: October PPI, and September CPI (3.7%).
  - Published wins over computed.
  - October CPI: lines omitted, with the reason given.
  - Key rejected, or the keyed request failed: retried keyless, computed lines kept.
  - Calculations disabled: computed.
  - No key: one keyless request.

## 2026-11-21 — UNLOCK INDEX REFRESHED (ROUTE B, 2026-11-21)

The 18 Nov refresh had not been done: the live index was still 2026-11-02T20:02 and would have
gone stale (21d) at ~2026-11-23T20:02Z. Done today, per NEXT-SESSION.md (Route B):
- Keep-set: 53 symbols.
- Pane job on defillama.com/unlocks/celestia: 49 protocols from a list of 372 in ~2m14s (one per
  2s). No challenge, no failures, no missing slug (MOVE -> movement, INJ -> injective-orderbook).
- Carried as 22,848 chars of gzip+base64 in 8 pieces. Each piece's sha-256 matched the pane's
  hash, and so did the whole blob; the gzip CRC passed.
- build-index (the bot's own trim()):
  - NEW 2026-11-21T09:02: 49 protocols, 1,396 events, 953 future, 38 with a future event.
  - OLD 2026-11-02T20:02: 49 / 1,416 / 931 / 38. Same symbol set.
  - PARITY: 47 identical, 2 differ, both DefiLlama revising its own past figures, not carrying
    errors:
    - APT: monthly linear amounts restated ~0.6% lower (793.6k vs 798.2k), and an 11 Oct event
      added.
    - BERA: the 2 Nov cliff restated 57,180 -> 73,656.
    - All past events; no forward reminder changes.
- VPS: old index to data/unlock-index.2026-11-21.bak.json (the date is the refresh day, as with
  the 10-01 and 11-02 backups), new one installed.
- reingest-sourced.js: 32 rows; no key lost, no row missing, no "[OPERATOR] dates MOVED" line.
  - Stage flip: CFG STANDARD -> LOGGED. CFG sits exactly on the floor (median 0.0597). This is
    the expected flip, and its stage is the operator's call.
  - "First event moved" entries are the 120-day past window rolling forward. ARB lost its
    2026-07-16 event (8 -> 7); amount, the 15th and its notes unchanged.
- derive-pressure-floor.js: recorded 0.0597 = derived 0.0597 (p15, n 32). UNCHANGED, no flips.
- The VPS suite then failed ONE LIVE fixture: ARB's sourceEvents.length === 8 pinned the window,
  not the claim. Fixed in this version by dropping the count for ARB and STRK; the amount and the
  dated figures are what the checks hold.
- Next refresh due: the index is stale at 21d (~2026-12-12T09:02Z); refresh by ~2026-12-07.

## 2026-11-21 — YB RETIRED INDEX-EXHAUSTED; REFRESH REMINDER FROM THE BOT (2026-11-21)

Operator decisions after the Route B refresh:
- CFG: left LOGGED (on the floor, 0.0597). "The floor is doing its job."
- YB: retired. Its only listed event (15 Sep 2026) has passed, and the 21 Nov index lists nothing
  after it, so the heartbeat had raised "🚨 1 MUTE: YB:no future event" every day.
  - The tooling had no retire path: promote-unlock.js wrote no retirement, and reingest-sourced.js
    skipped retired rows, so a re-ingest would never have brought YB back. Built here:
    - promote-unlock.js SYM retire=index-exhausted reason="..." (retireExhaustedRow). Refused on a
      row with a future event, a non-sourced row, or a reason under 20 chars. Nothing on the row is
      deleted; sourceEvents stay as history.
    - The chore re-ingests index-exhausted rows. promote-unlock.js re-opens one when the index lists a
      future event (reopenExhaustedRow: retired/retiredAt removed, "RE-OPENED (date)" noted), and
      otherwise leaves it unchanged. The key diff reports "re-opened" and "still retired", not lost keys.
    - Any other retirement (INJ fully-unlocked) still refuses; it is re-opened by hand.
  - Pressure floor: derivePressureFloor counts every row with sourceEvents, retired or not, so YB's
    tranche stays in the population: 0.0597, n 32, unchanged, no flips.
- Refresh reminder: the 18 Nov reminder was a desktop scheduled task. It only fires while the app is
  open, and the refresh was missed. The bot now sends ONE DM line per index at SOURCE_REMIND_DAYS (12)
  through the heartbeat's DM-only send. It is keyed by the oldest live row's fetch stamp and
  delivery-gated. For this index that is 2026-12-03T09:02Z. The ladder's ⚠️ 14d / 🚨 18d heartbeat
  lines are unchanged.
  - Correction to the earlier "stale ~12 Dec 09:02Z": the ladder goes STALE when the whole-day age
    exceeds 21, so the rows go silent at fetchedAt + 22d = 2026-12-13T09:02Z. Refresh by ~7 Dec
    still stands.
- Myfxbook y/y forecasts: not built. If Myfxbook and ForexFactory disagree on a series, only that
  line is held back. But if Myfxbook disagrees with ForexFactory on ANY m/m series for a release, all
  of Myfxbook's y/y forecasts are dropped for that release too, since they have no cross-check.
  Report-only T-60m captures are scheduled for the 10 Dec CPI and the 15 Dec PPI; the build proposal
  follows with the real titles.

## 2026-12-14 — OI AND UNLOCK NOTICES MUTED BY DEFAULT (2026-12-14)

Operator: mute open interest, funding (already muted since v0.37.23, unchanged) and unlock
schedules, to the public channel and the operator DM. Only the messages stop.
- OI_NOTICES=1 / UNLOCK_NOTICES=1 re-enable them (default off), beside FUNDING_NOTICES and
  SUSPENSION_NOTICES.
- One gate in dispatcher.js (MUTE_CLASS: FUNDING→funding, OI→oi, CASCADE→oi, UNLOCK→unlock), after
  admit and before the escalation edit and the send. When muted:
  - the executability check still runs;
  - outcomes rows are still written (suppressed muted:config);
  - the cooldown is marked;
  - OI and UNLOCK are logged to bot.log and to state.oiLog / state.unlockLog (src/core/muted.js).
- What the mute covers:
  - OI: Hyperliquid OI pushes. Maturing moves are kept out of the digest and go to state.oiLog;
    the hourly sample history keeps accruing. CASCADE is included: its message is headlined by an
    OI collapse ("deleveraging: OI −x%").
  - UNLOCK, every source: verified and sourced reminders (T-7/T-3/T-1/T-0/T+3), CoinMarketCal
    unlock events, and exchange "token unlock" notices.
  - The cadence/cliff/source-recheck DMs (cadence-watch.js unlockDM). Muted, a DM returns one muted
    id, so the watch's "notified" stamp advances as on a send and nothing replays when the flag is
    turned on.
  - The index-refresh reminder DM (v0.37.26), stamped handled per index.
- Still running: the cadence, cliff and source-recheck watches, verdict stamping, the re-ingest and
  the pressure floor. The heartbeat keeps the coverage, sourced-firing, cadence and correction lines.
- The heartbeat's two lines "Deposit/withdrawal notices: ..." and "Funding-rate notices: ..." are
  replaced by one: "Muted: funding N · OI N · unlocks N · deposit/withdrawal N (seen 24h each)". A
  class whose flag is on moves to a "· sending: ..." tail.
- Dependency found: the heartbeat's "🚨 ZERO FACTS with a live funnel" alarm counts SENT fact rows.
  Over 1–14 Dec, OI (57) and unlocks (~49) were about half the facts sent. A day with no listings
  can now raise it falsely. Not changed; the operator is asked.
- Context: the unlock index (2026-11-21T09:02) went STALE 2026-12-13T09:02Z; the refresh was not
  run. The 3 Dec reminder was logged sent ([refresh-reminder] sent to 1 recipient(s), bot.log.11.gz).

## 2026-12-14 — ZERO FACTS COUNTS MUTED DETECTIONS; UNLOCK INDEX REFRESH PAUSED WHILE MUTED (2026-12-14)

Operator decisions after v0.37.27:
1. ZERO FACTS: muted detections are proof the detectors are alive. The heartbeat's Messages line reads
   "(S fact rows sent 24h · M muted detections 24h)", where M is the sum of the four muted logs
   (funding, OI, unlock, deposit/withdrawal). Muted OI/funding outcome rows are not counted again.
   🚨 fires only when S + M = 0 on a live funnel (more than 20 rows).
2. The unlock index refresh is PAUSED while UNLOCK_NOTICES is off. NEXT-SESSION.md's refresh chore is
   not run until unlocks are switched back on. In the heartbeat's Sourced firing line:
   - the age arm reads "Unlock index: Nd old (refresh paused while unlocks muted)" with no 🚨/⚠️;
   - the coverage arm loses its 🚨 the same way;
   - rows silent only because the index is stale count as silent by design, not as a 🚨 MUTE fault;
   - other faults (no future event, retracted, unparseable stamp) still raise.
   When UNLOCK_NOTICES comes back on and the index is stale, unlockResumeCheck logs one line and DMs
   it once ("... refresh the unlock index before unlock messages resume ..."). The trigger is the
   first poll that sees the flag on after state.unlockNoticesSeen was 'off'. Delivery-gated. Nothing
   is sent from stale rows: rowSilence already returns 'stale'.
   - To resume: refresh the index (Route B), then set UNLOCK_NOTICES=1 and restart. If the order is
     reversed, the bot says so and stays silent on sourced rows until the refresh is done.

## 2026-12-18 — SHORT MACRO MESSAGES; MYFXBOOK YEARLY EXPECTATIONS; 2027 CALENDAR (2026-12-18)

Operator decisions (18 Dec):
1. One headline figure per release, at T+5m (or at T+30m if the figure was late):
   - CPI and PPI: "US PPI (yearly) came in at 5.7%" / "Expectations: 5.9%" / "Source: BLS · expectations: Myfxbook".
     When BLS has no yearly figure (October 2026 CPI), the headline is the monthly one and says "(monthly)".
   - Payrolls: "US jobs report: +120K jobs". The Fed: "Fed held rates at …", "Fed raised rates to …" or "Fed cut rates to …".
   - No core, monthly or previous lines, and no BTC/ETH line. All of it stays in the operator copy, which
     goes to bot.log only: the dispatcher's operatorCopy 'log' sends the operator DM the short text.
   - With no usable expectation, the line is left out. There is no "not available" text.
   - One message per release: T+5m waits (re-asking every 5 min) until the figure is out. T+30m sends only
     if T+5m did not, for every tier. FULL-tier HOLDING/FADING messages are gone.
   - "US CPI", "US PPI" and "US PCE" are allowed names in macro text (macro.js bareAbbreviation); the prose
     lint still runs.
   - The T-24h and T-60m previews are unchanged (full name, plain sentence, prior/consensus line).
2. Myfxbook RSS supplies the yearly consensus (verified on the real 15 Dec capture, T-54m). The rules
   match ForexFactory's: one fetch at T-60m, stamped, refused at or after the release, exact title.
   Cross-check against ForexFactory's monthly forecasts: a gap of at most 0.1pp is normal spread. A wider
   gap or opposite signs on ANY monthly series drops the yearly figure for that release. With no monthly
   series in both snapshots there is no cross-check, and it is dropped too (Claude's reading of the rule).
3. The bot takes its own Myfxbook and ForexFactory snapshots at T-60m for CPI, NFP and the Fed: logged, not
   shown. The snapshot log lists every US item at the release time, plus what would have shown. The
   operator enables each kind with MACRO_EXPECTATIONS=CPI,NFP,FOMC; this adds to PPI and never replaces it.
   Unconfirmed titles: Myfxbook "United States Inflation Rate YoY/MoM", "United States Non Farm Payrolls" and
   "United States Fed Interest Rate Decision"; ForexFactory "Federal Funds Rate". Read the first log before
   enabling. The desktop capture tasks are retired.
4. PCE is left out of messages while there is no BEA_API_KEY. Each stage is stamped 'left-out:no-bea-key'
   and logged. When C:\Users\bloom\bea.key exists: install it like the BLS key and add the yearly table.
5. The 2027 calendar was entered from the official schedules, read in the browser pane on 18 Dec: CPI, PPI and
   NFP 12 each, PCE 12, FOMC 8. Each event carries sourceUrl and verifiedOn. Provenance:
   market-radar-captures/2026-12-18-calendar-2027/SCHEDULES.txt. data/ is gitignored: the file was installed
   on the VPS by scp (backup data/macro-calendar.json.bak-2026-12-18). The heartbeat warns when any kind has
   fewer than 30 days of future dates (src/sources/calendar/horizon.js).
Also: the 9 Dec FOMC statement (a quarter-point raise) went out as "decision published, not parsed". The
decision regex had no slot for "by 1/4 percentage point". Fixed; the real statement is now a fixture.

## 2026-12-19 — SHORT MACRO PREVIEWS

Operator: "shorten the both" (the T-24h and T-60m previews). Each is now two lines, in the release
messages' style:
  US PPI due tomorrow, Thu 14 Jan        Fed rate decision due in 1 hour
  13:30 UTC · 08:30 ET                   19:00 UTC · 14:00 ET
Gone from the public text: the emoji headers, the full name, the plain sentence, the
"Prior: not entered · consensus: not entered" line, and the date-verification line (an unverified
date no longer shows a public ⚠️). The full name, plain sentence and verification go to the operator
lines, which reach bot.log only. A T-60m sent late gives the real minutes ("due in 47 minutes").
The hand-entered prior/consensus calendar fields are no longer rendered anywhere; expectations come
only from the T-60m snapshot and appear in the release message. Fixture 74 rewritten.
