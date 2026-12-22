# Discovery and answer-processing performance

## Captured owner-citation failures and diagnostic export cap (2026-12-07)

The follow-up user logs show the sustained collection grant was active:
two target-ten searches continued for five/thirteen reviews, then stopped after
two questions with `Design opportunity must completely read its owning feature`.
Both failing tool audits list all eight priority feature IDs as fully read and
have no partial reads. The validator was requiring the owner twice: as
`featureID` and as a redundant `evidenceIDs` entry. That error was not proof of
an unread feature. A separate earlier run failed model-catalog availability;
this correction does not switch providers/models or retry that failure.

Fresh reports now explicitly use `featureReadPolicy: audited-owner-v1`.
Non-blocked opportunities require their owning feature in the complete-read
audit, independent of redundant citation-list membership. Unread citations,
missing human grounding, scope, proposal ownership and duplicate checks still
reject. Unmarked paid reports keep their original rule. A target-ten fixture
now omits owner citations across empty and finding reviews, still reaches ten
cards and publishes once; direct validation/publication tests reject a genuinely
unread owner and preserve question IDs.

The same capture records two export failures:
`Diagnostics exceed the export bound. Select fewer runs.` The 256-KB cap was
too small even for ordinary multi-run metadata, while the renderer hid that
actionable explanation. The new 8-MiB explicit-download bound checks aggregate
stored metric bytes before decoding and final encoded bytes afterward. Nothing
is truncated; the twenty-run ownership/authentication limit is unchanged.
The UI exposes the error and a **Newest run only** selector, and clarifies that
Design searches have a separate **Download Design discovery report** action.
That action now attaches its download anchor and defers Blob URL release.

This improves control flow/export reliability, not proof of ten meaningful live
questions. The fifteen-minute/fifty-review bounds, cancellation, provider errors
and stale-result rejection remain. No live model requests or installer rebuild
were used for these fixes.

Verification: 187 focused discovery/exploration/diagnostic tests, both TypeScript
configurations, UI build, `npm run test:browser` (including its posttest lifecycle),
the new real-API diagnostic-download browser check and diff checks passed.
The separate legacy `src/web/epic-review-browser-check.ts` runner still fails
before its export steps at line 153: three fixture adapter calls versus two
expected. That runner is not recorded as passing and was not loosened to hide
the mismatch; the isolated export check tests this fix independently.

## Bounded selection reuse and linked-original preloading (2026-12-07)

Verification: the complete `npm test` lifecycle passed (1,197 pretest, 957 main
and 694 posttest checks; zero failures). Both TypeScript configurations, the
targeted fresh-seed safety/upgrade regressions, continuation benchmark, saved-response
conflict and portable browser checks, and `git diff --check` also passed.
No live provider call or installer rebuild was performed.

Implemented two targeted improvements from the supplied captures:

- Continuation selection reuses exact definition input hashes across ordinary
  freshness checks, assessment-expanded scopes and shared-change guards in the
  same publication. Previously the expanded/guard paths recomputed these keys
  for each saved job. The cache contains scope IDs and hashes, not duplicated
  evidence; it is limited to 256 entries/131,072 UTF-16 scope-key characters.
  Eviction never skips a freshness check or changes a digest.
- Fresh answer proposals can preload complete originals linked by their question,
  including their record-owned supporting sources/questions/answers. Admission
  is all-or-nothing, at most 64 additional records/12,000 additional encoded
  characters, with the original draft reserve and request bound unchanged.
  No keyword search, paid planning call, write-target widening or verification
  removal is introduced. Older paid plans replay without this new seed.

A deterministic 25-record fixture uses **five requests before / four after**,
with the **same three mandatory checks**, identical final draft and unchanged
scoped answer targets. Missing, oversized or excessive support keeps the old
minimal proposal. A 1,000-source repeated-scope test observes one digest computation
and 799 hits over 800 exact key requests; bounded eviction and changed-project
invalidation retain direct-key equality. These are work-count improvements, not
live subscription yield/token or production latency measurements.

The existing `npm run benchmark:continuation` now also measures 400 repeated
change-guard scopes against direct hashing. Full historical continuation selection,
delta/staging and artifact publication still run; this is not a persistent
incremental export system and does not claim to eliminate the captured 22.37-second
save. See [upgrade behavior](migrations.md#linked-original-proposal-seeds-and-publication-identity-reuse-2026-12-07).

## December 7 supplied diagnostics: remaining bottlenecks

The supplied packaged-app captures show two target-ten Design collections stopping
at three empty reviews (122.1 and 138.9 seconds). Fresh `target-collection-v2`
grants now continue beyond empty reviews within the existing 50-review/15-minute
bound; old grants keep their original semantics. A synthetic regression reaches
ten cards despite two separate four-empty streaks, reusing one projection and
publishing one revision. This establishes control flow, not live useful-question yield.

Two other captured collections stopped for different reasons: an unavailable
model after three cards, and a missing complete owning-feature read after five.
These remain genuine failure stops, not grounds to retry automatically or weaken
citation validation.

The latest workspace publication took 22.37 seconds: history 5.15 seconds,
continuation 14.32 seconds (selection 8.23 seconds), with 944 snapshots,
1,596 selected jobs and 192.38 MB of continuation data. Incremental exact
continuation selection/publication is a promising next optimization, not
implemented or measured here. Captured answer processing commonly used 13–18
sequential adapter requests; reducing redundant navigation while preserving
every mandatory evidence check is another opportunity. Request timings include
runtime/provider work and do not establish pure inference or CPU cost.


## Repeated amendment failures and a non-reconfirming correction path (2026-12-04)

The newest packaged run (`27e47d9e…`, revision 4404) confirms the preceding
named-original policy was present. Three requests produced a draft that removed
the newly specified cardinality limit but omitted earlier saved blocking and
post-block behavior. The checker rejected that draft at its first verification
step. This is not another capacity failure, and adding another human decision for
each AI drafting omission is not a reliable recovery workflow.

New decision proposals carry an authenticated chronological scope/ancestry view,
while retaining each exact original body. Superseding a scoped decision is not
treated as erasing all its compatible conditions. No merged interpretation is
stored or granted authority. The ancestry walk has at most 64 entries and two
source traversals; a 1,000-unrelated-source fixture asserts unchanged results and
traversal counts. Original text stays in the existing source/decision records;
new packet advice contains only reference metadata.

An explicit **Correct draft using saved decisions · uses AI** action now permits
one bounded corrective pass without making the user restate settled intent. It
discloses up to four corrective requests plus checks against every original batch
(up to four requests per check). Old paid reads, rejections and spent attempts stay
saved; changed wording must be checked again. This is not an automatic retry,
reset, new preference, semantic-error classifier or guarantee that the model will
produce a correct draft. A further genuine conflict can still stop once.

Read-only preparation of the exact failed task produces a **60,249-character**
corrective body with 15 originals, the complete original draft and references to
all three exact saved decisions. Its original three receipts remain unchanged and
both original check-step attempts remain charged. The source database was not
migrated, granted permission, corrected or otherwise edited.

The dedicated browser correction flow passes explicit policy consent, no-call
reload, no extra human decision, retained paid prefix and full verification before
publication. Core/service/storage tests cover rejected, cancelled, stale and
malformed correction results, ancestry integrity and portable/restart recovery.
No live provider call or installer rebuild has been performed.
See [compatibility and limits](migrations.md#scoped-decision-ancestry-and-explicit-draft-correction-2026-12-04).

Verification: **310 focused tests pass**, plus rerun correction/ancestry/upgrade/UI
regressions after the final safeguards. Both TypeScript checks, both CLI help
smokes, `git diff --check`, the complete `npm run test:browser` lifecycle and all
six `npm run test:browser:saved-conflict` variants pass. Browser fixtures verify
that an old client's generic additional-request consent is rejected without calls,
and that the separate correction action works on mobile. The UI build retains
the existing >500 kB chunk warning. These fixtures do not qualify live semantic
fidelity or a rebuilt desktop installer.

## Follow-up failures: exact read-only reproduction (2026-12-04)

The updated exports show that the prior 104,822-character supplemental blocker
continued with one request at 86,904 characters and then failed a substantive
conflict check. Later saved decisions produced distinct semantic rejections,
not another packet overflow. A clarification separately failed before dispatch
because its raw layout exceeded 32 batches; an older refinement failed publication
despite all 30 read/check replies being saved.

Read-only inspection of only this project's exact local failed jobs and historical
revisions established:

- All 15 refinement reads returned `refinementKeep`, followed by 15 successful
  checks. The untouched initial empty draft differed from the publication parser's
  output only in object-key order. Canonical result comparison fixes that validation
  failure; exact historical publication validation passes with zero model calls.
  Historical context hashes stay unchanged and implicit keeps still need all checks.
- Clarification has 957 mandatory originals. Raw-size grouping rejects them before
  checking lossless capacity. Fresh overflow layouts now measure encoded bodies
  with complete draft headroom and a schema-backed exact missing-ID inventory.
  The actual historical task fits 19 batches; its largest indexed-read body is
  83,853 characters. No original/finding is discarded or silently summarized.
  This is an exact local packing check, not a completed clarification or measured
  total prompt/token reduction: runtime schema overhead is outside body counts.
- The newest decision's competing original source was absent from the one-proposal
  packet and first became detailed during checking. Fresh decision proposals now
  include all exact human-named conflicting originals and their direct support
  before freezing a draft (14 originals rather than 12 for this task). Old paid
  layouts remain unchanged. Prompt guidance distinguishes an actual existing-ID
  revision from a separate addition and preserves unrelated conditions. These
  structural changes do not prove future semantic fidelity or clear the saved
  rejection; no automatic retry or additional allowance was added.

The source database was opened read-only, never through migration/startup code.
No project state, decisions, paid receipts, job status or credentials were changed.
Deterministic regression coverage includes failed all-keep publication recovery
after repeated reopen without inference, exact raw-overflow packing, reader-fence
rollback/retry, portable continuation and preservation of historical proposal
contexts. See [compatibility](migrations.md#clarification-packing-named-decision-evidence-and-refinement-publication-2026-12-04).

Verification: **256 focused service/storage/migration/portable tests pass**, plus
the additional exact response-schema inventory regression. Main and desktop
TypeScript checks and `git diff --check` pass. No live inference, source-store
migration, browser run or installer rebuild was performed for this change.

## Supplemental saved-answer overflow (2026-12-04)

The supplied diagnostics show an accepted verification-step lookup followed by
an expanded **104,822 / 96,000-character** packet failure, with no dispatch of that
oversized packet. This is saved-answer processing, not Design discovery. Exports
do not contain the exact requested originals, receipts and draft needed to replay
that production packet.

Implemented a boundary-versioned, local fallback that removes only the generated
navigation-ID list already supplied by the actual response schema. It retains
every original, joint supplemental comparison and complete draft in one packet,
without raising the limit, granting attempts or repeating accepted checks.
If this representation still exceeds the limit, processing stops safely.
Historical paid contexts replay unchanged.

A deterministic 564-original fixture measures **103,149 → 84,228 characters**,
retains four accepted receipts and uses **zero model calls** for recovery.
Its migration/restart/cancellation/malformed-output/portable-adoption flow resumes
only unfinished checks with all spent attempts preserved. The focused submission,
migration, portable, snapshot and revision-storage run passes **212 tests**.
TypeScript checking passes. These checks do not establish live speed or that this
fallback fits the user's exact packet; no live calls or installer rebuild ran.
See [compatibility and recovery](migrations.md#supplemental-saved-response-packet-recovery-2026-12-04).

## Owned preparation and target collection (2026-12-04)

The supplied updated Design-2 logs contain a 96.45-second review yielding one
question, a 57.24-second empty review and a 49.04-second cancelled review.
Reported export/setup takes 27.38, 8.36 and 7.16 seconds respectively; this
measurement includes pre-dispatch work and is not pure filesystem CPU attribution.
They make 49, 56 and 60 tool calls, with 12/17/23 searches scanning 19.05/26.66/
35.47 million document characters. The cancelled receipt alone cannot distinguish
manual Stop from the old budget-triggered abort path. Latest workspace publication
separately takes 20.76 seconds over 1,554 selected jobs/911 snapshots. Neither this
capture nor local fixture timings establish production speed improvements.

Implemented changes:

- Export/stream verification use at most eight file operations, create each
  directory once, retain exact bytes/fingerprints and await outstanding operations
  on failure/cancellation.
- An owned target collection projects current originals once and writes/verifies
  its source export once. Following reviews reuse that immutable workspace/catalog
  without repeated full export writes/verification. New owners still verify.
- Rebuildable catalog caches cap normalized bodies at 4,000,000 UTF-16 characters,
  ranked queries at eight and cached record references at 20,000. Repeated pagination
  can avoid body rescans; cache lifetime/counters are explicit. No cache grants
  complete-read or citation authority.
- Design metadata 3 reserves the last four tool calls for finish-required notices
  without aborting the final reply. Legacy Design-1/2 exhaustion remains unchanged.
- The updated renderer explicitly requests `target-collection-v1`: successful
  empty/partial batches can continue toward the desired pending count; failed calls
  are not replayed. Stop, three consecutive empty batches, 50 batches, 15 minutes,
  exhausted memory or stale input end the run with a retained reason/shortfall.
- Completed compatible cards publish together in one revision, avoiding a growing
  history/workspace save for every small yield. The existing large-history
  publication cost itself remains unresolved.

Deterministic work checks: four reviews (one empty, then three single-question
yields) share the same workspace object and frozen fingerprint, write zero export
bytes after the first review and create exactly one project revision. A separate
fixture counts an existing pending card, collects another six in `[5, 1]` batches
and stops at seven. A sparse-yield fixture stops at 50 paid adapter attempts with
all 50 reservations retained and 25 compatible cards saved once. Cache tests
assert unchanged ranked results, no repeated pagination scan and bounded retained
characters; IO tests assert an eight-operation maximum and awaited failure.
These are work/preservation checks, not live latency or semantic-yield claims.

`npm run check`, the desktop TypeScript check, **143 focused discovery/service tests**
and **89 storage/migration/API/log/snapshot tests** pass. The dedicated Design
browser flow passes target progress, Stop, finite empty continuation, shortfall,
recovery/status, Logs controls and mobile with no model calls. UI builds retain the
existing >500 kB chunk warning. The full `npm run test:browser` lifecycle, including
its posttest Design/Specification checks, also passes without live inference.
Both CLI help smoke checks pass. Production live allowance/permission enforcement,
useful-question yield and a rebuilt installer are not qualified by these fixtures.

## Plain-language Design follow-up (2026-12-03)

The user's exported build fingerprint **`5743ac00…`** matches the preceding
Design-routing installer. The exposed engine explanation/checkpoint/report UI
was therefore a real presentation problem, not evidence of an old installation.
The supplied 75 loaded logs contain no **Question search** entry and their latest
ordinary discovery record still dates to the earlier packet runs; they do not
measure this latest Design search or establish why it returned no questions.

Removed the persistent technical panel and successful-run banner from Design.
Questions render normally; an empty review updates the existing empty state,
while interruption/failure/recovery have short product-language notices. The
running card has Finding questions/Stop. Provider/model detail stays in Settings;
report/checkpoint/export controls remain only in lazy Logs diagnostics.
Finished results now enter the existing bounded/redacted loaded-log buffer under
their original request ID, so the standard loaded-log export can capture them
without a separate main-screen export workflow. No backend generation, validation,
receipt, migration, paid allowance or question-publication behavior changed.

Both TypeScript checks, **24 focused UI/log/snapshot tests**, UI build, the full
`npm run test:browser` lifecycle and targeted normal-Design/browser checks pass.
The first full attempt stopped at an assertion expecting the intentionally removed
AI-plan tooltip; copy assertions were updated to check the new accessible,
account-usage wording and the subsequent full lifecycle passed. The final minor
error-copy/log-status follow-up was checked against the final built UI with the
focused Design runner, including a failed status read, no raw engine text,
local-only recovery, normal answer cards, Logs-only export, project switching,
reload and mobile. No live model call or actual user-project write was made.

The installer was rebuilt at
`dist/installers/Reqwizit-0.1.0-x64-setup.exe` (**145,961,586 bytes**), fingerprint
`02e3e035a611e4e55078995f45d41e5dc92e4c620ceabb2c280b5efea60d0289`.
Its embedded identity matches current source inputs; the exact renderer entry
referenced by the ASAR HTML contains the new UI. Native desktop checks pass
against the actual unpacked packaged executable with isolated fixture data.
It has not been installed automatically. The build remains dirty on `7bdfbc2…`;
the Vite chunk-size warning remains. These checks qualify presentation/routing,
not useful-question yield or a new production performance gain.

## Normal Design routing after the desktop capture (2026-12-03)

The supplied packaged capture identifies **`49d7fb0…` with dirty sources**,
fingerprint `1c9ff05d3e8a47446fb0b8e486a012e7a21a5ca4037bfc110e526004ad6ef388`.
That commit label alone cannot prove whether later uncommitted UI integration was
included. More decisively, these are **old staged packet discovery** runs, not
whole-specification Design requests: **20 completed empty screens / 144 requests /
1,048.0 seconds**, including **221.5 seconds planning** and **730.8 seconds adapter
time**. Seventeen draft no questions; three draft one and lose it in verification.
The trace reports verifier removals but does not prove those judgments correct.
The separate latest workspace save costs **22.9 seconds**, with **1,553 selected
jobs / 909 snapshots / 240,549,488 artifact bytes**. Do not add that cost to every
model review or infer completeness from repeated emptiness.

The previous browser integration exposed a separate Specification review panel
but left Design Discover unchanged. The user approved the missing connection:
fresh manual Discover/Find more now uses whole-specification exploration for
interpreted OpenCode projects and creates normal evidence-linked pending question
cards. Desktop/browser production bootstraps explicitly register that capability.
Legacy embedded test adapters, initial interpretation, direct accounts and saved
continuous/queued work keep their original routes. One click runs one bounded
review; empty output does not automatically launch further paid requests.

Compatible Design progress is retained by one small head/reference, without an
experiment-directory/history scan. Explicit old-checkpoint adoption does not
rewrite or repeat its paid scenarios. Failed/exhausted requests cannot clear the
last completed checkpoint. Stable report/content/feature-bound question IDs make
publication atomic and idempotent, including after later human answers and an
interrupted final receipt save. Only question proposals are published; recorded
repairs remain separate human-reviewed findings. No live provider call or actual
user-project write was made during implementation.

Tests also exposed two status hazards: a reader could open an accepted receipt
before final replacement, then observe the released owner and falsely declare
interruption; aggressive file polling could contend with Windows report rename.
Active polling now reads owner memory only. Once ownership ends, one bounded
local reread resolves a final receipt replacement, never retries model work.
A twenty-active-refresh fixture asserts **zero receipt/report/full-project reads**.
The engine reuses its existing frozen workspace for Design validation; the store
independently validates current evidence before publishing at most five questions.
Large-history workspace-save cost and cross-revision semantic reuse remain
unresolved; no production latency/token/question-yield gain is claimed.

Main/desktop TypeScript checks and **164 focused tests** pass (20 browser-owner/
Design tests, 87 exploration, 28 specification and 29 API tests). A dedicated
deterministic normal-Design browser check proves actual Discover routing,
answerable cards/options, ordinary save-only submissions, reload without inference,
owned Stop, single-pass empty results and report navigation/mobile. Its final
standalone run also checks the new private report download, build identity and
published question IDs, with no extra model call.

The full browser lifecycle passes its main runners and both new Design/
Specification checks, then hits the older batched-change fixture's five-second
`waiting` timeout. That fixture passes standalone, as do the remaining shared
change/answer/question-collection/split runners. Do not count that full lifecycle
invocation as passing. The late download/tooltip follow-up was checked against the
final packaged UI by the targeted runner, not a second full lifecycle.

`npm run package:desktop` passes and creates
`dist/installers/Reqwizit-0.1.0-x64-setup.exe` (**145,691,885 bytes**).
Its embedded fingerprint is
`5743ac001050cd9ce83a606c845c6f9d8fd7a6f53cc911b7c533a56045a9e911`,
verified equal to the current source inputs. Inspection of the actual ASAR checks
the enabled desktop bootstrap, Design API route, question publisher and the
renderer bundle referenced by packaged HTML (not an arbitrary older staged asset).
The build remains dirty on commit `7bdfbc2…`; it has not been installed automatically.
The native desktop check passes against the actual unpacked packaged executable
with an isolated fixture store, including advertised Design capability, SQLite
retention, origin-change restart, renderer/IPC boundaries and owned shutdown.
Its initial header-geometry assertion was updated to include the already-existing
action bar, matching the canonical workspace-layout check; no layout fix or
production data change was made. The existing Vite chunk warning remains.

These are deterministic functional/build checks, not live OpenCode question-yield,
adversarial permissions or production latency qualification. The complete
`npm test` lifecycle was not rerun; the focused 164-test set passed.

## Opt-in browser specification exploration (2026-12-03)

The Specification tab now exposes the bounded exploration pilot with separate
allowance consent, progress/owned Stop (including after switching tabs), exact
saved-report loading, explicit continuation, and human repair review/preview/
digest approval. Normal discovery and coverage/readiness semantics are unchanged.
Questions remain unverified report findings rather than automatic project cards.
No new provider request or actual user-project write was made during integration.

The backend retains one owner per project/two per backend. Small format-1 request
receipts prevent same-request redispatch across reload/restart, with interrupted
ownership explicit rather than automatically retried. Routine snapshots add only
in-memory owner metadata. Open active panels read one exact bounded receipt/report
every two seconds; closing or completion stops polling. Repeated status reads use
indexed revision metadata: a deterministic twenty-refresh assertion makes **zero
full project reads**. There is no experiment-directory scan, original-body cache,
history copy, startup inference or paid retry. Receipt growth is linear in
explicit requests and has no automatic retention policy.

**154 focused exploration/specification/service/API tests pass** (including ten
new browser-owner/receipt tests), as do main/desktop TypeScript checks, the UI
build and dedicated browser interaction check. The full existing `npm run
test:browser` lifecycle passed on standalone rerun. Its initial concurrent run
failed on a root-page 404 while assets were also being rebuilt; it is not counted
as a pass. A later targeted check timed out in preparing during concurrent checks;
the final standalone build/check and three repeated targeted checks passed.
Parallel-run reliability is not established. The final small metadata/legacy/
status-refresh/render-memoization follow-up was checked with the focused suite and targeted browser
runner, not another full lifecycle. The existing Vite chunk warning remains.

Tests cover older standalone checkpoints/export reuse without rewriting paid
artifacts, legacy report viewing without inventing checkpoints, unknown future
formats, interrupted startup, admission/shutdown races, explicit cancellation,
malformed/stale replies, path/project/auth/origin rejection, immutable repair
provenance and exact digest/atomic approval. No SQLite/portable migration or
user reassessment is needed. Cross-backend/terminal coordination, live semantic
quality, in-flight model resumption and a rebuilt desktop installer remain
unqualified. See [browser commands and limits](specification-exploration.md#browser-integration).

## Required-read navigation follow-up (2026-12-03)

The user-run targeted review stayed on the requested transition but still read
overview.md and listed catalogs before reading the already-required feature.
Fresh targeted prompts now supply an explicit ID/page-count read plan including
the feature, and omit the conflicting generic “list features first/select a
scenario” advice. They do not embed originals, restrict related evidence access,
or grant citation authority. Saved target keys/results remain unchanged; the
completed user run must not be repeated merely to test a new prompt.

Deterministic direct-plan fixtures resolve four required originals in four reads,
and a separate three-original fixture with a two-page Unicode refinement also
uses four reads. Adding 10,000 unrelated documents leaves the plan unchanged and
under 300 serialized characters in that fixture. This is a structural access
measurement, not a measured reduction in real model calls, tokens or latency.
Main TypeScript and **115 exploration/specification tests pass** (87 exploration,
28 specification). No new provider call or actual project write was made.

## Explicit concrete targets (2026-12-03)

New `--target-scenario` requests pin a concrete actor/trigger/transition and up to
ten required original IDs. Responses must echo the current target key and include
every completely read original before a non-blocked outcome. The prompt starts
with direct ID reads rather than choosing another catalog scenario. Target results
are saved separately from broad category credit and carry forward as at most 100
short references. Repeating a saved current target with its checkpoint stops
before another call, including when the original valid outcome was blocked.
No semantic focus correctness or game implementation behavior is established.

An actual revision-4374 **export-only** CLI preview retains all four broad reviews,
shares the prior export with **zero new export bytes**, and preserves the original
project payload and paid report. A constructed offline direct-read path visits
the seven required originals in **seven calls / 54,838 returned characters**.
This is a known-case access measurement, not a live targeted model run or a
controlled comparison with the earlier 25-call/118,323-character broad pass.
Minimum-output admission uses the exact escaped read projection with a
100,000-character/ten-call reserve, without giving the model read credit.
All existing tool/output/time/model-step limits remain.

The committed pilot baseline was independently checked from the staged index in
an isolated temporary checkout: main TypeScript check and **101 exploration/
specification tests pass**, without relying on unrelated working-tree optimizations.
The concrete-target follow-up passes **85 exploration tests**, including legacy
protocol preservation, target replay, wrong-key/missing/paged evidence, escaped
output admission, stale/cancelled/malformed replies and zero-call CLI preview.
The subsequent user-run targeted review completed in **17.97 seconds / 13 tools /
89,165 returned characters**, completely reading all seven required originals and
two related requirements. Its explanation stayed on living-partner reconnection,
waiting, safe appearance and collection eligibility, with no proposed question or
repair. It preserved four broad reviews and wrote zero export bytes. Compared
with the earlier 26.10-second/25-tool broad pass this is encouraging, not a
controlled latency/token benchmark or completeness proof. The audit still includes
an overview read and a list call before reading the required feature: avoidable
navigation is the next optimization. No specification changes were applied.

## Applied repair regression and concrete-scenario drift

The user explicitly approved and applied the two-rule sharing repair, advancing
their project from revision 4373 to 4374 with zero model calls. A subsequent
targeted read-only comparison passes **11 checks**: exact approved packet/digest
and both saved edits; original/new frozen identities; all **531 other requirements**
and **1,396 original sources** preserved; two new confirmations and one shared scope
note; original answer/question retained; documented waiting/appearance balances;
delayed confirmation preserved; shutdown example corrected without changing its
statement or first three scenarios; and source/report bytes stable during checking.
The documented balances are 20/10 after a collection during the wait, then 23/13
after a new eligible collection following safe appearance. This is specification/
persistence evidence, not executed game behavior or whole-project completeness.

The supplied revision-4374 runs take **23.35 seconds / 24 tools** and **26.10
seconds / 25 tools**, returning no findings. Continuation retains four category
pairs and reuses the export with zero duplicate export bytes. However, its recovery
sample moves to dead-player beacon return instead of checking the repaired
reconnection/sharing scenario. Category-pair progress must not be represented as
review of every concrete scenario or targeted repair regression. Routing explicit
concrete scenarios without resetting earlier paid work is the next pilot optimization;
more broad passes alone do not establish useful yield.

## Independent findings and related acceptance wording (2026-12-03)

The user's scenario continuation (`spec-exploration-yE7CrK`) completes in
**32.10 seconds**, eight assistant steps and 36 tools, preserving four reviewed
pairs and reusing the original export with zero duplicate export bytes. It finds
the original sharing-boundary mismatch again, now with a draft, not a genuinely
new product question. The older independent reports were outside that checkpoint's
memory. Its draft revises one rule while its own limitation flags other wording.

Read-only review confirms an additional affected acceptance example:
`95132fac-5128-4f51-ae29-a7738da2aa9a` (shutdown recovery) still awards sharing once
both participants are connected. The approved answer selects safe appearance.
The default new format-2 review packet includes this exact original among **11
scope candidates**, all initially pending, alongside original report limitations.
It does not silently apply the partial draft or invent a human scope disposition.

The pilot now accepts at most five explicit `--include-report` inputs, including
same-snapshot legacy format-1/2 results. A read-only actual-case merge keeps all
**four reviewed pairs**, retains **four finding navigation references** across the
current and two independent reports, and produces a **2,940-byte checkpoint**.
Original reports are unchanged. This count is references, not four unique semantic
issues: the legacy sharing finding remains unclassified rather than being silently
merged/relabelled. Known-finding keys let subsequent model responses acknowledge
old issues without proposing them again or labelling the scenario `no-finding`.
Exact repeats preserve their original reference and the new paid output, instead
of discarding otherwise valid review progress.

Checks: **73 exploration tests plus 87 store/decision/specification regressions
pass** (160), with main/desktop type checks, CLI help and UI build. The existing
UI chunk warning remains. Prior full-suite results below predate this follow-up;
the full lifecycle was not repeated here. The actual-case packets were temporary
and removed; no real requirement edit, paid call or semantic/live qualification
was performed. The checklist is bounded structural/human review, not proof that
all paraphrases or exceptions have been reconciled.

## Reviewed repairs and systematic scenario passes (2026-12-03)

The user's next **format-3 live report** (`spec-exploration-IAcR5s`) completes
in **30.94 seconds**, ten assistant steps and 46 tool calls, reading 32 originals
and returning **152,515 tool characters** (42,481 navigation; 110,034 originals).
That is 47.5% fewer returned characters than the earlier run, but with more calls/
steps; it is not a controlled billing or latency comparison. The selected model
is recorded as `openai/gpt-6.1-terra-fast`. It proposes no new questions and two
conflicts: visit preparation versus gameplay-entry counting (competing human
decisions), and full non-part material retention versus the old half-materials
rule (a recorded-decision wording mismatch, preserving the half-parts exception).
The cited originals support those descriptions; complete project correctness and
novel-question yield remain unqualified.

The follow-on implementation adds two opt-in terminal paths, not a new default:

- Review packets display exact cited originals with editable coordinated wording.
  New recorded-decision findings may supply optional unverified drafts; earlier
  reports remain reviewable without repeating inference. Required human notes,
  exact packet-digest approval, revision/content checks, current evidence checks
  and existing pending-input/live-worker gates precede one atomic store revision.
  The resulting confirmations are new human decisions, never invented old answers.
- Explicit scenario passes assign two feature/category pairs and checkpoint
  `finding`/`no-finding`/`blocked` results. Reviewed pairs are not reassigned;
  blocked pairs rotate behind untouched work. Findings stay in their original
  reports with bounded navigation references in the checkpoint. No empty screen,
  count or completed inventory establishes completeness. Same-root continuation
  stream-verifies and shares the original export rather than copying it again.

Read-only actual-case checks prepare **both** report findings in temporary review
packets: five/six cited originals, 7,632/10,591 original JSON bytes and 4,975/6,217
repair-template bytes. The 26 active features yield **130 category pairs**, with
two assigned and a **340-byte initial checkpoint**. No work is relabelled as
reviewed from the opportunistic live trace. All temporary packets are removed;
source payload/revision and paid report bytes remain unchanged, with zero calls.

Shared-export verification also checks **2,890 files / 19,873,601 bytes** against
the actual frozen report without new export writes, in one 1.98-second run.
This is a concurrent local observation, not a controlled speed guarantee.
Subsequent passes still rebuild the bounded current projection and read/hash
the whole export; this removes duplicate export storage/writes, not all local I/O.
The paid prompt contains at most ten shortened previous-finding labels; semantic
deduplication, cross-revision checkpoint reuse and live systematic-pass yield
remain unqualified. See [commands and limits](specification-exploration.md).

Focused tests cover atomic repair, exact digest gating, older report/store reopen,
stale replay, malformed/partial/stale/cancelled paid output, current scenario
evidence, blocked-pair rotation, duplicate findings and altered/missing shared
exports. No model call or actual-project repair was made in this implementation.

Verification: full `npm test` lifecycle passes **2,731 tests** (1,173 pretest,
950 main, 608 posttest); the latest focused exploration run passes **65 tests**,
including three subsequently added bounds/CLI-continuation checks. Main and desktop
TypeScript checks, UI build, CLI help, installed-runtime metadata preflight and
`git diff --check` pass. The UI's existing large-chunk warning remains. An initial
full-suite invocation hit its 120-second harness timeout; the rerun completed under
an explicitly longer limit. No UI behavior changed, so browser automation was not
run for this terminal-only slice. Live scenario-pass semantic yield remains untested.

## Recorded decisions and compact exploration navigation (2026-12-03)

The first user-run Markdown exploration completes in **31.9 seconds**, with
one submitted prompt, **eight assistant/model steps**, **38 tool calls** and
**26 completely read originals**. It proposes no questions and one conflict.
The reported zero cost is not subscription billing. This is a live user-supplied
execution result, not proof of better question discovery or a controlled latency
comparison. Of 290,741 returned tool characters, **165,923 (57%)** are index pages.

Read-only inspection confirms the competing accepted requirement wording but also
the exact original answer already selecting the safe-appearance sharing boundary.
The historical October 22 answer-processing job at **revision 1895** contains both
requirements, the complete original question/answer, and all four/two respective
original support sources. Its saved result revises **only the unapproved proposal**,
explicitly leaving the accepted rule unchanged. The proposal is later accepted at
**revision 1914**, leaving incompatible accepted wording. This is a historical
incomplete reconciliation, **not evidence retrieval failure or a newly unanswered
product preference**. Original jobs/answers/reviews and the actual project are
unchanged; the old completed response is not automatically replayed.

Current explicit-answer updates already support revising accepted requirements.
New dispatch-only read guidance lists bounded linked comparisons, including
accepted status, detailed-support availability and existing write eligibility.
It instructs reconciling all actually incompatible named behavior under explicit
replacement intent, not just editing a proposal or asking the same decision again.
This is guidance, **not a new semantic publication proof or a broader write grant**.
A deterministic current-service regression updates the accepted sharing rule and
proposed arrival rule atomically, retaining IDs/history/original confirmations,
with no duplicate requirement, new question, fake approval or coding.

Fresh experiment exports/reports now use **format 3**:

- Compact catalog refs, at most 20 list results, kind/feature/status filters and
  exact question-status counts. Full historical question-index scans are discouraged.
- Ranked literal ANY-term search (optional ALL), filtered before reading bodies;
  eight result labels/excerpts maximum. Read by short ref, exact original ID or
  path; refs/counts/excerpts do not authorize citations.
- Conflict classifications distinguish `recorded-decision-mismatch` (proposed
  specification repair, not another question) from `unresolved-human-intent`.
  Named active requirements and current completely read human sources/original
  questions are structurally checked; semantic correctness remains unverified.
- Separate navigation/original-character counters and the selected provider/model,
  never account credentials. Aggregate inference/tool/output/time limits stay fixed.

An offline constructed access path on the same saved revision uses **6,249
navigation characters across three tool calls**, versus the paid trace's 165,923
index characters. It lists the first 20 of 26 active features, confirms zero pending
questions, then finds the known answered question among two topic-search matches.
The filtered search visits **1,465,508 exact question-body characters** once.
This is a **known-case retrieval measurement, not a new live discovery result,
token/cost saving, or latency guarantee**. The prior format-2 fingerprint/result
remain valid and the paid report's bytes remain unchanged.

A temporary format-3 export of the actual project also passes: all **2,840
originals** are preserved across 2,889 Markdown documents, with **18,499,509 Markdown
bytes + 1,374,092 manifest bytes = 19,873,601 bytes** under the unchanged cap.
One concurrent-check export takes 3.67 seconds; it is not a controlled export-speed
comparison with the earlier run. The temporary copy is removed after verification;
the source payload/revision hashes are unchanged, with zero prompt dispatches.

Checks: **31 experiment tests, 28 specification tests, and 192 staged-input/review/
runtime/discovery regressions pass** (251 total), including a 5,103-additional-source
filtered-search work-count fixture, legacy evidence preservation, source-type and
classification rejection, scope and cancellation/stale guards. No new live model
calls or real-project edits were made. Main/desktop type checks, UI build and the
installed-runtime metadata preflight pass (zero sessions/prompts/inference).
The existing UI chunk-size warning remains. The full `npm test` lifecycle was not
repeated for this slice; earlier full-suite results below are historical. See
[compatibility](migrations.md#compact-exploration-navigation-and-recorded-decisions-2026-12-03).

## Oversized exploration originals (2026-12-03)

The first user export stopped before inference because the pilot treated its
128,000-character read limit as a maximum original-record size. Read-only
inspection of the supplied diagnostic project's current revision 4373 reproduces
the cause: **34 refinement records** render above that limit, up to **222,687
characters**. The corrected in-memory projection produces **2,889 documents /
18,498,941 UTF-8 bytes**, within the unchanged 32 MiB cap. Each oversized record
needs two read pages. No real-store write or model request was made for inspection.
An additional read-only preservation check verifies all **2,840 original records**
against their exact schema-decoded JSON bodies, reconstructs all **68 large-file
pages** byte-for-byte, and confirms the project's revision/payload hash unchanged.

Fresh paged exports now use conditional format 2 and preserve complete original
Markdown files. Tools expose bounded Unicode-safe pages and authorize an original
only after every distinct page has been returned successfully. Repeated/partial
pages never earn complete-read credit; partial progress remains in the audit.
The original aggregate tool/output/time/step limits remain. Large originals add
paid reads if explored, not extra allowance or guaranteed useful questions.
Old single-page Markdown/fingerprints and paid experiment files are not rewritten.
See [compatibility](migrations.md#paged-originals-in-the-exploration-experiment-2026-12-03).

The paging follow-up passes **27 focused experiment tests**, including large
refinement CLI export, Unicode/character bounds, out-of-order/repeated/missing
pages, partial citation rejection, budget/cancellation preservation, format-1
artifact preservation and MCP page checkpoints. Main/desktop TypeScript checks,
diff checking and the installed OpenCode metadata preflight pass, with zero
sessions/prompts/inference. The full test lifecycle below predates this follow-up and
was not repeated for it; live model-led paging/yield remain unqualified.

## Whole-specification exploration experiment (2026-12-03)

The new [terminal-only experiment](specification-exploration.md) reads an existing
current snapshot through a read-only SQLite connection, exports exact linked
Markdown originals, and lets OpenCode select reads/searches across the entire
bounded export. It never applies proposals or changes normal discovery policies,
paid jobs, schema versions or portable state. Export defaults to zero model calls;
inference needs explicit `--allow-inference`.

Initial deterministic checks pass 19 new tests plus 42 existing runtime/client/
execution/discovery regressions. The new tests cover terminal export and a 5,103-additional-source
projection, link/index paging, original preservation, strict read citations,
exact duplicates, bounds, stale/future-store refusal and interrupted/failed paid
output preservation. Main/desktop type checking and the UI build pass (the existing
large-chunk warning remains). The full `npm test` lifecycle passes **2,686 tests**
(1,171 pretest, 950 main, 565 posttest), with zero failures. Installed OpenCode metadata preflight
has passed with zero sessions/prompts/inference: the MCP endpoint connects and the
custom agent's permission profile matches. Earlier preflights exposed catalogs
that remained unactivated despite resolved configuration and occasional successful
lookups. Explicit canonical refresh in a disposable temporary Git project now
precedes MCP connection and exact agent admission; inventory alone is not used
as proof of activation. This is **not** adversarial runtime
permission qualification or useful-question/production latency evidence. No real
project inference was run and no source-store mutation was made.

## Updated-build scope and citation failures (2026-12-02)

The next exports identify the installed **`cd0f6045…`** build, not an outdated
installer. Its latest five diagnostic runs take **260.8 seconds / 24 requests**,
including **105.7 seconds of planning**; two fail and three finish empty.
The loaded logs contain additional failures/empty screens and now include two
reported verifier judgments: a controller-model question was already answered,
and menu options contradicted a saved mission-entry choice. Those are model
judgments, not independent semantic qualification.

The failures are distinct:

- Two loaded jobs fail with **“Candidate comparison requested an original outside
  its mandatory evidence union.”** Their failed response wires were not saved;
  do not invent the IDs or classify them as definitely unknown versus out-of-scope.
- The latest job retains a third-attempt proposal with a **nonexistent hybrid
  UUID** in its evidenceIDs. Read-only saved-project/paid-packet reconstruction
  reproduces exactly that citation error. The original question ID is detailed;
  the separate actual answer ID is not detailed in this packet. No ID was
  substituted, dropped or inferred as authority. The invalid proposal remains
  rejected with all three original attempts spent.

Fresh **`unavailable-scoped-v6`** loads retain the complete paid request but mark
unknown/out-of-union originals explicitly unread. They never read those bodies,
rank by their text, enlarge the frozen union or supply citation authority. Fitting
complete in-scope units can still load, followed only by the original final
analysis allowance. Old strict v5/v4/v3 replay is unchanged. Unsupported or
indispensable missing evidence still blocks; invalid citations still reject.

Fresh searches now mark **`searchPolicy: ranked-literal-v2`**. Previously the
model repeatedly supplied multi-topic queries to a literal ALL-term matcher.
The new bounded single scan ranks ANY-term matches by distinct matched terms,
then original saved order. It retains only eight labels, never evidence or
semantic results, within the same 5,000-record/1,000,000-prefix-character budget.
Old unmarked queries retain their original results and keys. The latest actual
saved six-term query returns **0 old matches versus 8 ranked navigation matches**
over **534 scoped records**, with no extra model call and no real-store writes.
This demonstrates retrieval behavior, not that any returned item supports a
useful new question.

Candidate response schemas offer exact IDs in citation/load/update-target enums
when the respective inventory has at most 256 entries; larger inventories keep
the existing string/validator rules rather than copying an unbounded ID list into
the prompt. Enums distinguish detailed citation bodies from load-only navigation.
They are guidance, not automatic typo repair or new authority. The reproduced
actual proposal packet has 85 citation-enum entries and a **101,484-character full
prompt** versus **86,046 evidence/stage characters**; prompt/schema overhead is
not counted as evidence or represented as a token/latency saving.

A final citation rejection now keeps its specific field/reference error in the
job diagnostic instead of replacing it with only “three attempts spent.”
Its original rejected response and spend remain saved. Already exhausted work
is not silently retried or given another allowance. See
[SQLite 116 / portable 82 compatibility](migrations.md#ranked-search-and-explicit-unavailable-comparisons-2026-12-02).

**373 focused regression tests pass**, including old-v5 preservation through
115→116, failed-upgrade rollback/retry, ranked versus historical replay,
5,000-record/character bounds, mixed valid/unavailable loads, portable cloning,
full survivor verification, cancellation/stale cases and specific final-citation
diagnostics. Both TypeScript checks and Windows packaging pass. The discovery-
outcomes browser check passes on standalone rerun; its first concurrent run timed
out at reload, so do not count that initial run as passing. The full `npm test`
lifecycle was not rerun for this follow-up. The Vite chunk-size warning remains.
The installer fingerprint is
`3c728fec6ba49f04a1101218bc8a31a8d3dc554077d6d6cb2fb11700bf2ae395`,
verified equal to the current runtime source inputs; it is not installed
automatically. No live provider calls or real project writes were made.
Useful-question yield, the 20–24-second planner and latest **23.6-second**
workspace publication remain unqualified/unresolved.

## Seeded comparisons and explained removals (2026-12-02)

The supplied `4fc04b35…` build capture contains 20 completed empty screens:
16 draft no questions; four draft one each and lose it during verification, whose
keep-only verdicts supply no semantic reason. The runs total **1,096.9 seconds**
and **155 requests** (47 searches, 42 loads, 66 analyses), including **227.9 seconds**
of local planning and **769.1 seconds** in adapter requests. This is not proof that
the specification has no gaps. The latest separate workspace publication takes
**22.5 seconds**, with 1,466 selected jobs, 883 snapshots and 227,083,479 artifact
bytes; do not add it to every discovery run.

Fresh candidate pools now mark **`proposalWindowPolicy: connected-seed-v1`**.
Before the first paid request of each frontier, a bounded local selector retains
the target/current draft support, up to two fitting original-frontier anchors and
complete related comparison units. Shared explicit human-source identities and
bounded wording overlap order retrieval only, never establish precedence or an
open decision. Unlike old search windows, this initial selection can look across
the frozen mandatory union before spending a search/load request. Original bodies
are exact; omitted originals remain unread and mandatory in survivor verification.
Out-of-scope workspace observations remain unread; missing human support excludes
the whole optional unit. If expanded pins cannot fit, the original fitting
frontier is retained, not truncated.

The selector retains the existing caps: **16 exact render probes**, **64 candidate
identities**, **5,000 ranked records**, **1,000,000 label characters**, and at most
eight 2,048-character query labels per frontier. A 5,103-requirement fixture hits
16 probes/5,000 ranked records and reads 579,924 label characters. This bounds
expensive ranking/render work, not all project-array indexing or peak memory.
Selection adds local CPU and may change prompt sizes; fewer real model requests
or lower production latency are **not yet qualified**.

New pooled checks use **`explained-epic-check-v2`**. Every removed incoming
proposal needs one bounded reason/explanation. Answered/contradicted judgments
must cite exact originals detailed in that check. Duplicate/unavailable/kept
indexes, missing explanations and unread witness citations reject. Missing
indispensable comparisons still block; survivors still require every mandatory
check. Explanations are saved model judgments, not human decisions or proof that
the judgment is correct. Progress and the final empty-screen blocker show the
reported reasons. Metadata-only diagnostics say `reported-by-verifier` without
exporting prose or record IDs; old silent verdicts remain explicitly unknown.

The dispatch loop retains only its one active exact packet, invalidating on
batch/phase, receipt, draft, navigation or support changes. A validated navigation
result can feed the next turn directly rather than re-rendering its paid prefix.
Reopen/final replay still independently authenticates the full durable ledger.
No growing history cache, extra attempts, automatic retry or startup inference is
introduced. Saved packets/policies are not relabelled. See
[forward compatibility](migrations.md#seeded-comparisons-and-explained-checks-2026-12-02).

Deterministic qualification includes complete support/union preservation,
distinct frontier anchors, bounded large-inventory selection, exact prepared
versus independently replayed navigation, malformed/unread rejection explanations,
empty-screen privacy and upgrade/portable continuation. A simulated comparison-
dependent adapter uses **7 requests instead of 9**, with **the same four mandatory
verification checks**, avoiding two navigation requests. That is a fixture work
count, not live question-quality or latency evidence. No new provider calls or
real-project writes were made. Large-history publication and the expensive
catalog/packing planner are **not fixed by this slice**.

Focused checks: **129 linked-evidence/check-reuse/diagnostics tests pass**, as do
the main/desktop TypeScript checks, UI build, discovery-outcomes browser check and
diff checking. Windows installer packaging also passes; the built fingerprint is
`cd0f6045362d652b036ccdb8d6a6918dfcb728da0119a31a3430692000624f88`.
It has not been installed automatically. The UI build retains the existing
chunk-size warning. The complete `npm test` lifecycle passes **2,659 tests**
(1,168 pretest, 950 main and 541 posttest), with zero failures. An older guided-
help upgrade fixture was corrected to remove all migration-history rows above
its declared old version, rather than leaving newer rows to collide on upgrade.

## Redundant comparison loads (2026-12-02)

The latest exports identify the expected installed build
`959e7f0b8e9343ab4f879de93bfa5e3187267ff0632d99a53111c1be1f04de73`.
They distinguish a successful nonempty result from another protocol guard failure:

- Job `cad159ac-b6e6-403b-9910-37a77ccabec9` completed with one surviving question
  after 16 mandatory verification batches. Read-only replay validated its full
  saved staged result, and the question is present in the saved project. This
  is user-supplied live evidence of one successful package, not a new agent model
  call or qualification of consistent project-wide question quality.
- Its earlier job `eb7f80e0-7c71-4eb8-a24c-83df6bdf32c8` failed with
  **“Candidate comparison must load distinct, not-already-detailed originals.”**
  It retains one completed proposal receipt/draft and two spent attempts at the
  next proposal step. The failed response wire was not saved, so the combined
  diagnostic cannot distinguish duplicate IDs from an all-already-detailed load.

New loads use **`idempotent-scoped-v5`**. Both redundant cases are tolerated within
the same charged load: keep the exact original request (including repetitions),
deduplicate only the local comparison-unit work, and permit final analysis next.
`redundantRequest.duplicateIDs` and `alreadyDetailedRecordIDs` are bounded dispatch
facts, not citation/review authority. **A detailed record body does not imply all
its support was detailed**; reaffirming a requirement can load its complete
in-scope original question/answer evidence.

There is no attempt refund, new load, correction retry or verification exemption.
The raw input still permits at most eight IDs before deduplication. Unknown or
out-of-union IDs, cursor paging, repeated loads after a completed load, and
exhausted attempts remain invalid. Scoped workspace/human-support rules and
whole-unit budget admission are unchanged. Every surviving question still needs
the full mandatory verification union before publication.

Read-only representative guard probes at the actual failed step try one already-
detailed ID, the same ID twice and the same ID eight times. All validate through
the paid prefix with no model call, preserve the prior receipt/draft, and fit at
**94,740**, **94,743**, and **94,755 reserved characters** respectively. The original
successful/failed jobs and schema were asserted unchanged. These are representative
cases for the combined guard, not invented reconstructions of the missing response.

Work is bounded to eight raw IDs/unique units and two at-most-eight identity lists.
No archive scan, new render loop, persistent cache, startup inference or extra
model request is introduced. The extra metadata is included in exact packing.
Old paid v3/v4 replay retains its strict guard and hashes. See
[upgrade behavior](migrations.md#idempotent-scoped-loads-2026-12-02).

Deterministic tests cover already-detailed/duplicate/eight-repeated requests,
unread support for an already-detailed requirement, exact original request
preservation, final-only continuation, complete verification/publication,
cancellation/stale edits, old v3/v4 reopen preservation, upgrade rollback/retry,
portable downgrade refusal and clone continuation without repeating a paid load.
No new live model calls or real-store writes were made for this correction.
Consistent multi-package yield and unexplained verifier removals remain separate
qualification gaps; empty screens alone are not failures or scope completeness.

Final checks: **402 targeted regression tests pass**, as do type checking,
Windows installer packaging and diff checking. One older invalid-navigation
fixture was updated to use an actually unknown ID rather than duplicate IDs now
accepted by the new policy. The rebuilt installer fingerprint is
`8b42765029425b6df093f7d9d38044076d111007c42ad1fe632712668fe7fe62`.
It has not been installed automatically. The existing Vite chunk-size warning
remains; no new live qualification of this policy or consistent whole-project
question yield is claimed.

## Scoped comparison admission (2026-12-02)

The installed updated build was confirmed by diagnostics fingerprint
`d8a79b1b9ceb5f7cd3cc50044a2a9ef1261984b05bcc8557ca64c19e027c707d`.
Jobs `57c5b1c9-9b93-46ca-b54e-dd218f94b93b` and
`cfcf1fa5-dbfd-45c5-8b83-898956d12973` failed with
**“Candidate load cannot invent missing original support.”** They retain one
and two spent attempts respectively, with no validated candidate-access entry
for the unavailable failed responses.

Read-only inspection found **16 of 69 requirements** in the latest task's frozen
union reference source bodies outside that union. Every such excluded source in
this captured task is a saved **workspace observation**, not human input. Ordinary
workflow scoping deliberately excludes unrelated workspace observations; the new
v3 load guard incorrectly required those observations as if all were mandatory
human comparison evidence.

Fresh **`scoped-admission-v4`** loads now:

- Preserve the requirement's exact wording, acceptance, rationale and original
  source-ID references, and every in-scope direct-support/question-answer unit.
- Keep workspace observations outside the frozen union **unread and uncitable**.
  A bounded per-request record/count inventory makes those references explicit;
  it does not claim their bodies were loaded or establish a human preference.
- Refuse admission of a whole requested unit if required human/unknown support
  is outside the frozen union, without turning that one unavailable candidate
  into a fatal packing error. No human body is silently truncated or replaced.
- Preserve the unchanged original evidence union, complete survivor verification
  schedule and original search/load/final attempt ceiling.

Old v3 entries retain their strict replay and hashes. Old failed responses are
not manufactured or reissued: a two-attempt continuation has only final analysis
left. A deterministic service test checks that continuation uses the third
attempt, preserves the source failed job, and cannot repeat the missing load.
No completed result is invalidated or marked newly current.

Local read-only qualification tried all **69 single-requirement selections plus
nine deterministic groups of up to eight** (78 total) against the latest saved
package. Every corrected comparison stayed within the unchanged bound, with a
maximum **95,994 reserved characters**, exact detailed bodies and exact evidence
union asserted. Original job/schema were unchanged; **zero model calls** were
made. These are representative scope/packing probes, not recovery of the
unavailable original response wire or an exhaustive test of all ID combinations.

The new metadata contains at most eight per-request records/counts and eight
unread reasons, never copied outside source bodies or a growing history ledger.
No additional render probe, archive scan, startup inference or automatic retry
is added beyond bounded admission/connected packing. See
[compatibility rules](migrations.md#scoped-comparison-admission-2026-12-02).

The latest exports also show completed empty packages and one drafted question
removed by a saved empty keep-verdict. That verifier supplied no rejection reason,
so its rationale cannot be established from the saved verdict alone. This patch
does not weaken verification to force question yield. The log detail strings
were truncated mid-JSON; diagnosis used the valid diagnostics export and read-only
saved jobs instead of treating the truncated strings as complete records.
Full live multi-package discovery and useful-question yield remain unqualified.

Checks for this correction: **396 targeted tests pass**, including required-human/
unknown support refusal, excluded versus in-scope workspace evidence, exact-body/
union preservation, old v3 upgrade preservation, format-79 rollback/clone checks
and remaining-third-attempt continuation. Type checking, Windows packaging and
diff checking pass (the existing Vite chunk-size warning remains). The rebuilt
installer has fingerprint
`959e7f0b8e9343ab4f879de93bfa5e3187267ff0632d99a53111c1be1f04de73`;
it has not been installed automatically. No additional live provider call or real
project write was made.

## Failed-load continuation recovery (2026-12-02)

### Current target-prioritized recovery

The first isolated live recovery used **one request** in about 30.6 seconds:
it avoided the packing crash but returned a specific evidence blocker because
the ID-ordered selection omitted the partner-admission rule. It drafted/published
zero questions and never reached verification. Original job/schema stayed unchanged.
This run did not qualify useful recovery.

Fresh supports now use **`failed-load-priority-v6`** and
`basis.policy: failed-context-priority-v2`. Within the same at-most-eight selected
requirement identities, records sharing exact source IDs with the target are
tried before other records, then bounded statement-word overlap and ID tie-breaks.
At most eight targets and 2,048 characters per statement contribute to lexical
ranking. Relationship/word overlap orders retrieval only: it does not establish
precedence, independence, product preferences, or a completed comparison.

Read-only qualification of the saved failure now retains the partner-admission
rule and its complete support first, with three selected units loaded and one
explicitly unread at **95,745 reserved characters**. An indispensable unread
comparison can still block. The complete four-unit inventory remains 115,089
characters, so retaining every comparison simultaneously is not claimed.

Prior v5 supports retain their exact ID-ordered replay, evidence keys and spent
attempts; no paid trial is silently reranked. SQLite 112/conditional portable 78
fence the new policy. Tests specifically distinguish a source-linked second-ID
record from the old first-ID choice, retain the old v5 window across reopen/upgrade,
and exercise new-policy cancellation, portable continuation and full verification.

The user explicitly authorized a second isolated test capped at **19 further
requests**, preserving the original source stage's two spent attempts. It used
one request in about 31.9 seconds and returned a specific blocker for the
remaining unread mission-ending rule, again with zero questions and no verification.
This removed the admission-rule omission but did not qualify successful recovery.

Inspection then exposed a prompt conflict: broad independent candidate screening
was combined with an instruction to stop if *another* indispensable comparison
was absent. The prompt now distinguishes a **candidate-local** missing comparison
from evidence indispensable to the entire actual draft/task. It sets unsupported
hypothetical candidates aside, considers other detailed independent workflows,
and permits valid empty analysis without pretending omitted evidence was reviewed.
Genuine whole-task/current-draft blockers and full survivor verification remain.
This is prompt-only; paid contexts, completed results and evidence keys are unchanged.

The user authorized one final isolated run capped at **18 additional requests**
and ten minutes, for at most 20 across these three recovery trials. This final
run used **7 requests** in about **51.5 seconds**: recovered final analysis, then
two further search/load/analysis screens. All three proposal receipts completed,
with **zero drafted/published questions**, no packing error or evidence blocker,
and no mandatory verification requested or credited. This qualifies continuation
through the latest captured failure as an empty bounded screen, **not useful
question generation, full project review, or nonempty live verification**.

The three recovery trials used **9 requests combined**. No further live calls
were made. Each trial asserted the real original job and schema unchanged, used
manual publication on a private backup, and did not adopt any private result into
the real project. Earlier failed/blocked trials are retained as dated evidence,
not reset into successes.

The three additional private SQLite backups each measured **1,601,064,960 bytes**
(about 4.80 GB combined), separate from the earlier two diagnostic copies. They
are one-off qualification storage, not application history duplication introduced
by this feature. They retain private paid trial evidence and have not been silently
deleted or adopted into the real project.

**393 targeted tests passed** before the final prompt clarification. After that
clarification and a correction to one new prompt test's missing stage envelope,
all five affected focused tests and then the full **63-test linked-evidence
suite pass**; type checking passes. Deterministic cases
exercise nonempty drafts through every mandatory check, independently from the
live empty outcome. Desktop packaging passed with the final prompt; the final
installer is rebuilt after the bounded candidate-count preflight safeguard.
The existing Vite chunk-size warning remains. The installed application is not
automatically replaced, and installer execution/restarted production discovery
are not claimed as verified.

### Historical ID-ordered recovery and shared safeguards

Bounded admission fixes new loads but alone cannot enrich the already-failed
latest job: its model load response was not saved. Explicit continuation now
supports a **distinct local inventory recovery**, `failed-load-window-v5`, without
manufacturing the unavailable wire request, order, reason, or a completed paid
navigation entry.

Eligibility is intentionally narrow: a failed candidate-pool proposal with exactly
two spent attempts, one paid first-attempt search, no reached supplementation or
citation correction, and a saved oversized context for the same package input.
The app selects at most eight newly detailed requirement identities from the failed
manifest in canonical ID order. Reconstructing their old all-or-nothing load must
reproduce the exact saved included/omitted inventory and reserved character count.
If that proof fails, the path is not eligible. Pinned overflow still blocks.

The selected IDs then use bounded complete-unit admission. The packet explicitly
identifies `basis.policy: failed-context-inventory-v1`, the source job and failed
inventory key. These are local comparison candidates, not a recovered model
request. Loaded/unread status is explicit and included in the rendered budget.
The append-only support receipt authenticates the original paid prefix, draft,
before/after evidence keys, selected identities and newly included originals.
Replay rejects changed provenance, inventories, receipt prefixes, drafts or IDs.

The original paid search stays untouched, the rejected load response remains
absent, and attempts remain **2 of 3 spent**. Only final analysis is authorized;
no additional search/load or allowance is granted. Every surviving draft still
requires the full mandatory verification schedule. Empty screens are not
whole-project completeness, and an indispensable unread comparison may still
produce an honest evidence blocker.

Read-only qualification on the real latest job constructs a **93,843-character**
reserved window within the unchanged 96,000 bound, with three loaded selected
units and one explicitly unread. Canonical recovery order differs from the earlier
95,930-character diagnostic experiment in project order; neither claims to recover
the original response order. Original job/schema are asserted unchanged. Startup
does not perform this recovery or make a model call.

Work is bounded to one historical-overflow reconstruction plus the existing
bounded admission/connected selection. It uses only the selected current project
and active saved failure, not growing archives. The support ledger retains at
most eight candidate identities, 128 added identities and the existing 32,768
serialized-character aggregate bound. It does not store another full context.

Deterministic tests cover final-third-attempt continuation, mandatory verification
and safe publication, exhausted-attempt refusal, changed failed inventory, tampered
provenance/draft/support, cancellation before inference, 110→111 rollback/retry,
repeated reopen, format-77 downgrade refusal and clone continuation without paid
navigation replay. A newly user-authorized isolated-copy live check is bounded
to this package, 20 requests/ten minutes, with saved provider/model and unchanged
stage allowances; its result is not yet claimed.

## Bounded load admission (2026-12-02)

New diagnostics from job `2a2108b1-2c87-4506-9c71-b352062c8405` show
search → load → packing failure at **115,089 / 96,000 reserved characters**,
with two spent attempts and no final analysis. This is a different package from
the prior successful empty live continuation. That earlier check did not qualify
the project-wide workflow.

Four newly selected requirements in the failed manifest each fit with their
complete direct support alone, but their union does not. New exact-load entries
use `bounded-admission-v3`: preserve pinned targets/initial/pending/draft-citation
units, try complete requested units in request order, and expose exact
`candidateLoadAdmission.requestedIDs`, `loadedIDs`, and `unreadIDs`. An oversized
unit is not truncated or summarized; later smaller units can still fit. Connected
optional retrieval uses remaining headroom. Admission metadata itself is measured
inside the reserved bound. An individually oversized pinned unit still blocks.

Unread requests remain omitted and uncitable, even though requested. The next
response remains final analysis or a specific evidence blocker, never another
load. All surviving questions retain the full mandatory verification union.
This prevents a packing-only job failure; it does not guarantee that indispensable
comparisons all fit or that a question can safely be drafted.

Local read-only reconstruction of the four-requirement set reproduces the exact
115,089-character failure. New admission retains three complete units and marks
the fourth unread at **95,930 reserved characters / 49 detailed originals**.
Exact detailed bodies and unchanged original job/schema were asserted. This
reconstructs the selected set in project order, **not the unavailable original
response wire order**; another request order can admit a different safe subset.
No live requests or production writes were made for this correction.

The additional work is bounded by eight requested units: at most ten admission
renders (pinned, eight trials, and final) plus the existing 16 connected-selection
renders. Relationship maps are invocation-local. Metadata contains at most eight
requested IDs and two partitions of that list; it does not copy history or create
extra model calls, background retries, or persistent caches. Larger loaded packets
can still increase model input use. Tests cover indivisible overflow, later fitting
units, exact original bodies/union, unread-citation rejection, no navigation after
admission, paid-attempt retention, future-marker upgrade rollback/retry and portable
downgrade refusal.

Old unmarked/`exact-budget-v2` entries preserve all-or-nothing replay.
The latest failed job did **not** persist its rejected load response, only the
search ledger and oversized diagnostic manifest. Migration cannot manufacture its
request order/reason or refund its two attempts. No automatic adoption of the
reconstructed trial is performed. See [compatibility](migrations.md#bounded-load-admission-2026-12-02).
Useful-question generation and complete real-project discovery remain unverified.

Verification for this correction: **340 targeted regression tests passed**;
after adding a further partial-admission publication test and strengthening the
109→110 future-policy case, all four affected focused tests passed. The new
publication fixture keeps every mandatory verification check despite an unread
requested comparison. Type checking, desktop build and diff checking pass
(the existing Vite large-chunk warning remains). These are deterministic/local
results, not an additional live model qualification or installed-app update.

## Connected comparison windows (2026-12-01)

The previous live blocker identified an evidence-selection defect, not a missing
human preference: comparison loading discarded the original detailed frontier,
including human records connected to an existing rule. Simply retaining everything
measures 108,367 reserved characters and exceeds the 96,000-character bound.

New navigation entries carry `windowPolicy: connected-window-v1`:

- Required target/initial/pending/draft-citation units and requested originals with
  their complete direct support remain indispensable. Overflow blocks; their
  bodies are never shortened or replaced by summaries.
- A search keeps its detailed original frontier when it fits with the bounded
  navigation result. Search labels still supply no citation authority.
- Loads use remaining headroom for complete optional comparison units. Current
  counterparts of displayed human evidence are considered first, followed by
  directly motivated requirements/questions, lexical comparisons, and original
  background. Optional requirement units include every direct source and complete
  linked question/answer pairs, or are omitted whole.
- Ranking is retrieval only: neither a source link, status nor wording similarity
  proves a decision, precedence, independence, freshness or completeness. No
  transitive requirement-graph closure, arbitrary project expansion or new model
  allowance is introduced. Omitted records remain explicitly unread and mandatory
  in the unchanged full verification schedule.

Selection uses at most **16 exact render probes and 64 candidates**. Lexical
ranking reads at most 5,000 labels/1,000,000 characters, 2,048 per label, against
at most eight bounded queries. Current-project identity/relationship maps are
invocation-local; no history archive scan, persistent cache, startup model work or
polling is added. Optional overflow rejects that whole unit and continues within
the probe bound. These bounds do not promise the optimal or exhaustive comparison
window. More exact input can increase provider input use and request time; this is
an evidence-correctness change, not a claimed latency/token reduction.

Read-only replay of the captured failed state now includes the omitted current
checkpoint requirement **and all its sources/question-answer support**, while
retaining every requested/pinned original. It adds 43 originals to the old
20-record comparison, for 63 detailed records and **95,115 reserved characters**.
The capped search examines 267 labels/92,265 characters and uses 16 render probes.
A local plan/replay check took roughly one second including repeated
reconstruction; this is not a production wall-time qualification.

Compatible unfinished old loads can receive an append-only
`connected-window-v4` supporting window on explicit continuation. The original
load request, policy, context replay, paid prefix and attempts stay untouched.
Only the next unfinished proposal window is enriched; no search/load is newly
authorized and no attempt is refunded. Exhausted stages, completed work, already
supplemented steps and rejected-citation steps do not gain this recovery.
See [upgrade rules](migrations.md#connected-comparison-windows-2026-12-01).

Local tests cover exact retained bodies/union, whole-unit overflow/out-of-union
refusal, a deterministic repeated 6,000-requirement inventory with work-count
bounds, old unmarked/v2 load replay, byte-preserved 108→109 reopen, explicit
remaining-attempt continuation, format-75 clone continuation without repeating
the paid proposal/load, malformed future markers, cancellation and stale human
edits. A broader 339-test run initially exposed two incorrect new cancellation/
staleness assertions (progress is prefixed; validated stale receipts can advance
the active counter); both were corrected and the focused cases pass.

The first user-authorized bounded package test used **3 requests** in about 44.9
seconds on an isolated SQLite backup. The corrected reached step returned valid
empty analysis; the final frontier loaded comparisons, then blocked on allegedly
missing text/options for 21 existing questions. No questions were drafted or
published and mandatory verification was not reached. The real job and schema
were unchanged. This did not qualify useful-question generation.

### Authoritative question-status inventory (2026-12-02)

Read-only inspection establishes that all 522 saved questions are answered or
retired (520 answered, two retired); there are **zero** pending/deferred/delegated
questions. The model's possible-unanswered dependency blocker was not supported
by saved statuses. Prompts now include complete app-computed global/scoped/detailed
status counts at the selected revision. They distinguish unknown bodies from
known lifecycle state: omitted answered questions cannot be assumed pending.
Counts do not authorize citations, establish product intent or eliminate a
specific indispensable settled-rule comparison.

The inventory has fixed-size metadata and one current-question pass; it does not
copy history or change stored contexts/paid evidence keys. Tests cover zero-open
inventories and genuinely omitted pending/deferred/delegated bodies without
pretending those bodies were loaded.

The user explicitly authorized a fresh corrected test with at most **17 further
requests**, keeping both package tests within their approved total of 20, each
bounded to ten minutes with the same saved stage allowances/provider/model.
This run again uses a private SQLite backup with manual publication; it never
migrates the real store, publishes its workspace, or silently adopts trial receipts.
Both private backups preserve their paid evidence but add roughly 1.6 GB each of
one-off diagnostic storage; this is not routine application storage growth.
The corrected run used **3 additional requests** in about 46.2 seconds and
completed all remaining proposal steps as an empty bounded screen: valid
analysis → exact load → valid analysis, with no protocol failure or missing-
evidence blocker. It drafted/published **zero questions**, so no mandatory
verification calls were necessary or credited. This qualifies the captured
package's continuation through the earlier failure, not useful-question yield,
whole-project completeness, other packages' fit, or semantic verification of a
nonempty draft.

The two package trials used **6 requests combined**, not the allowed 20. No
further requests were made. The real original job and database schema were checked
unchanged in each trial. All **339 targeted regression tests pass**, including
the corrected cancellation/stale-receipt cases. Type checking and desktop builds
pass; the existing Vite chunk-size warning remains. Installer deployment and
broader live discovery yield remain unqualified.

## Turn-specific candidate actions and one-request live result (2026-12-01)

Follow-up build `34f484df…` passed the earlier expanded-load admission, but the
latest two jobs failed on repeated/final-attempt navigation. They made eleven
requests across their frontiers and drafted no questions. The prompt still exposed
search/load schema branches after the corresponding action was no longer valid;
an attempt counter and general “one search/one load” text did not describe the
current turn precisely.

Authenticated per-frontier access now reconstructs transient `searchUsed` and
`loadUsed` flags outside stored data/manifests and evidence hashes. The active
prompt and JSON schema agree:

| Saved state before dispatch | Available response envelopes |
| --- | --- |
| Fresh frontier, zero attempts | analysis, blocker, search, load |
| Search accepted, one attempt spent | analysis, blocker, load |
| Direct load accepted | analysis, blocker |
| Two attempts spent, even without accepted navigation | analysis, blocker |
| Citation correction or legacy supplemented continuation | analysis, blocker |
| Three attempts spent or invalid count | no prompt dispatch |

No search/load allowance is added. Prior-frontier navigation cannot disable a
new frontier, and new transient flags cannot change paid replay keys. Invalid
model navigation is still rejected and charged; this is not an automatic
correction/retry mechanism.

Read-only reconstruction validates both failed jobs' original three paid analysis
receipts and six saved navigation entries (including inherited history). The
formerly rejected turns now advertise final analysis/blocker only. The latest job
has one remaining attempt; the earlier job has none and remains exhausted.

With explicit user consent, **one** live request exercised the latest saved state
on an isolated JSON snapshot through its unchanged selected OpenCode model, with
a 120-second timeout, all tools/research denied, no retries and no real-project
writes. It returned in about 6.1 seconds with valid `reviewBlocked`, not forbidden
navigation, and **zero questions**. Full verification was not requested or
completed, and no project changes were published. The private snapshot, reserved
attempt journal, exact prompt, raw response and session identity are retained
outside Git; this trial is not silently adopted as a production receipt.

The blocker needs the existing decision about returning before a shared checkpoint
has been reached. Local inspection finds an accepted requirement establishing a
return point at mission start, omitted from this comparison packet. The original
frontier also contained full historical human approval snapshots of that rule
that were displaced by comparison repacking: 40 detailed records became 20, and
the request shrank from roughly 87k to 30k characters. These observations identify
an unresolved evidence-window/continuity limitation; they do **not** establish a
safe general packing fix, semantic precedence between historical records, or
successful question generation.

A private all-background sizing probe also fails: retaining the original frontier
plus the requested full comparison units measures 108,367 reserved characters
against 96,000. Simply keeping everything would violate the existing bound; no
such task/policy mutation, truncation or dispatch was performed.

The linked-navigation suite passes 51 tests; 154
epic/resume/diagnostic/question-collection regressions also pass.
Type checking, desktop build and diff checking pass (the existing Vite large-chunk
warning remains). The turn-state calculation inspects at most six saved
navigation entries, adds two transient booleans and bounded prompt/schema metadata,
and introduces no startup/history reads, persistent cache, polling or model calls.
Live model compliance is qualified for this single final turn only, not general
discovery usefulness. No further model calls were authorized or made.

## Budget-bounded comparisons and consistent candidate prompts (2026-12-01)

Follow-up exports identify packaged build `0cf3f68…` with the earlier counting
patch, but discovery still fails at the 32-original cap. The earlier patch was
**insufficient**, not an installation diagnosis.

Read-only reconstruction of the six newest exported jobs against the saved
revision reproduces an omitted requirement with **33 additional exact supporting
originals** in each window. Each complete comparison fits the existing reserved
96,000-character envelope: 52,989–72,477 characters across those six contexts.
All 344 single-requirement comparison probes (including repeated inventories)
fit with the new policy, preserving exact bodies and the included/omitted union.
This is admission qualification, not proof of which IDs the failed models requested:
the exports do not retain those rejected load requests.

The reconstructed candidate packets also contain legacy `No ... loads` text,
`finalResponseRequired: true`, and a deferred-evidence explanation saying loading
is unavailable. These contradict the active candidate-pool prompt. Candidate
prompt serialization now removes only obsolete app-owned protocol fields from
`epicWorkflowReview`, `deferredGapEvidence`, and `stagedGuardrailReview`. Scope,
phase, capacity, draft and every evidence body remain exact. Original contexts,
paid receipt hashes and old search/load reconstruction are not rewritten.
Non-candidate prompts are unchanged; legacy comparison continuations still forbid
further navigation through their active prompt contract.

New exact-load entries carry `loadPolicy: exact-budget-v2`. Eight requested IDs,
the original mandatory union, full pinned/support units, three frontier attempts,
six-entry/32,768-character navigation ledger, reserved 96,000-character envelope
and all mandatory verification remain enforced. The arbitrary expanded-record cap
no longer rejects these newly marked loads. Unmarked saved entries retain their
old limit and replay bytes; no paid work is relabelled or refunded. Oversized
indispensable support still blocks rather than truncates. See
[forward compatibility](migrations.md#budget-bounded-candidate-loads-and-prompt-correction-2026-12-01).

Verification: 180 focused epic/navigation/migration/portable tests pass, including
33-original load pause/reopen/clone continuation with no repeated load, failed
upgrade rollback/retry, downgrade refusal, unchanged old-entry replay, exact prompt
evidence, malformed loads, cancellation/staleness and attempts. Type checking,
desktop build and `git diff --check` also pass (Vite retains its large-chunk warning).
The first focused run exposed a hard-coded future-version test boundary;
it was updated to use the schema-version constant and the combined suite passed.

The real-store connection was explicitly read-only, without startup migration,
publication or inference. New admission still indexes/scans the current project
and can serialize more exact originals before measuring the envelope; no new
history scan, cache, polling or model request is introduced. Prompt cleanup uses
shallow metadata copies, retaining compressed evidence rather than expanding it.
CPU, peak memory, model compliance, useful-question yield and desktop deployment
are not qualified. Existing 307k–334k indivisible planning chains and exhausted
paid blockers are not repaired or reset by this change.

## Shared comparison-load accounting correction (2026-12-01)

New user exports from build `16ec411` show two discovery failures at revision
4331 with `Candidate comparison exceeds the 32-original exact-load bound.`
Each stopped after one returned load request with no draft. Another run resumed
one failed package and stopped on an evidence blocker after two further requests.
These exports do not contain the requested load IDs or full model replies, so
they cannot establish the exact overlap or explain the separate semantic blocker.

Comparison admission previously charged already-pinned shared decision records
against the additional-load limit. It now counts requested/support originals
**outside the pinned set**. No originals are removed to meet the limit; the
96,000-character reserved envelope, eight requested-ID limit, three-attempt
ceiling and full mandatory verification remain unchanged.

A deterministic regression retains 400 shared question/answer originals plus
the original pinned target/support, accepts exactly 32 additional originals,
and refuses 33. It checks exact bodies, unchanged evidence union and no mutation
of the original context. The focused linked-evidence suite passes 47/47,
including saved navigation replay, reopen/portable continuation, cancellation,
staleness, malformed loads and exhausted attempts; `npm run check` passes.
The counting change adds one current-window set and a linear membership pass,
not history reads, startup work, stored caches or model calls. No CPU/latency or
memory improvement is claimed. Actual-project recovery, useful-question yield,
the separate evidence/refinement blockers and desktop distribution are unverified.

## Bounded comparison access and shared candidate pools (2026-12-01)

Fresh explicit dense question collections use `candidate-pool-v3`: a standalone
proposal prompt requests independent consequential decisions across the detailed
workflows, not generic requirement cleanup or a single first gap. The existing
five-question/8,000-character total draft bound remains a maximum, not a quota.
Every surviving question shares **all** mandatory verification batches; no
per-question schedules or cross-package consolidation are introduced.

Each proposal frontier can request one bounded label search and one exact load,
or one direct load, within its unchanged **three paid attempts including final
analysis**. Search is limited to eight results, twelve literal terms/160 query
characters, without cursor paging. Loads accept up to eight IDs from the original
mandatory union, expanding to at most 32 additional unpinned originals. Labels are not citable.
Exact loading repacks proposal comparisons only: focus decision units, initial
input, pending questions, incoming draft citations and requested units stay exact.
Displaced background is explicitly unread and still mandatory in verification.
Oversized indispensable evidence blocks instead of truncating.

Navigation checkpoints are durable, append-only, replay-authenticated and bounded
to six entries/32,768 characters. Cancellation, stale human edits, rejected
citations, repeated searches and exhausted attempts cannot reset allowance or
publish an unchecked draft. Old paid v1/v2 schedules are never relabelled or
rerun automatically. Explicit continuation may locally supply exact named
comparisons to an eligible old blocker, retaining its charged attempts; that
window grants no new navigation. See [upgrade rules](migrations.md#bounded-candidate-comparisons-and-shared-pools-2026-12-01).

### Read-only actual-workload qualification

The isolated backup replay validates the newest ten saved tasks, all **39 paid
receipts** and their original plan keys; completed result bodies match replay.
The backup database SHA-256 is unchanged. Four blocked proposal windows were
constructed without inference:

| Comparison case | Stage characters before → after | Prompt characters before → after |
| --- | ---: | ---: |
| Two named originals | 87,770 → 24,761 | 109,650 → 34,085 |
| One named original | 84,842 → 17,658 | 107,463 → 26,982 |
| Search then exact safe-arrival original | 87,643 → 26,083 | 110,264 → 35,407 |
| One named original, later frontier | 79,875 → 20,749 | 102,301 → 30,073 |

For every window, included plus omitted IDs equal the original union, every
detailed record equals its authoritative original, target/draft/requested IDs
remain detailed, receipts/plan keys stay exact, and the reserved stage envelope
fits 96,000 characters. Three named old blockers also replay with the versioned
continuation support and original policy/attempt count. The fourth search/load
is a **fresh-policy preview**, not an authorized conversion of that saved run.
Prompts are separate from the stage-data character cap; no token/latency saving
is inferred from these measurements. Private scripts, copies and receipts remain
outside Git; production data was not opened for writing.

Deterministic fixtures demonstrate one and three questions sharing the same four
verification calls over 37 mandatory originals. Both use five proposal attempts
(search + load + analysis, then two other frontier analyses). These are synthetic
responses, **not verified useful-question yield**. Verification passed 490
regression tests plus a subsequent 14-test focused navigation/pool run (including
four added guards), application and desktop type checks, and `git diff --check`.

### Costs and unresolved gates

Optional navigation consumes attempts that previously could produce/revise a
draft; it does not increase budgets. Repacking expands only one bounded current
context, but indexes/scans the current project and performs exact serialization
and compression again. It adds no background model work, history copies, startup
index or polling. Peak memory and repacking CPU time have not been measured for
this slice; ledger growth is bounded independently of history length.

Actual end-to-end latency, useful-question count, model compliance with the
focused prompt, runtime startup and repeated local planning remain unqualified.
Keep-only verifier responses still do not explain removals. No live call or
production publication test was performed for this slice.

## User-run post-fix yield and latency (2026-12-01)

New user-supplied exports show the multi-frontier behavior is active: completed
candidate packages have three proposal reads. This verifies the route correction,
**not a successful useful-question/latency fix**. The latest revision's ten
recorded discovery tasks total 492.5 seconds and 44 adapter attempts for one
published question. These are summed task measurements, not a complete
button-click trace. The visible collection target is ten, not one.

Generation drafts at most one question per package in that set. Three packages
lose their one draft during verification; one blocked package retains an
unpublished draft. Four packages report missing indispensable comparisons
against related requirements/confirmations, despite zero *direct*
requirement/question/answer-link gaps in the structural diagnostics. Those zero
counts do not establish that all needed comparisons were present.

The latest successful package takes 128.5 seconds: three proposal calls plus
15 sequential checks retain its single drafted question without removals.
Adapter time is 108.2 seconds, initial planning 6.6 seconds and other local
time 13.8 seconds. A second earlier successful package also uses 18 calls for one
question. Across the latest ten tasks, initial planning totals 152.8 seconds;
adapter runtime attributes 51.9 seconds to startup and 209.1 seconds to completion
wait. Runtime intervals are not pure inference and do not explain why startup
was sometimes slow. Latest workspace publication is separately measured at
20.7 seconds; do not add that observation to overlapping task totals.

These results disqualify broader screening alone as a product-level solution.
The comparison-access/shared-pool slice above addresses evidence-aware generation and amortized full checking
of multiple independent candidates, while retaining every mandatory comparison,
paid receipt and existing allowance. Do not force a question quota, skip checks,
or repeat model calls to conceal poor yield. Missing verifier reasons remain
unknown. Some log-detail strings are display-limited and not valid complete JSON;
the diagnostic metadata is still usable, but complete response-level diagnosis
would require saved receipts from an isolated copy.

## Supported-target frontier fix (2026-12-01)

The initial correction made fresh question collection honor the requested `candidate-frontiers-v2`
schedule even when targets have linked original decisions. The supported-target
shortcut previously forced `candidate-first-v1`, ending after a single empty
proposal packet. The continuous workflow also forwards its captured collection's
multi-frontier option, matching the browser queue. Explicit single-screen callers
and every saved paid schedule keep their original policy.

The retained change uses the existing first/middle/last selection, deduplicated
for one/two-packet layouts. It drafts at most five questions across the entire
pool, never five per packet. An empty first or middle response is not terminal;
all selected proposal frontiers finish before empty completion. Every survivor
still passes the full frozen mandatory verification union. Request, duration,
attempt and 96,000-character limits are unchanged. This is broader bounded search,
**not a guarantee of questions, a complete scope search, or a CPU speedup**.

### Actual-workload check and cost

Read-only replay reconstructs all 20 supplied revision-4319 packages and validates
their 37 saved receipts under their original policies. Every original plan key
matches. Applying the fresh selector to those same unchanged layouts schedules
60 proposal screens instead of 20. The sum of per-package distinct detailed
comparison records increases from 1,513 to 2,929 (records repeated across different
packages are counted again). Maximum measured new stage input is 88,101
characters, below the unchanged cap; original layouts have at most 16 packets.
No model calls or production writes were made.

The tradeoff is up to two extra proposal requests per eligible fresh package,
charged against the **same** collection ceiling; fewer packages may fit a work
window. These 60 screens were measured/constructed, not dispatched. Existing
completed empty screens are neither erased nor automatically rerun; unfinished
v1 work does not switch policy mid-run. The broader evidence access is verified,
but actual useful-question yield and end-to-end latency are not.

A lexical comparison-ordering experiment was removed: some relevant witnesses
moved earlier, but batch counts grew and some layouts exceeded the packing bound.
No new ranking index, cache, record grouping or layout semantics are retained.
The missing rejection-reason and ambiguous accepted-behavior/rationale problems
remain separate follow-ups, not fixed by broader search.

New progress reports record the actual one-to-three proposal reads rather than
hard-coding one. SQLite 106 is a transactional reader fence with no payload
rewrite or new startup history scan. Portable state uses format 72 only when a
retained report needs the broader numeric field; older files/layouts retain their
format and remain readable. See [compatibility](migrations.md#multi-frontier-progress-and-fresh-supported-search-2026-12-01).

Verification: 428 targeted core, service, workflow, diagnostic, storage and
portable tests pass, including a supported-target question surviving after two
empty screens, all-empty completion, full mandatory checks, malformed/stale/
cancelled responses, old v1 preservation, upgrade rollback/retry and portable
frontier continuation. Both application and desktop TypeScript checks pass.

## Exact record-table framing comparisons (2026-12-01)

The preceding preferred-size slice is committed/pushed as `ed4c148`. The next
profile-backed target is record-table compaction, previously about 2.7 s self
time including native layout comparisons.

For ordinary encoded JSON records, every present field value appears once in
both the object-array and table-array representation. Its native JSON length
cancels from the comparison. The retained implementation compares only exact
framing: encoded key/column lengths, object/array punctuation, missing-cell
`null`s and the omission mask (including decimal row/column index widths).
It constructs cell rows and mask pairs only if the table is strictly smaller.
Ties retain objects. Actual chosen context data and section sizes still receive
their existing full native measurements; this is not a new size authority or a
replacement for schema/reference/freshness validation.

Functions, symbols, BigInt, sparse record arrays, prototype-sensitive column
names and ambient `toJSON` hooks retain the original native comparison. Nested
non-JSON values and custom mapped-array serializers also force fallback.
Missing versus undefined/null fields, safe
object-key construction, key/row/column order and existing unsupported-value
rejection remain unchanged. A frozen pre-change native comparator is kept in
tests independently of the framing arithmetic.

### Actual-workload qualification

The read-only replay uses the same frozen source/workload: revision 4315,
857 prior epic jobs and 1,026 retained submissions. All complete selected
task/context/report/planning-decision bodies match, along with 3,231 preparations,
3,089 probes, 220,758,940 detailed characters, 22 examined packages and zero
historical snapshot reads. The recorded task is reproduced; mutable submission
statuses still limit reconstruction of every state at the original browser
click. Useful-question yield is not qualified by this CPU-only change.

Across 3,356 record-sharing invocations and 125,324 candidate arrays:

| Work | Before | Candidate |
| --- | ---: | ---: |
| Native stringify calls in planning | 1,235,887 | 1,426,863 |
| Characters encoded by those calls | 4,092,422,983 | 3,421,574,047 |
| Table cell slots constructed | 3,307,846 | 2,167,223 |
| Missing-mask pairs constructed | 684,248 | 256,748 |
| Accepted / rejected tables | Native comparison | 41,332 / 83,992 |

Native call count rises **15.5%** because key/framing encodes replace the two
whole-value encodes; encoded characters fall **16.4%** (670,848,936 avoided).
Cell-slot construction falls **34.5%** and omission-pair construction falls
**62.5%**. Key-size maps, per-row field lists, integer arithmetic and sparse-field
checks are real added work. The actual candidate arrays reach 290 rows / 11
columns; there are no fallback cases in this workload, while fixtures exercise
the fallback conditions. These counts are not allocator/peak-RSS measurements.

A separate private oracle replay performs the original full native comparison
on **all 125,324 actual candidates** and agrees with every framing decision.
Its intentionally duplicated work overlaps regression tests and is not timing
evidence. The uninstrumented sequential planning pair measures
**39.02 → 37.70 s**; a final custom-array fallback-hardening repeat takes
**37.53 s** with identical complete outputs. Counted samples vary
(38.53 s baseline / 29.84 s candidate);
do not present them as an uninstrumented or reliable fixed overall gain.
Literal memo counts and bounds are unchanged.

Publication compatibility under the unchanged 256-MiB JavaScript heap cap
preserves all **2,318 artifact hashes**, authoritative physical-table hashes,
1,341 jobs, 865 snapshots, 162,171,083 continuation bytes and 216,313,651 artifact
bytes. Its 29.18-second sample is not a matched save-latency claim for a planning
change. All work uses read-only source access/private output folders and an owned
publication copy; production data/workspaces and model allowance are untouched.

There is no new archive/cross-call cache, JSON corpus buffer, startup scan,
database/artifact growth or budget increase. Temporary metadata scales with the
current candidate's rows/columns, not growing history, and is released after
comparison. Rejected tables avoid materializing cell/mask matrices; accepted and
fallback tables retain the existing representation. Peak-memory improvement is
not established. SQLite 105, portable/cache generations, paid attempts and saved
context identities remain unchanged; no migration, invalidation or paid replay is
required.

All **814 targeted tests**, both TypeScript checks and `git diff --check` pass.
The tests include dense/sparse/nested JSON, 9/10/99/100 index-width transitions,
escaped keys/Unicode, null/undefined distinctions, non-JSON/prototype/native
fallbacks, exact ties and one-character selection boundaries. A 128-row repeated
large-value fixture verifies identical output while native comparison encoding
drops from over five million characters to fewer than one thousand.

## Reuse preferred text-compaction size measurements (2026-12-01)

The preceding literal-index slice was committed/pushed as `5c4c438`. A fresh
42.56-second saved-task profile, with generated-script column resolution,
identifies literal admission/substitution as the largest CPU components; preferred
compaction also spends about 2.73 s self time including native wire measurement.

The retained change measures the plain encoding once, measures its phrase
alternative once, and carries the winning numeric size forward instead of
serializing the winner again. It preserves strict-smaller selection and the
plain-encoding tie rule. Both actual representations still receive independent
native JSON measurement; manifest claims or previous-call sizes are not trusted.
Sections retain their independent native measurements. No text cache, copied
search corpus, extra retained evidence, startup work or new budget is added.

On the actual saved-task replay, native stringify calls change
**1,236,143 → 1,235,887** and characters encoded by those calls change
**4,221,985,816 → 4,092,422,983**: 256 redundant whole-representation encodes /
129,562,833 characters avoided (3.1% of native encoded characters). This is
temporary serialization work, not smaller model input, fewer model calls or a
reduced exported evidence inventory.

The uninstrumented pair is nearly equal: **40.93 → 40.55 s**. Counter timings
regress **40.38 → 41.19 s** and are not production latency evidence. Complete
task/context/report/planning decisions remain identical, with 3,231 preparations,
3,089 probes, 220,758,940 detailed characters, 22 examined packages and zero
historical snapshot reads. Literal memo counts/bounds are identical. The recorded
task is reproduced, but mutable submission states still limit reconstruction of
the original browser click; useful-question yield remains unresolved.

Publication compatibility preserves all **2,318 artifact hashes**, authoritative
physical-table hashes, 1,341 selected jobs, 865 snapshots, 162,171,083 continuation
bytes and 216,313,651 artifact bytes under the unchanged 256-MiB JavaScript heap
cap. Its 32.16-second sample is not a matched publication speed claim: unrelated
history/read/render phases also vary substantially. No peak-memory improvement
is established. Only read-only source access and private publication copies/
folders were used; production data/workspaces and model allowance were untouched.

All **810 targeted tests** passed. The new fixture exercises both equal-size
plain/phrase candidates and a phrase winner, proves each complete candidate is
measured once, verifies exact decoded evidence/section sizes and preserves caller
data. Both TypeScript checks and `git diff --check` passed.

### Rejected joined-literal-search experiments

A flat search corpus joined originals with NUL only when that separator was
absent from every original; this prevented cross-field and surrogate-boundary
matches. It preserved multiplicity, exact plans and all packet/report outputs,
with a 262,144-code-unit bound (at most 512 KiB of UTF-16 payload) and unchanged
per-original fallback for unsafe/oversized inputs. It reduced admission substring
calls **122,600,948 → 84,930,583**, using 3,096 joined plans / 222 fallbacks and
153,563,489 joined code units cumulatively (259,308 max per invocation).

Call counts concealed a tradeoff: searches could examine short irrelevant text
and materialize another corpus. An uninstrumented baseline sample was **32.50 s**,
flat joined search **39.17 s**, and a subsequent power-of-two length-bucket variant
**39.25 s**. Timings vary, but neither variant established a benefit sufficient
to justify its extra buffering/indexing. Both were removed, including their new
buffer allowance and bucket metadata. NUL/surrogate/multiplicity/boundary checks
passed during the private experiment; no experimental search code or persisted
format is shipped. Fewer native calls alone is not a reliable work/latency proxy.

## Length-bounded literal admission and exact-field encoding (2026-12-01)

After committing/pushing the publication entry-pair slice as `d5fcbda`, a fresh
read-only saved-task profile measured 33.59 s and reproduced the recorded task.
Literal plan preparation/substitution dominates much of the remaining work.
This slice changes pure lossless compression work, not evidence selection,
proposal ranking, protocol coverage, paid schedules or model requests.

- Literal admission reuses the existing full-field frequency map to prove two
  identical field occurrences without substring searching.
- Candidate sorting remains stable longest-first. Sorting before boolean
  admission instead of after it preserves the exact final plan/tie order.
  A temporary ascending-length original inventory and monotone lower bound skip
  strings that cannot contain a candidate; the shortest adequate originals are
  searched first. Non-overlapping occurrence counting and phrase inventories,
  their exact 250k input prefix, thresholds and ranking remain unchanged.
- Each text-encoding invocation indexes its immutable longest-first literal
  plan. A full field equal to a planned literal cannot have been split by an
  earlier longer/unequal same-length candidate, so it directly emits the same
  first-match `text-N` reference. Fragments use the existing encoder. Unsorted,
  empty-literal or malformed plans retain the existing fallback behavior.
  Each result reference remains freshly allocated; dictionary order/counts and
  planned-string references (including detached cache-owned copies) are preserved.

There is no whole-packet/result cache. The new inventory/index are invocation
local, hold references/indices rather than copied evidence and scale with the
current distinct fields/plan, not revision/job history. They are released after
compression. The existing literal-plan memo still holds at most 64 entries /
2 MiB and keeps the same keys, detached UTF-16 copies and eviction policy.
Peak heap/RSS gains are not established by operation counts.

### Actual-workload qualification

The frozen `d5fcbda` source and final candidate use the same isolated source:
revision 4315, 857 prior epic jobs and 1,026 retained submissions. Both preserve
the entire selected task/context, report and planning-decision bodies, 3,231
preparations, 3,089 packet probes, 220,758,940 detailed characters, 22 examined
packages and zero historical snapshot reads. The saved selected-task identity is
reproduced, but mutable submission statuses still cannot prove a reconstruction
of every state at the original browser click. This is not a fresh browser or
useful-question-yield qualification.

| Work | Before | Final candidate |
| --- | ---: | ---: |
| Literal admission substring calls | 240,378,947 | 122,600,948 |
| Original rows visited by admission | 239,720,549 | 121,943,694 |
| Eligible encoding candidate passes | 82,283,351 | 70,894,736 |
| Candidate literals considered | 675,313 | Same |
| Full-field frequency proofs | Scanned | 17,301 |
| Exact encoding lookups that succeed | Scanned | 129,383 |
| Encoding index rows built | 0 | 113,724 (310 max per invocation) |

Substring calls fall **49.0%**; encoding passes fall **13.8%**. Index construction,
map lookups, sorting and the temporary original inventory are real added work.
The existing memo profile is identical: 294 hits, 3,318 misses, 64 retained
entries and 245,094 accounted bytes.

The exact-encoding-only experiment measured 34.67 → 34.37 s, a small difference.
The final uninstrumented sequential pair measures **43.45 → 39.93 s**. Timings
vary substantially: the separately instrumented final comparison regresses
35.17 → 36.84 s despite lower work counts. Do not turn one favorable pair into
a fixed overall latency guarantee. An earlier largest-first original scan also
preserved output and cut calls but did not establish a timing gain; it is not the
retained shortest-adequate implementation.

Publication compatibility under the unchanged 256-MiB JavaScript heap cap
preserves all 2,318 artifact hashes and authoritative physical tables against the
preceding publication source. It retains 1,341 jobs, 865 snapshots, 162,171,083
continuation bytes and 216,313,651 artifact bytes. The 23.90-second sample is a
compatibility check, not a matched publication-latency claim for this planning
change. No source database/workspace, saved attempt, budget or model call changes.
SQLite 105, portable formats, snapshot generation 3 and saved context identities
remain unchanged; no migration or paid-work reset is needed.

All **809 targeted tests** passed, including frozen independent plan/encoder
oracles for every compression policy, dictionary ordering, overlapping fragments,
duplicate literals, malformed/unsorted fallback plans, Unicode, 512-field
operation-count bounds and saved-work/portable/recovery checks. Both TypeScript
checks and `git diff --check` passed.

## Whole-packet probe reuse investigation (2026-11-30)

The actual saved-task replay hashes every complete pre-encoding packet body:
**all 3,089 probes are distinct**, covering 235,306,895 raw packet characters.
There are zero duplicate packet bodies, so no positive whole-packet cache was
added. Existing failed-packet reuse stays unchanged. This does not prove that
individual records/encoding fragments never repeat or qualify a different search
order: lossless encodings are not necessarily monotonic, and saved layouts,
context bodies and verification coverage remain fixed.

This instrumented private replay preserves the recorded task/package/batch
identity, full context/report/planning decisions, 3,231 preparations, 3,089 probes,
22 examined packages and zero historical snapshot reads. Its 32.4-second elapsed
sample includes diagnostic hashing and is not a fresh uninstrumented speedup
claim. No model call, paid-layout change or question-yield improvement is claimed.

## Exact planning-size reuse and UTF-16 literal keys (2026-11-30)

This follow-up keeps the preceding literal-substitution change as its frozen
source baseline. It changes neither proposal selection nor any paid schedule:

- Record-staged packing reuses the size of the exact representation adopted at
  each compression step, rather than serializing it again for the next comparison.
- Draft reservation serializes the actual evidence once, not once per phase.
  Only fixed app-owned envelope sizes are memoized (at most eight policy entries);
  existing stage fields are overwritten exactly, and manifest size claims are
  never trusted instead of actual data.
- The disposable literal-plan key streams length-framed UTF-16 code units instead
  of JSON-escaping every participating string. Order, multiplicity, embedded NULs,
  colons and lone surrogates remain distinct. The longest-first plan, reference
  IDs, encoded bodies and all persisted fingerprints remain unchanged. The
  existing 64-plan/2-MiB accounting bounds are unchanged; no per-text cache remains.

On the same isolated revision-4315 successful task, a native-JSON-call-counted
comparison retained the complete selected task/context bodies, report and planning
decisions exactly:

| Instrumented local-planning measurement | Before | Combined candidate |
| --- | ---: | ---: |
| `JSON.stringify` calls | 2,137,761 | 1,236,143 |
| Serialized JSON characters | 5,669,946,099 | 4,221,985,816 |
| Observed elapsed | 42.9 s | 32.2 s |

This is 42.2% fewer serialization calls and 25.5% fewer serialized characters.
These totals include local keys/measurements, not only model-visible evidence.
Both arms still make 3,231 preparations/3,089 packet probes over 220,758,940
detailed record-array characters, select the recorded task and read zero historical
snapshots. The elapsed pair is instrumented and is not a fixed-percentage production
or live end-to-end guarantee.

A separate fresh-process **uninstrumented** comparison took **48.6 → 44.2
seconds**, with the same complete task/context bodies, report, planning decisions
and work counts. It is a separate elapsed pair, not interchangeable with the
instrumented timings or proof of a fixed 25% runtime gain. Timing variation remains
material; the deterministic serialization reduction is the stronger work result.

An intermediate exact size/envelope-only variant took 40.6 seconds. A bounded
per-text digest cache experiment took 37.5 seconds and retained about 520 KiB of
input metadata; it was removed in favor of the simpler direct-framing variant.
Those single samples do not establish a universal ranking of cache policies.
No budget, model call, original evidence or verification step was removed.
Known envelope slots are initialized from app-owned policy constants; the cache
does not retain caller-provided strings that might pin a large historical JSON
buffer. An additional real-copy check preserved all 19 saved schedule keys across
274 original packets.

Verification: **551 targeted tests**, `npm run check` and desktop TypeScript
checking passed. Coverage includes all saved reservation policies, stale manifest
sizes, stage-field replacement, exact compressed/raw section sizes, UTF-16/frame
boundaries, cache bounds, paid continuation, failure/cancellation, portable adoption,
snapshot invalidation/upgrades and publication ownership/recovery. The full
repository suite, browser checks and installer activation were not rerun.

## Literal substitution without negative replacement arrays (2026-11-30)

The next offline slice changes encoding work only, not discovery selection.
The existing longest-first literal plan, every exact substitution/reference and
dictionary insertion order remain unchanged. Unsuccessful candidates no longer
allocate replacement arrays. Once every remaining literal fragment is shorter
than the shortest planned candidate, substitution stops by exact impossibility.
No additional cache or retained project/history graph is introduced.

An independent pre-change encoder compares exact JSON, reference counts and
dictionary order across all three phrase policies, overlapping strings, CRLF,
Unicode and lone surrogates. A 256-original repeated-use fixture reduces candidate
passes from 131,072 to 65,792 (49.8%) with identical output. Separately, the recorded
successful task's 15 real packets contain 2,303 eligible text fields:
5,134 candidate passes become 4,270 (16.8%), with exact encoded values, counts and
dictionary order. These pass counts are not fewer evidence records or model calls.

The same revision-4315 successful selection is compared with a detached
`6b936a7` source baseline and the candidate, using fresh processes and cold
invocation-local planning caches on the isolated store. All selected task/context
bodies, reports and planning decisions are compared deeply. Packing work remains
3,231 preparations, 3,089 probes, 220,758,940 detailed record-array characters and
zero historical snapshot reads. The effect is lower encoding/allocation overhead
inside those unchanged probes, not a new eligibility or verification shortcut.

| Fresh-process local planning | Original encoder | Allocation-reduced encoder |
| --- | ---: | ---: |
| First unprofiled sample | 47.4 s | 42.0 s |
| Second unprofiled sample | 64.1 s | 40.6 s |

Both pairs retain exactly the recorded successful task and all compared output
bodies. Samples ran sequentially, candidate then baseline; the baseline's wide
variation means these are observations, not a fixed-percentage speed guarantee.
No startup, live end-to-end, publication-throughput or peak-memory improvement
is established. A separate profiled original run took 58.1 seconds; it is not
used as the unprofiled comparison baseline.

An additional saved-layout audit reconstructed 19 schedules/274 packets in the
selected 19:40–20:12 historical interval and matched every saved plan key. This
interval contains 19 saved epic jobs, not all 20 runs in the diagnostics export;
an initial private-script expectation of 20 was corrected before running that
layout audit. No failed layout comparison was excluded.

Verification: all **494 targeted tests** passed across working-set/epic review,
planning/reuse/linked evidence, question collection, saved-response stages,
portable state and migrations. `npm run check`, desktop TypeScript checking and
`git diff --check` passed. The full repository suite, browser checks, desktop
build/installer activation and live inference were not rerun for this CPU-only
change. Private replay artifacts stay excluded from Git; no production store or
bound workspace was modified.

Question yield is still unqualified. Additional private pre-packing experiments
with primary-text ranking, provenance-expanded queries and direct-question
priority still missed important comparison rules or displaced useful evidence.
They remain unadopted; no larger context budget, extra model request or replacement
of a historical paid schedule is justified by those experiments.

## Real-workload qualification: exact admission and partial roots (2026-11-30)

The next supplied diagnostics still report one retained question from six drafts,
with five removals and four evidence-blocked tasks. Across 20 tasks, not one
continuous action, recorded elapsed time is 895.9 seconds: 477.3 initial planning,
341.3 adapter requests and 77.2 other local work. These runs already use
`decision-support-units-v5`; this is not explained simply by an old packing build.
Keep-only verifier receipts still do not explain semantic removal reasons.

With explicit user consent, an isolated SQLite backup was used without model
calls or publication to its bound workspace. Preparing the next task at revision
4316 exceeded the existing two-minute planning bound. This is a different
eligibility state from the earlier successful click, not an exact replay of it.
Subsequent admission inspection found a queued, unapplied answer saved after the
exported collection: it blocks all 525 examined records under current saved-input
rules. Browser collection's existing `waitingInput()` guard stops before this
planner call. The direct-core timeout therefore does **not** qualify a browser
latency regression or justify bypassing that guard. Terminal/direct-service
admission and other genuinely eligible next-task states remain separate checks.
A bounded 20-second CPU capture made 1,034 packet probes over 101.6 million
detailed record-array characters without reaching a task.

Implemented CPU-only correction:

- Check the necessary staged input/plan-key equality before reconstructing an
  impossible historical layout. Preserve complete ordinary record-equivalence
  admission unless a cheap mandatory-original subset already disproves its full
  inventory equality. This needs no speculative snapshot reads or larger budget.

An experimental extension of stable root receipts to partially processed children
was **removed** after real-store comparison showed no reduction. Both variants
performed 3,100 packet probes for the first cold selection and 135 for the next
selection using the existing caches; task/context/report output hashes matched
exactly in both stages. Synthetic 49-to-44 preparation savings were not enough
to justify retaining an optimization that did not help this measured workload.

The intermediate copied-store worker attempt eliminated snapshot reads and spent
only 14.9 ms in saved-policy work, but **still timed out**: it spent 56.1 seconds
staging, 38.8 splitting and 20.9 in new-package work. It examined 53 packages
(47 waiting, six blocked) and made 5,529 packing probes. This is the unadmitted
direct-core state above, not a reproduction of the exported browser collection.

Compatibility/qualification gates: exact next task and mandatory contexts,
examined-prefix report, paid work and blockers must be retained. Cold work,
repeated collection and reopen must be distinguished. Historical replay uses
saved revision/history with current retained submission statuses filtered by
submission time; those mutable statuses are not claimed to reconstruct the
original click. A reconstructed revision-4315 selection did reproduce the recorded
successful task's exact input key, but cold planning still took 66.1 seconds.
The repeated sibling experiment above keeps necessary-input admission enabled in
both arms; it does not measure that prefilter's benefit. Its first cold selections
took 58.7/68.3 seconds and next selections 3.1/2.7 seconds. Equal work counts and
single-pair timing variability do not establish a benefit for the removed change.
The controlled cold historical-admission comparison used the same saved revision,
857 earlier epic jobs, 1,026 retained submissions and no preloaded CPU receipts:

| Measurement | Previous admission | Necessary-input admission |
| --- | ---: | ---: |
| Local planning elapsed (one sample each) | 102.6 s | 66.1 s |
| Context preparations | 6,787 | 3,231 |
| Packet probes | 6,565 | 3,089 |
| Detailed record-array characters processed | 556,979,674 | 220,758,940 |
| Historical snapshot reads | 4 | 0 |

Assertions compared the **complete selected task and all context bodies**, report
and planning decisions exactly, not only their IDs. Both selected the original
recorded successful task's input key. This is a 60.4% deterministic character-work
reduction and 35.5% lower observed local planning time in that pair. It is not a
live end-to-end speed guarantee or a question-yield improvement. A genuinely
admitted next-task workload still needs qualification. Private data and replay
artifacts stay outside committed fixtures.

Post-check read-only comparisons against the live store found identical target
project rows in all five checked authoritative tables: project (one), revisions
(4,316), jobs (3,875), submissions (1,027) and execution state (one). Only disposable
planning caches in the isolated copy were written. The production store was
never opened by the application store/migration writer during this qualification.

No faster model, automatic retry, raised timeout or increased package allowance
is part of these changes. Question yield and publication throughput remain
separate unresolved qualification requirements.

Verification: all **289 targeted discovery/planning/reuse/collection tests**,
`npm run check`, desktop TypeScript checking (`tsc -p tsconfig.desktop.json
--noEmit`) and `git diff --check` passed. Coverage includes cancellation, stale
edits, malformed replies, preserved paid layouts/attempts, completed lossless
equivalence, portable continuation and upgrade/reopen behavior.

Follow-up commit qualification: `npm test` passed its 1,168-test pretest and
921-test main phases; its posttest phase initially had one timing-dependent
failure (486/487). A 20 ms fixture grant could expire during preparation before
the intended request-timeout assertion. The fixture now advances a mocked request
timer only after dispatch, with a separate zero-allowance test proving that
pre-dispatch expiry spends no attempt. All 21 tests in that file and the rerun
488-test posttest phase pass. Production timeout behavior was not relaxed.
`npm run check`, `npm run build:desktop`, all five
`npm run test:browser:saved-conflict` scenarios and diff checks also pass. The
existing large UI-chunk warning remains. No installer activation or live-model
run was performed.

### Question-yield investigation: authenticated packets, rejected experiments

After delivery in `5de6acf`, the isolated copy was used to reconstruct all
original staged contexts for six saved jobs (one retained draft, five removed).
Each complete packet sequence matched its saved `epicBatchKey`/`planKey`, improving
on the earlier approximate first-packet membership inspection. No model calls or
live-store/workspace writes were made.

The inspection found near-repeat questions and related accepted rules absent from
some first proposal packets. This is evidence of a context-selection limitation,
not proof of the verifier's semantic reason: another removed question already had
its near-identical answered question in the first packet. Some comparison records
were outside the original mandatory union entirely; reordering that union cannot
make those records available.

Two private, CPU-only experiments were **not adopted**:

- Relevance-scoring whole existing packets can displace useful first-packet
  evidence without bringing the selected missing rules forward.
- Supplementing the original first packet with up to eight fit probes over ranked
  accepted-requirement/answered-question units preserves every original first-packet
  record and adds only original-union evidence. It added 3, 0, 7, 0, 8 and 14 records
  in the six cases, within the local reserved-character bound, but brought none of
  the selected missing comparison records into view. Three missing comparison units
  failed the standalone fit check even before other supplementation. Relevant
  in-union comparison units ranked 67th–177th under this experimental lexical rule.

These are offline selection/fit observations, **not model-yield measurements or
qualified dispatch layouts**. No application behavior, saved schedules, attempt
budgets, schemas or migration versions changed. Private scripts and project
contents remain excluded from Git.

The next design must consider related decisions before filling a fresh proposal
packet, rather than append them to a nearly full one. It must retain all original
evidence in verification and preserve historical paid layouts. Target-only lexical
similarity is insufficient on these cases; do not ship it on a synthetic fixture,
add automatic paid lookups, or infer that absent links establish independence.
Useful-question improvement still requires separately authorized bounded live
qualification.

## Build identification and check-local diagnostic trail (2026-11-29)

Discovery exports now distinguish `exportedBy` (the app producing the download)
from `measurements.build` (the process recording a run). Optional historical build
fields stay absent. Version/commit alone cannot distinguish dirty development
builds, so the descriptor also contains a source/build-input fingerprint and dirty
flag. Packaged desktop builds use a build-time artifact, never inspect the user's
repository. Source processes collect once; Git failures, deleted/unavailable
inputs, symlinks or bounded size limits produce explicit unknown identification.
The fingerprint excludes test/check files where selected by its versioned rule
and is not a binary signature.

New staged discovery metrics retain at most 96 decision events, with an explicit
overflow count. Each validated check identifies its request/receipt/batch, reused
status, incoming/outgoing proposal counts and removed incoming-draft indexes.
The current keep-only verifier does **not** explain why it removed a question:
the export says `not-reported-by-verifier`, never invents a duplicate/conflict or
preference verdict. Model evidence blockers, local response/attempt limits,
citation rejection and empty screens are separate fixed categories.

Blocker/check packets also record numeric direct requirement/question/answer
link gaps, including how many are outside the original union. These are structural
packet observations, **not proof they caused the model's blocker**; missing
records that prevent measurement produce null/`unavailable`, not zero.
No record IDs, drafts, prompts, blocker prose, paths or credentials enter this
metadata report. Private logs retain their existing separate privacy warning.

Instrumentation changes no model prompt, scheduling, verification verdict or
attempt ledger. Events add no persistence calls; they ride existing measurement
checkpoints. A single job-local link index serves its events. Retained trace size
is bounded, but stored diagnostics still grow with job count. Source identification
uses bounded local Git/file reads once per process (up to 10,000 inputs, 16 MiB per
file/64 MiB total); packaged identification reads one manifest capped at 16 KiB.
SQLite 103's unsupported-format partial index keeps routine version admission off
full diagnostic-history decoding. No production latency gain is claimed for this
visibility-only change.

Verification: **39 diagnostics/package tests**, type check, complete desktop build,
compiled packaged-manifest smoke check and the focused epic-review browser check
passed. The index regression includes 2,000 ordinary historical jobs and checks
the actual query plan; trace overflow and zero-extra-write/call behavior are
asserted deterministically. The desktop UI retains its existing large-chunk build
warning. No live inference, installed-app activation or production data write was
performed.

## Linked decisions and repeated blocked groups (2026-11-29)

The latest user-supplied collection took **505.6 seconds** for two questions:
48 adapter attempts, 128.6 seconds initial planning, 329.9 seconds inside requests
and 47.0 seconds other local work. Five of ten packages blocked on missing
supporting originals; three completed with no surviving questions. The two
successful packages used 31 requests combined. The ten-package safety ceiling,
not a complete scope review, ended collection below target 10.
Across all 20 exported tasks (two collections), elapsed task time was 956.4 seconds,
with 72 attempts and 13 evidence-blocked tasks. These are not one uninterrupted
wall-clock interval. Separately, the latest publication measurement was still
pending at 69.5 seconds and about 208 MB of artifacts; it must not be added as a
known serial part of discovery.

Implemented:

- Fresh `decision-support-units-v5` packing carries direct requirement-linked
  questions, original answers and declared current answers with the requirement.
  Previous grouping paired answers with questions but could still separate both
  from the target. Other originals are retained in full mandatory verification;
  broad motivation/dependency closure is not presumed read.
- Supported targets use one proposal pass rather than three sampled passes.
  Unsupported/unlinked targets retain multi-frontier selection. This trades
  unsampled candidate breadth for a supported target pass, never verification
  coverage or a fabricated question quota.
- Compatible old candidate blockers can explicitly continue with bounded
  original-union supplementation, retaining their layout, paid prefix and attempts.
  No-fit, exhausted or already-supplemented steps do not obtain new allowances.
- Non-pending root groups reuse bounded local scheduling receipts after unrelated
  jobs append. An invocation-local first-target index and memoized relevant-job
  hashes avoid serializing the growing full job archive per group. Exact project,
  submission, relevant-job and referenced-source changes invalidate the receipt.
  Existing 4,096-entry/8 MiB failure-pool limits also bound these receipts.

Deterministic checks so far:

| Fixture | Result |
| --- | --- |
| Late-sorted original question/answer, 30 large shared notes | Old first packet lacks the pair; new proposal and check packets retain exact pair |
| Supported surviving question | One proposal + four checks = five requests; all 34 mandatory originals checked |
| Proposal pass count on that original layout | Three before, one for supported fresh work |
| Two blocked groups followed by new work, including reopen | 39 cold context preparations versus 13 warm; identical next task/report |
| Historical blocked multi-frontier candidate | Same layout/plan key, first accepted receipt retains two charged attempts; portable continuation never repeats it |

All **234 targeted discovery/planning/reuse tests** pass, along with the type check,
desktop TypeScript emission and diff check. Malformed/cancelled/stale checks cannot
publish the draft. Future grouping markers
roll back the forward migration; old paid schedules and portable continuation remain
covered. These are fixture work counts, **not production speed or yield gains**.
There were no live model calls, production-store edits or installer activation.
Publication throughput, large mandatory-check counts, absent provenance and
original chains that cannot fit remain limitations. This does not qualify every
reported production blocker as recoverable.

## Planning overhead: action-local cache reads and scalar revision checks (2026-11-28)

Source tracing found avoidable work around the CPU planner, independently of model
latency and mandatory packing:

- Every reported planning heartbeat/progress update reconstructed the entire
  current project merely to compare its revision. Resolved-root checkpoint writes
  did the same inside their transaction; a final post-plan revision check repeated
  it. These guards now use the existing indexed `projectRevision` read. Initial
  project admission, actual exploration/report evidence reads, historical source
  reads and model/publication validation remain intact.
- Each fallback context-cache namespace lookup reparsed all retained context
  payloads, even when no row matched that namespace. A lazy reader now validates
  them once per explicit planning action. It returns independent copies for each
  namespace probe and is released when worker progress begins, before long
  planning/model work. New actions reopen/revalidate the cache; this is not a
  process-wide snapshot or a freshness proof.

Deterministic measurements:

| Work | Previous path | New path |
| --- | ---: | ---: |
| Cached payload decodes: 64 rows, eight namespace probes | 512 | 64 |
| Full-project reloads: 200 resolved checkpoint writes on a >960k-character project | 200 by the old implementation | 0 asserted |
| Extra full current-project reloads for service progress/post-plan guards | once per reported guard | 0 asserted |

Returned cache contents match the ordinary loader in the benchmark. The snapshot
retains the existing **128-success/4,096-failure, 8 MiB per-pool** payload bounds
across all probed namespaces, not those limits multiplied by namespace count.
Metadata/index/object overhead and private returned copies are additional memory,
so these are not total-heap bounds. When many historical namespaces exceed the
aggregate bound, a CPU cache entry can miss and recompute; no paid evidence, stage
receipt or allowance is lost. No cache rows are deleted by this reader.

All **224 targeted tests** passed across epic planning/review, diagnostics and resume,
plus type check and desktop TypeScript emission. Tests cover aggregate retention,
private-copy mutation, new-action future-format rejection, stale writes, a human edit
during preparation, cancellation, timeout, identical cold/warm tasks and historical
continuation. No model calls, production-store edits, schema changes, fingerprints
or namespace-generation changes were made for this slice.

This removes repeated decoding/validation, not the entire planner. Exact material
hashes, historical policy reconstruction, genuinely necessary evidence reads,
worker cloning and fresh packing still have size-dependent costs. Production
wall time, UI responsiveness and the portion of the reported **206 seconds**
actually removed are **not yet measured**. Do not call the eightfold payload-decode
reduction an eightfold planning speedup. Changes remain in source, not a deployed
desktop update.

## Latest: real-copy portable save succeeds under 256 MiB (2026-11-28)

The current-store backup reproduced the reported continuation heap failure at
revision 4264. Phased staging now releases selected paid ledgers before historical
normalization, streams distinct delta objects and execution JSON, and avoids
duplicate current-array/state strings. The same isolated copy saved successfully
under the unchanged **256 MiB cap**, retaining 1,228 jobs and 828 snapshots and
publishing 205.5 MB of artifacts in 69.3 s. This qualifies that reproduced case,
not all project sizes, all-cold imports or the deployed desktop.

All 2,253 artifact hashes and every logical continuation record matched an ordinary
non-streaming reference; six authoritative source/copy tables matched exactly.
No model calls, production-store rewrite, connected-folder publication or app
restart. Type/desktop checks and 199 relevant tests passed. Publication is still
slow; this is not a latency improvement claim. Older OOM entries below describe
the evidence before this narrowly qualified correction. See
[full results and limits](storage-optimization.md#portable-save-memory-qualification-on-an-isolated-real-copy-2026-11-28).

## Saved-answer collection reduction: SQLite 101 (2026-11-28)

Fresh individual overflow answers can now use `saved-answer-first-v1`, extending
the existing one-proposal/frozen-check mechanism to answers without scoped-answer
permission. The former path incrementally revised a draft across every evidence
batch, then checked it across the full mandatory inventory again. The new path
proposes from exact saved input/question and task-target support, with bounded
exact lookups for indispensable omitted bodies, then freezes the draft and checks
**every mandatory original**. No omitted record is credited as read or checked.
Source eligibility, write permissions, human precedence, cancellation, revisions,
publication validation and finite attempt limits remain enforced.

The deterministic same-input service/portable benchmark with 76 original records
produced identical results:

| Work | Retained all-read schedule | Fresh saved-answer-first |
| --- | ---: | ---: |
| Proposal/read calls | 6 | 1 |
| Frozen verification calls | 5 | 5 |
| Total adapter requests | 11 | 6 |
| Planning context probes | 83 | 32 |

That is five fewer requests (45%) in this fixture, not a wall-time or token
prediction. Both paths independently expand exact packet bodies and assert full
original verification coverage. Existing scoped/dense/scoped-large-support paths
remain at 6/5/6 requests respectively in the same matrix; no extra savings claimed.
Fresh cohort forecasts now price the new individual protocol, so a costly shared
layout can legitimately lose to cheaper individuals before any shared dispatch.

Efficiency/compatibility limits:

- Requests remain sequential and bounded; no new retries, concurrency, larger
  context/heap/call limits or automatic model probes.
- The seed packet must fit with the full 18k draft reserve, at most 512 records
  and 96k total request characters. Unavailable/oversized support falls back to
  the original all-read planner without truncation.
- Lookups consume the existing per-step allowance and may reduce the observed
  savings or stop work. The reconciliation fixture now requests both a missing
  target and its missing original source before proposing; the source gate was
  not weakened to make the benchmark pass.
- A draft that conflicts with later evidence still stops at the frozen check.
  Real model output quality, lookup frequency, human-conflict rate and production
  latency are unqualified; the synthetic adapter does not establish them.
- No new growing cache/history scan, extra per-request persistence or startup
  model work. Initial materialization and packing still scale with current
  mandatory evidence; history/publication memory and portable-save OOM remain
  separate unresolved limits.
- Paid old schedules replay unchanged. SQLite 101 and conditional portable 69
  fence the additive marker; no historical calls/attempts are erased or repeated.
  See [upgrade ledger](migrations.md#saved-answer-first-proposals-sqlite-100--101-conditional-portable-69).

Verification passed: type check, desktop TypeScript emission, and **295 tests**
across submission stages, shared answers, portable storage and discovery diagnostics.
Checks include a five-shape same-input benchmark, lookup/evidence rejection,
cancelled/stale/malformed/rejected verification, support-capacity fallback,
raw old-ledger preservation, repeated upgrade/rollback/retry and portable check-only
continuation. No paid model calls or production-store reset were used.

## Latest: live SDK/HTTP smoke comparison passed (2026-11-28)

The approved two-request pair now passes output validation, one-request wire
receipts and exact SDK completed-result recovery without inference. Generation
elapsed was **2.11 s owned HTTP versus 4.47 s embedded SDK**; both observed
priority/medium on underlying Terra with identical instructions/input hashes.
Recorded startup intervals were 0.66 s versus 29.13 s but use different admission
boundaries, so they are not normalized end-to-end setup measurements. SDK recovery
read took 17.3 ms, excluding helper startup.

This one SDK-first synthetic pair uses different subscription routes/transports.
It demonstrates SDK viability and completed recovery, **not a speed gain** or
production improvement. Keep owned HTTP as the normal route. Next performance
priority is reducing saved-answer collection calls (13 in each cited production
run), then repeated discovery planning and missing linked-original evidence.
Do not increase automatic call budgets or infer readiness from this smoke test.
Portable-save heap exhaustion remains unresolved. See
[full evidence and limits](embedded-helper-discovery.md#live-end-to-end-pair-passed-2026-11-28).

The entries below retain the earlier chronological attempts and their then-current
qualification status; the latest result above supersedes their live-comparison
blockers only.

2026-11-28 dispatch blocker fixed: native final-page anchor cursors are now
followed within a three-read preparation bound, rather than mistaken for hidden
history. Terminal rejection cleanup no longer races a close request. Tests and
real zero-inference preflight pass; no model calls were made and no speed gain
is claimed. See
[verification and compatibility](embedded-helper-discovery.md#dispatch-cursor-and-terminal-cleanup-fixes-2026-11-28).

2026-11-28 approved end-to-end attempt: metadata preflight passed, but SDK
generation stopped before its durable dispatch claim; no prompt was saved and
HTTP generation was not reached. Recovery-only inspection rejected the
undispatched session. No live latency or yield comparison is available. See
[attempt evidence and remaining blockers](embedded-helper-discovery.md#approved-end-to-end-attempt-sdk-dispatch-blocked-2026-11-28).

## Comparison redo: guard fixed, effective route mismatch (2026-11-28)

The HTTP guard is now active after explicit canonical plugin activation in the
disposable test repository. The redo still submits **zero model calls**, because
the activated installed connection resolves to **Codex/WebSocket**, whereas the
isolated SDK profile uses **token-sharing API/HTTP**. Initial catalog defaults
did not establish the effective subscription route. No account/route fallback was
made. A controlled transport comparison needs matching auth routes; comparing
the current stacks as-is requires an explicit end-to-end limitation instead.
See [redo evidence and zero-inference mode](embedded-helper-discovery.md#comparison-redo-guard-active-subscription-routes-differ-2026-11-28).

## SDK upgraded; live comparison still blocked (2026-11-28)

The isolated SDK now matches the installed CLI at 2.4.2 and lists Terra 6.1 Fast
after explicit native provider admission. Existing native metadata-session and
signed-in connection identities survive the in-place reader fence. The comparison
does **not** yet have latency results: HTTP configuration sees the custom no-retry/
no-tools guard, but its registry does not attest it active, so admission stops
before either model submission. **Zero of two calls used**, no fallback or paid
retry. Root HTTP client/project routing remain unchanged. See
[upgrade checks, first-open caveat and remaining gate](embedded-helper-discovery.md#sdk-242-upgrade-and-comparison-attempt-2026-11-28).

## Terra/Fast HTTP-versus-SDK comparison: preflight blocked (2026-11-28)

The approved two-call identical-input comparison used **zero inference calls**:
the installed owned CLI is now 2.4.2 and lists Terra 6.1 Fast, whereas the isolated
SDK remains pinned to 2.1.4 and its ChatGPT provider whitelist excludes Terra 6.1.
The SDK store reopens with one OAuth connection; no fallback to an older model,
new login or credential copy was attempted. This requires a separately approved
SDK upgrade/qualification, not a latency conclusion or another paid probe.
See [exact preflight observations](embedded-helper-discovery.md#approved-terrafast-comparison-preflight-2026-11-28).

## Interactive verification follow-up (2026-12-21)

New verification layouts prioritize batches linked to the proposed edits,
questions and their supporting sources. Every mandatory original remains
scheduled. Repacked current drafts use a check-only prompt with stable
instructions and authority before varying inventory, schema and evidence.
The app avoids two redundant local receipt replays on unblocked continuation.
See [runtime behavior](runtime-spike.md) and [recovery rules](migrations.md).

Read-only replay of the same ten Rust Grind Galaxy drafts:

| Evidence allowance | Checks | Prior prompt characters | Check-only prompt characters |
| --- | ---: | ---: | ---: |
| 96,000 | 109 | 13,241,658 | 11,900,031 |
| 160,000 (simulated capacity) | 60 | 10,827,272 | 10,038,052 |

The latest replay took 3.35 s total to plan the ordinary layouts and 6.65 s
to evaluate both layouts and complete prompts. This excludes proposals,
supplemental requests and live inference. Real provider cache hits, latency
and verdict quality remain unmeasured. Per-request durations can overlap;
the diagnostic wall-time calculation subtracts measured overlap once.

## Action-scoped runtime follow-up (2026-11-28)

Explicit queue processing and question batches now hold the owned process across
local planning gaps, without extending session identity or paid allowances.
Twenty deterministic sequential leases with 60-second gaps use one startup;
at most two idle profile-specific processes remain warm until the last action
ends. Health failures, cancellation, concurrency and shutdown retain their existing
fail-closed behavior. Outside an explicit action the ten-second grace remains.
This targets the measured 54.1-second startup/health component, not the 206.3-second
local planning or mandatory request count. No production speed gain is yet measured.

The separate [SDK discovery pilot](embedded-helper-discovery.md) passes isolated
empty-store startup/health/close but remains developer-only. No live inference or
same-input HTTP comparison was run. SDK two-phase dispatch/read-only recovery now
passes deterministic and offline packaged checks; real provider recovery and effective
Fast/effort settings remain unqualified. The portable-save OOM remains unresolved.

## Terra/Fast-reported follow-up: integration cost is material, not the whole delay

The next supplied export includes ten discovery jobs at one unchanged input
revision. Model/tier use is user-reported; metadata diagnostics intentionally omit
model identifiers and do not attest the effective service tier.

- Total discovery elapsed: 480.4 seconds, 34 adapter attempts, three published
  questions. Initial planning takes 206.3 seconds (43.0%); adapter requests take
  239.3 seconds (49.8%), including 157.8 seconds in completion waits (32.8% of
  elapsed). Other adapter work is 81.5 seconds (17.0% of elapsed); remaining
  time outside planning/requests is 34.8 seconds. Do not add nested timings twice.
- Recorded startup/health admission is 54.1 seconds, catalog 20.8 seconds, session
  creation 0.7 seconds, prompt submission 2.1 seconds and saved-reply reads 0.3
  seconds. Setup/catalog—not bulk loopback reply transfer—is a material visible
  integration cost. Completion wait includes OpenCode server scheduling/provider
  work, not a pure inference measurement; the export cannot separate those.
- Five packages completed (four empty/rejected, one publishing three questions)
  and five were blocked before completing candidate collection. The blocked reasons
  identify missing detailed linked requirements and their original decisions needed
  to distinguish a new question from an already settled rule. Six candidates were
  drafted across the jobs: three published, two removed, one left unpublished in a
  blocked package. The captured status explicitly reports three pending against
  target ten and termination at the ten-package safety limit, not completeness.
- The two completed saved-answer jobs in the new segment take 76.2 and 99.3 seconds,
  with 22 and 23 requests respectively: thirteen collection reads each, followed
  by nine/ten checks. Many request waits are already only 1.4–5.8 seconds, but they
  remain sequential and repeat large original-context packets. The newest answer
  run is recording/partial and must not be counted as a completed duration.
- Exact-check reuse is still zero. The new multi-frontier policy is active, but
  the resulting question count does not establish useful gaps elsewhere were
  exhausted or that further candidate calls would be worthwhile.

Source inspection finds a concrete lifecycle mismatch: `OpenCodeDiscoveryAdapter`
uses a ten-second idle runtime grace period, while many inter-package planning
phases take longer. Its exclusive pool already reuses sessions' **process only**;
it creates fresh denied sessions and health-checks owned idle servers. Extending
or action-scoping that lifecycle could avoid some cold starts, without sharing
sessions/permissions or launching inference. The measured startup time is an upper
bound on that potential saving, not proof every start was avoidable.

Reqwizit currently stores only provider/model/optional connection and explicitly
switches those identifiers in its owned sessions. It does not send a per-request
Fast service-tier or reasoning-effort override. Global provider configuration may
still apply; a Fast toggle in another desktop session is not proof of the owned
runtime's effective settings. Verify supported effective request options rather
than claiming Fast is active or changing them silently.

The portable-save child again reports exit 134 and JavaScript heap exhaustion at
continuation, under the unchanged 256 MiB cap. Earlier reference release has not
qualified resolution of this production failure. The unavailable publication
timing in diagnostics belongs to an older revision, not this failure's duration.

Next priorities: reduce saved-answer collection requests; load indispensable
linked originals through a bounded, durable candidate-evidence path; eliminate
repeated historical planning; align owned-process reuse with app action lifetimes;
and reproduce the continuation memory failure on an explicit isolated copy. A
same-prompt/model/settings OpenCode-versus-direct comparison would isolate transport/
server cost, but requires bounded live calls and a qualified direct path; simply
switching transports now would not remove planning or mandatory request count.
This follow-up inspected exports and source only; no model calls, process changes,
production-store access or application-code edits were made.

## Implemented ninth slice: save lifetimes and bounded discovery frontiers

The follow-up to the low-yield production run changes three mechanisms, without
changing the selected model or increasing run/heap limits:

- After exact portable selection and required source ancestry are complete,
  publication clears its disposable job array, discarded-job maps and bounded
  structural-sharing lookup cache **before** building historical deltas. Output
  order is retained in a small ID index. Borrowed callers retain unchanged inputs.
  A 2,000-discarded-job test checks the release boundary, exact continuation bytes,
  original store preservation and ordinary non-transferring behavior. Initial
  archive decoding and retained-output memory still scale with history. This is a
  memory-lifetime correction, not verification that the actual production OOM is
  resolved; no production store was cloned or republished in this slice.
- Exact negative historical-layout proofs are retained in the existing bounded
  small CPU-cache pool. Appending new jobs no longer necessarily loses each old
  job's incompatible-evidence proof. Keys include complete current project input,
  historical job/schedule identity and target set. Changed/unknown identities still take full
  validation. This supplies neither positive freshness nor a model verdict, and
  does not change cache byte/count limits. The new test checks matching warm/cold
  plans, cache hits, source-read bounds and invalidation, not production speed.
- Fresh explicit question-batch exploration uses `candidate-frontiers-v2`: sample
  first/middle/last mandatory packets (at most three distinct packets) into one
  bounded draft, then verify surviving proposals against **every** mandatory
  original. Later sampled packets can suggest a question after an empty first
  screen. Other packets are not credited as discovery reads; this remains sampled
  candidate exploration, not a completed scope review. A deterministic test finds
  a question only on the middle frontier and confirms full original check coverage
  before publication. This costs up to two additional candidate requests per
  package versus v1. Better yield, lower total latency or reaching ten questions
  are not established by that test. Existing paid v1/full schedules remain intact.

At the package ceiling, progress now reports actual pending/target counts, newly
pending questions and the safety-limit shortfall instead of implying target
completion. Reaching the target in the final package is recognized too. SQLite
100 and conditional portable format 68 fence the new saved policy; future/downgraded
formats fail without replacing paid work. See [migration details](migrations.md#bounded-candidate-frontiers-sqlite-99--100-conditional-portable-68).

Saved-answer collection/check request reduction remains unfinished. These changes
must not be presented as solving its 82-request production workload. A faster
account-supported model is a separate reasonable experiment: if completion waits
were halved with everything else identical, the supplied timing totals imply about
23% lower discovery elapsed time and 44% lower saved-answer elapsed time. Those
are arithmetic estimates, not measured model speed or quality guarantees. Compare
grounded useful questions and missed/false conflict checks as well as time; keep
the provider/model explicit, and do not silently switch or run paid probes.

Verification for this slice: 128 epic review/recovery/reuse/continuation tests;
178 planning, migration, diagnostics, portable and log-history tests; 165 workflow,
store, snapshot, impact and UI log tests (471 across these groups); type checking;
desktop/UI build; focused deterministic epic browser check; and diff checks. All
passed after updating one footer test's expected fresh policy. The final v2 prompt
was shortened to fit the old candidate instruction envelope, with a bound assertion
and six frontier/legacy tests rerun. The full npm/browser suites, production OOM
reproduction and live model yield/speed comparison were not run. Vite's existing
large-chunk warning remains. No production restart, commit or push was performed.

## New production qualification: low-yield ten-package run (2026-11-28)

The latest supplied logs/metadata show the new exact-check policy is active but
saved **zero requests**: every recorded reuse lookup examined zero eligible source
IDs. The synthetic 5-to-2 result below did not translate to this workload. This is
not evidence of a startup/configuration issue or a need to repeat paid reviews to
manufacture new baselines.

The latest ten consecutive discovery jobs took 503.8 seconds (8.4 minutes), with
27 adapter attempts. They drafted eight questions, removed seven, and retained one;
nine packages ended as empty/rejected candidate screens. The captured progress
explicitly ends with the ten-package limit. Saved contexts retain question target
10; it was not silently changed to one. `JobQueue.findQuestions` bounds a run to
ten package iterations and fifteen minutes; target count and package budget are
different. Reaching that limit is neither reaching the question target nor proof
that no other meaningful gaps exist. Raising the limit alone would authorize more
slow calls, not fix candidate yield or throughput.

Measured costs for those jobs (overlapping diagnostics must not be added twice):

- Initial planning: 178.1 seconds (35.4% of elapsed), including 8,208 packet probes
  processing 739.6 million detailed characters across repeated layouts. This is
  processing volume, not unique project size or stored bytes.
- Inside adapter requests: 286.7 seconds (56.9%), including 227.3 seconds in
  completion waits and 43.1 seconds in startup/health admission. The successful
  one-question job used one candidate request plus eleven checks (12 requests,
  97.9 seconds total). Candidate screens use only their first detailed evidence
  packet to propose; other packets can reject proposals but cannot introduce new
  ones. That mechanism limits opportunity, but these exports alone cannot prove
  which omitted packets contain additional valid questions or whether a rejection
  was semantically wrong.
- The four measured saved-answer jobs took 575.6 seconds with 82 attempts;
  554.2 seconds (96.3%) were inside requests. Three used thirteen collection
  replies plus ten checks, with one adding two evidence loads; the remaining job
  used proposal-first collection plus ten checks. Failed sharing reports evidence
  support/reserve fit failures, not enormous current answer/draft bodies. Repeated
  packet envelopes are approximately 23–26k raw characters. Reducing local CPU
  alone cannot remove this dominant request cost.

There is also a separate live-status portable-save failure at the latest revision:
the isolated save process exited 134 reporting JavaScript heap exhaustion under
its 256 MiB cap, last phase continuation. The log states committed SQLite decisions
and checkpoints remain retained. Folder sync must not be treated as complete.
The diagnostics' 52.8-second unavailable-publication observation is from an older
revision and is not the latest failure's measured duration.

Next priorities: reproduce/fix bounded portable-save memory growth; avoid repeated
historical layout reconstruction in multi-package discovery; design a qualified
multi-frontier candidate collection/check protocol and reduce saved-answer
collection requests while preserving exact evidence coverage and spent attempts.
Make target shortfall/actual stopping reason visible. Do not inflate question
counts, suppress valid checks, raise model-call limits automatically or treat
candidate-only outcomes as completed full-review baselines. This investigation
read the supplied exports and source only; no production store, model calls or
running application were changed.

## Implemented eighth slice: exact completed-check reuse

Fresh dense epic schedules use the versioned standalone `exact-epic-check-v1`
verification prompt. It reads only the supplied exact packet/incoming draft,
not hidden global question budgets or refinement candidates. Historical paid
schedules retain their original prompt and attempts. Scan, research and question-help
profiles cannot widen this check-only contract.

At verification, an indexed query shortlists at most four completed full-review
job IDs for the same package and older revision. One eligible baseline is selected
and pinned after first use. Authentication replays original paid reads, verdicts,
final output and publication identity against the original snapshot. Candidate-only
screens, legacy contracts, missing/incomplete work, chained reuse, collection/linked
recovery sources, changed scan/model/scope and unsupported receipts cannot supply
reuse authority. Each current packet must match the **complete decoded evidence,
incoming draft, task scope and check contract**, ignoring only bookkeeping revision.
Broad guidance or a changed draft invalidates matching checks; missing graph links
and AI 'unaffected' assertions confer no authority. Nonmatching packets dispatch
ordinary checks. Already-started steps keep their paid attempts and cannot be
replaced with a zero-attempt receipt.

Reused receipts retain only tiny verdicts and stable source job/revision/receipt,
plan/receipt hashes and exact context identity. Replay, final publication and portable
adoption independently authenticate that ancestry; they never trust a copied verdict
alone. The completed baseline is not modified. SQLite 99 and conditional portable 67
fence these contracts without rewriting history; see [migration details](migrations.md#exact-epic-checks-sqlite-98--99-conditional-portable-67).

### Measured request savings and costs

`npm run benchmark:incremental-checks` uses two isolated stores with the same portable
synthetic input, 36 deterministic note bodies, a previously completed full review,
and a same-ID change confined to the final verification packet. Both rejected and
surviving candidate variants use **2 adapter requests instead of 5**, reusing three
checks; fallback and incremental outputs agree. The changed packet still receives
a new check, and surviving proposals publish only after all mandatory checks.
These are deterministic adapter counts, not live model quality or latency results.
The same-ID edit uses the normal store revision transaction in the fixture; it is
not a new public API for rewriting human evidence.

Source authentication is off-thread in one owned worker at a time, cancelled on
Stop and terminated after completion/failure or its 120-second per-source bound.
Failure/deadline falls back to ordinary verification. Up to four sources may be
examined; at most sixteen hashes/verdicts are retained for the selected baseline.
`epicCheckReuse` diagnostics expose only counts and measured preparation time, never
source IDs, keys or evidence. There are no extra model calls, per-phase writes,
poll-time scans or persistent context cache. A 2,000-unrelated-job test verifies
indexed selection returning four IDs without decoding job bodies.

The additive index still incurs upgrade-time scanning/storage. Source payload and
snapshot decoding/worker structured copies scale with project size; authoritative
replay at resume/publication remains synchronous and can repeat baseline CPU work.
The worker deadline bounds computation time, not bytes or total four-source latency.
This slice does not claim a measured memory/startup/production wall-time gain.

New tests cover exact baseline/draft/model rejection, broad-guidance fallback,
tampering, interrupted migration rollback/retry, repeated reopen, portable ancestry,
cancellation/stale edits, worker deadline and charged-attempt preservation.
Verification run for this slice: type checking; 12 exact-reuse tests; 306 epic
planning/review/resume, portable/migration, diagnostic and capacity tests; 246
retrieval/discovery/workflow, store, runtime and web API tests (564 total across
the three groups); three desktop packaging tests; desktop build (including UI
build); a compiled desktop worker round-trip; deterministic epic browser check;
and `git diff --check`. All passed. The compiled smoke check caught a missing
URL-loaded worker entry point; it is now explicit in `tsconfig.desktop.json`,
with a regression check. Vite retains its large-chunk warning; the full npm/browser
suites, installed Electron worker execution and live provider checks were not run.
Production eligibility/latency remains unqualified: old contracts cannot be
retroactively relabelled, and changed pinned evidence or newly generated drafts
may yield no matches. No production store was reset, live inference run, desktop
restarted, commit made or push performed. Saved-answer request reduction, semantic
impact-based skipping and verification concurrency remain future work.

## Supplied production observations (2026-11-25)

The supplied logs and metadata diagnostics locate several distinct costs:

- A completed two-answer shared group took 648,999 ms with 82 adapter requests:
  540,626 ms inside requests, 75,781 ms in local context preparation and 25,411 ms
  in publication. These phase timings overlap the overall intervals; do not add
  them to the overall duration again.
- That group checked 17 pages of a 60-page layout before a repair, then checked
  62 pages of the corrected frozen draft. Changed drafts must still receive every
  mandatory check; earlier checks cannot certify the corrected draft.
- The next two-answer group was still running, with a 68-page verification layout
  and 51,635 ms of measured local context work. This is not a completed-run total.
- Successful discovery passes used 12–14 requests for 1–2 surviving questions,
  taking roughly 104–140 seconds. Planning took 6–29 seconds across the supplied
  discovery runs; historical-policy matching and repeated context preparation are
  separate remaining local costs.
- Readiness clarification took 315,278 ms and 51 requests. A separate workspace
  publication observation was unavailable after 168,604 ms; it is not attributable
  to the latest processing run or proof of a specific publication failure cause.

Request time includes the adapter/runtime/provider, not just model inference.
These are dated observations, not speed guarantees or synthetic benchmark results.

### Subsequent supplied round (2026-11-25)

The subsequent export contains 18 measured runs. Five completed answer-processing
runs took 96–207 seconds and 12–30 adapter requests each; 95.1% of their combined
elapsed time was inside adapter requests. Twelve discovery runs spent 77.3% of
their combined elapsed time inside requests. Successful question-producing passes
usually used 12–14 requests for 1–2 surviving questions. One one-request empty
screen spent 23.4 seconds planning before a 16.6-second request; another planning
pass reported 1,623 context preparations while examining one package.

The latest interrupted run retained progress with one original step remaining.
The 168.6-second unavailable workspace-publication observation belongs to an older
revision and cannot be attributed to these processing runs. Packing-cache metrics
are present, but these exports do not prove that every newer support-unit/routing
policy was active.

## Implemented first slice: exact action-local packing sizes

When a verification layout exceeds a page limit, the planner may try successive
compatible historical layout formats. It previously rendered, losslessly encoded
and measured identical candidate packets again on each attempt. The first change
reuses **exact numeric size measurements within that one synchronous planning
action**, including duplicate probes inside one layout.

- Keys distinguish the rendering-policy family, complete ordered scheduling
  inventory and ordered selected originals. Only proven equivalent packet-data
  encoders share measurements; historical encoders remain separate.
- Each action retains at most 512 size entries and 262,144 key characters, using
  LRU eviction. Oversized keys are not retained. Failed calculations are never
  cached. One temporary unbounded context is also reused across fallback attempts;
  no extra project/history graph or encoded candidate packets are retained.
- The memo is private to the action and discarded before the next reply, repair,
  continuation or evidence change. It is not a persistent cache, freshness proof,
  model verdict, evidence substitute or request permission.
- Every actual dispatch is still independently rendered and bounded. Layout
  identities, page ordering, exact context bodies, mandatory support, paid replies,
  request/page limits, cancellation and publication rules remain unchanged.
- Numeric `answerGroupPacking` diagnostics aggregate probe counts, actual sizing
  calculations, reused measurements, evictions and peak retained keys/entries.
  Peaks describe one action's memo, not process heap. Counts cover sizing probes,
  not initial/error/dispatch context renders, and are not model-request counts.
  Instrumentation adds no writes per probe. Older measurements remain absent, not
  fabricated zeros.

A 72-page synthetic fixture required 143 packet measurements instead
of 429 across separately planned fallback attempts: **66.7% fewer measurements**,
with the same exact saved layout and dispatch context. This does **not** reduce
the 72 mandatory model checks or establish a production wall-clock improvement.
Tests also cover cache bounds/eviction, errors, changed drafts, fresh actions,
missing support, numeric export privacy and persisted-metrics reopen behavior.

Verification for this slice: 205 answer-group/recovery tests passed; the 22-test
diagnostics suite passed separately after correcting its new fixture. Type checking
and `git diff --check` passed. The full repository test suite, browser tests and
production timing qualification were not run for this slice. No milestone exit is
established.

## Implemented second slice: support-unit verification

Old scoped schedules often checked the same support repeatedly: first as source
units, then alongside their questions, then alongside the requirements citing
those answers. Fresh groups now bind `verificationPacking: support-units-v1` in
their plan key. Required comparisons and pending explicit lookups come first;
ordinary requirements precede independent questions/sources. Each unit includes
its complete recursive support, and every covered support original is explicitly
named in the page's verification scope. Such support has no separate later unit.

This is not inferred approval of incidentally loaded bodies: the named originals
are checked together against the full frozen draft and every pinned answer. Other
requirements still receive their complete support, even when that body was also
needed on another page. Joint counterparts are never split or discharged merely
because each was seen separately. A repair discards every prior verdict, not paid
reads. New layouts still use the existing exact size calculations and hard bounds.

Observed synthetic results, with no live model inference:

| Fixture | Unchanged reads | Legacy checks | Support-unit checks |
| --- | ---: | ---: | ---: |
| 54 exact originals | 14 | 8 | 3 |
| 502 exact originals | 24 | 13 | 6 |

A separate **same-project actual adapter comparison through portable clone**
completed the same draft with **22 legacy requests versus 17 new requests**
(14 reads unchanged, 8 versus 3 checks). Original record bodies were preserved.
These measurements do not establish real-model latency, quality or a universal
request reduction for every evidence distribution. Independent large originals
or large pinned answers/drafts can still require many pages. The reading stage,
historical planning and publication costs are not optimized by this second slice.

Efficiency bounds: closure units are streamed, with one action-local assigned-ID
set rather than retained expanded graphs for every candidate. Ordering is a stable
local sort over the current inventory, not a history scan, semantic ranking or
combinatorial search. Bodies are not copied into additional persistent records.
Explicit support IDs can repeat across pages when multiple owners require them;
per-page IDs are deduplicated, and existing 2 MiB saved-work and page/receipt limits
still apply before dispatch. No timer, startup scan, automatic model call, parallel
request or new request allowance is added.

Compatibility: SQLite **93 → 94** is a no-rewrite transactional reader fence;
portable **64** is conditional on the new marker. Existing marked paid work resumes
with exact contexts/attempts after reopen and clone; **already-started unmarked
groups retain their old schedules**. Their current remaining pages are not silently
repacked. New groups use the policy after a backend restart/desktop rebuild.
See [migration and recovery rules](migrations.md#support-unit-answer-verification-sqlite-93--94-conditional-portable-64).

Verification for this second slice: **290 targeted tests passed together**, covering
answer groups, repairs, lookups, diagnostics, migrations, portable adoption and the
adjacent decomposition migration fixtures. The deterministic shared-answer browser
check passed, including mobile/reload and retained paid-work recovery. Type checking,
UI build and diff checks passed. The UI build retains its existing large-chunk
warning, and an adjacent refinement test emits a React key warning. The full
repository `npm test`/browser suites and real-model qualification were not run for
this slice; no milestone exit or production speed guarantee is established.

## Implemented third slice: check-phase cost forecasts

The v1 forecast already reserved draft growth in its read-size probes, but reused
another **read-phase** union as a verification proxy. That did not model the real
support-unit check schedule. An unused background read could also make the price
unknown even when a target-first proposal and all actual checks fit.

Fresh support-unit groups now use `draft-headroom-estimate-v2`:

- Shared verification projects the full original inventory in check-phase encoding
  with the support-unit scheduler. It measures draftless and explicitly reserved
  scenarios: **24,000 characters ordinarily, 48,000 under existing Play policy**.
- Individual staged verification gets corresponding check-phase projections with
  its existing **18,000-character** draft reserve and 1,024 characters for future
  verification metadata. A fitting single-request individual route still counts
  as one: it does not echo a draft into another verification request.
- Reserved scenarios are compared only when both shared and all individual
  forecasts can be measured. Otherwise both use their draftless check scenario,
  explicitly marked `draftless-fallback`. If even that comparison is unavailable,
  cost remains unknown; valid ordinary admission is not replaced by a false size
  rejection. The tie/near-tie margin is unchanged.
- Common `sharedReadRequests` and `sharedVerificationProxyRequests` remain separate;
  `individualRequests` includes that route's reads and checks. In the new headroom
  metadata, `sharedWithoutDraft` counts verification checks only, while
  `individualWithoutDraft` counts the individual total. These are forecasts, not
  measured tokens, paid requests, budgets, quality/readiness scores or guarantees.
- No model draft, receipt, source body or saved layout is fabricated. Forecast
  projections stay local and are never passed to an adapter or used to complete
  verification. Actual dispatch keeps its original size/reference/revision checks.

One same-project portable comparison now uses **two actual automatic individual
answer-processing calls versus five explicitly shared calls**, producing the same
two target drafts and preserving original saved inputs. The old read proxy left
that fitting group unpriced. This is a synthetic request-count result, not a
production latency or quality qualification. Other fixtures still select useful
sharing; this is not a policy to always process answers individually.

Local efficiency: at most 80 individual numeric forecasts/hashes are retained
within one synchronous search and cleared on exit. Repeated cohorts reuse them
only under an exact selected-evidence, supporting-source, revision/model, guidance
and saved-input identity. Same-ID body/snapshot changes invalidate reuse. A
three-answer fixture prepared three individual forecasts instead of seven across
three overlapping cohorts; a new action starts cold. The existing bounded packet
size memo is reused for the two check scenarios. No growing job/refinement history
is copied or hashed for this cache, and no polling/startup work is added.

Tradeoffs and limits: the extra check projections cost local CPU before routing.
The sixteen-cohort/five-second search limits remain checked between probes; one
large synchronous probe can still exceed that soft time budget. Unknown future
draft references, compression interactions, lookups and repairs can change actual
costs. Current Play may use an indivisible guarded input larger than the ordinary
96k projection; the forecast does not invent that admission or treat its absence
as proof that real work cannot run. No whole-project speed guarantee is claimed.

Compatibility: SQLite **94 → 95** only fences new local diagnostic fields. Older
v1 observations remain exact, started groups are never repriced/regrouped, and
portable format is unchanged because these diagnostics are excluded already.
Restart the backend/rebuild the desktop app to use new routing on fresh answers.
See [migration and recovery rules](migrations.md#check-phase-answer-cost-forecasts-sqlite-94--95-portable-unchanged).

Verification for this third slice: **381 targeted tests passed together**, covering
answer groups, repairs/recovery, diagnostics, individual stages, migrations and
portable continuation. A separate workflow/incremental-resolution/question-batch
run passed **114 tests**. Both deterministic shared-answer and saved-response-conflict
browser checks passed without live inference. Type checking, UI build and diff
checks passed; the build retains its existing large-chunk warning. The full
repository `npm test`/browser suites were not run. No live model calls or production
project writes were made; production latency and real-model quality remain unqualified.

## Implemented fourth slice: negative staged-semantic proofs

Historical staged schedules previously needed current layout reconstruction even
when their semantic inputs had demonstrably changed. The planner now computes the
original semantic fingerprint from an immutable source revision and verifies that
it, the saved exact plan key and policy reproduce the saved input fingerprint.
Only then can differing current semantic inputs reject that historical match
without repacking it. This applies to root and historical child groups across the
five existing staged policy generations, including interrupted charged work.

- This is a **negative compatibility proof**, never a positive freshness result.
  Equal semantics, unknown identity encodings, missing original targets/history or
  missing plan keys still take the existing full validation path.
- Published completed record-staged work retains its existing lossless-equivalence
  path, even when the conservative semantic projection differs. No paid receipt,
  attempt, layout, allowance, answer, assessment or project revision is rewritten.
- Semantic input digests are reused across packing policies within one synchronous
  planning pass, with at most 256 hashed keys/values per weakly held snapshot. The
  source evidence index is reused too, not rebuilt per policy. Negative proofs
  retain at most 256 hashed-key/boolean entries per owned worker invocation, including
  lazy revision retries. Neither cache persists or holds extra rendered packets.
- Existing exact-input policy-miss receipts run before speculative history reads;
  a fully proven negative group can populate that same existing bounded receipt
  format. Warm repetition does not need to load historical snapshots again. Target
  lookup reuses the source evidence graph rather than scanning/copying all originals
  for every historical job.
- Both historical prefilters share the existing maximum of four distinct
  speculative source revisions and the worker's two-source-snapshot retention.
  Evicted speculative snapshots fall back instead of triggering read/retry cycles;
  exact completed-equivalence validation can still load its required source.
  There is no startup/polling work, automatic retry or additional AI request.

Large one-target and historical-child fixtures each avoided **26 saved-policy
context preparations (26 → 0)**, while returning identical next-task bodies,
layouts, identities and reports. This does not eliminate preparation for the new
task, reduce its required model checks or qualify production latency. Tests also
cover unchanged charged schedules for all five policies, grouped dense schedules,
unrecognized identities, missing originals, snapshot identity rejection, proof-cache
eviction, the four-revision cap and worker lazy-history retry behavior.

Compatibility: no database/portable schema, persistent computation-key namespace,
semantic fingerprint or assessment change; no forward data transformation is
required. Restart/rebuild loads the new local planner. See
[upgrade considerations](migrations.md#negative-staged-semantic-planning-proofs-2026-11-25).

Verification for this fourth slice: **418 targeted tests passed together**, covering
epic planning/reviews, discovery continuation/diagnostics and shared-answer
processing/repair/recovery. The existing portable comparisons again measured 22
legacy versus 17 support-unit requests, and five manually shared versus two
automatically selected individual requests. These are deterministic adapter calls,
not live inference. Type checking and diff checks passed. The full repository
`npm test`, Playwright/browser suites and desktop rebuild were not run for this
backend-only slice. No production-project writes or live model calls were made;
production wall-clock improvement and semantic quality remain unqualified.

## Implemented fifth slice: individual-path benchmark and target-first reviews

The [cross-cutting review](discovery-performance-review.md) distinguishes the latest
production costs from earlier synthetic gains. This slice adds a repeatable
same-input comparison:

```powershell
npm run benchmark:answer-paths
```

It uses seeded synthetic text, an isolated portable clone, the same saved human
input/record IDs, a deterministic adapter and identical final drafts. The baseline
is the immediately preceding read-layout-first planner with its existing scoped
answer fast path enabled—not a much older hypothetical raw-size schedule. Both
routes execute actual service/adapter calls. All mandatory originals must be checked
against the frozen draft, and no production database/provider is opened.

Fresh scoped planning now checks proposal admission first and preflights only the
check packets it will actually execute, with the full existing draft reserve.
Binary prefix probes avoid rendering every growing prefix. This reuses no model
verdict and retains all originals. It is not a universal packing optimum: every
selected packet is independently measured, and an unknown/nonfitting proposal
falls back to the conservative route.

The benchmark initially showed **no request reduction for scoped answers**, despite
fewer local probes. A separate missed route was then addressed: explicit requirement
change requests already have a human-owned target but previously could not use
the scoped proposal protocol. Fresh reviews can now propose from that exact target
and its full support, with strict target-only action validation, then check the
entire mandatory inventory. Broad answers are not silently narrowed.

Measured deterministic results:

| Same-input case | Baseline adapter requests | New requests | Initial local context probes |
| --- | ---: | ---: | --- |
| Scoped answer, 76 originals | 6 | 6 | 84 → 32 |
| Scoped answer, 490 originals | 5 | 5 | 498 → 47 |
| Scoped answer with a larger original support body, 76 originals | 6 | 6 | 84 → 32 |
| Unscoped answer, 76 originals | 11 | 11 | 83 → 83 |
| Requirement change request, 75 originals | 11 | 6 | 83 → 32 |

The review reduction is **45.5% fewer requests**, removing five redundant read
stages while retaining all five actual checks. The scoped-answer improvement is
local planning only, not a new model-request saving. A fifth case exercises a
larger original target-support body. These are synthetic request/work-count
comparisons, not real-model quality or production wall-clock qualification.

`submissionPlanning` diagnostics now reveal fresh versus retained layouts, exact
planner generation, proposal admission/fallback, packet characters/headroom and
initial planned read/check steps. Each measured saved-response request records its
phase and proposal-first mode. Counts describe this planner invocation, not all
queue preflight/replay work; forecasts remain separate from actual requests. Old
measurements are not backfilled. Diagnostic capture adds no writes per probe.

Efficiency: selected evidence is held once in existing materials. Prefix arrays
and one encoded packet are transient; only bounded explicit batches and numeric
diagnostics persist. There is no new persistent packet cache, full-history scan,
polling work, request allowance, concurrency or retry. The existing 32-batch,
512-proposal-ID, packet/output, cancellation and publication gates remain.

Compatibility is SQLite **95 → 96**, with conditional portable **65** only for the
new review marker. Paid layouts, completed work and old answer protocols retain
their exact identities. See [upgrade rules](migrations.md#individual-target-first-planning-and-requirement-reviews-sqlite-95--96-conditional-portable-65).

Remaining work: production qualification of new fresh jobs, individual fallback
distribution, zero-call project-planner failure, publication costs and validated
incremental discovery. This slice does not claim to solve those paths or meet a
milestone exit.

Verification: **283 targeted tests passed together**, covering individual stages,
metadata diagnostics, migrations/portable adoption, incremental resolution, workflow
resilience and question collection. The **127-test shared-answer suite** passed
separately. The deterministic saved-response-conflict browser check passed, including
mobile/reload and retained originals. Type checking, UI build and diff checks passed;
the UI build retains its existing large-chunk warning. The matrix includes 490
originals, conservative broad-input fallback, exact full check coverage and a
45.5% review request reduction. Failure tests cover malformed output, rejection,
cancellation and concurrent edits; valid original-revision replies remain historical
paid work, never current publication authority. Full repository `npm test`, full
browser suites, desktop rebuild and real-model qualification were not run. No
production-project writes or live model calls were made.

## Implemented sixth slice: bounded-prefix discovery packing

The supplied failed project review spent 124 seconds locally and made no model
request. Four examined packages ended at the batch limit. A synthetic four-package
case now reproduces that **mechanism**, not the exact production project, and
compares the preceding binary-prefix planner with the new bounded-prefix planner:

```powershell
npm run benchmark:discovery-packing
```

The old dense planner begins each page search near the midpoint of *all remaining*
originals. On an oversized inventory it repeatedly constructs and losslessly
encodes very large non-fitting packets. Fresh packing now grows an exact prefix
1, 2, 4, ... until it brackets a page boundary, then searches inside that bracket.
If the first singleton fails, the historical full-range search remains available:
compression is not assumed monotonic and no oversized original is silently dropped.
Every accepted packet is still independently measured with the full existing draft
and stage-envelope reserve. All mandatory reads/checks and the sixteen-page ceiling
remain unchanged; no model permission or additional attempt is granted.

Measured deterministic work counts:

| Case | Detailed record-array characters processed | Dense render probes | Outcome |
| --- | --- | --- | --- |
| Four blocked packages | 85,945,248 → 23,767,956 (**72.3% less**) | 432 → 412 | Identical four batch-limit blockers; zero calls |
| Fitting ordinary dense review | 3,032,123 → 2,438,434 (**19.6% less**) | 34 → 45 | Eight pages → eight pages; exact original bodies |
| Fitting target-first dense review | 3,032,123 → 2,438,434 (**19.6% less**) | 34 → 45 | Eight pages → eight pages; exact original bodies |

The blocked case's oversized dense probes fell from 296 to 136; total context
preparations across all policies fell only from 454 to 434. These figures explain
why preparation *count* alone is not a CPU/work-volume measure. The new optional
`recordStagePacking` diagnostics expose these distinctions without retaining source
text, IDs, packets or per-probe history. They sum the pre-encoding JSON sizes of
the four detailed record arrays, including repeated pinned bodies. They exclude
ordinary/legacy-context preparation, envelopes, hashing, cache I/O and provider work.
They are not tokens, encoded request volume, peak memory or wall-clock speedups.

Tradeoffs: bounded growth can make more small probes, as the fitting cases show.
Like the old binary packer it is a heuristic, not a global packing optimum. New
layouts may differ; no universal request-count or latency reduction is established.
The large full-evidence catalog and historical matching paths remain separate
costs. A genuinely blocked layout still blocks rather than manufacturing progress.

Efficiency: only prefix arrays and one candidate packet are transient during the
search, plus the existing bounded selected-context collection. No extra persistent
packet cache, history scan, retry, polling loop or per-probe database write is added.
The existing parent-owned worker deadline and Stop behavior remain authoritative;
they were not lengthened to conceal slow work. Exact resolved-root/context caches
still support repeated unchanged planning; changed evidence gets a different key.

Compatibility: explicit fresh grouping markers are `pending-question-units-v3`
and `target-decision-units-v4`. Paid older markers keep their exact algorithms and
attempts. SQLite **96 → 97** and conditional portable **66** fence the new readers;
only disposable resolved-scheduling cache namespaces change. See
[migration/recovery details](migrations.md#bounded-prefix-discovery-packing-sqlite-96--97-conditional-portable-66).

Production-project timing, inference quality, broad-answer request reduction,
publication costs and validated incremental discovery remain unqualified/open.
Restart/rebuild loads the new planner for fresh work; existing paid layouts are not
converted or restarted.

Verification: **275 targeted tests passed together**, covering epic planning/review,
linked evidence, diagnostics, discovery resume, portable adoption and migrations.
The subsequently added indivisible-singleton/full-search fallback check passed
separately. Tests preserve old paid layouts and attempts, reject future markers
transactionally, reopen repeatedly and resume portable clones without repeated paid
reads. The blocked worker fixture reuses its resolved exact-input prefix with zero
new preparations; changed evidence invalidates that key and cancellation cannot
corrupt earlier receipts. Parent-owned timeout/Stop responsiveness tests passed.
The deterministic epic browser check, UI build, type checking and diff checks
passed; the UI retains its existing large-chunk warning. Full repository `npm test`,
full browser suites, desktop rebuild, production timing and real-model qualification
were not run. No production-project writes or live model calls were made.

## Implemented seventh slice: historical-packet reuse and processing attribution

The 2026-11-28 supplied export contains seven completed saved-response runs:
859.9 seconds, 129 attempts, 828.8 seconds inside adapter requests (96.4%). Eleven
discovery runs take 948.4 seconds, including 289.2 seconds initial planning.
These are different inputs, not a controlled comparison. Shared cohorts were not
selected; two searches rejected evidence-unit fit. Target-first is active on some
individual runs but leaves ten to fourteen actual checks. Another fresh-packing
improvement alone cannot solve either broad-answer requests or historical matching.

### Historical policy work

V4 record and dense V5 layouts can probe identical oversized packets while
reconstructing different historical grouping policies. They use identical record
wire bodies and the same full 8k draft/envelope reserve. Reuse the exact failed
measurement, not a successful context, model verdict or policy approximation.
Earlier closure-based protocols do not participate. Accepted packets still render
independently; old paid algorithms, contexts and errors remain unchanged.

```powershell
npm run benchmark:historical-planning
```

The repeated-history fixture compares the same four historical representations:

| Local work | Without reuse | With reuse |
| --- | ---: | ---: |
| Actual render probes | 120 | 96 |
| Detailed record-array characters materialized | 8,900,967 | 6,038,855 (32.2% less) |
| Oversized render probes | 46 | 22 |
| Reused oversized measurements | 0 | 24 |

An invocation-local warm retry renders 74 packets/3,695,594 detailed characters;
it does not skip accepted contexts. Tasks, contexts, blockers and historical inputs
are identical. Changed evidence is compared with a cold computation. This measures
deterministic local encoding work, not production seconds or fewer AI requests.

Memory is bounded to 512 hashed keys plus small numeric size/section dictionaries,
discarded when the worker finishes. No source text, record IDs, packets or project
snapshots are retained in this additional cache; no persistent writes or startup
work is added. Computing keys/looking up failures adds bounded local overhead.

### Request and fit attribution

- Adapter attempts now optionally retain numeric `runtimeMs`: owned startup/health
  admission, catalog, capacity metadata, session creation, progress-subscription
  creation, agent/model selection, permissions read/update, prompt submission,
  completion wait, saved reply reads and cleanup. Completion wait includes provider,
  tools and server work, not pure inference. Subscription creation is lazy in V2;
  its duration is not a measurement of event-stream establishment. Cancellation can
  overlap cleanup; do not add these observations blindly. Uninstrumented/direct
  adapters and older attempts retain absent fields, never invented zero values.
- Each rejected cohort can retain packet characters, draft reserve and raw JSON
  record counts/characters split into pinned originals, the attempted unit and its
  extra support. No IDs, prompts, paths or error prose are exported. Raw components
  are not additive encoded sections/tokens and cannot alone prove a safe split.
- Actual individual dispatch contexts optionally retain `submissionPacket` numeric
  attribution for pinned/other originals, full draft and envelope before encoding.
  It is outside prompt/manifest identities. Forecasts, replay and fit probes do not
  compute this extra attribution. The existing answer-path benchmark prints totals
  alongside its actual request counts, including the unchanged broad-answer case.

Runtime collection uses one async-local numeric dictionary per measured attempt,
isolating overlapping jobs. It adds no HTTP/model call, per-phase database write,
timer or automatic retry. Failures retain completed phase timings; late phases from
an abandoned capture cannot change its saved dictionary. Final numeric observations
are persisted with the existing request checkpoint. SQLite 98 fences optional local
diagnostics; portable state and every paid plan/receipt remain unchanged.

### Remaining scope

This slice does **not** reduce mandatory model requests, enable incremental
verification/concurrency, force shared admission, solve publication failure or
qualify production latency. The [delivery plan](processing-improvement-plan.md)
sets out authenticated baseline/change-boundary work and qualification gates.
Restart the backend or rebuild/restart the desktop to load these changes; do not
reset production data or restart already-paid schedules.

Verification: **585 distinct targeted tests passed across separate runs**: 99
epic-planning tests plus the added cross-policy error/invalidation regression; 178
related core/recovery/runtime/migration tests; 28 diagnostics tests; 110 individual
submission tests; 127 shared-answer tests; and 42 portable/store/research tests.
The five-case answer-path matrix and historical-planning benchmark also passed.
One existing random-ID verification fixture failed to find a smaller layout in the
initial combined run, then passed both its isolated retry and the complete
99-test planning rerun; it was not rewritten to hide that nondeterminism. An initial
shared-answer/diagnostics run exceeded the command's 120-second limit; both complete
suites subsequently passed separately (shared answers with a 300-second limit).

Type checking, desktop build (including UI), diff checking and both focused epic
review/saved-response-conflict browser checks passed. The UI build retains its
large-chunk warning. Full repository `npm test`, full browser suites, installed
installer replacement, live provider qualification and production timing were not
performed. The repository-local desktop build is ready; no running production
instance/store was restarted or migrated by these checks. No milestone exit is
established.

## Next work, not implemented yet

1. Measure support-unit packing on real new groups, including input distribution,
   request count and latency; investigate remaining page expansion without weakening
   evidence or rewriting already-paid layouts.
2. Calibrate fresh-group forecasts against measured completed requests and draft
   sizes, without automatic model calls or repricing paid work.
3. Measure remaining historical-policy/context planning work after the bounded
   negative-semantic prefilter; equal or unprovable inputs still require packing.
4. Improve independent question yield per frozen verification pass; question count
   must not become a reason to manufacture unnecessary product choices.
5. Evaluate bounded independent verification concurrency after request reduction,
   with explicit quota, cancellation, charged-attempt and checkpoint safeguards.

No live model calls or production data writes are needed to exercise this slice.
Restart the backend/rebuild the desktop application to load changed code. Existing
paid work continues unchanged; another discovery round is not required to migrate.
## Zero-question saved-run investigation — 2026-12-01

The supplied build-`28e2696` exports contain 20 recent packages at one revision:
37 adapter attempts, 14 packages with no drafted questions, and seven questions
drafted across six packages, all removed during checks. A read-only isolated
backup reproduced every reached receipt evidence key for those six drafting
jobs, including all seven removal transitions, without model calls or publication.
Private source evidence, receipts and diagnostic scripts remain excluded from Git.

Retrospective exact-packet inspection finds five clear answered/resolved
counterparts, one strong overlap with a broader accepted rule, and one uncertain
boundary whose accepted behavior and rationale disagree about whether it remains
open. These are investigator assessments, **not reasons supplied by the original
keep-only verifier**. Do not restore the drafts automatically or label every
removal correct. The metadata export alone could not establish these distinctions.

For six drafts, an identified settled-comparison witness is absent from the
proposal packet but present in the rejecting packet. This establishes a
proposal-time comparison-selection weakness, not missing mandatory verification
or proof that no equivalent evidence was available during generation. Relevant
comparisons can be human confirmations and explicit resolution notes, not only
direct requirement sources or active target requirements.

All 20 packages meet the existing supported-target condition in
`src/service/discovery.ts`. That condition deliberately uses the one-packet
`candidate-first-v1` policy even when multi-frontier exploration is requested.
This explains the single-screen behavior; it is not a completed scope review or
evidence that the latest compaction lost records. Old paid policies remain intact.

Next implementation priorities are bounded, original-call rejection explanations
with validated check-local witnesses, followed by better proposal-time settled
comparisons. Both need compatibility tests; a changed response contract must be
versioned without backfilling reasons or invalidating equivalent saved work.
Widening fresh candidate search is a separate request-cost tradeoff, not a
demonstrated yield fix. This investigation changes no application behavior,
persisted format, request allowance or verification rule. No live validation was
run and useful-question yield remains unqualified.
