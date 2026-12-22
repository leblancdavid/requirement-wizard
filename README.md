# Reqwizit

A local-first application that helps people turn a software idea into a reviewed
specification and an actionable AI build plan.

Describe an idea, answer adaptive questions, investigate uncertainties, and review
the resulting requirements. Start with the local browser app or terminal interface, with
ChatGPT subscription access through app-owned sign-in (direct preview) or an existing
OpenCode connection. Direct live compatibility is not yet qualified. GitHub Copilot
support is deferred.

OpenCode-backed requests now use the **V2 API** (`@opencode/client@2.1.4`). On
Windows, Reqwizit discovers the desktop-installed V2 CLI instead of preferring a
stale npm V1 executable. Provider sign-ins stay in OpenCode's V2 store; no token
copying or project reset is needed. See [runtime compatibility](docs/runtime-spike.md).

A developer-only [embedded helper IPC/packaging pilot](docs/embedded-helper-pilot.md)
can be built with `npm run build:embedded-helper`. It uses a private runtime and
metadata-only sessions, makes no model calls and does not replace existing coding
routes. Live coding, installer release and reduced overhead remain unqualified.
Its later [explicit ChatGPT authentication profile](docs/embedded-helper-auth.md)
uses a separate protected SDK store and requires storage consent; no credentials
are copied and coding is still disabled. Manual authorization was user-reported and
signed-in persistence passed two reopens; refresh and model access remain unqualified.
**Settings → Experimental helper diagnostics** provides explicit-consent check/sign-in/stop
controls plus process and connection observations when the optional bundle is present.
Settings separates saved **Project AI**, pending changes and **Connected accounts**;
helper diagnostics remain collapsed unless you open them.

## Project status

Saving the last outstanding browser answer now starts its finite answer-processing
batch automatically, without another **Process answers** click. Deferred questions,
conflicts, prior failed attempts and explicit Stop keep work waiting; reload/restart
never retries it. No new discovery or coding starts.

Current saved-response resolution cards now prepare AI decision options
automatically, once per exact conflict/revision, without choosing or applying
an answer. Existing advice/attempts are retained across reload; failed guidance
is retried only explicitly. A single **Save & continue** button replaces the
duplicate submit controls and uses the existing verified follow-up path.
See [behavior and safeguards](docs/browser-workspace.md#automatic-resolution-options-and-save--continue-2026-12-07).

The **Progress** tab now separates product definition from software delivery.
Live answer/requirement counts, assessment freshness, an epic-by-topic coverage
grid and a small latest-Design-search summary explain progress without treating
question discovery as completeness. Assessment remains explicit; see
[definition progress](docs/browser-workspace.md#definition-first-progress-2026-12-07).

Fresh saved-answer proposals can preload bounded complete originals linked by
their question, avoiding a redundant evidence lookup while retaining every
mandatory verification check. Workspace publication also reuses exact freshness
hashes across repeated selection scopes without caching evidence bodies.
SQLite 120/conditional portable 86 preserve older paid plans unchanged.
Synthetic work-count improvements are verified; live end-to-end speed gains
remain unqualified. See [performance and limits](docs/discovery-performance.md#bounded-selection-reuse-and-linked-original-preloading-2026-12-07).

**Design → Discover** and **Find more** now use whole-specification OpenCode
exploration for interpreted OpenCode projects. Fresh Design reviews are now
**opportunity-first**: map intended user activities, identify consequential
unfinished choices, then check existing decisions before proposing questions.
Concrete topic memory replaces broad scenario-category completion; thin features
can use original human intent even without existing requirements.
**Discover** defaults to **Quick**: one review for up to five new questions.
Select a numbered target for successive reviews toward that many pending
questions, continuing past empty reviews and stopping at the target, Stop,
50 reviews, 15 minutes, failure or stale input. Valid questions are published together
to avoid repeated large workspace saves. Answers use the existing processing path.
Export/verification use at most eight file operations; one owned collection reuses
its frozen projection/export and bounded search caches. Old one-review requests
and compatible paid checkpoints retain their original rights. Initial interpretation,
direct-provider discovery and existing coordinated/saved jobs retain their routes.
See [Design routing and safeguards](docs/specification-exploration.md#normal-design-discovery).
The normal workspace shows questions and plain-language outcomes, not engine
explanations or report controls. Provider details stay in Settings; diagnostic
exports/checkpoint tools are available through Logs' technical controls.

An opt-in [whole-specification discovery experiment](docs/specification-exploration.md)
lets OpenCode navigate a frozen Markdown specification with bounded read-only
tools instead of preselected evidence packets. Run `npm run experiment:discovery -- --help`.
Fresh format-3 runs use compact feature/status catalogs and distinguish a recorded
decision needing specification repair from a genuinely unanswered choice.
`--review-report` prepares a human repair packet; only digest-approved `--repair`
can apply it. Opt-in `--scenario-pass`/`--continue-from` tracks bounded reviewed and
blocked scenarios across explicit runs without treating empty results as completeness.
`--include-report` carries earlier independent findings into scenario memory. New
repair packets require explicit review of related statements and acceptance examples.
`--target-scenario` pins a concrete review and its required originals, separately
from broad category credit, so a recovery pass need not choose an unrelated flow.
The browser **Specification → Experimental specification exploration** panel
now exposes opt-in review, cancellation, saved reports, continuation and exact
repair preview/approval. That separate review panel remains read-only until a
digest-approved repair; the new Design route publishes questions, never repairs.
Terminal model work needs `--allow-inference`; browser model work needs the
explicit allowance-consent checkbox. Useful yield and live permission enforcement
remain unqualified. The new route does not guarantee questions or completeness.

The updated installer still exposed discovery protocol failures and empty output.
New ranked literal searches address repeated zero-match multi-topic queries;
unavailable comparison requests remain explicitly unread instead of aborting the
screen. Exact-ID schema guidance retains strict citation validation and original
attempts. SQLite 116/conditional portable 82 preserve older paid replay. **373
focused tests pass; useful-question yield and production latency remain
unqualified.** See [latest failure reproduction and limits](docs/discovery-performance.md#updated-build-scope-and-citation-failures-2026-12-02).

Fresh discovery now prepares bounded exact comparison evidence before paid
search/load navigation and saves explanations for verifier removals. A synthetic
comparison-dependent fixture uses seven requests instead of nine with the same
four mandatory checks; live question yield and production latency remain
unqualified. Old paid work is preserved by SQLite 115/conditional portable 81.
Large-history saving and expensive catalog planning remain unresolved. See
[current measurements and limits](docs/discovery-performance.md#seeded-comparisons-and-explained-removals-2026-12-02).

New comparison loads now tolerate redundant or already-detailed IDs without
failing the job, while retaining the exact paid request and original attempt
ceiling. An already-detailed requirement may still need unread supporting
question/answer evidence. SQLite 114/conditional portable 80 preserve older
paid replay. The latest user-supplied run produced one question through all 16
verification batches; a separate redundant-load failure is locally reproduced
and corrected, not yet newly live-qualified. See
[current qualification](docs/discovery-performance.md#redundant-comparison-loads-2026-12-02).

The latest updated-build failure exposed a regression in comparison admission:
some requirements reference saved workspace observations outside their task's
frozen scope. New scoped loads keep those observations explicitly unread rather
than failing to load the in-scope requirement/human evidence. Missing human or
unknown support still prevents admission of that whole unit. SQLite 113/
conditional portable 79 preserve old paid replay. See
[latest reproduction and limits](docs/discovery-performance.md#scoped-comparison-admission-2026-12-02).

Explicit continuation can now recover the latest already-failed oversized load
using a bounded local selection from its saved failed-context inventory. It keeps
the two spent attempts and missing response history, then permits only the
remaining final analysis. Fresh recovery prioritizes shared target evidence before
lexical neighbors; older ID-ordered recovery retains its exact replay.
SQLite 112/conditional portable 78 preserve these distinct policies. See
[recovery qualification](docs/discovery-performance.md#failed-load-continuation-recovery-2026-12-02).

The final isolated live check of the latest failure completed all three proposal
screens without a packing error or evidence blocker in seven requests. It returned
**zero questions**: recovery is verified for that package, not whole-project
completeness or useful-question yield. The real project and its attempts were
unchanged.

The latest diagnostics exposed another load failure: individually fitting
comparison units exceeded 96,000 characters when combined. New loads now admit
whole fitting units and explicitly report requested originals that remain unread,
rather than failing the job before final analysis. SQLite 110/conditional portable
76 retain older paid replay unchanged. This packing correction is locally
reproduced, **not live-qualified for useful question generation**; see
[latest failure and limits](docs/discovery-performance.md#bounded-load-admission-2026-12-02).

Connected comparison windows now retain fitting current decisions and full
support instead of discarding the whole evidence frontier after a load. The
captured failed case now includes its missing checkpoint rule within the unchanged
96,000-character bound. Explicit continuation can enrich an unfinished older paid
load without repeating it or resetting attempts. SQLite 109/conditional portable
75 preserve existing work. Prompts now expose legal turn actions and authoritative
question-status counts rather than guessing whether omitted questions are pending.
See
[behavior and qualification](docs/discovery-performance.md#connected-comparison-windows-2026-12-01).

The corrected captured package completed its remaining proposal steps in a live
isolated-copy check without a failure/evidence blocker, returning **zero new
questions**. That is an empty bounded screen, not proof of whole-project
completeness or useful-question yield. The real project was not modified.

Fresh dense question collection gathers independent candidates across up to three
evidence frontiers, with bounded search/exact comparison loading inside the same
attempt limit. All candidates share full mandatory verification. Saved paid
policies, receipts and attempts remain intact. Copied-workload checks verify
bounded access, not improved live question yield or latency. See
[shared pools, measurements and limits](docs/discovery-performance.md#bounded-comparison-access-and-shared-candidate-pools-2026-12-01).

Saved-response conflicts now offer a guided decision card with one focused
question, conditional suggestions, local examples and a changes/preservation
preview before confirmation. Original rule editing is advanced; no option is
selected automatically. SQLite 105 preserves old paid work and help history.
See [guided decisions](docs/browser-workspace.md#guided-saved-response-decisions-2026-11-30);
live recommendation quality remains unqualified.

Discovery diagnostics now identify the exporting/recording build and trace
check-local draft removals and structural linked-evidence gaps without extra
model calls. Keep-only verifier reasons remain explicitly unknown. SQLite 103
preserves older work; see [diagnostic semantics](docs/discovery-performance.md#build-identification-and-check-local-diagnostic-trail-2026-11-29).

Fresh supported discovery keeps requirement-linked original questions/answers
in the same packets before full mandatory checks.
Compatible old candidate blockers can continue with bounded missing-original
support without losing paid work; resolved blocked groups reuse local planning
across unrelated tasks. SQLite 102/conditional portable 70 preserve older layouts.
Production speed/yield and publication throughput remain unqualified. See
[measured scope and limits](docs/discovery-performance.md#linked-decisions-and-repeated-blocked-groups-2026-11-29).

Other fresh question-batch discovery samples up to three evidence frontiers before
full mandatory verification and reports target shortfalls explicitly. Portable-save
publication releases discarded private history before building snapshot deltas;
exact negative CPU proofs survive appended planning history. Existing paid schedules
are preserved. These are not yet production speed/OOM-resolution guarantees, and
saved-answer request reduction remains unfinished. See the
[latest changes and tradeoffs](docs/discovery-performance.md#implemented-ninth-slice-save-lifetimes-and-bounded-discovery-frontiers).

Processing diagnostics now distinguish runtime setup/read overhead from completion
wait and explain rejected shared-answer packet sizes. A repeated-history benchmark
reuses 24 oversized packet measurements, rendering 32.2% fewer detailed record-array
characters with identical tasks/contexts. This is a local work reduction, **not fewer
AI requests or qualified production latency**. See the
[implementation plan](docs/processing-improvement-plan.md) and
[measured results](docs/discovery-performance.md#implemented-seventh-slice-historical-packet-reuse-and-processing-attribution).

Fresh dense discovery now avoids repeatedly encoding oversized prefixes of the
whole remaining inventory. A four-blocker fixture processed 72.3% fewer detailed
record-array characters with identical blockers and no model calls; fitting cases
kept eight pages. This is not a production latency claim. Paid layouts stay unchanged.
See [local planning measurements](docs/discovery-performance.md#implemented-sixth-slice-bounded-prefix-discovery-packing).

Fresh requirement change requests can now use one exact target/support proposal
before full frozen-draft verification. A same-input deterministic comparison used
6 requests instead of 11; scoped-answer request counts stayed unchanged despite
less local planning. Run `npm run benchmark:answer-paths` for the repeatable matrix.
Paid work stays unchanged; production latency is not yet qualified. See
[performance evidence](docs/discovery-performance.md#implemented-fifth-slice-individual-path-benchmark-and-target-first-reviews).

Discovery planning now avoids rebuilding historical staged layouts when their
original fingerprint proves incompatible inputs, and reuses semantic calculations
across packing policies. Large root/child fixtures avoided 26 historical context
preparations with identical next tasks. Paid schedules and completed equivalence
checks stay intact; production latency remains unqualified. See
[performance findings](docs/discovery-performance.md#implemented-fourth-slice-negative-staged-semantic-proofs).

Growing requirements can now receive **reviewable split proposals** through Continue
specification or Improve requirements. Exact evidence checks precede publication;
approval preserves the original and creates independently testable children together.
Existing feature-organization checks can separately propose new epics. See
[requirement decomposition](docs/browser-workspace.md#automatic-requirement-decomposition-2026-11-24).

Fresh answer groups now check requirements together with their complete original
support, avoiding separate checks of support already explicitly covered there.
One portable fixture used 17 actual adapter requests versus 22 for the retained
legacy schedule; a 502-original core fixture reduced checks from 13 to 6. Existing
paid groups stay unchanged. Action-local sizing reuse also reduces duplicate local
work; production latency/quality remain unqualified. See
[performance findings and next work](docs/discovery-performance.md).

Fresh-group cost routing now measures verification separately, including the
ordinary/Play draft reserve and individual staged checks. A same-project fixture
chose two individual answer-processing requests instead of five shared requests.
Unknown headroom stays explicit, and started work is never regrouped. See
[forecast scope and limits](docs/discovery-performance.md#implemented-third-slice-check-phase-cost-forecasts).

An opt-in [lossless database compaction tool](docs/storage-optimization.md) stores
historical records once and reconstructs exact revisions. `npm run db:compact --
--help` describes the offline-copy command; it retains the original and never
automatically replaces a running app's database. The full local 4,181-revision
store passed verification, was explicitly activated and is 94.7% smaller. The
retired original was removed only after a separate cleanup request and post-install
state checks. No age-based history deletion or AI replay is introduced.

Desktop restart recovery now preserves populated legacy project stores even when an
auxiliary newer folder exists, and remembers the last project/Recents across port
changes. Desktop builds no longer create a circular repository self-dependency or
reinstall unchanged dependencies on every launch. The reported OpenCode stall/crash
is not yet reproduced or fully attributed. See [recovery and verification](docs/desktop.md#data-root-recovery-project-history-and-standalone-build-graph-2026-11-24).

Fresh scoped groups no longer need an unused background-read schedule to fit
before their target-first proposal can start. Every original still requires full
frozen-draft verification, and started work stays unchanged. A reproduced fit
failure now completes in fixtures; production speed and publication-memory
qualification remain open. See [behavior and limits](docs/browser-workspace.md#direct-scoped-proposal-admission).

Fresh processing now tries smaller compatible answer cohorts after fit failures.
Fitting scoped groups propose from exact targets/support before full mandatory
verification; paid schedules remain unchanged. A fixture used three actual shared
requests versus six individual requests, not a production latency claim. Planning
also checks stable-ID evidence changes before historical repacking. See
[behavior and limits](docs/browser-workspace.md#smaller-cohorts-and-target-first-shared-proposals).

Compatible new scoped answers can now share processing without combining their
target permissions. A two-answer fixture used five shared requests versus a
twelve-request individual schedule estimate;
already-started work is unchanged. Local planning also skips provably incompatible
completed evidence inventories before repacking. Real-project gains remain to be
measured; see [behavior and limits](docs/browser-workspace.md#scoped-answers-can-share-work).

Local preparation now reuses bounded literal-compression plans without reusing
model verdicts or stale question context. Workspace tests pass 47/47 after isolating
artifact-I/O dependencies and making continuation staging heap-aware. A reproduced
low-count staging abort now passes at the same heap cap; exact production-project
qualification remains outstanding. See [memory fix and limits](docs/migrations.md#heap-aware-private-continuation-staging-2026-11-23).

New eligible answers can share evidence processing across features while retaining
separate write permissions. New focused questions can explicitly name requirement
update targets despite mixed supporting citations; old answers stay unchanged.
Collection can propose up to five independent questions per pass, and portable
parts stream one record at a time. Fixture checks show reduced request counts;
live latency/quality and the production folder-save memory failure remain
unqualified. See [behavior and limits](docs/browser-workspace.md#sharing-work-without-sharing-permissions-2026-11-23).

Fresh no-research discovery now tries related targets together before splitting
large shared context into single-target screens. Existing paid work is retained;
ten remains a soft question target, not a promised yield. Deterministic grouping
checks pass; production latency, answer-processing cost and the reported folder-save
heap exhaustion remain unqualified. See
[grouped discovery](docs/browser-workspace.md#broader-grouped-discovery-scheduling-2026-11-22).

Idle discovery servers pass health admission before reuse; unhealthy owned servers
can be replaced before prompting, never by silently retrying failed prompts. Logs
distinguish finished no-question screens from genuine evidence failures. Saved
decisions, paid work and allowances are unchanged. See [recovery and limits](docs/migrations.md#owned-server-admission-and-empty-screen-outcomes-2026-11-15).

Saved-response citation errors are caught before verification; explicitly continuing
an unchanged, fully checked legacy failure can correct its citations without
repeating original reads. Corrected drafts still require every evidence check.
Compact historical-policy identities reduce repeated local planning. See
[compatibility and diagnostics](docs/migrations.md#saved-response-source-citations-and-compact-planning-identities-2026-11-15).

Processing optimizations now prioritize saved target decisions in new candidate
screens, avoid duplicate decision-unit packing, reuse bounded owned OpenCode
startups and progressively release large continuation graphs while staging.
Existing paid work is preserved. These deterministic improvements do not yet prove
real-project latency/yield or resolution of the production save-memory failure.
See [compatibility and verification](docs/migrations.md#processing-efficiency-and-progressive-continuation-staging-2026-11-15).

The **Progress (N%)** tab consolidates the overall breakdown and refresh controls,
replacing the header progress dialog. It separates **Discovery explored** from **Definition coverage**,
with per-feature/target exploration states, unchanged no-question scope suppression
and explicitly confirmed **Explore again**. Older paid work is projected without a
reset or reassessment. Bounded screening does not prove completeness. See
[exploration progress](docs/browser-workspace.md#exploration-status-and-project-progress-2026-11-15).

**Activity & logs** groups readable project history and technical logs into two
views, replacing the Logs dialog. Existing log links select the relevant task;
app diagnostics remain available without a project. See
[Activity & logs](docs/browser-workspace.md#activity--logs-workspace-2026-11-15).

Saved-response evidence lookups now use exact missing-record schemas and bounded
protocol correction within the original allowance. Verification schemas are smaller,
and portable publication releases staged history before rendering other artifacts.
Old paid work and output formats are preserved. Synthetic capped-heap checks pass;
the supplied production save failure and live speed remain unqualified. See
[compatibility and checks](docs/migrations.md#saved-response-lookup-safety-and-publication-retention-2026-11-15).

**Feature organization checks** are available in **Specification → Organize features**.
Check whether a growing feature would benefit from smaller, cohesive features; review
the exact proposed moves before applying a split. New **Continue specification**
permission also checks eligible growing features automatically within the same
allowance, without silently applying splits or repeating unchanged outcomes. Large
checks retain completed steps and can be continued explicitly. Size alone does not
require splitting; see [automatic feature organization](docs/browser-workspace.md#automatic-feature-organization-checks-2026-11-15).

Fresh dense discovery now looks for independent decision frontiers and can pack
wholly unstarted verification against the frozen draft, retaining every mandatory
record and paid read. After a smaller batch, **Find more before processing answers**
explicitly authorizes another collection window without processing answers or
assessments. Large portable continuation files can use hash-checked JSON parts
instead of failing solely at the single-file limit. SQLite 77 / conditional portable
48–49 preserve old jobs and attempts. Live speed/question quality and faster models
remain unqualified. See [upgrade rules and verification](docs/migrations.md#question-yield-frozen-discovery-checks-and-segmented-continuation-2026-11-13).

SQLite 78 / conditional portable 50 now add relevance-first ordering for newly
created frozen discovery checks, retaining every mandatory group and all old paid
layouts. Local planning also reuses exact staged layouts and lazily computes legacy
cache keys. Deterministic checks passed; production latency is not yet qualified.
See [preservation and qualification](docs/migrations.md#relevance-first-verification-and-exact-planning-reuse-2026-11-14).

SQLite 79 / conditional portable 51 add candidate-first screening for new dense
question collection: one proposal pass, then all mandatory evidence checks for
survivors. Empty screens do not complete scope reviews. The footer target also
applies to explicitly authorized coordinated collection (64 attempts/four windows;
Find more adds only one window). Paid older modes and attempts are preserved;
Pause/restart does not renew captured limits. No model/connection switch or live
latency qualification. See [compatibility](docs/migrations.md#candidate-first-discovery-and-captured-collection-targets-2026-11-14).

New answer groups now compare estimated complete-evidence request costs with
individual processing before any shared work starts. Clearly costlier shared plans
stay individual; paid work retains its original path. SQLite 75 preserves additive
diagnostic estimates. Incremental discovery has an authenticated baseline/delta
preflight, but semantic skips are **not enabled**. See
[compatibility and boundaries](docs/migrations.md#new-answer-cost-routing-and-impact-preflight-2026-11-13).

Fresh dense discovery can now reuse an authenticated, unchanged paid read prefix;
changed/later batches and every current proposal check remain required. SQLite 76
and conditional portable 47 preserve original receipts and charged attempts through
restart/clone. This is exact-prefix reuse, not semantic unaffected skipping. See
[incremental collection compatibility](docs/migrations.md#authenticated-incremental-collection-2026-11-13).

Portable continuation rendering now streams to a staged file to reduce peak memory,
and exact-input historical policy misses can survive context-cache eviction. New
shared-answer schedules measure complete packets before choosing a smaller read
layout. SQLite 74 preserves existing paid work and portable formats. The reported
real-project save abort is still not qualified as fixed; broader semantic incremental
discovery remains outstanding. See [compatibility and measurements](docs/migrations.md#bounded-portable-rendering-and-exact-policy-misses-2026-11-13).

Saved-response verification can now pack wholly unstarted checks using the actual
frozen draft, retaining every mandatory record, paid read and spent attempt. Portable
publication shares repeated decoded history to reduce memory; the reported real-project
save abort is still unreplicated. SQLite 73 / conditional portable 46 preserve existing
work. See [upgrade and qualification](docs/migrations.md#frozen-draft-verification-and-publication-sharing-2026-11-12).

Gap discovery now directly continues unchanged coordinator-owned package checkpoints
and avoids repeated preparation of equivalent historical policies. Useful question
batches can be offered at work-window boundaries before reaching five; normal
budget checkpoints display as **Progress saved**, not failures. Paid stages and
limits remain intact. Broader changed-evidence incremental discovery and the latest
large-project portable-save failure remain outstanding. See
[compatibility and verification](docs/migrations.md#exact-paused-package-continuation-and-useful-question-windows-2026-11-12).

Plain browser approvals no longer need to wait for portable history rendering:
file-backed stores publish in an owned, heap-capped child process while SQLite decisions remain durable.
New wording-review schedules pack measured encoded requests more densely, and staged
discovery can correct invalid citations within its existing attempt ceiling. Restart
the backend; no reset is needed. Broad incremental discovery remains outstanding.
See [upgrade and verification boundaries](docs/migrations.md#approval-responsiveness-refinement-packing-and-citation-correction-2026-11-12).

New dense discovery schedules also repeat relevant pending questions/options, so
duplicate checking does not depend on unseen proposals. Eligible saved blockers
can explicitly continue with this exact evidence, retaining paid stages and spent
attempts. Warm workspace publication now avoids full historical source reads and
hashing through transactionally invalidated local digests; the first publication
backfills them lazily. No project reset or repeated assessment is required. See
[compatibility and verification limits](docs/migrations.md#pending-question-visibility-and-warm-publication-2026-11-12).

New dense discovery schedules keep linked questions/options and answers together.
Explicit Discover continuation can also supply missing linked evidence to a saved
blocked check without repeating completed stages or resetting spent attempts.
Publication still requires a new verdict; Logs show unpublished evidence blockers
as needing attention. Restart the backend, then continue Discover; do not reset
the project. See [upgrade details](docs/migrations.md#linked-questionanswer-discovery-evidence-2026-11-12).

Completed questions-only discovery can now retain an earlier check across lossless
record-order/layout changes after replaying its original receipts and proving its
full displayed evidence and guidance unchanged. Genuine decision changes still
need review; partial paid schedules are not repacked. Diagnostics report reuse and
draft-removal counts. Restart the backend; live savings are unverified. See
[compatibility and implemented limits](docs/migrations.md#exact-dependency-equivalent-completed-discovery-2026-11-12).

Historical workspace publication now shares authenticated exact records across
snapshots instead of repeatedly expanding the same evidence. Existing computation
caches upgrade without repeating model work; original evidence and portable bytes
remain unchanged. A synthetic warm-cache benchmark roughly halved publication
computation time at the cost of more local cache storage; live speed is unverified.
Restart the backend to load the change. See [upgrade and measurement limits](docs/migrations.md#shared-exact-historical-record-computation-2026-11-12).

The workspace now uses **Continue** with project-level status. Resolve conflicting
answers directly in Specification and authorize extra review usage directly in
Design, with optional details. Technical processing controls move to Logs, alongside
a bounded redacted log download. Existing permissions and saved work are preserved.
This is the first simplification pass, not an app-wide completion claim; see
[scope and verification limits](docs/project-focused-workspace.md).

Requirement overlaps now name the other requirement and offer one **Resolve** flow:
compare both, choose remove/replace/combine, and save. Review cards explain why they
need attention in plain language; processing holds stay distinct from product conflicts.
Originals and paid work remain saved. See [the review flow](docs/browser-workspace.md#one-place-to-resolve-overlapping-requirements-2026-11-11).

Requirement holds now expose their saved blocking responses and link directly to
pending replacement reviews. Duplicate removal supports search and prefilled pairs
from overlap comparisons. Outdated suggestions no longer manufacture new update
holds; exact no-ops create no extra approval. Existing answers/history remain saved.
Restart the backend and reload to load these changes; the reported live project's
exact failure remains unqualified. See [resolution and compatibility](docs/browser-workspace.md#requirement-holds-and-duplicate-resolution-2026-11-11).

Portable workspace publication now reuses exact serialized historical records instead
of rebuilding every full snapshot for each comparison. Old computation caches upgrade
without repeating normalization or changing exported bytes. A synthetic warm-cache
fixture improved by about 23%; the observed real-project 45-second pause remains
unqualified. Restart the backend to load it. See
[cache compatibility](docs/migrations.md#exact-serialized-portable-snapshot-computation-2026-11-11).

New staged discovery finishes an explicit empty result when no proposals remain,
without paying for empty verification calls. All evidence is still read and every
surviving proposal still needs every check; started schedules keep their old protocol.
Continuation exports reuse exact record serialization/hash work and expose finer
local timings. Restart the backend to load these changes; existing paid work is not
repacked. Real-project speed remains unverified. See [preservation and measurements](docs/migrations.md#empty-discovery-completion-and-exact-continuation-computation-2026-11-11).

New individual saved-answer work now packs measured lossless request size rather
than fixed raw-record chunks, retaining all evidence and verification. A synthetic
single-answer benchmark used 10 requests instead of 18; live speed is unverified.
Started work keeps its original schedule and paid receipts. Diagnostics now identify
structural input-change categories behind incompatible saved checks, without
changing freshness/reuse rules. See [compatibility](docs/migrations.md#measured-individual-answer-packing-and-input-change-diagnostics-2026-11-11).

Shared-answer grouping now tries the same lossless packing used for dispatch before
falling back to individual work. Portable exports retain unfinished work and current
outcomes while excluding completed cleanup checks proven stale by the existing engine
rule; SQLite history remains untouched. See [compatibility and measurements](docs/migrations.md#exact-portable-selection-and-initial-lossless-shared-packing-2026-11-10).

An initial shared-answer conflict now appears directly on its blocked requirement:
read both originals, explicitly choose a priority or write an exception, then
**Save decision & continue**. Progress and the checked result stay on the requirement;
no dialog/queue/Play detour is needed. Original answers and paid work remain saved.
If the first clarification is rejected, the card now lets you clarify that decision
again rather than repeatedly retrying the same blocked note, without resetting usage.
See [compatibility and limits](docs/migrations.md#inline-shared-decisions-and-explicit-continuation-2026-11-10).

New shared-answer runs now verify one complete paged evidence union rather than
rechecking draft originals inside every read batch. Existing paid schedules are
preserved. Workspace publication reuses integrity-checked historical snapshot
normalization and flushes once per owned workflow window; first exports can still
be slow. See [upgrade and verification limits](docs/migrations.md#union-answer-verification-and-portable-snapshot-cache-2026-11-10).

The workspace now has one home for requirements (**Specification**, including
feature organization), unfinished work (**Processing & queue**) and technical
details (**Application menu → Logs**). See [workspace responsibilities](docs/workspace-navigation.md)
for diagnostic retention and verification limits.

User-facing guidance is being kept at product-owner level: plain explanations first,
with internal processing details available separately. See the
[language conventions](docs/user-facing-language.md) for scope and compatibility.

**Play / Pause / Stop** are the main specification controls. Play resumes saved work
and handles routine shared-answer evidence/recovery without separate technical
permission prompts. Pause saves the current reply before waiting; Stop cancels current
work. Product decisions still require review. Technical details and legacy controls
are collapsed under **Processing details and advanced actions**. See
[implemented scope and remaining legacy limits](docs/coordinated-workflow.md#simple-processing-2026-11-08).

Shared evidence normally packs within 96k characters. An indivisible joint read/check
can use a guarded 200k exception after Play adoption, with a separate selected-model
whole-prompt capacity check. Paid work and full verification remain intact; this is
not live qualification of larger requests. See [capacity and preservation](docs/migrations.md#guarded-200k-joint-evidence-exception-2026-11-09).

Play can review an omitted saved human resolution before repeating a supposedly
unsettled decision. The bounded review freezes the draft, preserves paid progress
and cannot override genuine conflicts. See [resolution evidence recovery](docs/migrations.md#omitted-human-resolution-evidence-review-2026-11-09).

The following dated capability notes refer to retained advanced workflows:

**Specification workflow (preview)** offers **Continue specification** to sequence saved input,
questions and specification checks with a shared bounded allowance and decision
inbox in Processing & queue. Opt-in per project; saved work and advanced actions
remain. Passed checks lead to planning, not automatic coding. See
[coordinated workflow](docs/coordinated-workflow.md) for consent and limitations.
Shared reading retains completed evidence coverage across rearrangements; exact
staged planning is reusable across work windows, and new question-only batches use
measured encoded-size packing. Saved schedules/attempts and full verification are
preserved. See [efficiency and upgrade limits](docs/migrations.md#stable-shared-reads-and-exact-staged-planning-2026-11-07).
New continuous runs save answers without AI work while waiting for decisions;
choose **Submit saved responses** when ready to process the saved set. Later responses
wait for another submission. Compatible sets of two to five new unscoped answers in
one feature now share evidence reading and verification before atomic publication;
scoped or already-started work keeps its original path. New local timings help diagnose
staged-answer overhead. See [shared integration](docs/coordinated-workflow.md#shared-answer-integration-2026-11-06).
Save-first answer saves now acknowledge the durable reply without waiting for a full refresh.
Oversized shared read/check lookups can resume in bounded evidence pages, preserving
the paid lookup and answers. New shared batches use more of the same budget; existing
paid schedules remain intact. See [recovery and limits](docs/coordinated-workflow.md#oversized-lookup-recovery-and-fuller-shared-batches-2026-11-07).
First-generation pages could repeat the same input while deferring requested bodies.
Corrected pages bring those bodies forward. An eligible exhausted group offers
**Authorize page recovery · up to 4 requests** in Processing & queue, then explicit
Continue, preserving the original four requests. See [loop recovery](docs/coordinated-workflow.md#repeated-evidence-request-recovery-2026-11-07).
Older page-layout capacity stops could also masquerade as input-size errors. Compatible
saved work now continues without another grant; diagnostics distinguish original steps
from page replies. See [capacity and progress](docs/coordinated-workflow.md#page-capacity-is-not-an-input-size-failure-2026-11-07).
For an older verification blocker missing draft-referenced originals, use **Prepare
evidence-complete verification**, then Continue; this preserves work and grants no
extra attempts. See [verification evidence](docs/coordinated-workflow.md#missing-originals-during-shared-verification-2026-11-07).
An older verification lookup may fit jointly but fail when pinned beside unrelated
background. Updated joint-first packing reuses that lookup with ordinary Continue;
see [joint-first continuation](docs/coordinated-workflow.md#a-fitting-joint-comparison-blocked-by-background-packing-2026-11-07).
Near-limit packets also use compact lossless decoding instructions without dropping
evidence or changing the budget; [wire compatibility](docs/migrations.md#compact-lossless-shared-page-wire-instructions-2026-11-07).
Larger checks use scoped original units with complete linked support beside the full
draft, rather than globally pinning unrelated histories. Every unit still requires
verification; [scope and continuation](docs/coordinated-workflow.md#original-unit-verification-instead-of-global-history-pins-2026-11-07).
Rejected shared drafts now have a bounded correction path: retain original answers
and reads, repair against the verification feedback, then recheck every evidence batch.
Existing eligible rejected groups resume with **Continue specification** after updating;
genuine human conflicts still stop. See [draft repair](docs/coordinated-workflow.md#bounded-shared-draft-repair-2026-11-06).
Shared lookup prompts/schemas now distinguish already detailed records from missing
original IDs, without resetting saved attempts or changing existing context identities.
Shared edits also retain exact historical supporting sources. Older exhausted groups
with an omitted original source can use **Authorize source recovery · up to 4 requests**
in Processing & queue, then Continue. This one-time allowance preserves the original
four requests/blocker and still requires complete verification; authorization alone
starts no model work. See [source recovery](docs/coordinated-workflow.md#original-sources-and-one-time-recovery-2026-11-06).
When starting new question discovery, continuous runs now collect across eligible
workflow packages toward five pending questions, rather than stopping at the first
question. New continuous runs automatically continue between bounded work windows
without another Continue click; actual timeouts, failures, decisions and Pause still
stop work. The queue explains response grouping, and diagnostics separate request
gaps/bookkeeping from model time. Existing waiting batches and saved work stay intact. See
[question collection](docs/coordinated-workflow.md#bounded-question-collection-2026-11-06).
Scoped discovery and **Improve requirements** (formerly Refine requirements) are
under **More actions** in Design/Specification. **Settings → Project settings →
Processing permissions** explains coordinated work versus the retained, separate
saved-input and automatic-definition settings. Its project-local **Manual processing**
mode holds automatic follow-up without erasing those permissions; explicit tasks remain
available, and returning to existing permissions leaves work paused.
**Guided processing** routes new responses and definition follow-up through the shared
bounded allowance from **Continue specification**, holding separate automatic workers.
Saving a mode starts no work. See [processing permissions](docs/processing-permissions.md).
Processing & queue also shows a dated **Last specification run** receipt across the
run's steps, separate from today's pending work and the latest individual change.
New run receipts also identify original definition reviews unchanged and current at
both run boundaries, without claiming skipped calls or resolved findings. Older
receipts are preserved without reconstructed provenance; see
[compatibility](docs/migrations.md#retained-definition-reviews-in-specification-runs-2026-10-29).

Eligible staged assessment follow-ups can now reuse a saved collection baseline:
collect changed evidence, then check every current evidence batch before publication.
Unfinished first reviews can also retain their provisional draft and completed
original collection, reading only changed or still-unread records before verification.
Original findings remain saved; this is not automatic finding-independence or
verification skipping. See [workflow resilience](docs/workflow-resilience.md).

Change-impact checks can now request missing original source bodies and resume
their saved lookups instead of immediately falling back because evidence was omitted.
Original findings stay dated; a validated semantic check is still required. Size-blocked
checks can now retain bounded exact-source batch comparisons and require a separate
joint verdict, without replaying accepted lookups/batches. Unfit whole units or joint
receipts still pause without truncation. See [bounded change review](docs/definition-coverage.md#bounded-source-batches-and-joint-change-review-2026-11-04).
Saved percentages now remain visible while validity is pending. New impact checks
can start from an authenticated prior unaffected verdict for the same assessment,
instead of repeatedly comparing all changes since its original publication. Original
findings/dates and saved task attempts remain intact; new decisions still require
semantic review. See [incremental change checks](docs/definition-coverage.md#incremental-change-checks-and-saved-score-visibility-2026-11-05).
The coordinator now collects related answers/follow-up questions before running
assessment checks, or starts a bounded review-only checkpoint from **Review changes**.
New input during review waits for the next checkpoint instead of restarting the cycle.
Compatible new impact checks now share bounded requests for two to four features,
with a separate validated verdict per feature. Original findings and paid work stay
saved; missing evidence routes to individual source review, not presumed independence.
See [question batches](docs/coordinated-workflow.md#question-batches-and-fixed-review-checkpoints-2026-11-05).

Pending scoped questions can now hold affected reviews while other evidence reviews
continue under the same workflow permission. The queue distinguishes waiting,
retained and current work. Global or uncertain decisions still hold all reviews;
this does not approve choices or skip verification.

Staged answer follow-up, clarification and refinement also retain valid completed
replies when another edit arrives mid-request. They stop before stale publication;
explicit continuation reuses the saved work only when exact current inputs match.

Retrieval and staged epic reviews likewise retain valid replies before stopping for
edits. Planning retains historical packages/checks but still requires current inputs
before proposing a plan. Explicit Prepare plan can reuse individually unchanged
targets across revisions using exact-input receipts. An initial additive-evidence
follow-up also retains original reads/drafts while collecting pending evidence and
verifying every current batch. Prepared staged plans can reconcile changed or retired
evidence through bounded ancestry with explicit review; broader target/global
reconciliation remains future work. Pending per-target sources now survive early
interruption and portable adoption before those later targets are prepared.

**Settings → Advanced assessment tools → Inspect changes since a definition review** compares saved inputs
without AI calls. Unchanged citations do not justify skipping a whole-area review;
see [finding impact](docs/definition-finding-impact.md).
An [inspection-only dependency protocol](docs/definition-dependency-protocol.md) is
designed and tested in the core; it is not wired to automatic finding-level skips.
New validated definition-only reviews can also retain [local publication certificates](docs/definition-publication.md)
binding original snapshots and verified app-owned request/response coverage. Older
reviews stay valid without certificates; no new calls or automatic skips are authorized.
The [per-finding origin preview](docs/definition-finding-origins.md) also preserves
individual original dates/evidence across selected reviews; it cannot publish mixed
findings and does not prove narrower independence or joint consistency.
Inspect it through **Settings → Advanced assessment tools → Inspect original finding sources**: explicitly
load local sources and compare chosen origins without AI or assessment changes.
An explicitly confirmed [joint validation task](docs/definition-joint-review.md) can now
review those findings together with one bounded request and retain/recover its local
verdict without rewriting originals. The same inspector offers separate consent, Stop
and saved results; there is no automatic route or publication authority.
Its [bounded usage report](docs/definition-joint-usage.md) separates measured attempts,
saved-reply recovery, local reviews, dated publication receipts and unknown evidence, without claiming provider billing or
inventing requests saved. Inspection/export starts no model calls.
Completed supported checks also offer an [exact combined-finding preview](docs/definition-combination-preview.md),
preserving original text/dates and showing current differences without saving an assessment
or making another model request. The preview itself cannot publish an assessment.
After separate acknowledgement, **Save reviewed combination** retains those exact
contents in [local review history](docs/definition-combination-reviews.md), not as a
replacement assessment, product approval or shared/portable authority.
The [combined-assessment reader format](docs/combined-assessment-format.md) now protects
original finding provenance across storage/export without backfilling older work.
An explicit saved-review eligibility check and separate confirmation can now apply those
exact findings with low aggregate confidence, without AI calls or product approvals.
The [offline boundary experiment](docs/definition-partition-experiments.md) now tests
narrower reuse proposals against authored counterexamples; citation/category shortcuts
remain unsafe and automatic finding-level skips remain disabled.
A [review-scope contract](docs/definition-review-scope.md) validates assigned outputs
against complete evidence. An [injected-adapter execution pilot](docs/definition-scope-pilot.md)
now saves and recovers scoped results. Its [provider bridge](docs/definition-scope-providers.md)
is fixture-tested with existing adapters. **Settings → Advanced assessment tools → Review selected definition
dimensions (pilot)** now provides status-first consent, dated results, owned Stop and
explicit reload/lost-response inspection. Live provider qualification, scoped assessment
publication and automatic reuse remain gated.
An [opt-in qualification harness](docs/definition-scope-qualification.md) adds offline
preflight and one-shot, explicitly selected OpenCode experiments with readonly inspection;
it does not turn structural checks into semantic or live permission qualification.
[Three bounded live OpenCode scenarios](docs/definition-scope-live-check.md) retained
retention/recovery uncertainty and handled privacy/quoted-instruction conflicts on agent review;
human sign-off and effective tool enforcement remain pending. A
[readonly scoped-provenance foundation](docs/definition-scope-provenance.md) now verifies
original findings and dates, without publishing assessments or changing saved formats.
A [mixed-source reader and consistency-contract foundation](docs/definition-mixed-assessment.md)
now preserves ordinary/scoped origins under SQLite 21 and conditional portable format 3,
without converting old work.
The [durable in-process mixed task pilot](docs/definition-mixed-execution.md) now verifies
actual sources and saves/recovers one-request judgments under SQLite 22. Opening a project starts no work.
Its [explicit provider bridge](docs/definition-mixed-providers.md) now supports selected
OpenCode/direct connections with mocked no-tools/exact-model checks.
**Settings → Advanced assessment tools → Check mixed original findings (pilot)** provides
[explicit source selection/preview, consent, status, owned Stop and saved judgments](docs/definition-mixed-browser.md),
including lost-response inspection without replay. It also supports
[local reviewed-content history and separately confirmed assessment apply](docs/definition-mixed-publication.md)
under SQLite 23, preserving original findings/concerns at low confidence and valid implementation
reuse. Live mixed qualification, automatic reuse and narrower evidence boundaries remain gated.
Definition reviews no longer become outdated merely because saving reordered object
properties. SQLite 12→13 repairs older keys only with proof from their original raw
snapshot, preserving evidence, history, revisions and spent attempts; real changes
remain outdated. See [upgrade compatibility](docs/migrations.md#definition-storage-order-compatibility-2026-10-29).
In Implement, **Prepare implementation** groups code checks, plan review and setup;
**Build and verify** keeps Start/Resume implementation and Verify delivery separate.
Viewing preparation does not run checks, call the model or start coding.
Missing definition assessments removed by older versions can be explicitly previewed
and restored from Settings' advanced assessment tools. Recovery-only revisions preserve valid implementation
work without rewriting evidence or repeating model calls; already stale work stays stale.
Unresolved definition behavior can now produce targeted questions; answers trigger
affected rechecks using the same allowance.
Partial assessment categories are not individual human input tasks. Definition reviews
automatically turn unresolved findings into focused Design questions with answer
options, or explain that no new decision is needed. This uses AI allowance;
**Clarify in Design** remains available for manual preparation/recovery.
Large clarifications use saved exact-evidence read/check batches and run until finished,
stopped or blocked, without a 32-request/fifteen-minute action cutoff. Design offers
**Continue clarification** after an interruption without repeating completed steps.
Conflicting saved-response checks now also prepare targeted Design questions instead
of repeatedly stopping at the same rejected draft. Explicit answers allow a new
draft review while keeping the original input and failed ledger in history.
If clarification establishes no new question, one bounded corrective draft pass can
continue the original response, reusing saved reads and checking the revised draft
before publishing anything. It never treats an AI summary as a human decision.

Oversized targeted review follow-ups and requirement-scoped answers also use saved
evidence batches when needed. Resume processing the retained response; no duplicate
submission is required, and changes publish only after every batch is verified.
Oversized individual wording refinement now uses exact batches too; **Processing &
queue → Continue refinement** resumes that saved requirement only. Full target
support stays exact, and wording proposals still need approval. Oversized pair
comparisons also use saved batches; both stories and their supporting evidence stay
exact, and Continue refinement resumes that comparison only.

**Specification** now replaces routine Review: explicit answers, notes and targeted
change requests can maintain current requirements without another approval. Design
shows what changed; **Needs your decision** retains genuine exceptions and existing
proposals. Original answers, earlier approvals and history are preserved; no coding
starts automatically. See [continuous specification](docs/continuous-specification.md)
for the implemented first slice and its limits. Older Review references below describe
legacy/manual exception workflows.

The top-left application menu contains **New project**, **Open project**, **Recent
workspaces**, and **Settings**, replacing the persistent sidebar. The header follows
your accent color. Desktop users also get **Quit**, with the same safe shutdown as
closing the window; regular browsers do not show it.
The desktop uses a branded Q/checkmark icon. On Windows, a slim draggable title bar
matches the app accent and integrates native minimize, maximize/restore and close
controls. See [desktop](docs/desktop.md) for builds and verification limits.

A playable browser workspace is available. AI organizes your idea into epics, asks
clickable questions, researches relevant uncertainties, and estimates how well each
area is defined. The top-right **Overall progress** card expands into definition
coverage, requirements review and verified main-delivery scores, with epic breakdowns.
The breakdown separates saved questions answered and local code findings from
definition coverage and verified delivery to main. Missing/outdated definition
assessments display **Not assessed** / **Assessment outdated**, rather than a misleading
zero. Unassessed areas have unknown gaps; outdated critical flags are separate from
current gaps. Expand an area's definition assessment in the breakdown for category
explanations and linked evidence. Local code findings do not earn main-delivery credit.
Review requirements and coverage evidence without entering IDs.
Experimental source/scoped/mixed reviews and recovery tools live separately in **Settings →
Advanced assessment tools**. They are optional, not extra steps required to make progress.
Empty source pages explain missing provenance without invalidating or resetting older work.
Use **Overall progress → Refresh definition coverage** for a complete current-area
assessment, separate from gap discovery. Relevant evidence changes—not every project
revision—make it outdated. The dialog also separates discovery blockers from assessed
definition gaps. Large areas use resumable exact evidence batches; indivisible
evidence and stage-limit blockers stay explicitly unfinished. See
[definition coverage](docs/definition-coverage.md) for bounds and upgrade behavior.
Definition refresh now continues through all selected pending areas until finished
or paused, with no shared fifteen-minute or ten-area cutoff. Requests consume your
AI allowance; **Pause assessment** saves completed work. Individual request timeouts,
evidence/attempt limits and stale-result protection remain. Restart requires explicit
continuation. Automatic maintenance and coordinated workflow keep separate allowances.
Successful evidence gathering is separate from failed requests. **Refresh definition
coverage** continues saved work and asks inline if repeated failures need one extra
request; there is no separate recovery screen or silent allowance reset.
SQLite retains project state, original answers, revisions, and jobs across restarts.
Definition refresh now coalesces portable folder export until finish/pause while
SQLite checkpoints stay immediate; pause before sharing its latest `.reqwizit/` state.
The queue shows cumulative refresh requests and area progress. See
[refresh efficiency](docs/definition-coverage.md#refresh-efficiency-and-evidence-references-2026-10-27).
Use **Settings → Project settings
→ Automatic maintenance** to opt in to definition updates after relevant decisions change: edits settle for
20 seconds, then at most eight requests/five minutes/three areas run per burst.
No initial bulk sweep or automatic approvals/coding; app restart requires resume.
Affected areas still receive full evidence review, not delta-only assessment. See
[guided maintenance](docs/guided-maintenance.md) for controls, costs and limits.
Queued areas, blockers and pause/resume controls live in **Processing & queue**.
Design, Specification and Overall progress retain their existing workflow actions;
there is no separate “What’s next?” summary card duplicating those views.
**Discover missing decisions** (in Design or the idle top process bar) reviews related workflows and their declared dependency
boundaries. The compact **Questions ready** input configures how many unanswered questions to
keep ready (1–50, default 5). Gap exploration continues through bounded packages,
showing results as they save. The target is a stopping threshold, not a quota or
hard cap: useful questions from the final package are kept even above the target.
Both buttons start the same discovery action: related
records are reviewed together across behavior, recovery and acceptance, with exact
linked evidence prepared locally and no model-driven search/paging. Select a feature
or work epic by epic; dependency-boundary packages follow. Existing saved checks are
preserved separately. Oversized shared decisions can use checkpointed exact batches:
draft gaps publish only after every batch checks them. One action continues staged
packages automatically, up to 32 requests per package within a fifteen-minute action.
Stop saves progress; budget stops say **Paused—progress saved**. Explicit Resume keeps
completed stages without replay; app restart never starts calls automatically.
See [epic workflow review](docs/epic-workflow-review.md) for
bounded packages, blockers, recovery and verification limits.
New workflow reviews use a [graph-backed current-specification context](docs/discovery-efficiency.md)
to traverse exact evidence and reduce redundant generated background, while keeping
human history saved and compatible completed reviews reusable. Benchmark locally with
`npm run benchmark:discovery`; live model speed/quality gains are not yet established.
To investigate a real run, use **Processing & queue → Export discovery diagnostics**.
New runs record bounded timings/context counts; older timings remain unknown. Review
the metadata-only JSON before sharing; original text, paths and credentials are excluded.
Queue **Resume processing** stays on workflow discovery when no human input is
waiting; saved responses are processed separately without falling back to legacy
gap checks. Compatible saved workflow stages and spent attempts are preserved.
Workflow startup prepares only through the next eligible package in an owned CPU
worker. **Preparing workflow evidence…** shows progress before inference; initial
preparation can be stopped and has a two-minute deadline. Partial package counts are
labelled explicitly rather than presented as a whole-project assessment.
Explicit retries retain compatible local groups and partition probes across
bookkeeping-only revisions; unchanged size blockers remain visible rather than
being counted as reviewed. See [planning recovery](docs/discovery-efficiency.md#workflow-preparation-retry-fix-2026-10-27).
Gap discovery can request additional exact saved evidence in up to three bounded stages,
retaining human constraints and checkpointing completed calls for explicit retry. Navigation
hints cannot support citations; oversized evidence blocks rather than silently truncating it.
Compatible saved stages also survive unrelated specification revisions; original model-call
provenance is retained and publication still checks the latest revision.
Gap tasks can also search bounded saved-record prefixes for handles outside displayed
indexes, then explicitly load exact evidence. Search labels are navigation only and
share the existing request budget; omissions and blockers remain visible.
Snapshot-bound continuation handles can advance result/text windows or queries can be
refined. Paging does not add requests: another search page can leave insufficient budget
to load its exact evidence and analyze it.
For an exhausted saved gap task, **Continue exploration** offers an explicit one-time
allowance of up to three additional requests (six cumulative attempts maximum), retaining
saved stages and spent calls. Ordinary Resume does not reset the limit or grant calls.
After six attempts without a final response, unchanged checks remain request-limit blocked;
legacy individual-check exploration moves to other pending checks rather than repeatedly selecting them.
The [deterministic retrieval baseline](docs/retrieval-baseline.md) records first-query
hits, intentional misses and exact-use blockers on large synthetic saved projects.
An [offline candidate evaluation](docs/retrieval-evaluation.md) compares bounded retrieval
approaches across two domains; density-ranking and sampling policies are not enabled in the app.
A [prefix-preserving merge experiment](docs/retrieval-merge.md) tests auxiliary-field gains
through actual service/checkpoints. A [default-off browser pilot](docs/retrieval-browser-pilot.md)
retains explicit legacy API/recovery testing; the workflow button does not use search,
and terminal and automatic discovery keep default search.
Connect a local folder for each project to automatically save versionable requirements
and progress files. Choose it during creation or use **Settings → Project workspace**.
Generated requirements are split by stable feature ID with a linked overview and shared
evidence files; unchanged outputs are not rewritten. Commit `.reqwizit/` with your code
and use **Open Reqwizit project** after cloning to restore decisions, reusable assessments,
plans and continuation checkpoints into a local database without model calls. Imported
work starts paused. Existing `.requirement-wizard/` folders migrate safely on sync;
active implementation workers defer publication. After pulls, use **Open shared
checkpoint** in workspace Settings; divergent local work blocks adoption. See
[portable team state](docs/project-workspaces.md#share-and-continue-a-project-dec-029)
for coordinated editing, Git baselines, retention and current recovery limits.
Use `npm run --silent reqwizit -- export --project "your-project-id" [--json]` for a
combined specification on demand.
Folder scans process small sequential batches and save checkpoints; **Resume scan**
continues interrupted work using the saved file snapshot without repeating completed batches.
**Project map** shows each epic's purpose, lifecycle status, delivery percentage,
outstanding reviews/questions, and links into Design, Review and Implement. Expand
**View details** for requirements and evidence. Historical/manual build notes remain
under **Manual implementation records → Implementation progress**; they do not count
as delivered. See [local project workspaces](docs/project-workspaces.md).
**Implement**, beside Review, adds evidence-backed assessment, dependency order,
per-requirement/epic execution and resumable local OpenCode runs. Verified work is
committed automatically using GitHub PR-per-requirement, PR-per-epic, named-branch or
direct-main delivery. Its count only decreases for verified delivery to main; PRs
wait for your merge. See the [implementation pilot](docs/implementation-workspace.md)
for setup, deterministic verification and remaining live-qualification gaps.
The Implement tab groups **Check progress**, **Prepare plan**, and **Start implementation**
(or **Resume implementation** / **Verify delivery** for a saved run). A next-step message
guides the workflow; **Check options** holds **Preview changes** and **Recheck everything**
(**Recheck feature** for a selected feature). Checks follow the feature selection;
planning covers all approved requirements.
**Prepare plan** proposes requirement-linked work packages, hard
prerequisites, preferred ordering, technical steps and verification. Review dependency
reasons, resolve questions and adjust ordering before approval; deterministic ordering
keeps prerequisites first. Interrupted planning retains completed packages for explicit
retry. Planning uses one bounded OpenCode request per approved requirement.
Implementation checks reuse current saved assessments; **Recheck everything**, **Recheck
feature** and individual **Reassess** controls explicitly bypass reuse. Owned OpenCode assessment/coding sessions
load bundled role-specific skills, while Reqwizit owns state and Git delivery.
**Preview changes** shows pending/reusable requirements and reasons without
model calls. Reviewed code boundaries can be applied per feature/requirement in
Implementation settings to avoid rechecking unrelated changes; blank boundaries keep
repository-wide checking. Equivalent-content commits reuse evidence, and optional
local/main semantic reuse still runs main verification. Individual **Mark for
reassessment** queues known changes while preserving previous results.
Execution data upgrades use transactional forward migrations with original-payload
backups. Compatible assessment workflow changes preserve saved results; see the
[migration ledger](docs/migrations.md) for supported formats and recovery behavior.
Keep answering while discovery works: responses are durably queued and processed
one at a time, each in its own revision-linked context. Each follow-up includes its
target and supporting evidence, project/dependency guardrails and feature notes;
unrelated feature history is explicitly omitted. Completed items stay completed.
Queued requirement-linked answers can have enforced target-only follow-up, so unrelated
same-feature reviews need not be blocked or resubmitted. Shared/general input and live
worker snapshot protections remain conservative. Older saved evidence/checks remain
usable through compatibility checks without startup model replay.
Unscoped concrete answers and ordinary approval/rejection reviews may trigger up to three targeted
duplicate/conflict pair checks for affected requirements, including new proposals.
Fixes await your approval; ambiguous intent prompts a clarification. Discovery is
saved before these checks, so a failed check resumes without repeating discovery.
Additional unscheduled candidates are shown in Processing & queue; **Refine** remains
the manual entry point for approved-pair checks, not an exhaustive correctness audit.
During assessment or coding, answers, notes and reviews are saved as waiting submissions;
processing starts after the worker finishes. Conflicting actions explain their blockers
on hover, keyboard focus or tap. Failures, cancellation and expired-worker recovery keep
waiting follow-up paused for explicit resume.
Requirement decisions also check related queued input, clarification and dependencies.
Reviews with changed evidence are retained for another human review, not applied
silently; direct approvals cannot invalidate a live discovery snapshot. See
[decision safety](docs/browser-workspace.md#decision-safety-during-queued-work).
A later saved approval/rejection clears older failed decision conflicts automatically,
keeping original notes in history. For obsolete stuck attempts, **Dismiss old attempts**
clears them per requirement with **Undo dismissal**; genuine unfinished processing stays
visible. Attention items name the next step rather than asking you to repeat decisions.
Completed response rounds also reconcile related waiting review items: revise
unapproved wording/choices, withdraw obsolete proposals, and retire questions when
justified. Changes explain their processing source, preserve drafts/history, and
never imply human approval. See [completion reconciliation](docs/browser-workspace.md#keeping-waiting-review-items-current-after-processing).
Expand **Processing & queue** to inspect the questions
and submitted answers being processed, waiting, or completed in **Activity**.
Context preflight checks queued follow-up before starting an AI batch. Responses that
still cannot fit are marked **Context blocked** with their answers/approvals saved;
fitting responses can continue, and unchanged retries create no failed batches.
**Explore next gaps** uses a durable workflow/failure/acceptance task backlog after
initial interpretation. It reuses compatible saved checks, waits for unresolved linked
decisions and avoids model calls for exhausted scopes. Current-decision context retains
human addenda while avoiding proven historical review duplication. Processing & queue
shows task counts—not a completeness score. See [large-project discovery](docs/browser-workspace.md#exploring-gaps-in-large-projects).
**Review** beside Design shows requirements awaiting approval, with optional notes,
auto-advance, durable background follow-up, and submitted/reviewed history. AI can
propose additional requirements/questions, revise wording for another review, or
archive features when explicitly requested in a review note.
**Review → Refine requirements** proposes behavior-focused replacements for technical
wording and incidental tuning constants, including in approved requirements. Discovery
also checks for cleanup opportunities. Refine now checks overlapping approved requirements
and proposes consolidations/coordinated fixes under **Refinements**; choose **Approve
resolution** or **Keep both unchanged**. Ambiguous intent produces a targeted Design
question whose processed answer returns to resolution; approved wording never changes
without review. Choose **All project areas** to refine across the project, or select a
feature to limit the work. The separate duplicate/conflict check section was removed;
Refine is the single entry point.
**Processing & queue** shows completed-check counts and a progress bar for each
refinement stage (overlap checks, then wording cleanup). Percentages cover this run's
current stage, not an exhaustive audit or a time estimate.
Refinements appear as individual expandable
**Refinement proposed** items in **To review**, with a **Refinements** filter. Compare
original/proposed wording and scenarios, then choose **Approve refinement** or **Keep
current wording**. Review advances to the next item; both outcomes and their comparisons
remain under **Reviewed**. Active requirements stay unchanged until
approval; IDs, original evidence and revision history are retained. Cleanup checks
requirements individually across the selected scope; select a feature to limit it.
Completed checks are saved, including checks needing no changes, so retrying after an
interruption continues unfinished work without replaying unchanged completed tasks.
The workspace follows **Design → Review → Implement**. The default **Design** view uses compact expandable rows with feature/category
context. Use **Previous answers** or **Submitted** to edit responses, including
waiting answers. **Project map** groups requirements under expandable features;
definition progress and supporting evidence open on demand. Model/research and
automatic-processing preferences live in **Settings**.
**Activity** opens to meaningful highlights with 25 entries per page. Filter by
feature/type or search the full history; expand entries for before/after evidence.
**All activity & revisions** retains routine revisions, and new work offers a refresh
without moving an older page. Existing histories upgrade automatically without model calls.
**Settings → Appearance** offers six light and six dark themes, a custom-color
editor, five local font stacks, and adjustable text size. Preferences apply across
projects and persist locally. Dropdowns coordinate with the selected theme.
Question cards offer **Help me with this question** for simpler wording, examples,
tradeoffs, and follow-ups. Clarifications are saved without selecting an answer.
**Draft an example** uses AI to propose an editable answer based on the saved
question and selected linked records. Review its assumptions, edit the text,
and save only if it matches what you want. Related answers and accepted rules
are available locally without an AI call.
Underlined concepts in newly generated questions explain meaning and impact on
hover, keyboard focus, or tap.

ChatGPT discovery has been exercised through `gpt-6.1-sol`. Copilot is outside the
current release scope. The local browser API and Electron desktop wrapper are
implemented; automatic background-service discovery remains later work.

### Desktop app

Use **Node.js 22.12+** for development. Launch the Electron workspace with:

```powershell
npm ci
npm run desktop
```

The app opens its own window, uses native folder selection, and shares existing
projects with the browser/terminal. Closing the window cancels active work and quits.
Build a Windows installer with `npm run package:desktop`; output is under
`dist/installers`. See [desktop setup and packaging](docs/desktop.md) for isolated
data directories, runtime requirements, verification, and release limitations.

### Browser app

```powershell
npm ci
npm run app
```

Open **http://127.0.0.1:4317**. Existing CLI projects appear automatically when using
the same default data directory. Open **Settings → AI connections** to sign in with
ChatGPT, select an account/model, and test the connection. Save the selection for an
existing project, or use it when creating a new one. Existing OpenCode selections
continue to work; connect that route with `opencode auth login` if needed.

See the [browser workspace guide](docs/browser-workspace.md) for research controls,
epic organization, scoring, context management, verification, and current limitations.
Windows engine and browser checks are verified on **Node 22.23.3**. Use
`npm run test:browser:all` to build once and run the fixture browser checks sequentially,
without model calls. See [startup reliability and verification](docs/browser-workspace.md#browser-startup-and-verification-reliability)
for the controlled regressions, failed-run history and remaining qualification limits.

The terminal client is also available:

```powershell
npm run reqwizit -- new --name "My project" --idea "An app for managing renovation jobs" --provider openai --model gpt-6.1-sol
# Copy the displayed ID, then:
npm run reqwizit -- interview --project "your-project-id"
```

See the [terminal discovery guide](docs/terminal-discovery.md) for command-driven
use, storage locations, revision checks, verification, and remaining M2 work.

New installations store data under the user-local `reqwizit` directory. Existing
`requirement-wizard` installations are reused in place when no `reqwizit` directory
exists, retaining projects and protected credentials. Browser preferences are
migrated to the new name automatically. Explicit `--data-dir` paths still work.

The runtime compatibility runner is also available:

```powershell
npm ci
npm run spike -- providers
npm run spike -- probe --provider openai --model gpt-6.1-sol --format text-json
```

Model IDs depend on the connected account. Probes consume provider allowance.
See the [runtime spike guide and results](docs/runtime-spike.md) for prerequisites,
commands, tested versions, native structured-output failures, and remaining checks.

## Project documents

Direct ChatGPT connection management is available in Settings and through the
independent compatibility runner: `npm run provider -- --help`. See
[direct providers](docs/direct-providers.md) for sign-in, model selection, commands,
and migration status. Direct discovery/help are implemented but live subscription
access is not yet verified; direct research remains follow-on work.

- [Product specification](docs/product-specification.md): scope, requirements,
  acceptance criteria, and release readiness.
- [Architecture](docs/architecture.md): shared engine, local storage, interfaces,
  and the OpenCode runtime boundary.
- [Milestone backlog](docs/milestones.md): ordered work packages and exit checks.
- [Decisions and open questions](docs/decisions.md): confirmed direction,
  proposed technical choices, and unresolved implementation details.
- [Runtime spike](docs/runtime-spike.md): executable compatibility checks and live results.
- [Terminal discovery](docs/terminal-discovery.md): persistent interview prototype and commands.
- [Browser workspace](docs/browser-workspace.md): interactive epic map, research, coverage, and context.
- [Local project workspaces](docs/project-workspaces.md): connected folders, automatic repo files, and implementation tracking.
- [Desktop application](docs/desktop.md): Electron startup, close/cancel behavior, Windows installer, and verification.

## Planned experience

```text
Idea → Adaptive interview ↔ Research
                ↓
       Living specification
                ↓
      Release readiness review
                ↓
       Phased OpenCode handoff
```

Desktop, browser, and terminal clients share project state. Requirements retain their
sources, decisions retain their rationale, and build packages reference the exact
specification revision used to generate them.

Portable build packages remain planned. An integrated Implementation workspace pilot
now launches local OpenCode against isolated repository worktrees; its live runtime
and GitHub qualification remain outstanding.

Existing-project initialization is available: on **New project**, choose **Existing
project** and select the folder first. A local metadata/document preview suggests an
editable name, description and project type without using the AI connection. Choose
**Create & initialize existing project** to reconstruct its features. Existing projects offer **Initialize from folder**
after connection, and **Rescan folder** on the Project map or in workspace Settings.
Scans propose feature definitions and requirements from bounded source/documentation/test
evidence, then stop for review before gap discovery. Rescans report file changes and
preserve accepted decisions. Eligible files are sent to the saved AI connection;
inspected scope and omissions remain visible. See [workspace scanning](docs/project-workspaces.md#initialize-definitions-and-rescan).
Failed initialization offers an explicit retry before gap discovery. **Unrelated /
dismiss** sits beside **Save response** in each eligible expanded question. **Questions →
Bulk question actions & history** can dismiss unanswered questions or replace them with
questions grounded in the scanned baseline, preserving answers and history.
Broader change planning/handoffs remain [M7 follow-on work](docs/milestones.md#m7--existing-project-discovery-and-feature-planning-follow-on).
