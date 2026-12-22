# Browser workspace, epics, and estimated completeness

## Definition-first progress (2026-12-07)

The Progress tab no longer presents a mixed lifecycle percentage as its headline.
The primary overview shows recorded answers, settled/remaining requirement
decisions, unfinished response follow-up, and current/outdated/unassessed areas.
These facts follow the refreshed saved project; saving an unprocessed response
does not claim a completed specification update. Deferred/delegated questions
remain unanswered. Archived areas and retired questions do not earn active credit.
Current pending refinements reopen requirement review.

The paginated epic-by-topic grid uses the existing nine definition dimensions.
Every cell has a text label and an inspectable explanation: not assessed, unknown,
partial, defined, not applicable, needs review, needs recheck, or blocked.
Outdated/blocked cells retain their earlier finding rather than converting it into
a current gap or confirmed decision. Topic inspection can explicitly **Check this
area**, using the existing single-area refresh and additional-request consent.
The global refresh reuses current assessments and resumes compatible pending work;
unfinished saved responses must be processed/resolved first. Viewing progress,
changing pages and selecting cells never starts model work.

**What changed** compares current active answers/requirements with the exact
snapshot at the latest saved assessment version. It reports new/changed answers,
new/changed requirements, newly recorded requirement decisions and new questions.
Counts are net current-record changes, not an effort timeline or claims that gaps
were resolved. The displayed version may be an assessment wrapper and is not a
new original finding date or the date of a whole-project review. Areas can have
older reviews. Missing baseline history after clone/adoption is explicitly
unavailable; there is no zero-change fabrication or required reassessment.

**Latest Design search** projects the existing small head/receipt, including
published question count, reviews *started*, supported drafts, original target
and interruption/Stop status. It covers the newer whole-specification route,
without loading reports/tool archives or translating search activity into a
completeness percentage. The earlier engine's exploration percentage remains
separately labeled when the new route is enabled; it is not silently credited with
new searches. Missing old receipt fields stay unknown. Logs retain detailed reports.

The three older score breakdowns remain available, including verified delivery
to main. The previous equal-weight lifecycle score is retained under **How the
score works**, not used as definition/build readiness. Engine scores, exported
progress formats and freshness/assessment semantics are unchanged.

The read-only `progress-insights?revision=N` API is lazy (Progress only),
authenticated and revision-bound. One historical point lookup on a comparison
cache miss; at most eight small cached results, no retained historical snapshots.
The Design summary reads only its head/receipt (active work uses owned memory),
with a bounded second read for final-receipt replacement. It polls only while a
Design search is active; hidden tabs cancel requests/timers. The table defaults
to ten rows, with explicit pagination up to 50. Current project/snapshot parsing,
existing coverage computation and response-resolution work still scale with
project size; this is not a claim of constant memory/CPU for the entire workspace.

No persisted format, paid receipt, fingerprint, grant or migration version changes.
See [compatibility ledger](migrations.md#read-only-definition-progress-2026-12-07).
Optional automatic post-processing assessment is not added in this slice;
existing maintenance permissions remain separate.

Verification: `npm run check`, the full `npm test` (pre/main/post) and
`npm run test:browser` (including post-tests) passed. Final presentation/status
refinements also passed the focused workspace/mobile and Design browser checks.
Deterministic tests retain exact evidence across 12 projections of 5,000
requirements/201 areas, limit initial table rendering to 10 × 9 cells with 180
additional epics, and assert one historical point read across 100 repeated
same-revision comparisons plus eight-entry cache eviction. Ten old-receipt reads
load no report bodies and preserve original bytes. These are work-count/
preservation checks, not production latency or completeness qualification.

## Progress layout and header controls (2026-12-07)

Progress shows its three status breakdowns in one full-width column at every
screen size, with a highlighted overall score and wrapped status labels on small
screens. **Refresh definition coverage** and **View logs** use the shared action
bar below the tabs instead of a separate content card. The refresh tooltip
explains connected-account usage, reuse of current assessments/saved work, and
that requirements and code are not changed. Existing per-area refresh and
additional-request confirmation remain available.

This is presentation-only: no persisted formats, assessment semantics,
fingerprints, polling or automatic model calls change; no migration is needed.
The workspace layout browser check covers column alignment, expansion,
desktop/mobile controls, tooltip accessibility and explicit refresh dispatch.
It also checks repeated tab visits for duplicate controls or unintended refreshes.
Type checking, the UI build, 48 progress/review unit tests and the focused
workspace layout browser check passed without live inference. Separate legacy
recovery/continuous/epic-review browser checks remain unqualified: they stopped
at reload navigation, removed review-limit copy and discovery-call-count
expectations respectively.

## Answer publication with saved code assessments (2026-12-05)

An isolated read-only reproduction identified full expanded decision-context
strings retained once per assessed requirement by the always-on progress index.
Replacing the project after answer processing can overlap old and new indexes.
The index now caches only exact-match booleans against original saved context
strings; no decisions, histories, assessment semantics or fingerprints change.

`npm run test:browser:renderer-memory -- --assessment-publication` exercises
96 saved assessments with over 2 MiB of new shared decision evidence, across
12 changed-revision processing/completed polls. It retained 12 MiB after warmup
with stable DOM/listener counts. The isolated actual-data initial sample fell
from 919 to 133 MiB; later refresh/Specification samples were about 185–190 MiB.
These are short retained-heap measurements, not a full reproduction of the
18.5-hour production failure. No model calls or user-project writes were made.
See [details, compatibility and remaining costs](desktop.md#answer-publication-execution-cache-retention-2026-12-05).

## Specification decision badge (2026-12-04)

The Specification badge and **Needs your decision** filter exclude stale definition
findings and findings with an already-saved clarification. Those records remain
available under **Earlier findings and saved clarifications — not new decisions**,
including saved-input recovery. Evidence lookup failures remain separate from
product decisions. Clicking Specification with a nonzero badge opens pending
decisions across all epics and clears review search/readiness filters, so earlier
filters cannot hide the counted items. Counts are derived from refreshed snapshots;
no saved data, assessment identity or migration format changes.

## Renderer memory pressure (2026-12-04)

Snapshot equality now compares immutable values without retaining JSON-string
copies of full project, response and execution sections. Existing content tokens,
equal-section identities, stale/cancelled response checks and local durable-save
acknowledgements remain intact. No original evidence is omitted, no history is
removed, and no persisted schema or assessment fingerprint changes.

`npm run test:browser:renderer-memory` runs 60 changed-revision polls against an
isolated synthetic 17.6-million-character project. Add `-- --history-heavy` for
a 15.4-million-character project with 17.3 million response characters.
Test-only garbage collection measures retained heap and DOM/listener counts;
the test never opens user stores or invokes models. The first fixture fell from
107 to 56 MiB retained heap; the history-heavy fixture stayed at 66 MiB after
warmup. These short synthetic checks do not reproduce the reported 75-minute
renderer OOM or establish peak/production memory limits.
See [desktop evidence and native memory diagnostics](desktop.md#renderer-out-of-memory-investigation-2026-12-04).

## Correcting a rejected AI draft with saved decisions (2026-12-04)

When a same-scope draft was rejected after using an already-saved conflict
decision, **Correct draft using saved decisions · uses AI** offers one bounded
correction instead of requiring another human choice. It is not selected or run
automatically. The action explicitly allows up to four corrective requests and
then rechecks the changed draft against every original evidence batch, with up
to four requests per check. Original reads, rejected replies, decisions and spent
attempts remain saved; genuine ambiguity can still block. A correction cannot
renew itself or expand the decision's write scope.

The updated API requires a distinct correction-policy consent; old generic
additional-request clients cannot silently authorize this workflow. Reload,
startup and status do not start it. See [compatibility and recovery](migrations.md#scoped-decision-ancestry-and-explicit-draft-correction-2026-12-04).
The dedicated deterministic UI check is
`npx tsx src/web/saved-response-conflict-browser-check.ts --correct-draft`
after `npm run build:ui`; it is also included in
`npm run test:browser:saved-conflict`. It verifies consent and saved-history
preservation without live inference.

## Automatic resolution options and Save & continue (2026-12-07)

Current **Decisions to resolve** cards in Design/Specification automatically
prepare their focused question, suggested approach, alternatives and preview.
This uses one advisory AI request when processing is idle, one decision at a
time. No choice is selected and no requirement or human decision changes.
Completed guidance is reused; existing failed/cancelled/interrupted attempts
are shown instead of retried on refresh, tab changes or app restart. Retry
preparation explicitly if needed. Unchanged old help attempts also consume the
automatic slot. Eligible **Correct draft using saved decisions** work does not
ask the human to decide again or automatically generate options.

There is one **Save & continue** button outside advanced editing, shared by
AI-option choices and custom/original-record decisions. The two former submit
buttons saved the same form and started the same review; they were not separate
approval stages. The unified button retains the existing idempotent decision
save and follow-up review, with no coding, scope widening or partial publication.
A failed save retains the chosen option/text; a saved decision whose follow-up
did not start can still use **Continue review** without saving it again.

## Faster discovery toward a question target (2026-12-04)

December 7 follow-up: fresh reports now check owning-feature access against the
complete-read audit instead of requiring a redundant owner citation. This fixes
captured searches stopping after two cards despite fully reading the owner.
Actual missing/partial evidence still stops safely; ten meaningful questions
are not guaranteed. Existing paid artifacts remain dated and unchanged.

**Logs → Export discovery diagnostics** now supports complete compact metadata
up to 8 MiB for twenty selected job-based runs. Oversized selections display
the real error; expand **Select runs** and choose **Newest run only** to reduce
the selection. No requests/events are silently omitted. Design searches use
the separate **Download Design discovery report** under **Technical processing
controls and retained preferences → Question discovery diagnostics**; its
download URL remains valid long enough for the browser to start.

For interpreted OpenCode projects with Design discovery enabled, **Discover**
defaults to **Quick** when opening a project. It runs one review, publishes up
to five new questions (50 pending maximum in scope), and stops even on an empty
result. The last numeric target remains available. When there are no questions
to answer, Design offers the appropriate next step for saved answers or pending
specification decisions. Idle requirement lists index open question links once
for display; applying a decision still checks the full current evidence.

Selecting an answer option saves its label. New Design and staged question
prompts ask for choices that state an actual answer. If a saved option sounds
like a request for details (for example, “List the resources”), the editor
suggests entering those details. The hint never blocks saving or changes history.

### Working through a repeated question

Open the question, or use **Previous answers → Edit answer**. Check **Related
answers and accepted rules** for linked decisions. A similarity notice is a
prompt to compare the wording; it cannot dismiss a question or decide whether
two choices are equivalent. Original response text is shown even when an old
option was an instruction to supply details.

**Draft an example** requests one hypothetical answer with assumptions. It
uses the saved question, current answer when present, up to eight linked
question/answer pairs and three linked accepted rules. It excludes unsaved
edits, other help and broader constraints. **Help me decide** still requires
the full advisory evidence. Both paths stop before inference above 48,000
characters. Example drafts cannot approve a requirement or resolve a conflict.

**Show saved example** reopens a current example in loaded help history without
another request. **Use as editable draft** is available only for the current
revision with an empty, unchanged **My answer** field. To replace a previous
answer, clear the editor first. Review the assumptions and edit before saving.
Only explicit saving submits the response through normal verification.

### Verification size

If a saved answer consists of a choice such as “List all three collectors
now”, open **Design → Needs attention → Edit answer**. Supply the list and
save changes. **Clear option text** clears only the editable field; it leaves
the saved answer in history. **Draft an example** can suggest a starting
point. Review it before saving. For an instruction that genuinely describes
the intended product behavior, confirm that the wording is complete.

After drafting a saved answer or review, Reqwizit can combine verification
checks when the selected OpenCode OpenAI model has room. Progress shows the
actual evidence limit: 96,000 characters normally, up to 160,000 when doing
so saves requests and every planned prompt fits. The same evidence remains
mandatory. This does not expand question help, discovery or proposal limits.
If capacity drops after a larger plan is saved, dispatch stops before sending
an oversized prompt. Completed work stays saved.

For repacked saved-answer and review checks, the owned OpenCode OpenAI route
starts with one check, then can run two at a time after a successful verdict.
Both count toward the request limit. If one check rejects the draft, another
may already have consumed allowance. Results apply in order and publication
still requires every check. Extra evidence requests return processing to one
at a time. A failed request stops the run; continuing explicitly retains valid
replies and spent attempts.

Selecting a numbered target authorizes a longer search on **Discover**.
It continues through new-area reviews until the selected pending-question count
is reached, Stop is pressed, or a safety stop occurs (50 reviews, 15 minutes,
exhausted memory, failure or stale input). New v2 grants continue past consecutive
empty reviews; older v1 grants retain their original three-empty stop.
Progress shows how many questions are ready; a shortfall explains that supported
choices were not found or a limit was reached. Failed batches are not retried.
Changing the target still starts no work.

The engine reuses its frozen preparation/export and bounded search caches,
limits file operations to eight at a time, and publishes valid completed questions
together in one revision. Stop/failure retains compatible earlier results; human
edits prevent stale publication. Technical Logs controls list the exact reserved
reviews and provide no-inference saved-result recovery. Old clients without the
new policy and old paid receipts retain their single-review behavior. See
[limits, measurements and compatibility](specification-exploration.md#normal-design-discovery).

## Plain-language Design workspace (2026-12-03)

Design no longer shows the engine explanation, checkpoint inputs, raw completion
states, report/export buttons or a permanent successful-run banner. New questions
appear as normal cards. An empty search changes the existing empty-state heading
to **No new questions found in this review**; additional empty searches with
existing questions show only a short notice. The running card says **Finding
questions…** with **Stop**. The bottom running toast includes the shared activity
spinner, respecting reduced-motion preferences. Failures/interruption and saved-question recovery use
plain language rather than raw runtime diagnostics.

Account/provider/model details stay in Settings, not the normal workspace header.
Discover, Find more, Process answers and Refine tooltips describe the user action
and connected-account usage rather than tool budgets or internal pipelines.
Their underlying permissions, limits and processing paths are unchanged.

Existing checkpoint/report/export/status controls remain under **Activity & logs
→ Logs → Technical processing controls and retained preferences → Question
discovery diagnostics**. This disclosure mounts lazily; closed controls do not
add status polling or model calls. The normal Design status reader records a
bounded, credential-redacted **Question search** entry in the existing loaded
logs, so ordinary log exports include the latest Design result without putting
diagnostics on the main screen. The original report remains authoritative.

No stored project/receipt/checkpoint format, fingerprint, paid attempt or saved
decision is changed by this presentation follow-up. The dedicated browser check
covers plain idle/success/empty/stop states, no visible engine controls,
Settings-only account details, Logs-only diagnostics/download, normal question
answers, project switching, reload and mobile. Fixtures make no live model calls.

## Whole-specification questions in Design (2026-12-03)

Fresh Design reviews are opportunity-first: map intended user activities, propose
consequential unfinished choices, then check saved decisions before producing
cards. Priority areas rotate using bounded metadata; thin features can cite
original human intent without a pre-existing requirement. Concrete topic memory
replaces broad normal/failure/recovery completion for this route only. Existing
reports, checkpoints and saved-question recovery remain supported; no extra UI
controls or automatic model calls are added. See
[protocol and upgrade limits](specification-exploration.md#normal-design-discovery).

For interpreted OpenCode projects, normal **Discover/Find more** now routes to
the whole-specification explorer and publishes validated normal pending question
cards with options/evidence in one revision. Existing answer processing is reused.
The original one-review grant is retained for old callers; updated clicks use the
target collection described above. The selected
feature and remaining pending-question target are respected, with at most five new
questions per call. Stop owns the actual exploration worker, including after
switching tabs; opening/reloading/status refresh makes no model call.

The Design workspace shows questions and concise empty/error/interruption states.
Technical controls in Logs retain saved-result publication recovery, exact report
inspection and an optional source-report field to adopt a compatible older checkpoint; otherwise
the latest compatible Design checkpoint is reused, without resetting it on failure
or exhaustion. Original reports and human answers remain unchanged.

Initial interpretation, direct accounts, existing continuous jobs and their
resumption keep their old routes/allowances; account selection is never switched.
The separate Specification experiment remains read-only unless a human approves a
repair. See [normal Design limits and compatibility](specification-exploration.md#normal-design-discovery).

The opt-in [specification exploration pilot](specification-exploration.md#browser-integration) now has a
**Specification → Experimental specification exploration** browser panel with
allowance consent, progress/stop, existing report loading, continuation and
human repair preview/approval. That separate panel remains opt-in/read-only. Findings are
unverified and questions are not queued automatically. Existing terminal reports
can be loaded by their directory ID without repeating model work.

The pilot has
compact feature/status navigation and distinguishes recorded-decision wording
mismatches from unresolved choices. It does not edit the browser project's rules
automatically. Normal explicit-answer read prompts
include bounded linked-rule reconciliation guidance; current scoped authority,
original-support and publication guards remain unchanged. Older completed input
is not replayed automatically to repair historical inconsistencies.
The pilot has a digest-approved repair workflow and resumable
scenario inventory; see [commands and safeguards](specification-exploration.md).
Neither authorizes automatic application. New UI/API checks use a deterministic
adapter and no provider calls. The focused 154-test set, both TypeScript checks,
the dedicated desktop/mobile browser interaction check and full existing browser
lifecycle rerun pass. The final metadata/status follow-up was checked with the
focused suite and dedicated browser runner; see
[verification caveats](discovery-performance.md#opt-in-browser-specification-exploration-2026-12-03).

## Compact workspace layout (2026-12-02)

The compact header contains the project identity, connection and workspace tabs.
Above 1,100 CSS pixels, identity and tabs share one compact row, with tabs aligned
flush to the header's bottom border and padding retained beneath the identity.
Equal flexible columns on either side of the tabs center
navigation over the content, rather than over the space left beside the title.
Long project/connection labels truncate within their own column instead of
shifting or overlapping navigation. Smaller windows retain centered, wrapping tabs below the
identity so navigation remains reachable without horizontal scrolling.
Design, Specification and Implement action bars now sit directly below the tabs,
above the independently scrolling content (including on mobile).

Active processing appears in a non-blocking floating panel near the bottom of the
window, with the current task, a progress bar and only **Stop**. Known evidence-step
counts use measured progress; unknown duration stays indeterminate. Stop routes to
the actual work owner even after switching tabs, retaining the existing saved-work
and cancellation behavior. The panel disappears when no task is active; idle,
completed and failed tasks do not leave a status card behind. Content has extra
bottom scroll clearance while the panel is visible.

Start/refine/build controls remain in their tab action bars. Saved continuation and
advanced queue controls remain available through Activity & logs → Logs → Technical
processing controls. This is presentation-only: no persisted formats, fingerprints,
paid attempts, polling cadence or model requests change; no migration is needed.

In Design, unfinished processable answers replace **Questions**, **Discover** and
**Find more** with **Process answers**. The epic filter stays available, but this
action processes saved answers across all epics (up to the existing 128-response
bound), not just the visible epic. It uses the existing revision-checked saved
response path, without new discovery, research or coding. Conflict resolution and
exact-job additional-usage rules remain in force; any applicable four-request
extension is disclosed by the button's accessible guidance and existing review
permission card. Archived, superseded, resolved and conflicted attempts are not
selected. While answers are processing the button remains disabled; after all
eligible answers finish, the question target and Discover return. Viewing/filtering
or reloading never starts processing. No saved formats or permission budgets change.

December 7 automatic-answer follow-up: saving a **new last outstanding answer**
now starts a finite saved-answer processing run automatically (at most 128
responses across active epics). Answers may be collected in any order; an
unanswered or deferred active question keeps the batch waiting. Explicitly
delegating a decision counts as a response, not as a confirmed product preference.
Archived/retired questions do not block completion. **Process answers** remains
available to process a partial batch or explicitly resume held work.

This narrow last-save trigger also applies in Manual/Guided modes; it does not
enable general automatic processing, renew workflow grants, add research, run
full definition reviews or start discovery/coding. Existing legacy per-answer
automatic processing remains unchanged. Live work/leases, initialization,
unresolved failed/conflicting input, prior attempts in the selected batch and
session Stop/persisted human workflow pause prevent automatic dispatch. A correction to an
already-answered question alone does not trigger it. Completed/failed/stopped work
is never retried by acknowledgement replay, polling, navigation or restart.
Saves remain durable if a competing operation prevents dispatch; use the existing
manual action to continue. The finite automatic run closes its queue afterward.
Queue Stop also holds newly completed batches for the current app session; that
extra in-memory hold is not exported or persisted. After restart, a genuinely new
last-answer save can authorize an untouched batch, but reads/replayed saves cannot,
and existing failed/stopped attempts are still never automatically retried.

Deterministic checks exercise last-answer success/failure in legacy save-only,
Manual and waiting Guided workflows; duplicate/concurrent acknowledgements,
restart, unchanged coordinator grants, deferred input, Stop and an oversized
129-response admission with zero job-history probes. Duplicate acknowledgements
are checked with submission-history reads forbidden. No live model calls are
used. The existing browser clarification flow now verifies that its final save
continues review without the former extra processing click; partial-batch
readiness continues to be exercised separately.
The shared-answer browser flow also covers automatic final-save grouping,
Stop/reload, and explicit continuation with the original evidence-read receipts.
Waiting coordinated batches retain shared reading/checking; their existing input
job link supports recovery and their runtime is paused at the finite handoff end,
without renewing its grant or automatically continuing into assessments.
Verification for this follow-up: 262 focused API/storage/submission/UI tests,
both TypeScript checks, UI build, the complete `npm run test:browser` lifecycle
(including posttest runners), separate shared-answer and partial-question-batch
browser checks, and diff checking passed. An intervening log-download check
timed out once; the complete rerun passed without changing download behavior.

Deterministic layout checks cover desktop/mobile placement, completion dismissal,
one Stop control, task-owner routing after tab changes and unchanged saved state.
The latest centered-tabs/Process answers follow-up passed type checking, 25 focused
UI tests, UI build, diff checking and the full `npm run test:browser`
lifecycle (including posttest runners) passed with deterministic adapters. No live
model calls were made. The separately invoked legacy
`definition-continuous-browser-check.ts` stops earlier at its outdated
“until finished or you pause” copy expectation; that standalone flow is not
qualified by this change.
The subsequent bottom-alignment-only adjustment passed type checking, UI build,
desktop/mobile workspace-layout browser checks and diff checking; the full
browser lifecycle was not rerun for that CSS adjustment.

New comparison loads tolerate repeated and already-detailed record IDs within
the same charged attempt. This avoids a fatal redundant-read error and can expose
supporting originals that were not previously detailed. It never grants another
load, resets attempts or bypasses verification; saved successful questions remain
intact. See
[latest success and remaining failure diagnosis](discovery-performance.md#redundant-comparison-loads-2026-12-02).

Scoped comparison loads distinguish excluded workspace observations from
mandatory human evidence. A requirement can be compared with all its exact
in-scope support while out-of-scope workspace bodies remain explicitly unread
and uncitable. Missing human/unknown support still excludes that requested unit;
neither case grants extra attempts or skips survivor verification. See
[the latest guard-failure diagnosis](discovery-performance.md#scoped-comparison-admission-2026-12-02).

New comparison loads report which complete requested units fit and which remain
unread. An oversized combination no longer fails the job solely on packing; the
final analysis must use loaded evidence or identify a specific indispensable
unread comparison. This is not guaranteed question yield or permission for another
load. Old saved attempts are retained. See
[latest diagnostic reproduction and remaining limits](discovery-performance.md#bounded-load-admission-2026-12-02).

Explicit continuation also handles a compatible already-failed two-attempt load:
it derives a bounded local comparison inventory from the saved oversized context
without inventing the missing model response or resetting attempts. Only final
analysis follows; unread comparisons remain uncitable and full verification is
still required. See
[failed-load recovery](discovery-performance.md#failed-load-continuation-recovery-2026-12-02).

Candidate-local missing comparisons no longer instruct the model to stop all
independent screening. Unsupported candidates remain excluded; empty analysis is
valid and never proves scope completeness. The latest isolated live recovery
completed all three proposal screens without a packing error/evidence blocker,
but produced zero questions; useful-question yield remains unqualified.

## Connected discovery comparison evidence (2026-12-01)

Discovery comparison loads now retain fitting connected current rules and their
complete human support, rather than replacing the entire frontier with a minimal
requested subset. Lexical/provenance relationships only order retrieval; the model
must still compare the exact records, and every surviving question requires the
full mandatory verification schedule. Questions are never invented to fill the
collection target.

Prompts also receive complete saved question-status counts. An omitted historical
answered question is not treated as a possibly pending/deferred/delegated decision.
Missing bodies can still block a specific indispensable settled-rule comparison.
The captured live continuation now finishes as an empty bounded screen rather
than failing; it did not generate questions or establish whole-project completeness.

An explicit continuation of a compatible unfinished older load can locally add
this comparison window without repeating its paid load or clearing spent attempts.
Exhausted stages stay exhausted. Saved answers, completed work and original
policies remain intact; do not reset project data or re-answer a settled choice
merely to work around an omitted comparison.

See [qualification and bounds](discovery-performance.md#connected-comparison-windows-2026-12-01)
and [SQLite/portable compatibility](migrations.md#connected-comparison-windows-2026-12-01).

## Conflict option citation failures (2026-12-03)

The subsequent supplied failure loads the competing rule but measures **101,519 /
96,000 characters**, stopping before inference. Fresh oversized guidance now tries
the existing lossless shared-text, identifier and record-table encodings, accepting
only reductions in the complete serialized packet (dictionaries/legends included).
It does not drop supporting evidence, summarize human input, increase the budget
or launch extra calls. Small packets stay unchanged; packets still too large
after encoding remain blocked. A synthetic packet above 101k fits below 96k with
exact round-trip preservation and unchanged bodies after 1,000 unrelated additions.
The supplied metadata does not contain the actual evidence bodies, so packing
success for that exact project remains unverified.

Two supplied packaged-app help failures reported “Decision guidance cites evidence
outside its detailed context.” Their exported details are truncated and do not
contain rejected response wires, so the exact rejected citations are unknown.
The blocker names a competing requirement absent from the help packet's
`includedIDs`; previously guidance loaded only decision targets and their support.
Fresh guidance now also loads requirements named by exact ID in the blocker,
with their direct original sources and enclosing questions. These are read-only
comparisons, not additional authorized decision targets. The prompt lists exact
allowed citation IDs; validation remains strict. Missing support or an oversized
packet stops before inference rather than silently dropping evidence. No automatic
retry or extra model calls are added; completed guidance and paid blocked work
remain unchanged. Deterministic regression coverage checks comparisons, scope,
missing support, budget failure and unchanged packet bodies with 1,000 unrelated
requirements. Live option quality and recovery of the two failed replies remain
unqualified.

Verification: all **147** tests across
`src/service/submission-stages.test.ts` and `src/service/question-help.test.ts`,
including existing reopen/reuse checks, passed before adding the separate
identifier/record-table round-trip test. The subsequent **11** focused
guidance-related tests, `npm run check` and `git diff --check` passed. No live model
requests or installer build were run.

## Guided saved-response decisions (2026-11-30)

Design and Specification now lead with **One decision to finish this review**,
not the requirement editor. **Already decided** displays the exact latest saved
choice (or original answer); it is never inferred from the blocker.
**Show decision choices · uses AI** explicitly requests one bounded advisory
response containing:

- One plain-language question about the remaining behavior.
- Two to four alternatives with practical tradeoffs and hypothetical examples.
- A conditional suggested approach, its reason and assumptions, or no recommendation.
- A proposed **What will change / What stays unchanged** preview.

Nothing is selected automatically. **Help me decide** reveals the saved examples
locally, without another model call. Choosing an option shows its preview and the
exact additional decision. **Confirm & continue** preserves the previous choice
verbatim in a new custom clarification, names all authenticated displayed targets,
and runs the existing full verification. Proposed previews are not verified
specification changes. **Original records & advanced editing** remains collapsed
for people who want original evidence, a custom rule, or exact scenario edits.
Technical failures are not authority to invent a product preference.

Guidance uses the selected connection's existing question-help/no-research
adapter. It loads the exact affected requirements, all their direct original
support, enclosing questions, initial input, original response and latest saved
decision. It does not reread the whole project, stage dozens of clarification
requests, silently truncate originals, or publish requirements. If this evidence
cannot fit the 96,000-character evidence budget, it makes no model call and leaves
advanced editing available. Wider project constraints still require the existing
verification after confirmation.

Completed guidance for the same conflict key and revision is reused, including
after reload. Preparing it, reading examples, selecting an option and refreshing
cannot save a decision. A failed confirmation keeps the selection and preview;
request IDs retain the existing idempotent save behavior. Stale/foreign conflict
keys, unloaded citations and malformed recommendations are rejected. Stop uses
the existing durable help-job cancellation path; failed/cancelled jobs and
original paid review history remain saved, without automatic retries.

A rejected saved human decision with an authenticated conflict card no longer
automatically starts whole-project clarification or repeats unchanged processing.
Use the direct card instead. Already-paid compatible no-question repair results
remain usable; guidance itself never counts as a verified repair or new authority.
Previously interrupted staged clarification jobs are retained, not deleted.

Deterministic tests cover one-call advisory generation, exact evidence, no archive
deserialization, unchanged human/project state, malformed output, unloaded
citations, cancellation, stale results, repeated reuse and upgrade recovery.
A 1,000-old-guide fixture returns only the one current guide on routine refresh;
1,000 unrelated source records add no model-context data. These are work/size
bounds, not live latency or recommendation-quality claims. Browser checks cover
no default, recommendation/assumptions, local examples, complete saved-decision
preview, failed-save retention, mobile layout, one explicit confirmation for both
rules and no-call reload. Live guidance quality remains unqualified.
The actual revision-4306 blocker was inspected read-only: both rules and their
complete direct support fit in 15 records / 19,219 evidence characters. Its two
paid receipts were unchanged and no provider call occurred. Type checking, the
full npm test lifecycle, full browser suite/posttests, and all five saved-conflict
browser variants passed with deterministic adapters.

## A later blocker must not narrow a two-rule decision (2026-11-30)

The next diagnostic export passed question-metadata validation but failed a
frozen-draft check: only the Inbox rule had changed while the project-wide
partner-location rule still conflicted. The latest saved decision named only
one rule, although an earlier still-current decision explicitly named both.
The conflict form had reconstructed targets from the question and the latest
blocker's citations rather than retaining the complete earlier decision scope.

Conflict forms now include every unchanged original target from authenticated,
unsuperseded saved decisions for that response. A later single-UUID blocker
cannot silently narrow that list; all displayed targets must be included when
saving. This is navigation and explicit consent, not retroactive expansion of
any older decision or answer scope.

Newly confirmed decisions pin every selected requirement ID in their new task.
The existing target-original-support and answer-first planning paths then load
both targets and their complete original support before drafting, when they fit
the existing budget. Every mandatory original batch must still verify the frozen
result. Existing jobs, plans, paid receipts and attempts are not rewritten or
automatically restarted.

The decision card offers **Use my saved decision for these rules** and optional
**Edit resulting rules**. The latter starts with the original statement and
acceptance scenarios for each selected rule; the user edits them explicitly.
These edits are saved as ordinary custom decision text, not direct unverified
specification writes. Blank rule/scenario edits or decisions above 12,000
characters cannot submit. No new timing, partner or arrival policy is selected.

Read-only planning against revision 4303 exposed both actual project/Inbox
targets and fit their full direct support in an 18-record, 42,974-character first
packet. The 13 stored paid receipts were unchanged; no provider request occurred.
Deterministic service coverage verifies the cross-feature two-rule case,
single-rule later blockers, rejected narrowing, complete target support, both
resulting updates, exact failed history, portable format fencing and repeated
schema-103 upgrades. The browser regression exercises explicit per-rule edits
and disabled submission for a blank rule. Live model completion is unverified.
Type checking, the full `npm test` lifecycle, the full browser suite/posttests
and all four saved-conflict browser variants passed. These checks use
deterministic adapters, not live subscription inference.

## Invalid clarification targeting after a saved decision (2026-11-30)

A later export confirmed the two-rule decision was saved. Follow-up then failed
before accepting a draft with **Question update targets must cite existing active
requirements in the question's own feature**. Read-only recovery of the stored
model reply found a question with no `epicID` and `updateTargets` spanning a
project requirement and an Inbox requirement. This is invalid AI question metadata,
not a missing human decision.

Staged prompts now include the question-target rules previously absent from this
early-return prompt path. The dispatch schema separates broad questions (omit
`updateTargets`) from explicitly named non-project features with only their own
active available targets. Cross-feature evidence remains allowed as `evidenceIDs`;
it does not make a cross-feature future-answer write boundary valid. Invalid
stored output is not silently edited, broadened or published.

An explicit **Continue review** after this exact validation error receives
metadata-correction advice. The existing five charged requests, two accepted
lookups, original layout and eight-request allowance remain intact; the observed
unfinished read had three requests remaining. Nothing runs automatically on
startup, reload or validation failure. The saved-decision card now explains this
AI output-format error rather than suggesting another product decision.

Deterministic coverage reproduces two accepted lookups plus three rejected drafts,
then accepts the corrected sixth request without repeating lookups, resetting
attempts or changing the plan. All original evidence checks remain mandatory.
The actual stored reply was read without inference and tested against the new
schema; the shared-question metadata shape is accepted while its invalid mixed
targets are rejected. Live model completion remains unqualified.
An inspection-only adapter plus intercepted in-memory checkpoints also replayed
the actual saved ledger through its next correction prompt; the stored five
attempts and two lookups remained unchanged and no provider request was made.
Type checking, focused service/runtime/API/UI tests, all saved-conflict browser
variants and the complete browser suite/posttests passed.

## A saved decision covers only one conflicting rule (2026-11-30)

Read-only investigation of an attached diagnostic export found that a custom
decision was saved correctly, but named only its original requirement. The
subsequent rejected draft cited a second accepted requirement with a competing
outcome. A later no-question clarification completed without resolving that scope
and recovery incorrectly omitted `supportPolicy`, producing a false
**Saved response evidence or stage plan changed** error.

For unscoped answers, an exact requirement ID cited by the blocker now brings
that authenticated original into the main decision form beside the original
target, not an optional search list. If an earlier decision omitted that rule,
the card explains the missing scope and offers **Use my saved decision for these
rules**. This only copies the original custom text into the editor; nothing is
selected or applied on load. **Save decision & continue review** explicitly saves
a new decision naming all displayed rules. The earlier narrow decision is not
rewritten. Captured answer/review scopes are not widened.

An unchanged retry of a failed narrow decision now stops before creating another
review job or question-generation request. A completed no-question AI pass cannot
authorize changes outside that human decision. Its paid result stays in history.
For legitimate no-question draft correction, queue recovery carries the original
saved support policy exactly, retaining the original receipts and attempts.

Deterministic tests cover zero calls/jobs across three unchanged retries,
preserved earlier decisions, policy-aware correction, and explicit reuse of the
saved text to complete both named requirement updates in the browser (including
failed save, reload and mobile). Read-only verification of the reported project
confirmed both rules are primary and the unchanged retry is recognized. No real
decision or model call was made; live semantic completion remains unqualified.
Type checking, the complete browser suite/posttests, all four saved-conflict
browser variants, and the focused service/API/UI suites passed.

## Make a conflict decision in Design or Specification (2026-11-30)

Both **Design** and **Specification** now show **Decisions to resolve** for
eligible retained saved-answer blockers. A question/review notice offers
**Make a decision**, not another **Continue review** that only repeats the check.
Opening a saved response routes to the decision form. Enter **Your decision**
and choose **Save decision & continue review**.

For an older unscoped answer whose conflict spans several requirements, open
**Also update another affected rule**, search the exact original requirements,
and explicitly select the other rules that should be reconciled. Only the original
target(s) and selected rules receive the new decision (eight total maximum);
selecting additional rules requires custom decision text. Nothing else is checked
by default. Scope selection does not widen a previously captured answer scope.
The candidate list renders 25 rows at a time and search retains selected IDs.

Older tasks that pin only the question/answer can recover their targets from the
question's exact direct requirement links. Targets need not be repeated in the
last check packet: the store authenticates them against the complete retained
original inventory and saved revision. Ambiguous/unavailable targets still fail
closed. Changed optional candidates are excluded with an explicit count rather
than hiding an otherwise unchanged original target. Original sources, paid work
and spent attempts remain saved; changed intent requires fresh full verification.
Existing published clarification questions and bounded draft repair remain available.

Read-only inspection of the reported local blocker confirmed the guarded decision
view and the other return rule are available; no live decision or model call was
made. Deterministic browser tests cover Design/Specification navigation and an old
question-only task that saves a two-rule decision, completes both specification
updates, and reloads without retrying. Live semantic completion remains unqualified.
Type checking, focused service/API/UI tests, the complete `npm run test:browser`
suite (including posttests), desktop build and desktop packaging-contract tests
passed. The desktop staging output was rebuilt; no installed app was replaced.

## Clarify a blocked answer without diagnostic record IDs (2026-11-29)

A failed staged saved-response review with one unambiguous requirement target
now shows **Review stopped — clarify your saved answer** even when the reviewer
did not cite an earlier answer's record ID. The card shows why review stopped,
your exact saved answer, and the requirement/acceptance scenarios. Explain the
intended outcome, conditions and exceptions in **Your decision**, then choose
**Save decision & continue review**. No repeated answer or manual history editing
is needed. This action explicitly authorizes the fresh review's AI usage.

This fallback offers only custom clarification, not guessed earlier-answer or
precedence choices. It does not establish that diagnostic prose describes a real
product conflict; technical failures are not fixed by changing product intent.
Multiple ambiguous targets, missing retained evidence and changed cited originals
still fail closed. Exact previously published clarification questions retain their
original answer path. Original inputs, receipts and attempts stay saved; all
mandatory current evidence still needs verification. Reload alone makes no call.

The focused service regressions and both cited/uncited deterministic browser
checks passed (including mobile, failed saves, idempotency and reload). Live model
completion and the user's actual saved project have not been exercised.

## Identifying a tested build and rejected drafts (2026-11-29)

The discovery diagnostics download now includes the exporting app's build
identifier and, for newly measured tasks, the recording build. Older runs remain
unknown rather than being attributed to the current app.

For staged discovery, a bounded event trail shows which request/check removed
which incoming-draft indexes and where an evidence blocker occurred. It separately
counts missing direct linked questions/answers in that packet. These counts do not
establish the model's semantic reason. Keep-only checks still report their reason
as unavailable; no extra AI request is made to explain a rejection.
See [field semantics and privacy](discovery-performance.md#build-identification-and-check-local-diagnostic-trail-2026-11-29).

## Supported discovery and retained blocker recovery (2026-11-29)

**December 1 candidate-pool follow-up:** fresh explicit dense collections use a
focused multi-question proposal prompt. A missing comparison may use one bounded
search and one exact load (or a direct load) within the same three-attempt frontier
allowance, including final analysis. Search labels cannot support citations.
Exact loading retains pinned/draft originals; displaced proposal background
remains unread and mandatory during verification. Every survivor shares the full
check schedule. Saved old policies and paid attempts remain unchanged; eligible
named blockers can receive an exact window on explicit continuation, not new
navigation. SQLite 107/conditional portable 73 preserve navigation across restart
and clone. No guaranteed yield or verified live speedup is claimed.
See [workload qualification and costs](discovery-performance.md#bounded-comparison-access-and-shared-candidate-pools-2026-12-01).

Fresh dense question batches now keep directly linked original decisions beside
their requirements. The original November 29 route used one supported proposal
pass even when broader discovery was requested. **December 1 correction:** fresh
explicit question collections now sample up to three first/middle/last packets
for supported targets too, before checking every mandatory original. Progress
reports the actual proposal-read count. This can cost two more proposal calls
per fresh package within the unchanged collection limit; it does not guarantee a
question count or a complete search. Saved paid one-screen schedules remain intact
and completed empty screens are not automatically rerun. See
[workload checks and limits](discovery-performance.md#supported-target-frontier-fix-2026-12-01).

Explicit discovery continuation can supplement a compatible old candidate blocker
from its original evidence union when the exact linked originals fit. Saved
layouts, paid stages and attempts remain intact. Missing, oversized, exhausted or
already-supplemented evidence still blocks rather than silently retrying.
Unchanged blocked scheduling groups can reuse bounded local computation across
unrelated tasks. The ten-package ceiling and honest target-shortfall messages remain.
See [measured scope](discovery-performance.md#linked-decisions-and-repeated-blocked-groups-2026-11-29).

## Bounded multi-frontier question batches (2026-11-28)

Fresh explicit question batches now sample up to three distinct first/middle/last
evidence packets before checking the resulting draft against every mandatory
original. An empty first packet no longer prevents that package's later sampled
packets from suggesting questions. This can cost up to two additional candidate
requests per package; neither ten questions nor lower latency is guaranteed.
Old paid schedules keep their original one-screen/full-review behavior.

At the ten-package safety limit, progress distinguishes the actual pending/target
counts and new pending questions from successful target completion. No automatic
extra run or larger allowance is authorized. Failed, stopped or stale work cannot
publish partially checked candidates. See [compatibility](migrations.md#bounded-candidate-frontiers-sqlite-99--100-conditional-portable-68).

## Exact incremental discovery checks (2026-11-28)

New dense discovery schedules can reuse a completed check only when its original
evidence, incoming draft, scope, model and versioned check contract match exactly.
Progress explicitly reports the reused check and no model request/allowance is
spent for it. Changed packets still require checking; existing charged steps and
old paid schedules keep their original attempts/prompts. Stop and stale-edit checks
remain active during off-thread baseline authentication and before publication.
This is not a completeness estimate or semantic 'unaffected' shortcut. Current
legacy baselines cannot be relabelled just to save calls. See
[measured results and limits](discovery-performance.md#implemented-eighth-slice-exact-completed-check-reuse).

## Conflict explanation omits the requirement ID (2026-11-24)

An exact single-target saved review can now show **A saved answer needs your
decision** even when the blocker describes its requirement without repeating the
requirement UUID. It must still cite an exact earlier human-input record present
in the retained detailed evidence. Multiple possible targets are not guessed.
**Why review stopped** is visible above the original records and choices rather
than hidden in technical details. Choose the requirement, earlier answer, or an
explicit exception, then **Save decision & continue review**. No choice is defaulted.

Existing published Design clarifications keep their original answer path. Original
answers and completed work are unchanged; no real project policy was selected.
Type checking, focused decision regressions and the deterministic conflict browser
check (including missing requirement UUID, mobile and reload) passed. Live completion
of this path remains unqualified. See [compatibility](migrations.md#single-target-conflict-navigation-2026-11-24).

## Resolve a saved-answer conflict inline (2026-11-24)

When a retained failed review identifies both exact conflicting requirements and
earlier human input, the workspace shows **A saved answer needs your decision**.
The card displays the original current answer, requirement wording/acceptance and
earlier input. Nothing is preselected. Choose the existing requirement, an earlier
answer, or write a different rule/exception, then **Save decision & continue review**.
That action includes bounded AI-usage permission; there is no separate Allow step.
Review actions focus an available card instead of repeating the rejected work.

The decision is a new human note scoped to the named requirements, not a replacement
of the entire earlier answer or a product choice made by the app. Original records,
rejected drafts, completed calls and spent attempts remain saved. A fresh plan must
check all current mandatory evidence; old checks do not verify changed intent. Later
continuation retains the fresh plan's accepted stages. If starting review fails, the
saved decision remains available with **Continue review**. Retrying the same save
request cannot create another decision or dispatch another review.

Custom text survives choice changes and failed saves while the card stays mounted;
unsaved text is not durable across a page reload. Saved decisions survive reload
without automatically making requests. Existing published clarification questions
keep their original answer path rather than competing with a new inline card.
Unchanged cited records allow a dated blocker to be resolved after unrelated edits;
changed cited evidence or an unavailable original snapshot prevents that write.
Technical/malformed blockers without exact conflicting originals do not get choices
invented from diagnostic prose. See [migration compatibility](migrations.md#explicit-saved-response-decisions-sqlite-90--91-conditional-portable-62).

`npm run test:browser:saved-conflict` checks the card with a deterministic adapter
(including mobile, failed saves, duplicate-save handling and reload). Live model
completion of this resolution path remains unqualified; no game policy was selected
and no real project decision was saved during implementation.

## Corrective review exceeded the input budget (2026-11-24)

A near-full verification packet can fit initially but become oversized when a later
corrective review adds instructions and a clarification conclusion. New scoped
corrections now use exact target/support-first preparation only when that old layout
does not fit. Other original evidence remains requestable, and the replacement draft
still requires all mandatory verification batches before publication. The 96,000
character limit, original answer, receipts and spent attempts are unchanged.

Restart the updated app and resume the saved review; no repeated answer or separate
usage-grant action is needed for this preparation fix. Previously accepted stages
are retained. Oversized indispensable target support still stops safely. See
[reproduction, compatibility and checks](migrations.md#bounded-target-first-corrective-review-sqlite-89--90-conditional-portable-61).

## Saved answer blocked by missing original target support (2026-11-24)

The app now retains target-owned original supporting records in a saved answer's
evidence inventory even when a background current-decision projection would omit
them as another requirement's superseded review history. They remain historical
evidence, not current decision authority. A fitting scoped proposal receives the
complete target support before every mandatory evidence check; no source is silently
summarized or waived. Existing accepted work keeps its original exact policy.

For an exhausted unanswered task affected by this locally proven omission, the
notice reads **Continue review with original supporting records**. **Continue review**
includes one bounded four-request correction under the existing one-click usage
decision. Earlier attempts remain counted (up to sixteen total if twelve were already
spent); this correction cannot renew or override semantic rejection. No separate
Allow action or repeated human answer is required. Reload/startup do not spend or
grant usage. See [compatibility, reproduced cause and checks](migrations.md#exact-original-target-support-sqlite-88--89-conditional-portable-60).

## Review click includes bounded AI usage (2026-11-24)

At the user's request, **Review saved responses**, **Review saved response** and
**Continue review** now include the eligible bounded allowance in that same action.
There is no separate **Allow** or **Review permission** click. Saved-response
processing/individual follow-up actions use the same selected-step routing. The
visible review notice explains additional AI usage and preserves the original
four-to-eight limit or one-time streaming-recovery eight-to-twelve limit.

The browser sends the existing authenticated, revision-bound request with that exact
submission/job and confirmation fields only after the review click. If a selection
contains several saved responses, an eligible exhausted step is resumed alone; other
responses stay waiting rather than receiving unrelated grants. Backend eligibility,
semantic blockers, current revision/model checks and final request caps are unchanged.
Reviewing cannot renew a spent recovery or authorize coding/research/gap discovery.

**Not now** keeps review paused; the subsequent **Continue review** directly reviews
without reopening a permission step. Merely viewing the Specification/Design tabs,
opening an issue, loading metadata or restarting/reloading the app grants nothing.
Earlier wording below that mentions an Allow button describes the superseded initial
recovery UI; its durable evidence/allowance rules still apply.

## Recover a review exhausted by the streaming defect (2026-11-24)

After restarting the updated app, an eligible unanswered saved review now shows
**Recover review after the streaming defect** with **Continue review**,
both at the project-level review prompt and in **Processing & queue**. This is a
review action that includes AI usage: the first step can spend up to twelve total attempts,
not eight, while all original eight stay recorded. Decline with **Not now** to keep
it paused. Reopening/reloading never grants or starts work. Later stages retain their
normal limits; this finite recovery cannot renew or guarantee completion.

The option is limited to saved evidence of the known event-stream rejection with no
accepted response, retaining the original task, direct selection and consent. It is
not a general reset for failed or semantically blocked reviews. No project selection,
original answer or earlier usage is replaced. See [upgrade and consent semantics](migrations.md#explicit-recovery-of-headerless-stream-attempts-sqlite-87--88-portable-59).

## Evidence changes before a saved response is accepted (2026-11-24)

Explicit saved-response processing now rebuilds a changed-evidence stage layout only
when no response was accepted and the original ledger still validates against its
historical snapshot. Original jobs and every spent attempt/allowance grant remain
saved. Accepted lookup/draft/check receipts are not silently replayed against changed
evidence, and changed authorization still blocks. Exhausted work stays exhausted:
use the existing explicit allowance control only when further provider work is wanted.
See [compatibility and verification](migrations.md#changed-evidence-before-any-accepted-saved-response-2026-11-24).

## Removing old direct connections (2026-11-24)

**Settings → Connected accounts** marks the connection used by the current project
separately from the dropdown selection. Same-email registrations retain their unique
label endings. **Remove connection…** opens an exact-account warning and requires a
fresh checkbox plus **Confirm removal**; **Keep connection** cancels without a request.
The existing backend revokes that registration before removing local credentials,
and retains it if revocation fails. Other saved connections and project history stay
intact. Removing a referenced account does not switch projects automatically: save
a replacement explicitly. **Refresh connections** only reloads saved metadata.
See [semantics and verification](direct-providers.md#saved-connection-management-2026-11-24).

## Desktop restart continuity (2026-11-24)

Desktop project history now survives a fallback loopback port through a validated,
ID-only native history file. Browser-only history remains localStorage-based. Missing
projects caused by an auxiliary `reqwizit` directory masking populated legacy data are
resolved by project-aware default-root selection, not project import/reset. Both stores
remain intact, and the existing helper grant is reused in its original location. See
[recovery rules and verified restart checks](desktop.md#data-root-recovery-project-history-and-standalone-build-graph-2026-11-24).

## Simpler AI Settings (2026-11-24)

Settings separates **Project AI** from **Connected accounts**. The saved **Current
project AI** is shown above the dropdowns. Editing creates a labelled **Pending
selection — not saved**, with **Save model** and **Discard changes**; discarding only
restores the saved fields, without an API write or model call. A disabled save now
has an inline explanation when a model/provider is missing or project work blocks
the change. New-project choices are labelled as choices for the future project.

Account addition/reconnection/disconnection lives below the project selection, with
each saved direct account explicitly named. **Add ChatGPT account** no longer looks
like a required first step when an account is already available. The optional test
names the selected account/model and warns that it tests the dropdown selection,
which may differ from the saved project AI, and consumes allowance. Existing provider
routing and explicit save semantics are unchanged.

The separate helper is under collapsed **Experimental helper diagnostics**. No
helper component/status polling is mounted until expanded. Collapsing does not cancel
an active backend sign-in; expanding again recovers the pending view without another
authorization flow. The normal account list does not import helper credentials.
See [helper controls](embedded-helper-auth.md#app-controls-2026-11-24) and the
[compatibility ledger](migrations.md#ai-settings-presentation-only-2026-11-24).

Verification: the full `npm run test:browser` run, including all posttests, passed
after this simplification. Focused model/helper browser checks, type/UI build,
14 appearance/helper/API regression tests and diff checks also passed. These use
deterministic fixtures, not live sign-in or inference; saved user accounts were
not changed by verification.

## Embedded helper visibility (2026-11-24)

**Settings → Experimental helper diagnostics** shows the optional private helper's process
state, dated connection observation and safe request counters. Explicit plaintext
storage acceptance enables **Check saved helper connection** or **Sign in to helper**;
**Stop helper** cancels only the current app-owned operation. Checks close the process
afterward; a saved account can remain connected while its helper is stopped. Merely
opening Settings never launches it or reads credentials. Existing project AI choices
and coding routes are unchanged. See [setup, storage, lifecycle and limits](embedded-helper-auth.md#app-controls-2026-11-24).

## Bounded local discovery preparation (2026-11-25)

Fresh dense discovery now grows page-sized evidence prefixes instead of repeatedly
encoding half the entire remaining project. A reproduced four-package blocked case
processed 72.3% fewer detailed record-array characters during dense packing, while
retaining the identical four blockers and making no model call. Fitting fixtures
kept all eight pages. This is local work-count evidence, not a production latency
guarantee or permission to omit checks.

Diagnostics now distinguish render count from detailed evidence volume processed.
Existing paid schedules keep their original grouping algorithm, receipts and spent
attempts after restart/clone. Stop and the two-minute parent-owned preparation bound
are unchanged; new schedules still stop at sixteen exact batches when necessary.
See [measurements and remaining limits](discovery-performance.md#implemented-sixth-slice-bounded-prefix-discovery-packing).

## Saved-answer collection reduction (2026-11-28)

New large individual saved-answer tasks can now start one draft from your exact
answer, question and available target support, rather than revising that draft
once per evidence batch. Missing original bodies must still be requested before
use, and every mandatory original must check the complete frozen draft before
anything publishes. Broad answers do not acquire scoped permission; unresolved
human conflicts still stop for review. Existing paid tasks continue their original
schedules without repeating completed calls.

A same-input deterministic fixture uses six requests instead of eleven, with all
five verification checks retained. This is not yet a production speed measurement;
lookups and conflicts can consume more requests. No UI setting or larger call
allowance is needed. See [measurement and upgrade behavior](discovery-performance.md#saved-answer-collection-reduction-sqlite-101-2026-11-28).

## Individual processing benchmark and targeted reviews (2026-11-25)

Fresh requirement change requests can now propose once from the exact reviewed
requirement and all original support, then check the frozen draft against every
mandatory evidence batch. Unrelated actions are rejected before verification;
reviews do not grant broader authority or automatic approval. Existing paid reviews
keep their old schedules. Broad answers remain broad, not retrospectively scoped.

Fresh scoped-answer planning also avoids preparing unused read layouts. Metadata
diagnostics distinguish proposal fallback reasons, retained work and actual
read/check requests so local preparation gains cannot be mistaken for fewer model
calls. A same-input deterministic review comparison used 6 requests instead of 11;
scoped-answer request counts were unchanged. Production latency remains unqualified.
See [benchmark, results and limits](discovery-performance.md#implemented-fifth-slice-individual-path-benchmark-and-target-first-reviews).

Restart the backend/rebuild the desktop to load the new routing. No data reset,
repeat assessment, automatic model call or paid-work restart is required.

## Support-unit answer verification (2026-11-25)

Fresh-group routing now also compares check-phase forecasts rather than treating
another full-reserve read as a verification proxy. It accounts for the existing
ordinary/Play draft allowance and individual staged verification; unknown reserve
fit is disclosed, not a reason to block a fitting manual group. In a same-project
fixture automatic routing used two individual answer calls versus five explicitly
shared calls, producing the same target drafts. Started work is not repriced or
regrouped. See [cost forecast design and limitations](discovery-performance.md#implemented-third-slice-check-phase-cost-forecasts).

New shared answer groups check each requirement beside its complete original
question/answer/source support. Covered non-pinned support originals are explicitly
named among that page's checked units, so they do not need another stand-alone
page; pinned originals remain detailed throughout. Shared support still accompanies
other requirements that need it; indispensable
joint comparisons remain atomic. All originals must pass against the full frozen
draft, and a correction restarts every check without repeating paid reads.

A same-project portable fixture used **17 actual adapter requests instead of 22**
(14 reads unchanged; checks 8 → 3). A 502-original core fixture used 6 checks instead
of 13. These are synthetic request-count checks, not real-model speed/quality claims.
Restart the backend/rebuild the desktop app to load this change. Already-started
groups keep their old policy, pages, receipts and spent attempts; a current 68-page
group is not silently repacked. No reset or repeated model call is required for
the upgrade. See [upgrade boundaries](migrations.md#support-unit-answer-verification-sqlite-93--94-conditional-portable-64)
and [remaining performance work](discovery-performance.md).

## Direct scoped proposal admission

Fresh scoped groups can now start from their exact permitted targets/support
without first proving that unused background read packets fit. Every background
original is still checked against the full frozen draft before publication. The
actual proposal and every check retain their existing size bounds; an oversized
check preserves its saved proposal instead of repeating it. Started groups are
never repacked. A regression that previously rejected the group completed with
one proposal and four verification calls; live savings still need measurement.
Mixed scoped/broad grouping remains separate follow-up work. See
[compatibility and tests](migrations.md#direct-scoped-proposal-admission-without-unused-reads-2026-11-24).

## Smaller cohorts and target-first shared proposals

When a fresh answer group cannot fit, processing now tries bounded smaller/later
compatible cohorts before using individual paths. Scope permissions stay separate;
started work is never regrouped. Logs export numeric cohort fit/cost/search timings
so an oversized answer, indivisible evidence unit or batch limit is distinguishable.

Fitting new scoped groups can propose once from their exact targets and original
support, then check the frozen draft against every mandatory original. Background
is not assumed reviewed, and genuine human conflicts still stop. A deterministic
portable fixture used three actual shared requests versus six individual requests
for the same target drafts; separate publication holds still apply normally.
Discovery planning can also reject incompatible completed record bodies before
packing, even when record IDs are unchanged. This is not permission to reuse old
verdicts. Restart the backend to load these changes. See [migration and limits](migrations.md#smaller-answer-cohorts-and-scoped-group-proposals-sqlite-86--87-portable-58).

## Scoped answers can share work

New explicitly submitted batches can now group compatible scoped answers, including
across features. Each answer retains its own exact requirement targets; shared
reading does not combine permissions. Scoped and broad answers stay in separate
cohorts. Every mandatory original is still read and checked against the combined
frozen draft before any changes publish. Started jobs keep their original paths.

Save several answers before submitting to enable grouping. Fit/cost checks can
still choose individual processing, and no savings are promised for every batch.
A deterministic two-answer fixture used five shared requests versus a twelve-request
individual schedule estimate. Local design planning also avoids packing completed historical
policies already missing a required current original; that is not reuse of an old
verdict. See [migration, checks and limits](migrations.md#scoped-answer-cohorts-and-negative-planning-inventories-sqlite-85--86-portable-57).

Shared answer preflight now falls back to complete individual schedules when a new
cohort exceeds the existing 32-batch limit. An older raw `batches` size error is not
a request still running: eligible responses with no started job can be recovered
through explicit **Continue specification** after restarting the updated backend.
Existing paid groups and completed answers are not restarted or regrouped. See
[compatibility and latest logs](migrations.md#shared-answer-batch-overflow-and-explicit-preflight-recovery-2026-11-23).
The latest supplied logs also show a separate publication-memory abort during
`continuation` at revision 3892; that remains open.

Fresh discovery logs exposed Project-wide questions carrying forbidden explicit
update-target metadata. Authoring advice now names that exception, and malformed
targets use the existing bounded correction path without replaying completed
stages or resetting attempts. No targets are silently stripped or published without
verification. See [compatibility and latest failure evidence](migrations.md#project-wide-discovery-target-correction-2026-11-23).
An earlier supplied revision-3874 folder-save abort was in workspace rendering,
not continuation staging; the newer revision-3892 report above is during
continuation preparation. Neither real-project failure is qualified as resolved.

## Literal preparation reuse and memory-test isolation (2026-11-23)

The focused epic browser runner is aligned with the current workspace:
discovery and the compact question-target dropdown live in the Design footer;
saved discovery summaries live under Progress → Last discovery review; diagnostic
exports and technical queue controls live in Logs. Assessment refresh may prepare
focused Design questions, but is tested separately from general gap discovery.
Removed legacy progress widgets are not treated as current UI: exact stage counts,
unpublished drafts and retained receipts are checked against saved fixture state.
This navigation/layout follow-up changes no persisted formats or freshness rules.
The irreducible-size fixture now uses an individually oversized requirement (a
linked-note chain can legitimately be staged). The long-running staged fixture
keeps a real candidate through mandatory checks instead of assuming an empty
candidate must consume the historical full read/check schedule. The target
dropdown no longer stretches to share the epic selector's available width.
The focused epic check and full `npm run test:browser` (including posttest checks)
passed with these changes; these are deterministic fixtures, not live model or
production-memory qualification.

Repeated local packet preparation now reuses a bounded exact literal-compression
dictionary. This saves repeated substring/phrase search, not evidence checks or
model requests. Current questions, metadata and permissions are rendered afresh;
unchanged text never makes a changed pending decision or project context reusable.
Whole-context/verdict reuse across changed project inputs remains deferred.

Workspace tests now pass 45/45 after separating lightweight artifact inspection
from the rendering/model imports in the 48-MiB serializer fixture. Its input/cap
are unchanged, and full-publication tests still use 256 MiB. This does not establish
that the reported real-project save abort is fixed. See
[compatibility and measurements](migrations.md#literal-preparation-memo-and-artifact-io-isolation-2026-11-23).

## Sharing work without sharing permissions (2026-11-23)

The specification workflow can now group up to five eligible **new, unscoped**
answers across features when no same-feature pair is available. Each answer keeps
its own feature's write authority; all original evidence still needs reading and
verification against the combined frozen draft. Cost/fit preflight may keep answers
separate. At that slice, previously started work, scoped answers, research, and conflict-resolution
tasks are not silently regrouped. Save several answers before submitting through
the workflow to make eligible grouping possible; saving alone starts no inference.

New focused questions can declare explicit requirement update targets separately
from their other source citations. Every target remains cited as supporting evidence
too, so review blockers and original-support links stay intact. This lets a mixed
requirement/source citation question keep a narrow answer boundary. Older broad
questions and answers are never retrospectively narrowed. Broader requested changes
still need a separately authorized feature/project note; this does not suppress
genuine conflicts or approve model wording.

Explicit collection advertises up to five independent grounded candidates per
proposal so they can share verification. Five is a capacity, not a promised yield
or quota. Dependent follow-ups wait for their foundational answer as before.

A two-answer fixture used five shared requests versus twelve individual requests;
production savings remain unqualified. The latest supplied cycle used 152 requests
for nine answers and 86 for nine published discovery questions. Planning-cache
reuse across changed project/question inputs remains a follow-up, not claimed as
implemented. See [upgrade and verification](migrations.md#separate-answer-authority-and-streamed-parts-sqlite-84--85-portable-56).

## Efficient scoped answers and review order (2026-11-23)

For new oversized answers linked to specific requirements, processing can propose
one update from the exact answer, linked requirements and their original support,
then check the frozen proposal against every mandatory evidence batch. It falls
back to the existing all-read schedule when that proposal cannot fit. Previously
paid schedules resume unchanged; completed requests are not replayed. Out-of-scope
new drafts stop before verification, and output schemas constrain linked targets.
Real conflicts still require a human choice; broader input needs a feature or
project note rather than silently widening a scoped answer.

Specification shows **Recommended review order** while questions or unprocessed
answers remain: answer Design questions → submit/process saved responses → review
updated requirements together. **Return to Design** opens unanswered questions.
This is guidance, not a project-wide approval lock: existing approvals are retained,
and independent decisions keep their existing availability safeguards. Prompts
prefer updating an existing requirement when the exact answer explicitly settles
it, rather than creating duplicate requirements and redundant clarification loops.

The supplied diagnostics contained 13 response-processing runs with 242 requests
and 1,414.8 seconds elapsed; 1,376.8 seconds were inside adapter requests. Eight
runs processed scoped answers separately. A deterministic large fixture reduced
18 requests to 9 while preserving full verification. Actual model quality and
wall-clock improvements remain unqualified. See [upgrade rules](migrations.md#scoped-saved-answer-proposals-sqlite-83--84-portable-55).

## Broader grouped discovery scheduling (2026-11-22)

New **Discover** collection with research off now tries related targets together
before splitting oversized shared-decision context into single-target searches.
Each screen may propose several independent questions; every survivor still needs
all mandatory evidence checks. Compatible saved work continues its original
layout, and unchanged no-question screens are not automatically repeated. Use the
updated backend and explicitly Discover when ready; do not reset saved work.

The supplied exports confirm a target of ten, but mostly one-target screens with
zero/one draft and repeated seven-to-nine-batch checks. A controlled fixture now
reaches ten questions through two grouped screens. This is not a guarantee of ten
real questions or a measured production speedup. Answer processing (including a
61-request/two-answer run) and the reported portable-save heap exhaustion remain
separate outstanding costs. See [preservation and verification](migrations.md#grouped-candidate-discovery-before-leaf-splitting-2026-11-22).

## Activity & logs workspace (2026-11-15)

The **Activity & logs** main tab has two views:

- **Activity** shows saved product changes, decisions and outcomes. Its existing
  **Changes & outcomes** / **Research sources** filters retain research history.
- **Logs** shows processing runs and app diagnostics, with search, source/area/
  problem filters, older-task paging, timing, redacted details/copy and exports.
  Optional technical processing/recovery controls remain collapsed here.

Logs is an inline page, not a dialog: it does not lock scrolling, trap keyboard
focus or close on Escape. **View logs** links select the corresponding task and
focus the Logs heading. **Back to workspace** restores the previous workspace
view; its drafts and expanded sections remain mounted while viewing logs.
Switching to another main tab or Activity leaves Logs. The application menu's
**Logs** shortcut also works without an active project and during project setup;
Activity is disabled in that case. Reload returns to the normal workspace without
starting AI work.

Task-backed Activity records link to their existing logs rather than creating a
second diagnostic containing the same summary. Revision reasons and before/after
changes stay in Activity. Existing archives, log redaction, bounded paging and
export privacy warnings are unchanged. This is presentation-only; no data reset,
migration, reassessment or model request is required.

## Connection failures versus empty screens (2026-11-15)

Logs distinguish completed bounded **no questions found** candidate screens from
supporting-evidence blockers. Empty screens no longer appear under Problems only;
they do not prove complete scope review or readiness. Original evidence and
workflow receipts are unchanged.

Idle owned servers pass health admission before reuse. Failed prompts are never
automatically resubmitted: resume discovery explicitly in Processing & queue,
within the remaining allowance, without resetting or repeating saved answers.
New Logs distinguish no prompt sent from possibly accepted prompts; historical
generic errors cannot establish acceptance. See [preservation and qualification](migrations.md#owned-server-admission-and-empty-screen-outcomes-2026-11-15).

The deterministic check `npx tsx src/web/discovery-outcomes-browser-check.ts` passed
filtering, reload, mobile layout and unchanged paid records. Build the UI first;
screenshot: `.reqwizit-state/browser-discovery-outcomes-mobile.png`.

## Processing efficiency (2026-11-15)

Saved-response drafts now reject invalid requirement source citations before
verification, rather than only at final publication. After updating, explicitly
continue saved-response processing to recover an unchanged failed legacy draft
that already passed all checks: one bounded correction keeps the paid reads and
requires fresh verification of the corrected draft. No citation is guessed or
silently substituted. Restart/reload does not automatically authorize the work,
and repeating Continue cannot renew an exhausted correction allowance. See
[citation recovery and compatibility](migrations.md#saved-response-source-citations-and-compact-planning-identities-2026-11-15).

New bounded candidate screens prioritize saved decisions linked to the target,
and pack linked question/answer units once instead of repeating their members.
Every mandatory evidence record remains in the saved read/check inventory; old
paid schedules keep their original ordering and attempts. Ordinary context packing
also reuses local indexes and avoids repeatedly hashing the full project.

Successful OpenCode requests can reuse Reqwizit's own server for ten idle seconds,
but always use fresh sessions and checks. Stop/failure retires that server without
automatically retrying. Large portable saves progressively release privately staged
history rather than retaining the full graph through all staging passes. SQLite
originals and existing file-conflict checks remain intact.

Deterministic examples show fewer batches/preparations and owned startups; actual
project latency, question yield and the reported production save-memory failure
still need real-project qualification. See [upgrade and verification details](migrations.md#processing-efficiency-and-progressive-continuation-staging-2026-11-15).

## Exploration status and project progress (2026-11-15)

The **Progress (N%)** workspace tab shows the existing overall completion estimate,
with three expandable stages: definition coverage, specification decisions and
verified delivery to main. The former header progress button/dialog is removed.
Definition refresh controls sit below the stages; supporting indicators group
discovery exploration, answered questions and local code assessments separately.
Expand **Exploration status by target** to see per-feature
summaries, filter statuses and inspect the last recorded exploration date:

- **Not explored** — no completed attempt yet (including work still running).
- **Questions ready** — the saved exploration produced currently pending questions.
- **Explored—no questions found** — a current completed exploration attempt yielded
  no remaining questions. A bounded candidate screen may still leave evidence unread.
- **Needs another look** — relevant evidence changed, originals are unavailable,
  or a partial screen never actually detailed this target.
- **Blocked** — technical/missing-evidence failure or stopped unfinished work.

Discovery progress is the share of currently identified active requirement/note
targets explored, **not** a percentage of all possible questions, complete feature
reviews or readiness. Evidence batches and AI calls are not denominator units.
New targets can lower the percentage. Features without identified workflow targets
are shown separately; exhaustive dependency-boundary review is not measured here.
Definition coverage and saved assessment findings are unchanged.

The consolidated panel appears only in Progress, not in Design,
Specification, Implement, Activity or Settings. Detailed score breakdowns and
assessment refresh controls are available directly in the tab. This navigation-only
change does not modify saved data, freshness rules or paid work; no migration is needed.

Unchanged completed no-question scopes are skipped automatically while other
eligible scopes remain available. Relevant local/global/dependency or detailed
evidence changes require another look; unrelated omitted feature edits and extra
jobs alone do not. **Explore again → Confirm explore again** explicitly authorizes
one bounded pass using your AI plan. It cannot reset failed/unfinished allowances,
rewrite original paid work or automatically process saved answers. No calls start
on opening the panel, filtering, reloading or upgrading.

Run `npm run test:browser:exploration` for the deterministic status/consent/reload/
mobile fixture. Its screenshot is `.reqwizit-state/browser-exploration-mobile.png`.
See [upgrade and preservation rules](migrations.md#visible-exploration-progress-and-explicit-revisits-2026-11-15).

Saved-response processing now tells the AI exactly which supporting records are
already present and which can still be requested. One invalid lookup can be
corrected within the existing authorized request allowance; repeated invalid
lookups still stop, and rejected requests remain charged. Completed work is not
reset. Restart the backend and explicitly continue the stopped response to use
the new guidance; reopening alone starts no model work. No model change is needed.
Verification requests use a smaller phase-specific response schema, without
omitting required evidence or checks. Portable folder saving also releases staged
history before rendering other files, and reports more precise failure phases.
The supplied production save failure is not yet qualified as fixed; see
[compatibility and checks](migrations.md#saved-response-lookup-safety-and-publication-retention-2026-11-15).

New frozen discovery checks may examine more closely related evidence first, to
reject answered/conflicting drafts sooner. Word overlap sets only the order; all
evidence still needs checking before a surviving question appears. Saved paid
layouts retain their original order. Exact local planning can reuse an identical
record layout without another packing pass. Neither optimization changes your
model or starts work on reload. See
[preservation and limits](migrations.md#relevance-first-verification-and-exact-planning-reuse-2026-11-14).

The Design footer exposes a project-local **Questions** soft target (1, 5 or 10;
existing custom targets remain selectable). Changing it starts no work. **Discover**
uses that target in the selected epic, or project-wide under All epics. It may
continue saved staged scheduling checkpoints within at most ten passes and fifteen
minutes. Failures, cancellation, saved input and exhausted stage attempts still
stop work; no partially checked draft publishes. Smaller batches remain possible
when eligible independent gaps run out. The same target is captured by the next
explicit Continue/Play or continuous-collection action. Coordinated collection
covers all epics and may continue across at most four work windows/64 request
attempts, rather than offering two questions merely because one window ended.
Pause, restart and new input batches do not replenish captured consent. Existing
grants without explicit target consent retain their old smaller-batch behavior.

New no-research dense question exploration uses candidate-first screening: one
bounded exact-evidence proposal request, then every mandatory evidence check for
surviving questions. Empty/rejected screens remain unreviewed, make no readiness
claim, and are not repeated automatically for an unchanged frontier. Paid older
all-read checkpoints retain their original protocol and attempts. No model or
connection changes. Live latency and question-quality improvements are unqualified.

After a useful smaller question batch stops at its work-window boundary, Design
offers **Find more before processing answers** under All epics. It explicitly
authorizes one more collection window, retaining questions and charged attempts;
it does not integrate answers or start assessments. Saving any response removes
the offer; submit saved responses separately. New dense discovery guidance seeks
independent behavioral decisions rather than related variants, without filling a
quota. Unstarted verification can pack against the actual frozen draft; every
mandatory record remains checked. Large portable continuation data can publish
as hash-checked parts under the same total-size and external-edit protections.
See [upgrade rules and measured limits](migrations.md#question-yield-frozen-discovery-checks-and-segmented-continuation-2026-11-13).

Faster models are a separate, explicitly selected experiment after these request
reductions. See [bounded model comparison](model-latency-evaluation.md); no default
model, provider or started paid task is silently switched.

Dense discovery can reuse an independently authenticated unchanged paid read
prefix on fresh work. Progress includes these retained reads, while diagnostics
separately report reused collection batches and actual new attempts. Changed/later
reads and every current proposal check still run; no semantic unaffected skip or
new retry allowance is inferred. Restart/clone retains original source provenance
under SQLite 76 / conditional portable 47. See
[upgrade rules](migrations.md#authenticated-incremental-collection-2026-11-13).

## Cost-aware new answer groups (2026-11-13)

Before starting a new eligible same-feature group, the workflow now compares its
estimated full-evidence request cost with individual processing. Clearly more
expensive shared schedules stay individual; ties, near ties and unknown estimates
retain normal grouping. Logs/diagnostics distinguish `estimated-cost` and the numeric
forecast from actual requests. Drafts, lookups and repairs are unknown at selection
time, so this is not a final cost guarantee. Started/paid groups and individual work
never change paths to obtain fresh attempts. Scoped answers, feature boundaries,
consent, exact evidence and all verification gates are preserved. SQLite 75 keeps
existing work; restart the updated backend without resetting data. Semantic
incremental-discovery skips are not enabled by the new read-only impact preflight.

## Bounded portable rendering (2026-11-13)

Folder saving now streams continuation history and hashes existing artifacts in
bounded chunks. SQLite decisions remain durable while publication runs. Files retain
their existing format and exact bytes; external edits still stop publication. An
export exceeding existing import bounds stops before managed files are replaced.
This addresses a measured render-allocation hazard, but the reported project's
exit-134 save abort is not yet qualified as fixed. Restart the backend to load the
change; do not reset data or repeat paid processing to retry folder sync.

Packed saved-response diagnostics now report their actual verification total,
instead of showing two nonexistent remaining checks after 16/16 completion. SQLite
74 also retains exact-input negative historical-policy probes as local CPU work,
not model findings. New compact shared schedules can pack complete reads more
densely without changing existing paid layouts or dropping draft growth reserve.
See [migration and qualification](migrations.md#bounded-portable-rendering-and-exact-policy-misses-2026-11-13).

## Gap discovery continuation and question windows (2026-11-12)

Unchanged coordinator-owned staged work can continue directly from its saved
package, without rescanning the complete job archive or global planning caches.
Changed inputs/model, manual focus, outstanding human input and non-budget failures
still use the normal planner and safety checks. Paid stages/attempts are retained;
this is a local preparation optimization, not a shortcut around evidence review.
Evidence-backed later decisions resolve historical failed submissions for this
eligibility check without deleting them. Diagnostics report direct/catalog mode
and an allowlisted fallback reason.

After a saved-response draft freezes, wholly unstarted verification may need fewer
requests because batches use its actual size. Every mandatory record still gets
checked; paid reads and spent attempts are unchanged. Repairs retain full rechecks.
Portable files carrying this plan require format 46 (SQLite reader version 73).
Publication now shares repeated history privately and reports its last phase/heap
sample on abnormal exit. The exact reported save abort is not yet reproduced; see
[migration and qualification](migrations.md#frozen-draft-verification-and-publication-sharing-2026-11-12).

If useful questions are ready at a normal work-window boundary, the app offers
that smaller batch for answers rather than continuing solely to reach five. Empty
windows can still continue normally, and a completed collection is not proof of
completeness. Ordinary staged budget pauses appear as **Progress saved** checkpoints
in Logs, separate from errors, cancellation and interrupted in-flight requests.
Original saved worker states remain intact. Restart the backend to load these
changes; no reset or fresh model allowance is required. Broader changed-evidence
incremental discovery and the reported portable-save failure remain unresolved.

## Approval and wording-review responsiveness (2026-11-12)

Plain approval without an added note still records a human decision locally without
AI. File-backed browser workspaces now render/save portable history in an owned,
heap-capped child process, so that save need not hold the browser server's event loop. The decision is
durable in SQLite while the folder can still show **Saving project files…**. Wait
for **Saved to project folder** before relying on that portable copy on another
machine. Conflicting external edits and unavailable folders remain visible rather
than overwritten. Normal shutdown waits for owned publication to finish. If the
save process stops, SQLite work remains intact and folder saving shows unavailable;
retry folder sync rather than resetting the project or rerunning model stages.
The precise cause of the reported fatal discovery allocation is not yet reproduced.

Late citation-correction replay failures caused by receipt JSON field ordering now
accept the equivalent original stored/dispatch layouts. Restart the backend and
explicitly Resume: fully checked saved work can publish locally without repeating
model calls, while partial work retains its spent attempts and unfinished steps.
This repair does not establish that a separately unavailable portable save has
recovered; confirm **Saved to project folder** before relying on that copy.

New wording-review schedules pack exact encoded requests more densely; existing
paid layouts/checks remain reusable. Staged discovery now distinguishes missing
citations from unseen ones and can correct a rejected response within its original
three-attempt stage allowance. Failed replies never publish. Older failures without
a saved reply receive only a generic warning on explicit retry, not an invented
model receipt. Restart the backend to load these changes; no reset is needed.

This first pass does not yet replace broad discovery passes with incremental
changed-decision review. Approvals with interpretive notes and other saved-response
checks may still require model work. See [compatibility and actual checks](migrations.md#approval-responsiveness-refinement-packing-and-citation-correction-2026-11-12).

## Pending questions and warm workspace saves (2026-11-12)

New dense discovery packages keep the full relevant pending-question wording and
options visible, not just a count. These are existing AI proposals to compare for
duplicates, not settled preferences. An eligible saved blocker requesting those
questions can continue explicitly with its original stages, draft and attempts.
The exact inventory stays visible through all remaining checks; genuine blockers
and exhausted budgets still stop publication. Restart the backend, then continue
Discover for the affected feature—do not reset or re-enter answers.

Workspace saving can now reuse transactionally invalidated digests instead of
reading/hashing every old revision again. The first save after upgrading lazily
warms this local computation, so it can still take the old amount of time. Later
diagnostic exports report source-digest hits/misses; no live latency improvement
is claimed yet. Original paid work, assessments and portable artifacts remain
intact. See [upgrade and verification](migrations.md#pending-question-visibility-and-warm-publication-2026-11-12).

## Linked evidence discovery continuation (2026-11-12)

Restart the backend, then explicitly continue Discover for the affected feature.
Do not reset the project or re-enter answers. Eligible saved checks can receive
their missing linked question/options/answer while retaining completed stages,
the frozen draft and spent attempts. New dense schedules keep these units together.
A new verification verdict is required before publication; exhausted attempts,
oversized evidence and unresolved semantic blockers still stop the package.

Logs show unpublished evidence-blocked outcomes as Needs attention, including in
Problems only, blocker-text searches and diagnostics exports. This presentation
does not change the durable completed worker receipt. Extended workspace-layout
browser checks passed, including mobile/keyboard and blocker filtering. The full
browser aggregate stopped at the existing Design badge assertion in
`src/web/browser-check.ts:1126` (expected 2, actual 1); later runners did not run.
Recovery is deterministically tested, not live-provider qualified. The separate
WebSocket 1006 failure is not fixed by this change. See
[compatibility and limits](migrations.md#linked-questionanswer-discovery-evidence-2026-11-12).

## Footer guidance tooltips (2026-11-12)

The Discover, Refine, Prepare plan and implementation footer buttons now carry
their explanations in tooltips instead of adjacent text. Hover for two seconds,
or focus a button with the keyboard to show its explanation immediately. Escape
dismisses it. Disabled buttons retain their blocking reason alongside the guidance;
AI-usage and coding-permission reminders remain available in the tooltip and its
accessible description. Other disabled-action tooltips keep their existing timing.

This is presentation-only: no saved data, settings, assessment semantics or
freshness rules change, so no forward migration is needed.

Verification: type checking, 79 focused UI tests, UI build and diff checking passed.
The workspace-layout browser runner passed delayed/cancelled hover, keyboard focus,
Escape dismissal, disabled guidance and mobile footer checks. Model-selection and
assessment-tools browser runners also passed. The full browser command then stopped
at the previously recorded Design badge assertion in `src/web/browser-check.ts:1126`
(expected 2, actual 1); later runners did not execute. No live model calls were made.

## Exact completed discovery reuse (2026-11-12)

Discover can retain an earlier completed questions-only package when its original
receipts replay correctly and its complete evidence/guidance is unchanged despite
a different layout or record ordering. No old question is republished. Changed
human decisions, scope, evidence or scan freshness still need review; unfinished
paid schedules keep their existing path. Restart the backend to use the change.
Diagnostic downloads add numeric equivalence-proof/match counts and staged
draft/removal counts, including saved receipts from earlier runs. They do not give
rejection reasons or prove completeness. Real-project request savings remain
unverified; see [preservation and limits](migrations.md#exact-dependency-equivalent-completed-discovery-2026-11-12).

## Task status and explicit footer actions (2026-11-12)

Historical layout below: superseded by the
[compact workspace layout](#compact-workspace-layout-2026-12-02). Saved task
semantics remain; status now floats at the bottom, idle status is hidden, and
continuation shortcuts are in the technical controls rather than the header.

The top status bar now names the current high-level task, or says **Idle · Ready
when you are** when no worker is running. It no longer suggests that questions
exist or can be answered. One contextual **Pause** replaces **Continue** while
working; separate pause/stop/cancel buttons are removed from the ordinary header.
Pause uses the existing worker's saved-progress interruption path; coordinated
workflow pause finishes its current reply. Technical stop controls remain in Logs.

The continuation button names its saved task: **Process saved responses**,
**Continue Design**, **Continue refinement**, **Continue assessment**,
**Continue planning**, or **Continue implementation** (with scan/specification-review
labels for those tasks). It is not a general start button. Historical grants/runs,
completed workflow steps, and optional extra exploration alone do not show it;
an empty queue leaves the next process to the explicit footer actions.
Planning and coding continuation keep their operation; newer execution tasks do not
revive an older discovery run. Special code checks retain their explicit retry
controls rather than reconstructing their scope or permissions. Discovery/refinement
continuation uses the saved task scope instead of the currently browsed epic.

Persistent footers make new work explicit: **Discover** in Design, **Refine** in
Specification, and **Prepare plan** / **Start implementation** (or the saved run's
resume/delivery action) in Implement. Planning still requires review and approval;
it never silently starts coding. Existing permission, setup, revision and busy-state
gates remain. Activity and Settings have no process-start footer.

This changes presentation and dispatch selection only. Saved records, paid checks,
assessment validity and portable formats are unchanged; no data migration is needed.
The 2026-11-14 label/eligibility follow-up exposes the existing optional workflow
step-completion flag in the browser status projection only; legacy absent flags
and all persisted formats remain unchanged. Focused workflow/UI/API/snapshot checks
(114 tests), type checking, UI build, the project-assistance browser runner and the
full `npm run test:browser` command (including posttest runners) passed. The workspace
runner covers named saved-response/planning continuation and empty queues with old
permission or completed steps across reload. No live model calls were made.
Verification: type checking, 67 focused UI/continuation tests, UI build, and the
workspace-layout, model-selection and assessment-tools browser runners passed.
The workspace runner checks mobile footers, exact Refine scope, one header action,
and planning Pause/Continue routing without inference or changing saved data. The
full browser command stopped later in the main runner at its Design badge assertion
(expected 2, actual 1 after a saved-answer replacement); later runners did not run.
The full unit suite and live provider calls were not run for this UI change.

## Historical publication efficiency (2026-11-12)

Workspace publication now reuses authenticated exact record strings across
historical snapshots. Restart the backend to load it; the first publication may
upgrade older computation caches before subsequent publications benefit. This does
not rerun paid reviews, drop continuation evidence or change question selection.
Discovery diagnostic downloads include optional numeric snapshot-cache subphase
timings and reuse counts. The measured synthetic speedup is not qualification of
the supplied project's 37-second publication; local cache storage can increase.
See [upgrade, preservation and measurement limits](migrations.md#shared-exact-historical-record-computation-2026-11-12).

## Historical saved-answer attention loop (2026-11-11)

An earlier failed answer no longer stays in Needs attention after a later durable
answer explicitly supersedes its saved source. A valid waiting correction appears
in Submitted without also listing its old failure; if the replacement's own review
fails, that current failure remains visible. Logs and original answers keep the old
diagnostic and paid processing history unchanged. Restart the backend and reload;
an already completed correction needs no extra Save changes/Continue or model call
merely to reconcile its historical attention count.

The provided export showed three completed saved-response runs alongside an older
failed response. This matches the corrected history-reconciliation gap; it does not
provide the full source-chain witnesses needed to certify the live project's exact
state. The regression covers queued → completed correction, unchanged originals,
repeated reload, no duplicate inbox and no inference. See
[compatibility and verification](migrations.md#superseded-saved-answer-attention-reconciliation-2026-11-11).

## Saved review waiting on linked evidence (2026-11-11)

Saving an answer and applying its AI review are separate durable operations. A
queued answer can already be saved even when an earlier review blocks processing.
An older fully checked review could repeatedly fail its final publication with
“Refinement requires the detailed requirement and all supporting evidence” when
a background requirement's linked file had not been part of the original review.

Explicit continuation now checks the missing supporting evidence against the
unchanged saved draft without repeating its completed batches. That additional
check uses AI allowance within the existing action limits. It must pass before
requirements/proposals change; cancellation, rejection and failed attempts retain
the original answer and paid work. Reload alone never starts it. See the
[SQLite 67→68 / portable 42 compatibility entry](migrations.md#saved-response-publication-support-recovery-2026-11-11).

## Question-focused Design (2026-11-11)

Design opens directly on the question filters and current questions, without the
introductory heading, routine folder status, specification-change summary or bulk
question tools. A persistent bottom bar offers **All epics** or a specific epic
and **Discover**, with an AI-usage reminder. The selection also scopes the visible
questions, using the existing feature filter. Other tabs keep their feature filter;
the discovery footer is absent in Settings and outside Design.

Saved-answer problems, required usage permissions, initialization and folder
conflicts remain visible when relevant. Add information and previous-answer filters
remain available. Bulk question actions/history move to Logs' retained technical
controls; specification-change notices belong in Specification.
Saved answers appear only in the question list (including Submitted), not in a
second attention list above it. Their cards retain status, editing and follow-up
controls. Separate saved notes still have their review controls because they have
no question card. This removes duplicate presentation without changing saved data.
The duplicate-list follow-up passed type checking, UI build and the main browser
runner, including a queued response appearing once in Submitted with editing intact.

Saved answers needing follow-up now also have a **Needs attention** filter in the
same question list. It is project-wide like the attention badge, including answered
or retired questions and items outside the selected epic. An empty To answer view
points to this filter rather than suggesting discovery when a saved answer needs
review. This fixes the unreachable badge after removal of the duplicate inbox;
no stored statuses, original answers or paid progress are changed. The workspace
browser regression uses an answered question with a failed saved review, checks
zero open/submitted items, another selected epic, original answer text, recovery
notice, reload, no duplicate list and no inference.

This is presentation-only: discovery still uses the existing epic-gap request,
revision, permission and busy-state checks. No persisted data, saved preferences,
assessment validity or paid progress changes; no migration is required.

Verification: 61 focused review/recovery/snapshot unit tests, UI build and the
workspace-layout browser runner passed, including all-epic/focused request bodies,
tab visibility, unchanged saved project data and a 390px mobile footer screenshot
(`.reqwizit-state/browser-design-footer-mobile.png`). Model-selection and assessment
tools browser runners also passed. Type checking is currently blocked by an
unrelated possibly-undefined value in `src/core/submission-stages.ts:435`.
The main browser runner (including 500 requirements), portable runner and focused
assistance runner passed. The full suite stopped at an old assertion expecting the
specification-update summary in Design; after moving that assertion to Specification,
the focused specification runner passed. Later full-suite runners were not rerun.
The optional epic-review runner still contains legacy header/navigation assertions;
the reliability runner stopped at its stale-coordinate tooltip test. Neither is
reported as passing qualification of this change.

## Project-focused assistance (2026-11-11)

The header now offers **Continue**, **Pause** and **Cancel current work**, with
project-level status instead of internal processing counts. Conflicting saved answers
are resolved directly at the top of Specification; additional saved-review usage is
authorized directly in Design. Requirement links open their exact Specification
record rather than a recovery dialog. Modes, tuning, technical queue and advanced
processing controls move to Logs, which also supports a bounded redacted loaded-log
download. Existing permissions and saved work are unchanged.

See [the interaction contract, implemented scope and verification limits](project-focused-workspace.md).
The dated descriptions below retain their historical labels/destinations.

## One place to resolve overlapping requirements (2026-11-11)

This replaces the earlier pair of keep/remove buttons and duplicate selectors in
ordinary requirement comparisons. An issue names the **other requirement** and its
feature, explains whether the review found a possible duplicate or rules to reconcile,
and offers one **Resolve** action. Similar wording alone is labelled **Possible
overlap**, not an established conflict or proof that anything needs removal.

Resolve shows both complete requirements and their expected behavior together. Choose:

- **Remove this requirement** — keep the other one unchanged.
- **Replace the other requirement with this one** — keep this one unchanged.
- **Combine both requirements** — review and edit one complete version before saving.

Nothing is preselected. **Save resolution** is the one commit action; Cancel changes
nothing. The result is shown before saving, including which behavior is removed.
No AI request is needed. An existing checked combined suggestion may seed the editor,
but its wording is not applied without the human's explicit choice. Original records,
supporting decisions and revision history remain saved. Other choices, such as
keeping both unchanged or rechecking an outdated suggestion, are under **More options**.
Manual full-list duplicate search remains available under the less prominent
**Find another requirement to remove** action, not on every requirement's button row.

Each opened review explains **why this needs review** in plain language: new
requirement, suggested change, missing decision, outdated suggestion, or saved answer
waiting for its check. These labels come from current application state, not guesses
about error messages. Processing errors do not imply a conflict. Conflicting saved
answers show exactly linked requirements and both original answers; the detailed
diagnostic stays collapsed. A true unresolved answer conflict still needs an explicit
governing rule rather than deleting an answer or pretending the check passed.

Restart the backend and reload the browser to load the updated flow. No data migration,
automatic resolution, paid-work reset or automatic model request occurs. See
[preservation and recovery boundaries](migrations.md#plain-language-requirement-resolution-2026-11-11).

Verification: type check, full `npm test`, full `npm run test:browser`, focused
recovery browser checks and diff checks passed. The focused runner additionally
checks an editable combined version, retained text after a failed save and after
a project change, explicit reselection of the latest pair, mobile layout, local
authentication, stale writes, unchanged originals and no AI requests. Its example
screenshot is `.reqwizit-state/browser-requirement-resolution.png`. Unit coverage
includes remove/replace/combine, malformed combinations, pending input, and repeated
reopen/portable preservation. These are deterministic checks, not proof that live
AI will identify every duplicate or explain every conflict correctly.

## Requirement holds and duplicate resolution (2026-11-11)

A blocked requirement now lists the actual saved responses that need processing,
including original question/answer or review feedback, with **View & resolve saved
response** for each. A processing failure is not labelled proof of a duplicate or
contradiction. Pending replacements have a direct **Review proposed update** action
on the current requirement, opening the existing comparison and keep-current controls.
Historical “Automatic update held” review notes are collapsed as history, not a
current conflict verdict.

**Remove as duplicate…** supports search by wording, feature, acceptance scenario or
ID, rendering up to 25 matches per selector plus any selected item. Survivor choices
rank by wording similarity without automatically selecting a survivor. Existing
overlap comparisons offer both explicit keep/remove directions with the exact pair
prefilled, so no full-list search is required. Compare both complete scenario lists;
removal does not merge unique behavior. All existing revision/pending-input gates
remain, and the survivor is kept unchanged.

Automatic updates no longer acquire a hold solely from an already-outdated suggestion;
an exact checked no-op also creates no additional approval or replacement. Current
proposals, real unresolved decisions and unfinished related responses still hold
changes. No saved answers, suggestions, paid checks or histories are reset. Restart
the backend and reload the UI to load the changes; opening the workspace starts no
recovery work. See [compatibility and limits](migrations.md#requirement-update-holds-and-focused-resolution-2026-11-11).

Verification: `npm run check`, `npm test`, `npm run test:browser`, and the focused
`npm run test:browser:review-recovery` passed; the final focused unit set passed
96 tests after the UI refinements. The new browser check covers direct replacement
navigation/dismissal, search among 60 requirements, prefilled pair removal, retained
selection, mobile width, exact saved-blocker navigation and unchanged survivor/history,
without model calls. A unit fixture bounds selectors with 600 requirements. Reopen
coverage retains an older pending proposal and failed response across repeated startup,
then applies explicit continuation without a parallel replacement. These checks do
not qualify the supplied live project's unknown publication error or guarantee that
new model-generated requirements/questions will never overlap.

## Immediate answer-save acknowledgement (2026-11-11)

Design responses now leave **Saving…** as soon as the server acknowledges durable
storage, including outside batch collection. The saved response appears locally;
workspace and project-list refreshes run independently. A refresh failure reports
that the answer is saved instead of treating it as a failed save. Actual save
failures still retain the draft for retry. AI processing remains separate and keeps
its existing permissions and checks. Older in-flight polls cannot undo the local
acknowledgement. This UI-only change does not alter persisted formats, freshness
rules or saved work; no migration is needed. It does not address server-side delays
before the storage acknowledgement.

The deterministic browser reliability check covers held and failed post-save
refreshes outside collection, plus a failed save followed by a draft-preserving
retry. It makes no model calls; actual-user latency has not been measured.

## Empty discovery results and publication profiling (2026-11-11)

Once all mandatory discovery reads finish, new staged runs can finish if no suggestions
remain, including when verification removes the final suggestion. The progress view
explains that further suggestion checks were unnecessary; it does not claim every
check ran or that the specification is complete/ready. Any surviving suggestion
still requires all original checks. Old paid schedules keep their original protocol.
Restart the backend to load the change; reload starts no work.

Diagnostics include optional `epicProposals` counts and checks not requested. Folder
publication adds `continuationProfile` with numeric selection/snapshot-read/delta
timings and digest-reuse counts; missing/incomplete historical measurements remain
absent. No project prose, record IDs, hashes or paths are added to exports. The hash
memo is local to each export and preserves every artifact byte. No live speed or
44-second export-delay resolution is claimed. See
[compatibility and measured fixtures](migrations.md#empty-discovery-completion-and-exact-continuation-computation-2026-11-11).

## Individual-answer efficiency diagnostics (2026-11-11)

New individual saved-response work uses fuller measured lossless evidence packets;
every original record is still read and checked before publication. Already-started
answers retain their saved schedules, so continuing a paid answer does not replan it
or repeat its completed requests. No control/permission change is required.

Diagnostics exports now include optional `epicSelection.inputChanges` categories for
incompatible saved workflow checks. These distinguish observed target, human-source,
other-evidence, guidance, policy, batch-layout and exact-input differences. They do
not establish semantic impact or authorize reuse; older runs stay unknown. Missing
historical inputs are explicitly unavailable. No project text/IDs/hashes are exported.
See [compatibility and measured limits](migrations.md#measured-individual-answer-packing-and-input-change-diagnostics-2026-11-11).

## Independent design questions (2026-11-11)

New question generation favours independently answerable decisions rather than several
variants in one area. A foundational choice should be answered and processed before
dependent follow-ups are generated. Existing unanswered questions count in that comparison;
fewer questions is preferable to filling a target. Feature-focused discovery stays in scope.

Feature-package scheduling now visits areas with fewer pending, deferred or delegated
questions first, retaining the previous order for ties. Existing linked-decision waiting
checks still apply. Staged discovery/clarification checks select an unchanged subset,
dropping overlapping alternatives or dependent follow-ups rather than rewriting questions.
One-shot generation uses the same independence guidance, without an extra model call.

Saved questions/answers, paid receipts, budgets and review identities are unchanged.
Scheduling balance is deterministic; semantic independence remains model judgment, not
a guarantee that all options across all questions are conflict-free. No live-model
qualification has been performed for this policy.

## Previous updates

If a repaired shared-answer run stops at **pages in one layout (69 / 64)** despite
already sharing the group budget, restart the rebuilt app and use **Play**. New
verification layouts can use that already-adopted budget without repeating paid
reads/repairs or resaving the human decision. This does not expand the total request
or page budget, and every page must still pass. See
[compatibility and checks](migrations.md#union-layouts-use-the-already-adopted-group-budget-2026-11-11).

When Play stops on two conflicting saved answers, select **Resolve saved-answer
conflict** in the notice at the top of the workspace (including **Design**). You do
not need to locate a requirement or open the processing queue. The existing
**View & resolve** dialog opens. **Two earlier answers disagree**
shows both original questions/answers and the overlap. Choose a governing answer or
describe an exception, then select **Save decision & continue**. Nothing is preselected.
The app saves that human decision and resumes repair without discarding the draft or
paid work. Every original check follows repair again. If continuation fails after
saving, use **Continue review** without saving a duplicate. Restart the backend to
load this repair-stage extension. See [preservation and limits](migrations.md#human-decisions-during-carried-draft-repair-conflicts-2026-11-10).

Explicit Play can now let a combined union-verification step use the existing
whole-group page budget, rather than stopping at 64 checks across all repairs.
All earlier reads/checks still count toward the same 256-page group ceiling; no
request allowance is reset. Every page must check the current full repaired draft.
Restart the backend and use Play to adopt; reload alone starts nothing. See
[approved policy and preservation](migrations.md#union-verification-shares-the-existing-group-page-budget-2026-11-10).

Restarted shared-answer verification may now use more than 32 pages in one new joint
layout if the complete layout fits the existing 64-page paid/pending step budget.
Earlier paid pages still count, all pages check the same full repaired draft, and no
partial verification publishes. Input/attempt/request limits remain unchanged. See
[compatibility and checks](migrations.md#joint-layouts-within-the-existing-paidpending-step-budget-2026-11-10).

An oversized complete shared-answer repair can now use the existing guarded 200k
joint-input policy when its Play/OpenCode capacity boundary is active. This keeps the
full rejected comparison, every pinned answer and the entire draft together; it does
not reread completed evidence or refund attempts. Fresh selected-model capacity must
still pass before dispatch, and all checks restart after repair. Restart the backend
and use Play explicitly; reload alone starts nothing. See
[compatibility and checks](migrations.md#guarded-capacity-for-complete-rejected-comparison-repairs-2026-11-10).

New shared groups now try lossless packing during grouping preflight, retaining all
original answers, the full draft reserve and ordinary input bound. Already-started
groups keep their original schedule. Folder continuation omits only completed cleanup
checks rejected by the existing freshness rule, preserving unfinished work and required
ancestors; local SQLite history is retained. Diagnostics now include latest folder
publication timing separately from selected job runs. See [compatibility and checks](migrations.md#exact-portable-selection-and-initial-lossless-shared-packing-2026-11-10).

For a shared-answer conflict before the first draft, the blocked requirement now shows
**Two earlier answers disagree**, both original questions/answers, and unselected
choices. Choose which answer governs overlapping situations, or describe an exception
or different rule. **Save decision & continue** saves the exact human decision and
explicitly authorizes specification review through the selected AI connection. It
does not start coding. Progress stays inline; the requirement remains visible with
changed/unchanged wording feedback after its saved responses complete.

If saving succeeds but continuation cannot start, the card offers **Continue review**;
the answer does not need to be entered or saved again. Reload alone starts nothing.
If the next review says the clarification is still unclear, **Your decision needs
clarification** now opens fresh choices and shows the earlier note. Choose an explicit
priority, or describe the exception. The new note replaces that clarification only;
earlier notes and paid reviews remain saved, with no fresh allowance. See
[follow-up compatibility and limits](migrations.md#follow-up-decisions-after-a-rejected-clarification-2026-11-10).
Processing & queue still provides an entry point, but is not required from the
requirement. Source IDs and the earlier technical diagnostic are collapsed by default.
Original answers, paid work and every original verification check remain intact.
Later carried-draft conflicts remain outside this initial recovery path. See
[compatibility and verification](migrations.md#inline-shared-decisions-and-explicit-continuation-2026-11-10).

Newly started shared-answer processing uses a full paged verification union. Progress
counts read batches plus one verification step; that step can contain several mandatory
pages. Saved older runs retain their original schedules and paid work. Workspace folder
publication is deferred to the end of an owned workflow window and caches exact historical
snapshot normalization across restarts. The first export still warms that cache and can
be slow; no history is removed. See [compatibility and checks](migrations.md#union-answer-verification-and-portable-snapshot-cache-2026-11-10).

**Play** can review an omitted saved human resolution before asking the same
decision again. It supports bounded reviews for distinct disjoint cited-answer
conflicts (up to eight total), without repeating a completed review or allowing a
reworded/overlapping conflict to renew it. This is not permission to pick between
conflicting answers. The draft stays frozen; unresolved conflicts
still stop. A positive review resumes the unfinished page with the exact resolution
alongside its conflicting originals, preserving paid progress and full verification.
See [compatibility and limits](migrations.md#distinct-omitted-resolution-reviews-2026-11-09).

Diagnostics exports recognize saved shared-answer clarification, inspection and
comparison-plan replies without including their contents or counting them as completed
original reads. This is a read-only compatibility fix; relaunch the app to load it.
It does not itself resume a blocked specification job. See
[compatibility and verification](migrations.md#diagnostics-projection-compatibility-2026-11-09).

**Play** now preserves an indivisible joint comparison above the ordinary 96k packing
target using a guarded **200k exception ceiling**, rather than repeating paid inspection
or splitting its evidence. The selected OpenCode model must pass a separate complete-
prompt capacity check before inference. Unknown/insufficient capacity and >200k units
still stop with progress saved. See [guarded capacity and upgrade](migrations.md#guarded-200k-joint-evidence-exception-2026-11-09).

If lookup clarification cannot decide because originals are unseen, **Play** can make
one bounded evidence-only inspection pass with the draft frozen, then plan exact joint
comparison groups. Saved observations survive Pause/reload; they do not count as
approval or completed verification. All flagged joint comparisons and original checks
remain mandatory. See [evidence-first recovery](migrations.md#evidence-first-blocked-lookup-inspection-2026-11-09).

**Play** can request a bounded model clarification when a saved lookup is too large
even after lossless packing. Only explicit confirmation permits separate requested
originals; each comparison keeps **all** original counterparts and complete support.
If the whole comparison is indispensable, processing still stops with saved work intact.
See [counterpart-preserving recovery](migrations.md#counterpart-preserving-lookup-clarification-2026-11-09).

For a shared comparison just over the input bound, **Play** can now share repeated
literal text losslessly rather than splitting the comparison or removing evidence.
Saved answers, paid replies and usage remain unchanged, and all verification remains
mandatory. See [exact joint packing and upgrade](migrations.md#lossless-joint-evidence-phrase-pooling-2026-11-08).

For an oversized shared lookup that names only always-pinned answers as counterparts,
**Play** can ask the model to clarify its retrieval scope in a bounded packet. Only
explicit confirmation permits separate complete-unit loads; a genuinely indispensable
oversized joint comparison remains blocked. Paid lookups, completed reads, original
answers and usage are retained. See [safe lookup clarification](migrations.md#oversized-pin-relative-lookup-clarification-2026-11-08).

If verification finds another already-settled exception after two shared-answer
repairs, **Play** can now continue a distinct source-backed correction. It preserves
the earlier repairs and spent usage, stops repeated/no-change corrections, and requires
all verification again. No gameplay answer or separate allowance button is needed.
See [progress-based corrections](migrations.md#progress-based-shared-answer-corrections-2026-11-08).

For a complete shared-answer repair rejected by the old output-size limit, **Play**
first tries to read and validate that already-paid OpenCode reply, without generating
the repair again or resetting spent usage. Missing or mismatched saved output stops
without an automatic paid retry. Larger output capacity does not relax input limits
or mandatory verification. See [output recovery compatibility](migrations.md#shared-answer-output-capacity-and-completed-reply-recovery-2026-11-08).

For a saved repair that exceeded its input limit after an earlier correction,
**Play** now prepares bounded affected-rule evidence automatically. The full draft,
original answers, previous repair and spent usage stay saved; all verification remains
mandatory. No reset or extra permission is needed. See [repair-packing bounds](migrations.md#bounded-rejected-comparison-repair-contexts-2026-11-08).

The main processing controls are now **Play / Pause / Stop**. Play handles routine
specification sequencing and adopts compatible saved shared-answer recovery without
rule checkboxes or extra-allowance buttons. Pause saves the current reply before
waiting; Stop cancels current work. Both preserve progress. Technical history and
legacy actions are collapsed under **Processing details and advanced actions**.
Save actual product answers, then Play; reload alone starts nothing. See
[scope and remaining legacy limits](coordinated-workflow.md#simple-processing-2026-11-08).

The dated sections below describe retained advanced workflows, not the primary UI.

For a retained repair blocked by a single out-of-feature rule, Processing & queue
can display **Allow repair of this affected rule**. Review the named existing rule
and feature, check the initially unchecked consent box, then grant permission.
This saves scope permission only: no AI work, extra attempts or wording approval.
Use **Continue specification** separately afterward. Paid replies and spent attempts
remain saved; a repaired draft must pass every original verification batch again.
Reload clears unsaved checkbox consent. See [permission and upgrade boundaries](migrations.md#exact-rule-scoped-shared-repair-permission-2026-11-08).

For an eligible separately started shared packing stop, **Continue specification**
now remains visible beside the historical failure notice and rechecks the exact
layout before resuming the saved group. Opening the view starts no work; genuine
human blockers and exhausted attempts still need their original resolution. See
[continuation routing](migrations.md#separately-started-shared-packing-continuation-2026-11-08).

For a compatible shared-read stop caused only by speculative future draft reserve,
ordinary **Continue specification** can now prepare a tight exact unit beside the
whole current draft. Saved replies and spent attempts stay intact; genuine current
input overflow still blocks and all verification remains mandatory. See
[current-draft read bounds](migrations.md#measured-current-draft-read-units-2026-11-08).

Shared reading now preserves completed page coverage across relayouts and packs
complete rule/support units. Exact-snapshot staged planning is locally reusable;
new questions-only schedules pack measured encoded inputs without dropping evidence
or raising request/attempt limits. Old saved schedules remain replayable. Planned
work-window yields are continuation, not failures; real errors and human decisions
still stop work. See [compatibility and fixture measurements](migrations.md#stable-shared-reads-and-exact-staged-planning-2026-11-07).

## Scoped original-unit verification (2026-11-07)

For a compatible saved size stop caused by globally pinned draft-target histories,
use **Continue specification** after updating. New pages keep each checked rule and
its complete original source/question/current-answer closure together beside the
**whole frozen draft and every pinned answer**. Other draft originals remain mandatory
separate units; one local pass never approves them or publishes changes. Indispensable
joint comparisons still stay atomic and can genuinely block. No reset, repeat
preparation or extra attempt grant is required. See [compatibility and limits](migrations.md#scoped-original-unit-shared-verification-2026-11-07).

## Compact shared packets near the limit (2026-11-07)

Existing saved shared-size stops may continue with **Continue specification** after
updating. Compact decoding instructions reduce wire overhead without dropping any
evidence or increasing the bound. No new recovery allowance or preparation is needed;
original replies and attempts remain saved. New fit errors distinguish exact input
from reserve. See [compatibility and actual preflight](migrations.md#compact-lossless-shared-page-wire-instructions-2026-11-07).

## Joint-first verification continuation (2026-11-07)

A saved v4 size stop after an evidence lookup can use **Continue specification**
after updating. The next layout keeps the complete joint comparison together, then
releases its temporary pins only after that local page passes. Original draft-linked
rules stay detailed on every page; remaining background checks are not skipped.
No extra grant/preparation or reset is needed. See [bounds and compatibility](migrations.md#atomic-joint-first-evidence-pages-2026-11-07).

## Evidence-complete shared checks (2026-11-07)

A saved verification blocker caused by omitted affected original rules can expose
**Prepare evidence-complete verification** in the queue. This local, one-time action
retains all reading, the frozen draft and blocker; it grants no extra attempts and
starts no AI work. Continue explicitly afterward. Every check now receives exact
draft-referenced original rules and linked support, and each positive verdict is
page-local until every original batch/page passes. Actual conflicts still reject.
See [migration/recovery boundaries](migrations.md#evidence-complete-shared-verification-2026-11-07).

## Shared capacity stops and diagnostic progress (2026-11-07)

An older shared job may show an input-budget error even though its actual stop was
the historical page-layout counter. Compatible saved work now continues using
**Continue specification** without another recovery grant. New layout accounting
retains paid replies, replaces only unexecuted future packets, and still enforces
finite work bounds and the unchanged 96,000-character input limit. Genuine capacity
stops now name the work limit rather than asking for smaller human constraints.

The queue's engine-derived original-step progress is now also used by diagnostic
exports. Successful page replies and historical layout sizes are separate counts;
neither establishes current verification or requests remaining. New request diagnostics
include the current original step/phase and page number where known. See
[compatibility and read-only fit check](migrations.md#paidpending-page-capacity-and-accurate-shared-progress-2026-11-07).

## Recovery after repeated evidence loads (2026-11-07)

The queue can offer **Recover repeated evidence requests** for a first-generation
shared page exhausted by the unchanged-first-page bug. Choose **Authorize page
recovery · up to 4 requests**, then explicitly Continue. The grant alone starts
nothing; original answers, all four paid requests and diagnostic history remain.
New pages bring requested bodies forward and exclude already queued later-page
bodies from duplicate lookups, without treating them as reviewed. See
[behavior and eligibility](coordinated-workflow.md#repeated-evidence-request-recovery-2026-11-07).

The shared-answer browser runner covers no-call authorization/reload, the corrected
first input, attempt-five Pause, charged retry, full verification and mobile. Its
new screenshot is `.reqwizit-state/browser-shared-page-loop-recovery-mobile.png`.

## Save acknowledgement, search and oversized evidence (2026-11-07)

Save-first workflow answer cards now finish saving when the durable submission reply arrives, rather
than waiting for a full workspace refresh and project-list reload. The submitted
response is projected locally from that reply; old in-flight polls cannot undo it,
and the next poll refreshes the changed submission section from the server. Saving
still grants no AI permission. Legacy processing, notes and requirement-review actions
retain their existing refresh path so immediate follow-up uses the updated revision
after local application. Specification search retains review lists/readiness calculations
while only search text changes, invalidating them for changed project data, jobs,
submissions and editable drafts.

Oversized shared-answer read/check lookups can resume as bounded evidence pages
with the paid lookup and attempts retained. The queue shows page progress separately
from the original step count. New shared batches also use more of the unchanged
budget; existing paid schedules are not repacked. See
[workflow behavior and limits](coordinated-workflow.md#oversized-lookup-recovery-and-fuller-shared-batches-2026-11-07).

The deterministic question-batch browser check holds workspace GET replies while
saving all five answers, then releases a stale reply and reloads without starting
inference. This verifies save/refresh separation, not real-project server latency.
The shared-answer browser check also resumes an old overflowing lookup through real
Continue controls, pauses/reloads the first page, preserves charged attempts and
finishes full verification. Mobile screenshot:
`.reqwizit-state/browser-shared-evidence-pages-mobile.png`. The complete browser suite
and postchecks passed; no live model calls were made.

Processing & queue can show **Recover missing original sources** for an exhausted
shared-answer group whose original supporting source was omitted. The separate
**Authorize source recovery · up to 4 requests** button records a one-time allowance
without inference; Continue/process saved responses uses it explicitly. Original
four-request spend and the blocker remain recorded. Read/reload/Pause never renew it.
See [source recovery](coordinated-workflow.md#original-sources-and-one-time-recovery-2026-11-06).

Shared-answer verification can now show **repairing the draft**: original answers
and reading steps stay saved, while a bounded correction is followed by a full check
of every evidence batch. Existing eligible rejected groups resume with **Continue
specification** after updating. Pause/reload retains charged repair attempts; genuine
conflicting human choices still stop. See [repair and limits](coordinated-workflow.md#bounded-shared-draft-repair-2026-11-06).

## Save answers before processing (2026-11-06)

After explicitly starting/continuing the specification workflow, answer the available
questions without waiting for AI between saves. **Submit saved responses** in the
queue header/drawer processes the responses saved at that moment; you may submit a
partial batch. Later responses wait for the next submission. Submitted answers remain
editable through the existing Submitted filter until processing begins. Reopening the
app never submits them. Existing earlier grants adopt this behavior only on explicit
continuous continuation. Compatible sets of two to five new unscoped answers in the
same feature now share evidence reading/checking; other inputs retain individual paths.
The queue shows the group count and saved evidence steps. Pause/reload retains completed
reads and charged attempts; continuation resumes the original group rather than
restarting its members separately. Question collection now visits eligible packages
within a bounded episode for new continuous runs; see
[question collection](coordinated-workflow.md#bounded-question-collection-2026-11-06).
The queue shows its soft target, package/request usage and saved active-time budget.
New explicit continuous runs use automatic work windows rather than requiring another
Continue click at a successful scheduling boundary. Actual request timeouts and failures
still stop. The queue shows current-window/cumulative usage and the actual stop message,
plus grouping explanations for newly instrumented response jobs. See
[continuous windows](coordinated-workflow.md#continuous-work-windows-and-processing-diagnostics-2026-11-06).
The dedicated fixture browser check is `npx tsx src/web/question-batch-browser-check.ts`
(also a post-browser runner); its mobile screenshot is `.reqwizit-state/browser-question-batch-mobile.png`.
The shared-answer fixture browser check is `npx tsx src/web/answer-group-browser-check.ts`
(also a post-browser runner); its mobile screenshot is `.reqwizit-state/browser-shared-answers-mobile.png`.
See [workflow details](coordinated-workflow.md#save-first-answer-collection-2026-11-06).

## Bounded change-review progress (2026-11-04)

Size-blocked source-backed checks now resume through exact evidence batches and a
separate joint verdict under Continue specification. The queue displays saved batch
count and explicitly says a joint verdict is still required. Local batch results do
not mark findings current. Pause/reload retains accepted batches, the immutable source
ledger, earlier lookups and charged attempts; continuing retries only the unfinished
stage. Final joint source requests replace their bounded body window while retaining
every batch checkpoint. No startup inference, silent reassessment, confidence/date
change or extra workflow grant is introduced. See the
[migration and qualification ledger](migrations.md#bounded-change-review-batches-and-joint-verdict-2026-11-04).

`npm run test:browser` also runs the v2 and new v3 post-browser checks. The dedicated
`src/web/definition-change-batches-browser-check.ts` uses a deterministic adapter to
exercise size-triggered adoption, saved batch progress, owned Pause, charged retry,
reload without inference, no replay of completed stages and joint-only currentness.
Its mobile screenshot is `.reqwizit-state/browser-definition-change-batches-mobile.png`.
All default/browser-post runners passed for this slice; they do not qualify live model
reasoning. Build the UI before running `npm run posttest:browser` independently.

## Resumable source-backed change checks (2026-11-04)

Change checks can request exact missing original evidence through app-owned lookups
before the nine-finding verdict. The queue shows accepted lookup count separately
from unfinished request attempts; neither is a completion claim or provider billing
total. Pause/reload and explicit Continue retain loaded whole sources and current
question/answer units without reissuing accepted lookups. A validated unaffected
verdict retains original findings/date; actual effects or uncertainty still need
review. A global answer can therefore initially show pending checks in many areas.
Oversized joint evidence pauses with its lookup saved, never silently truncated.

The fixture browser checks source request/body delivery, visible saved lookup,
owned Pause during the later request, reload with no automatic inference, charged
retry without repeating the lookup, retained original findings, current-after-verdict
status, no full unaffected-area reassessment, and mobile layout. No live model calls
or real-project semantic effectiveness are qualified. See the
[upgrade/verification ledger](migrations.md#source-backed-resumable-change-checks-2026-11-04).

## Decision change-impact checks (2026-11-04)

Continue specification now checks eligible new answers against saved findings
before deeper review, under its existing permission/usage limits. Processing & queue
shows **Checking the effect of your new decisions**, saved pending reviews, and
**Current—changes checked** for unaffected areas. Original findings and dates are
retained; affected/uncertain areas still require full evidence review. See
[coverage and eligibility](definition-coverage.md#check-decision-impact-before-repeating-completed-reviews-2026-11-04).

`npx tsx src/web/definition-change-browser-check.ts` passed with a deterministic
adapter: explicit Continue, Pause cancellation, charged retry, unaffected reuse,
reload without inference, and mobile overflow checks. It runs as `posttest:browser`.
Screenshot: `.reqwizit-state/browser-definition-change-mobile.png` (generated).
This does not establish live semantic accuracy or desktop release qualification.
The full `npm run test:browser` suite (including this postcheck) and the separate
coordinated-workflow browser runner also passed on the final implementation.

## Waiting questions and retained work (2026-11-03)

**Processing & queue → Saved work and waiting decisions** separates waiting reviews
from current, impact-review-needed, unfinished and not-started evidence reviews.
Open the lazy details to see original saved review revisions, accepted checkpoint
steps and the exact decisions an area waits for. Reading the view starts nothing.
Only definition evidence reviews outside a question's recorded dependency/provenance
scope may continue under already-granted permission; global/unclear decisions and
pending approvals/input issues still hold all reviews. This is not permission to
skip verification or infer answers. See [coordinated workflow](coordinated-workflow.md#question-scoped-review-scheduling-2026-11-03).

`npm run test:browser:workflow-schedule` exercises real Continue controls with a
deterministic adapter: Billing review proceeds while Reports waits, its partial
steps remain visible, and reload/server restart neither dispatches extra calls nor
renews consent. Desktop/mobile checks include the lazy waiting-question details.
Screenshot: `.reqwizit-state/browser-workflow-schedule-mobile.png` (inspected).
The runner is included in `npm run test:browser`; it makes no live model calls.

## Saved assessment collection after answers (2026-11-03)

Eligible staged Continue specification/Refresh follow-ups retain a verified original
assessment as their starting draft, collect every changed record and then check all
current evidence. The queue identifies the original revision and number of changed
records near the top, including after Pause/reload. This avoids duplicate unchanged
collection, not full verification; original findings are not erased or automatically
declared current. Incompatible scope/interpretation, removed evidence or unavailable
origins still require complete collection with saved history retained. See
[compatibility](migrations.md#saved-collection-baseline-with-complete-current-verification-2026-11-03)
and [remaining workflow work](workflow-resilience.md).

`npm run test:browser:definition-baseline` runs the deterministic desktop/mobile
Pause/reload/explicit-resume flow, checks original findings and full verification,
and asserts change collection is not repeated. It is included in `test:browser`.
Screenshot: `.reqwizit-state/browser-definition-baseline-mobile.png`. No model calls.

The focused npm command also runs the script with `--unfinished`: a first partial review receives a new
answer, retains its completed original collection and reads only pending records.
Pause/reload/resume verifies that no accepted collection repeats. Its queue notice
explicitly calls the findings provisional. Screenshot:
`.reqwizit-state/browser-definition-unfinished-mobile.png` (inspected on mobile).

## Recalling cited evidence after linked pages (2026-11-03)

A retained original check following completed linked-answer pages can now reload
previously read, cited exact question/current-answer pairs named through the blocked
records' exact relationships, without requiring prior dimension splitting. This is
the existing bounded recall path, not a new answer or a precedence decision. Original
page responses, lookup receipts and spent attempts remain saved; restart waits for
explicit Continue specification. See
[compatibility and checks](migrations.md#exact-recall-after-linked-pages-without-dimension-splitting-2026-11-03).

## Combined oversized draft and linked graph (2026-11-03)

Linked-answer page planning now falls back to complete selected-dimension sizing
when a whole pair cannot fit beside all nine saved findings. It retains the old
full-draft packing whenever possible. Evidence and findings are never shortened;
all pairs and dimensions remain scheduled, followed by the original evidence check.
Saved stage progress, charged cancellation/retry, portable continuation and explicit
restart consent are unchanged. The reproduced 291-stage checkpoint now fits its
first request at 82,269 characters; this is local packing verification, not completed
AI review. See [compatibility and qualification](migrations.md#combined-linked-page-and-dimension-sizing-2026-11-03).

## Faster local assessment validation (2026-11-03)

Schedule projection indexes active boundaries, and response validation caches only
immutable calculations during that synchronous read. Visible review steps, context
bytes, citations, failed attempts and model consent are unchanged; no verification is
skipped. A same-step historical lookup probe also retains the schedule from before
the load instead of using dimension splits created afterward. This preserves saved
root-only lookup receipts on resume. See
[compatibility and measured scope](migrations.md#indexed-replayvalidation-and-historical-bundle-probe-boundaries-2026-11-03).

Verification: type checking, 825 pretests plus 707 main tests, all 20 default browser
runners, a fresh desktop build/smoke check and the dedicated desktop startup check
passed. The paused real checkpoint's 283 stages replayed read-only in 72.8 seconds
with original evidence and one spent attempt retained. The staged desktop update is
ready; this does not qualify end-to-end live AI completion. No installer was rebuilt.

## Bounded exact evidence bundles (2026-11-03)

`src/web/definition-bundles-browser-check.ts` is the 20th default runner in
`npm run test:browser`. A curated eight-load blocked checkpoint exercises local
question/answer/approval enrichment with no extra lookup slots, charged Pause/reload/
retry, explicit continuation and final verification. Its screenshot is
`.reqwizit-state/browser-definition-evidence-bundles-mobile.png`. Fixture adapters
make no live calls. Exact-source text and original load receipts remain unchanged;
the browser fixture does not qualify real-project interpretation or completion.
See [compatibility and limits](migrations.md#bounded-exact-evidence-bundles-2026-11-03).

All 20 default browser runners passed, including the new bundle flow. Windows
desktop rebuild/full checks and dedicated startup checks passed after fresh quit
confirmation, using isolated data and no live inference.

## Versioned evidence capacity (2026-11-03)

Compatible definition continuation at the old capacity boundary can adopt a one-time
128-partition-per-phase policy after exact saved-history validation. Continue
specification and ordinary Refresh share this engine behavior; neither resets spent
attempts or bypasses request/failure limits. Old job receipts and evidence stay saved.
The separate 64 linked-page limit, 2,304-step ceiling, full-record contexts and final
indispensable joint checks remain. All 19 existing default browser runners passed;
the new 64-to-128 transition is additionally covered by service, reopen and portable
regressions, not a dedicated capacity browser fixture. See
[compatibility and limits](migrations.md#bounded-partition-capacity-upgrade-2026-11-03).

Windows desktop rebuild/full checks and dedicated startup checks also passed after
fresh quit confirmation, using isolated data and no live inference.

## Lease-safe local definition replay (2026-11-02)

Before model dispatch, staged definition continuation now reports
“Validating saved definition evidence · N / total saved stages checked.” This is
local history validation, not a new AI response or published coverage. Replay yields
between receipts so Pause and concurrent edits can be observed, and renews only a
still-live/current worker lease. Rendering-local caches avoid repeated schedule/pair
work without changing saved context hashes. All 19 browser runners, full Windows
desktop checks and dedicated startup checks passed after rebuilding with the app
explicitly quit. Read-only real-checkpoint replay took about 4m51s in verification;
live completion remains unqualified. See the
[compatibility ledger](migrations.md#cooperative-definition-replay-and-rendering-local-caches-2026-11-02).

## Supplemental evidence page continuation (2026-11-02)

`src/web/definition-supplemental-browser-check.ts` is now the 19th default runner in
`npm run test:browser`. All 19 default runners passed. Its flow uses a deterministic
adapter: eight
saved lookups remain charged, complete selected findings stay in each exact page,
Pause/reload does not automatically call the model, retry retains the interrupted
attempt, and completion requires the final exact joint reload. Mobile overflow checks
and `.reqwizit-state/browser-definition-supplemental-pages-mobile.png` are included.
This fixture is not live-model or real-project completion qualification. See
[paging behavior](definition-coverage.md#bounded-evidence-pages-inside-one-unfinished-check-2026-11-02).

The corresponding Windows desktop rebuild, full desktop checks and dedicated startup
checks passed after explicit quit confirmation, with isolated data and no live inference.

The live Processing & queue summary names the area from the running definition
assessment (for example, “Checking how clearly ‘Awards & achievements’ is defined…”),
not the area currently browsed. If its title is unavailable, the saved area ID remains
visible. This is display-only; saved evidence, work and compatibility are unchanged.
The queue-header Continue shortcut also uses the same continuous consent as the main
button. Type checking, 13 queue tests, all 18 default browser runners, a focused
desktop/mobile area-label check and Windows desktop checks passed. The desktop build
was retried successfully after the still-running app was fully quit; no live inference
or real project writes were used for verification.

## Continuous specification runs (2026-11-01)

**Continue specification** now explicitly runs without an overall eight-request or
five-minute cutoff. Ongoing requests consume AI-plan usage; Pause specification workflow
stops and saves progress. Completion, decisions, genuine blockers, failed attempts and
per-request timeouts still stop/wait normally. Saved assessment calls are reused, not
repeated. Earlier bounded grants retain their old limits until the next Continue;
restarting the app does not automatically resume either kind of grant. See
[workflow consent](coordinated-workflow.md#continuous-continue-specification-2026-11-01).

## Continue specification and saved label-loop recovery (2026-11-01)

**Continue specification** now reaches the compatible reference-policy upgrade instead
of merely repeating an eligible old saved evidence blocker. The review still uses its
saved stages and attempts and the coordinator's existing bounded AI grant. It does not
silently authorize an extra failed-step request. Evidence-problem guidance now names
both Continue specification and ordinary Refresh; use Refresh's existing confirmation
if an exhausted step needs one additional request. This is shared-engine routing, not
a new UI control, setting or stored format. See [the coordinator guide](coordinated-workflow.md).

## Evidence problems are not clarification decisions (2026-10-31)

Specification separates **Review evidence problems — not product decisions** from
**Needs your decision**. A typed evidence/technical failure, or a proven saved
request-local label loop, explains that original answers remain saved and directs
the user to Overall progress's ordinary Refresh action. It does not offer another
Clarify in Design action or a form asking the user to resupply an app-owned record.
Older unclassified findings are not silently reclassified from their prose alone;
explicit product-decision blockers still support normal clarification.

Manual and automatic question preparation refuse recognized evidence issues without
a model call or another job. Saved clarification results, including zero-question
results, remain historical evidence, not proof that the underlying lookup was fixed.
Staged assessment's new stable-label protocol and narrow explicit upgrade path are
documented in [definition coverage](definition-coverage.md).

Verification: 1,429 deterministic tests, all 18 default browser runners, final focused
Specification and both refresh-scope runners, continuous-definition browser checks,
type checking, UI/desktop build and Windows Electron checks passed. The technical
lookup fixture verifies a zero decision count, retained evidence, reload/mobile
display and authenticated refusal with no new job or AI request. Screenshot reviewed;
no live project writes or model calls. See definition coverage for the transient
concurrent-build geometry rerun and remaining live-qualification boundary.

## Refresh resumes saved work in place (2026-10-31)

Feature-specific **Refresh definition** and whole-project **Refresh definition coverage**
both resume saved assessment work; there is no separate Continue workflow. If a review
has exhausted its failed-request allowance, its permission prompt appears immediately
below the button clicked, not elsewhere in Overall progress. The prompt scrolls into
view and receives keyboard focus. **Allow one request and refresh** confirms the usage
and starts the selected scope immediately. **Cancel** returns focus to that Refresh
button; closing or reloading does not grant permission or start work. Selecting another
scope replaces the prompt, never accumulating hidden grants.

The existing one-extra-request limit, server-side revision/area/job checks and saved
attempt accounting are unchanged. This is transient UI only; no data migration or
automatic retries on startup. Browser fixtures cover desktop/mobile adjacency and
visibility, keyboard focus, cancellation, scope switching and both feature-specific
and whole-project dispatch without live AI calls. They also verify ordinary Refresh
immediately resumes a non-exhausted feature without inheriting another feature's
pending permission prompt.

Verification: all 1,421 deterministic tests, type checking, UI build and both focused
refresh browser modes passed; desktop/mobile screenshots were inspected. The first
default-browser-suite run hit the command harness's two-minute timeout; the uncapped
rerun passed all 18 default runners. No live model calls or writes to the user's
project were made. Desktop packaging was not rerun for this renderer-only follow-up.

## Simpler progress and optional assessment tools (2026-10-31)

Layout follow-up: all progress/advanced-tool accordions, including section-wrapped inspectors,
use one fixed 8px CSS chevron and consistent summary typography/spacing instead of mixing native
markers and font-sized triangles. Keyboard toggling rotates the same indicator; focus outlines
remain visible. Native desktop header spacing reserves the title bar once, without a relative
offset that can push the header down and overlap content. No saved state or consent rules change.

Follow-up verification: the full 1,418-test suite and all 18 browser runners were rerun and
passed, along with type checking, UI/desktop build, full Windows Electron checks and diff check.
New checks compare all five advanced accordions' marker dimensions/typography at desktop/mobile
widths and exercise keyboard open/close rotation. Electron checks compare actual title-bar/header/
content bounds at normal/maximized/restored sizes and enlarged text; the corrected header and
accordion screenshots were inspected. No live calls or project-data changes were made.

The Progress tab starts with the three consistently styled score breakdowns, followed by
the ordinary definition-refresh action and supporting status. Recovery, change inspection,
original-source inspection and scoped/mixed experiments are not embedded in the tab.
Open **Settings → Project settings → Advanced assessment tools → Open advanced assessment tools**
for optional history/recovery and separately grouped experiments. These are not normal workflow
steps; use **Progress → Refresh definition coverage** for everyday review. Calculations,
saved work, source verification, AI consent and apply permissions are unchanged.

The mixed experiment explains an empty source page instead of displaying nine empty selectors.
Older assessments can remain valid without the original publication/scoped records required
by this experiment. Missing options are never fabricated or backfilled; no reset/repeated model
call is required just to populate menus. Partial pages mark source-less dimensions disabled;
older-page navigation is retained. Consent/start stays out of the way until a selection or saved
task exists; saved review/apply controls are behind **Saved experimental reviews**.

Browser boot includes visible interface/project-list/selected-project loading states. The
desktop additionally has a pre-backend [startup splash](desktop.md#visible-startup-2026-10-31).
No personal project data or live AI calls were used for this UI change. Earlier sections below
describe their original entry points; all advanced inspectors now live in Settings.

Verification: **1,418** deterministic tests (713 pretests + 705 main), type checking, UI
build and all **18** default browser runners passed. Additional impact/storage-order browser
checks passed after their navigation updates. A new fixture exercises initial loading, the
clean three-stage breakdown and an older assessment with no eligible source records, preserving
its project/execution/jobs without AI calls or writes. Mobile screenshots were inspected;
the existing non-blocking bundle-size warning remains. Full Electron and isolated blocked-store
startup checks also passed; large real-project startup duration remains unmeasured.

## Reviewed mixed findings and explicit apply (2026-10-31)

The mixed inspector now offers **Preview mixed findings for review**, a separate content
acknowledgement and **Save reviewed mixed findings**. **Load saved mixed reviews** reads bounded
immutable history. A saved review separately offers **Check mixed apply eligibility**, fresh
unchecked consent and **Apply reviewed mixed findings**. Apply updates only the area's assessment
with low confidence, exact original findings/dates and complete scoped concerns; valid
implementation reuse is retained. It starts no AI, approvals, planning or coding. Failed/lost
responses require explicit history/receipt inspection, not write replay; concurrent edits
invalidate the old plan. See [publication, upgrade and test boundaries](definition-mixed-publication.md).

Verification: 1,416 deterministic tests, type checking/UI build and all 17 browser runners
passed, including normal mixed publication, pre/post-commit response loss and concurrent edits.
No live inference was used; semantic quality, effective tool enforcement and automatic skips
remain unqualified.

## Mixed-review browser workflow (2026-10-31)

**Overall progress → Check mixed original findings (pilot)** now provides explicit bounded
ordinary/scoped source pages, one exact selection per dimension, complete nine-finding preview,
status-first fresh one-request consent, selected-provider start, reload/status, exact-owned Stop
and ambiguous-response inspection without write replay. Completed judgments and explicit original
witness inspection retain separate original dates, complete concerns and conflicts. No assessment
save/apply was available in this earlier browser slice; later separate controls now provide
reviewed-content history and explicit assessment-only apply. See [controls, compatibility and tests](definition-mixed-browser.md).

Verification: 1,400 deterministic tests, type checking, UI build and all 16 browser runners
passed; the dedicated mixed browser rerun passed after final source-preview/saved-selection
hardening. No live calls. The existing bundle-size warning remains non-blocking.

## In-process mixed task boundary (2026-10-30)

At this earlier task boundary the durable mixed pilot was implemented under SQLite 22, with no browser
start/status/Stop/apply route. Browser snapshots keep ordinary coverage baselines, Logs label
its jobs **Mixed finding check**, and generic discovery Resume excludes them. Opening a
workspace never dispatches it. Provider/browser integration and explicit apply remain separate.
The later [provider bridge](definition-mixed-providers.md) enables explicit in-process selected
OpenCode/direct dispatch, not automatic browser work. See [verified task versus future controls](definition-mixed-execution.md).

Task-slice regressions: type check, 1,374 deterministic tests, UI build and all fifteen default
browser runners passed. New API checks preserve the ordinary coverage baseline while a
completed mixed task stays local evidence. No new controls or live model calls were exercised.

## Mixed-source assessment reader (2026-10-30)

Overall progress can display the new mixed-source assessment representation, distinguishing
ordinary publication dates, original scoped reply/input dates, recovery completion dates,
wrapper revision and consistency response date. It retains full original scoped concerns,
escaped output, conservative low confidence and an explicit no-independent-authentication/
approval warning. This earlier reader slice did not enable mixed task/start/apply controls. The reader is qualified
with a curated fixture and zero inference, not a real publication.

SQLite 20→21 is a reader-only forward boundary; conditional portable state format 3 protects
current/historical mixed origins. Existing unmarked and combined data remain unchanged.
`npm run test:browser:mixed-reader` covers reader dates/concerns/freshness/reload/mobile; it
is now the fifteenth default browser runner. See [format and unfinished apply gates](definition-mixed-assessment.md).

Verification: type check, 1,359 deterministic tests, UI build, the focused reader browser and
all fifteen default browser runners passed. This verifies display/compatibility with curated
declarations, not a mixed publisher or authenticated source worker. No live calls in this slice.

## Scoped review browser pilot (2026-10-30)

**Overall progress → Review selected definition dimensions (pilot)** exposes a separate
explicit action. Choose an area/output dimensions, **Check saved scoped task**, then give
fresh one-request consent before **Start scoped review**. The packet retains complete
captured project evidence, not just the selected categories. The existing selected
OpenCode/direct connection is used without fallback; live quality/tool enforcement remains
unqualified. Opening controls or reading status never starts inference.

Results show dated checks, uncertainty and cross-dimensional concerns as plain text.
**Load latest scoped review** explicitly loads/polls a saved live task after reload;
**Stop scoped review** targets only the exact worker owned by this app queue. Other
instances/expired leases can be inspected but are not claimed or stopped. Closing controls
stops polling, not work. An uncertain start response locks out further starts until
**Check saved scoped task** resolves the frozen attempted request; no write is replayed.
Repeating a confirmed exact request can reuse completed work or a saved valid reply without
another AI call; a failed attempt without a reply requires fresh consent.

This browser pilot introduced no saved format; views stay transport-only format 1. The later
mixed-source reader uses SQLite 21. Jobs never replace the ordinary
coverage baseline or appear as generic discovery Resume. Results cannot publish assessments,
approve product choices or authorize skips/coding; portable continuation excludes them.
See [pilot boundaries and qualification limits](definition-scope-pilot.md).

`npm run test:browser:definition-scope` uses a deterministic adapter, not live inference.
The default browser aggregate now includes this fourteenth runner. Mobile screenshot:
`.reqwizit-state/browser-definition-scope-mobile.png`.

## Reviewed-combination usage inspection (2026-10-30)

**Inspect joint-check request usage** now includes separate bounded local-review and
dated publication-receipt counts. Export format 2 contains only whitelist metadata and
window-local labels; the task and review windows each cap at twenty. Repeated saves/
applies do not inflate publication counts. Unknown evidence stays unknown, and neither
these counts nor the no-AI apply path establish requests/money saved. Loading remains
explicit and starts no work. See [report semantics and compatibility](definition-joint-usage.md).

## Combined assessment reader compatibility (2026-10-30)

The assessment reader now preserves an optional combined-provenance representation and
shows individual original review dates separately from the wrapper version. Marked data
uses an extra conservative project-evidence freshness guard. SQLite 17→18 and conditional
portable state format 2 prevent older readers from silently losing those origins; normal
unmarked exports stay format 1. A separate saved-review eligibility check and explicit
confirmation now apply exact findings with low confidence and no AI calls/product approvals;
SQLite 18→19 preserves valid implementation work through exact assessment-only revisions.
Response-recovery and confirmation-race variants are part of the default browser aggregate:
`npm run test:browser:definition-combination-recovery` and
`npm run test:browser:definition-combination-race`. They check explicit receipt recovery,
fresh unchecked consent after a pre-commit failure, no write replay after an ambiguous
commit, and rejection of real product edits after confirmation. Receipt responses are
bound to all exact request identities. These add no automatic skips or AI calls.
The reader browser check uses a curated fixture only, not an enabled publication workflow:
`npm run test:browser:combined-assessment-reader`. See [scope and remaining gates](combined-assessment-format.md).

## Save reviewed combined contents locally (2026-10-30)

After an exact combined-finding preview, separately acknowledge **I reviewed these exact
contents; save local review evidence only**, then **Save reviewed combination**. SQLite
16→17 retains an immutable machine-local record and one Activity entry, atomically and
idempotently. Save re-verifies tokens/source witnesses, blocks live workers and makes no
AI call. It changes no current assessment, score, original date, project revision, plan,
approval, grant or portable specification. **Saved reviewed combinations** explicitly
loads bounded history and reopens dated contents after reload/edits; no automatic replay.
The baseline comparison is labelled at review time, never presented as current proof.
See [boundaries, upgrade and recovery](definition-combination-reviews.md).

## Exact combined finding preview (2026-10-30)

After explicitly loading a completed model-supported joint check in **Overall progress →
Inspect original finding sources**, **Preview combined original findings** re-verifies
that exact check/root/source provenance and shows all nine complete originals beside
current saved finding content. It is a separate no-AI local read, not a Save operation.
Original text/status/evidence IDs/dates remain exact; missing current findings stay
missing, ambiguity/unproved sources block and current changes date the preview. No
automatic read/retry occurs on polling/reload, and no score/confidence/assessment/grant
changes. See [scope and limits](definition-combination-preview.md).
Focused browser: `npm run test:browser:definition-combination` (also in the default suite).

## Explicit joint finding check (2026-10-30)

Accepted actions identify new attempts versus completed-result reuse or saved-reply
recovery. **Inspect joint-check request usage → Load joint-check usage** explicitly
loads a bounded metadata-only snapshot; download exports that already-loaded report.
No automatic report read or model call occurs. Unknown/partial older measurements are
not zeros; adapter attempts are not provider billing or requests saved. See [report
privacy, measurement boundary and limits](definition-joint-usage.md).

After comparing all nine original sources with matching inputs in **Overall progress →
Inspect original finding sources**, explicitly confirm the one-request allowance and
choose **Check selected findings together**. This is separate from provenance inspection,
Continue specification, assessments and coding. It changes no finding/score/approval.
Completed equivalent checks and saved valid responses are reused without another model
request; unproved sources block rather than silently retry. If no valid reply was saved,
another confirmed attempt can spend one more request without erasing earlier spending.

The view shows saved verdicts/conflicts as dated local model judgement, never formal
consistency, readiness or permission to publish/skip calls. Stop targets the exact owned
task; closing/reloading does not restart it. **Load saved joint check** is an explicit
local read after reload; **Use this saved combination** separately selects matching
saved inputs before new consent. Only an explicitly started/loaded live task polls its
status. Changes date the result and disable continuation under old tokens. There is no
automatic coordination or follow-up work. See [scope and recovery](definition-joint-review.md).
Focused browser command: `npm run test:browser:definition-joint` (also in the default suite).

## Original finding provenance inspection (2026-10-30)

**Overall progress → Inspect original finding sources** exposes explicit local source
loading and per-dimension original-review selection. Opening/selecting performs no
history request; **Load saved sources** reads up to six verified local certificate
records, and **Compare selected origins** separately compares the chosen original
whole-area guards. Original dates/jobs/identities remain distinct. Missing older
certificates do not invalidate saved reviews. Loading another page clears selections;
there is no automatic replay after polling/reload or concurrent changes. Stale results
are dated, including equal-numbered replacement. No AI, restoration, score refresh,
joint-consistency proof, skip permission or mixed publication is provided by inspection.
The separate confirmed joint action above can record model judgement only. See
[scope and limits](definition-finding-origins.md#browser-inspection).
Focused check: `npm run test:browser:definition-sources`, also in `npm run test:browser`.

## Consolidated-flow regression checks (2026-10-29)

The default `npm run test:browser` now passes beyond its former Project map blocker,
covering the current Specification/Implement/progress/Settings/Logs destinations.
It includes explicit missing-assessment recovery and review-draft regression runners.
`npm run test:browser:review-drafts` isolates notes, change-request drafts and newly
opened forms remaining visible when polling updates their supporting evidence. Editing
or opening Request changes pins the current card without queuing a decision or model
call. Portable browser checks repeat checkpoint busy/ready cycles to ensure stale
disabled controls do not accumulate. Saved evidence, authority and budgets are unchanged.
See [qualification details](workspace-navigation.md#default-aggregate-qualified-2026-10-29).

Missing definition reviews from older versions can be previewed and explicitly
restored under **Overall progress → Recover missing saved assessments**. Opening the
controls makes no history request or model call. Existing results are never replaced;
recovery-only revisions preserve valid saved implementation work without rewriting
original plans, code findings or delivery evidence. Already outdated work stays outdated.
See [recovery guidance and current limits](assessment-history-recovery.md).

## Prepare implementation, then build explicitly (2026-10-29)

Implement separates **Prepare implementation** (Check progress, Prepare plan, Check
options, plan review and settings) from **Build and verify** (Start/Resume implementation
or Verify delivery). Opening the view performs metadata inspection, not code assessment,
verification commands, plan generation or coding. Already authorized work can continue.

Use Check progress when code already exists; it follows the selected feature and can
verify main with configured commands. Prepare plan remains explicit and project-wide
over approved requirements. A new repository can proceed directly to planning after
setup. Current approved plans need not be regenerated; older proposals/paused work
retain their existing review and continuation rules. Frozen runs keep their saved
scope. This grouping changes neither permissions nor valid saved evidence. See
[implementation guidance](implementation-workspace.md#preparation-versus-building-2026-10-29)
and [compatibility](migrations.md#separate-implementation-preparation-from-builddelivery-2026-10-29).

## Specification actions and processing permissions (2026-10-29)

**Continue specification** is the renamed coordinated action, not permission to plan
or code. Opening its explanation while coordination is off still makes no requests;
explicit continuation retains the eight-request/five-active-minute grant. Existing
scoped saved-response, clarification and refinement recovery shortcuts remain.

Use **Design → More actions → Discover missing decisions** for scoped exploration and
its Questions ready target. Use **Specification → More actions → Improve requirements**
for wording/overlap cleanup (formerly Refine requirements). Both disclosures open
without inference; explicit tasks keep their own scope and usage limits. The queue's
Advanced actions disclosure is also now called More actions. Keyboard targets and
44px disclosure/task controls are retained on mobile.

**Settings → Project settings → Processing permissions** groups the existing controls:
coordinated specification work, automatically processing saved inputs, and automatic
definition updates. The saved-input preference applies across projects in this browser;
workflow/definition settings are project-local on this machine. Coordination makes
the separate preferences inactive without changing them. **Use separate task settings**
restores their applicability, not an all-manual mode; existing pauses/restart gates
still apply. Original input flags, opt-outs, limits and separate research/coding
permissions are unchanged. Earlier names in dated descriptions/logs below refer to
these same operations. See [compatibility](migrations.md#specification-controls-and-processing-permission-grouping-2026-10-29).

**Manual processing** is now a separate project-local choice on this computer.
Select the radio and **Save processing mode** explicitly; inspection/selection starts
no work. Stop active tasks first. It holds automatic saved-response follow-up,
definition maintenance and future coordinator wake-ups without changing the browser-wide
`reqwizit-auto` preference, original response flags, opt-ins, checks or spent allowance.
Plain approvals still complete through local checks without AI. Explicit processing
and **Continue specification** remain available; only already-saved responses are
included, and a coordinated run needs explicit continuation after its next decision
or pause. Returning to **Keep existing permissions** leaves the queue, coordinator and
maintenance paused; it does not renew allowance or restart them. Other projects,
research, scans, implementation preparation, coding and delivery consent remain separate.
The machine-local policy is not exported. See [upgrade compatibility](migrations.md#project-local-manual-processing-2026-10-29).
Focused deterministic browser check: `npm run test:browser:processing` (including
stale settings, reload, save-only input, retained preference and mobile layout).

**Guided processing** additionally offers a unified bounded specification mode.
New responses are eligible for coordination even when the separate browser preference
is off; older saved-only flags stay unchanged. Saving the mode starts no requests or
new allowance. **Continue specification** explicitly authorizes its shared eight-request/
five-active-minute limit. Later eligible responses can resume only the remainder in
that app session. Separate automatic response/maintenance workers stay held; Stop,
limits and restart require continuation. Mode switches pause all three workers without
erasing grants or original opt-ins. Explicit scoped tasks keep their own scope/limits,
and research/scans/planning/coding/delivery remain separate. The processing browser
command now runs both Manual and Guided checks. See [mode guidance](processing-permissions.md).

## Saved outcome and next step (2026-10-29)

**Last specification run → Original saved reviews retained** lists original review
revisions and finding counts when the same whole review matches both run-boundary
inputs. Later edits do not rewrite this dated evidence; older/unproved receipts report
unavailable rather than zero retained work. Inspection starts no calls and does not
prove skipped requests, resolved findings or intermediate-state validity.
`npm run test:browser:workflow` checks a zero-request pass retaining two reviews,
keyboard disclosure, later-change/reload preservation and incomplete-run omission.
See [upgrade compatibility](migrations.md#retained-definition-reviews-in-specification-runs-2026-10-29).

**Overall progress → Inspect changes since a definition review** adds an explicit
read-only finding comparison. Choose an area and **Compare saved inputs**; opening or
selecting starts no request. It separates changed linked records from wider-context
changes with unchanged citations. The latter never establishes independence: any
needed recheck still follows existing whole-area rules. Missing/mismatched/oversized
history stays unknown, not current. Original scores, findings, evidence and allowance
are unchanged. Results are version/content bound, including equal-numbered adoption;
polling only dates retained results, never replays inspection. See [finding impact](definition-finding-impact.md)
and `npm run test:browser:definition-impact` for bounds and focused verification.

New reviews remain current after storage-only object-property reordering. SQLite
12→13 repairs older keys only with a proved original raw snapshot, without a new
revision, inference, lost attempts or rewritten history. Real input changes still
date the review. `npm run test:browser:definition-order` constructs genuine v12-shaped
saved data and checks upgrade preservation, explicit inspection, changed-input
invalidation, reopen and mobile. Screenshot:
`.reqwizit-state/browser-definition-order-upgrade-mobile.png`. See
[upgrade limits](migrations.md#definition-storage-order-compatibility-2026-10-29), including
the unrepaired older-portable case where the raw original witness is missing.

**Processing & queue → Project workflow → Last specification run** now adds a durable
summary across all steps of the latest bounded coordinator worker pass, not just the
last mutation. It shows starting/ending revisions, reserved AI attempt count, outcomes
for jobs with attempts and net changes to decisions, requirements, questions, features,
research, refinement proposals and definition reviews. Intermediate edits may cancel
out; proposals are not approvals, and concurrent human edits are not attributed to AI.
Attempt reservations happen before dispatch and are not provider billing totals.
Existing current reviews remain available for reuse; the receipt does not claim a count
of requests saved. Current remaining work stays in the separately revision-labelled
summary below, not silently rewritten into the dated run.

Each worker pass has its own receipt, even when a later decision resumes the same
remaining allowance. A run stopped for a decision, limit, error or Stop is not proof of
specification completion. A missing ending summary after interruption/lease loss is
explicitly incomplete; no ending revision is reconstructed from today's project.
Old versions' runs have no fabricated receipts. Restart/inspection starts no calls.
All local receipts are retained, but this first UI shows only the latest; they are not
portable authority or a report covering manual tasks, implementation or multiple bursts.
The focused workflow browser check covers the summary, mobile and restart preservation.

**Processing & queue → Project workflow → Saved outcome and next step** combines
the latest locally recorded specification-change counts with current remaining work.
The change receipt and current status each show their own revision. Expand the receipt
for added/updated/removed record counts; proposals are not counted as approvals and
this is not an entire-run report. Activity retains the available detailed history.
Without local change history, the receipt remains explicitly unavailable.

The summary shows saved definition reviews still current, reviews needing updates or
an initial baseline, unfinished input, pending decisions and affected refinements/plans.
Definition counts cover active requirement/dependency areas and project-wide decisions.
Current reviews are available for reuse, not proof that a specific number of model
calls was saved or that every finding is resolved. The next-step explanation distinguishes
running work, saved-input issues, review blockers and explicit specification/planning/
coding actions. Reading it grants no allowance and starts no requests. Saved evidence
reconstructs the summary after restart. See [compatibility](migrations.md#revision-labelled-saved-outcome-summaries-2026-10-29).

## Organization changes and related saved work (2026-10-29)

Merging, splitting, restoring organization or explicitly retiring an area no longer
discards its saved definition findings. Archived-area findings remain dated evidence,
outside current coverage; new split areas still need their own reviews. Restoring an
old organization never undoes later human decisions. Its original assessments can be
reused only when the existing exact evidence checks match.

**Processing & queue → Project workflow → Related saved work** now explains pending
refinement and implementation-plan status: needs updating, needs your review,
unfinished or current. Plan explanations identify changed specification revision,
workspace or implementation settings. They do not start model calls, regenerate a
plan or approve coding. Use **Prepare plan** explicitly in Implement after resolving
setup issues; Continue project does not prepare or approve implementation plans.
Earlier versions' already removed assessments are not automatically recovered.
See [compatibility](migrations.md#organization-assessment-retention-and-related-artifact-explanations-2026-10-29).

## Visible definition follow-through (2026-10-29)

**Processing & queue → Project workflow → Definition reviews** distinguishes saved
current reviews, reviews needing an update and never-assessed areas. Expand **Areas
and saved review status** for names and explanations. These labels reconstruct from
saved evidence after restart; they neither start calls nor imply that current findings
are fully resolved. Enabled workflow controls remain in the drawer when the header
offers scoped saved-response processing.

Within existing authorized coordination, outdated reviews are updated before more
gap exploration, after saved input, required decisions and consistency checks. New
baseline reviews retain discovery-first ordering. Stop, failure, usage limits and
restart still preserve work and require the appropriate explicit continuation.
See [coordinated workflow](coordinated-workflow.md#definition-follow-through-2026-10-29)
and [remaining consolidation work](workflow-consolidation.md).

## Refinement preserves definition review evidence (2026-10-29)

Approving wording refinement or a pair resolution, or removing a duplicate, now
retains previous definition assessments rather than removing whole assessments that
cited changed requirements. Affected areas show **Assessment outdated**, not **Not
assessed**, and unchanged unrelated areas remain current. Changes to project-wide
rules can legitimately affect multiple areas. Original findings remain dated evidence,
not proof that replacement wording is fully defined. Use **Refresh definition coverage**
or the existing coordinated workflow to update affected reviews within its consent.

This does not yet add a unified automatic repair queue or restore assessments removed
by earlier app versions. See the [consolidation plan](workflow-consolidation.md) for
the staged follow-through/control work and [upgrade compatibility](migrations.md#preserve-definition-assessments-through-requirement-cleanup-2026-10-29).
An already running desktop/backend must be rebuilt/restarted to load this correction.

## Visible question-preparation feedback (2026-10-28)

**Prepare questions in Design** and explicit clarification continuation now move
focus and scroll to the Design clarification status. This also happens when an
unchanged saved result is reused: no new question or AI call is required just to
show feedback. Background polling does not steal focus. Refusals/errors remain
visible rather than being confined to a source card hidden by navigation.
The focused Specification browser regression covers new/no-question results,
repeated no-call reuse from a deep page and API rejection. There is no persisted
state or evidence-policy change; see [compatibility](migrations.md#reveal-the-explicit-design-clarification-outcome-2026-10-28).

## Large linked-evidence workflow packages (2026-10-28)

General discovery can recover otherwise unsplittable linked-evidence packages using
a **questions-only exact-record fallback**. Exact records are distributed across
saved read/check batches rather than pulling the entire linked chain into each
request. Original input and target records repeat. Nothing publishes until all
batches finish; this cannot propose requirements or approve decisions. Missing
evidence, an individually oversized record or an unsafe comparison can still block.
The two-minute local planner bound and evidence limits are unchanged.

A read-only preflight of the reported 51-blocker project selected an eligible
six-batch package in about 10 seconds without inference or database writes. This only
qualifies preparation of the first package, not live provider acceptance or
whole-project completion. Existing completed calls and interrupted stages remain
in their original protocols. See [compatibility and verification](migrations.md#questions-only-exact-record-workflow-fallback-2026-10-28).

## Continuous refinement and no-change results (2026-10-27)

**Refine requirements** continues automatically through its selected finite target
list, with no new whole-sweep request/time cap or periodic Continue confirmation.
The queue shows stage-level completed/total checks, model requests this run, wording
suggestions and unchanged requirements, plus the current requirement's evidence
read/check progress. Stop and existing individual-request/task failure safeguards
remain available. App restart never silently restarts model requests.

Large individual wording tasks still read every exact evidence batch. If the final
explicit draft proposes no changes, the task saves that outcome without a redundant
second model pass verifying an empty proposal. A later read can still propose changes;
then all frozen-draft checks are required before a suggestion publishes. Pair
comparisons retain their full verification, including distinct/no-change outcomes.
No evidence-selection or context-size rules are relaxed.

Logs distinguish **Finished—no wording changes needed** from a wording suggestion
ready for approval. New refinement jobs retain their own dispatched-request count,
excluding reused steps; older stage receipts supply a labelled lower bound where
available. Saved evidence counts are separate from requests made this run. Original
historical jobs are not rewritten. Compatible saved reads can finish on explicit
continuation without repeated calls, including zero-call no-change publication.
See [upgrade compatibility](migrations.md#no-change-refinement-completion-and-request-visibility-2026-10-27).

Verification: **964 tests passed** (`npm test`: 301 pretests + 663 main), along with
type checking, UI build, and both focused individual/pair refinement browser runners.
Tests cover all-read no-change completion, late proposals requiring the full check
pass, blocked/incomplete evidence, repeated startup, portable receipt preservation,
zero-call recovery of older saved reads, continuous multi-requirement runs and
per-job counts excluding inherited work. Browser checks cover live request counts,
saved stages, Stop/reload/continuation and mobile overflow. The aggregate browser
runner passed workspace layout/model selection, then stopped at its existing
obsolete **Project map** locator (`src/web/browser-check.ts:706`); later aggregate
checks were not reached. No live model calls or running personal-project writes
were performed. The already-running desktop process does not hot-load these changes;
desktop rebuild/update and explicit continuation remain separate, unperformed actions.

## Large individual refinement (2026-10-26)

An individual story/requirement refinement that exceeds the ordinary 144k context
limit now falls back to saved exact evidence batches. Its full wording and supporting
sources stay in every request; shared project/dependency constraints are read and
checked across batches. Nothing publishes early, and resulting wording still needs
approval. Small refinements keep the existing single-request path.

If paused, **Processing & queue → Continue refinement** resumes only that saved
requirement, using your AI allowance without repeating completed steps or starting
general discovery. Reload/restart makes no requests. Progress counts survive reopen
and portable continuation. Changed evidence rejects saved continuation; explicitly
run Refine again for a fresh review of the changed material. Indivisible target
evidence, conflicting checks and exhausted step allowances remain explicit blockers.
Pair overlap/resolution tasks now also use saved exact batches under a separate
pair policy. Both stories, all support and any triggering human response remain
exact in every request; **Continue refinement** resumes only that saved comparison,
not general discovery or the full Refine sweep. Outcomes retain normal resolution
rules and require every batch's verification before a proposal/question publishes.
The reported 148,329-character pair snapshot passed read-only size preparation in
9 batches; actual live-provider completion remains unverified. See
[pair upgrade compatibility](migrations.md#oversized-pair-resolution-refinement-continuation-2026-10-26) and
[upgrade compatibility](migrations.md#oversized-individual-refinement-continuation-2026-10-26).

## Resolve assessment findings in Specification (2026-10-25)

**Blocked saved-response follow-up:** you can use **Clarify in Design** directly
when related human input is already recorded, even if its AI follow-up hit a size
limit. Those exact sources are included and an older finding remains a dated
hypothesis; the failed/pending response is not marked complete. Unrelated saved
responses no longer block this action. Relevant input that is still unapplied or
conflicted must be recorded/resolved first. Do not delete or resubmit saved answers
to clear the gate. See [size/gate recovery](discovery-efficiency.md#saved-inputclarification-dead-end-recovery-2026-10-25).

Partial/needs-review assessment categories are **not individual human input tasks**.
The initial projection of every category into **Needs your decision** produced a
misleading large correction backlog and has been removed. Saved assessments, scores,
answers, manually submitted clarifications and review history remain unchanged.

Definition refresh now automatically prepares Design questions for unresolved area
findings after the selected reviews finish. It reuses completed question/no-question
results; a stopped or failed matching attempt requires explicit continuation, not an
automatic retry. No calls start on render, reload or app startup. Review-triggered
preparation uses additional AI allowance and does not change requirements or start coding.
Ordinary queue reviews that publish assessments also prepare questions; completed,
unpaused automatic-maintenance rounds do the same. Coordinated workflow keeps its own
bounded orchestration. **Process saved responses only** stays within selected input;
the saved-response conflict follow-up below is a related questions-only exception.
Related unfinished human input takes priority over automatic question preparation.

Verification (2026-10-27): `npm run check`, `npm test` (316 pretests + 665 main
tests), UI build and the focused `specification-browser-check.ts` passed using
deterministic adapters, including automatic question appearance without Clarify.
An additional focused 62-test run passed after the continuous lease/time test was
strengthened. `npm run test:browser` passed layout/model-selection checks but stopped
at an obsolete **Project map** tab reference in `browser-check.ts:706`; the full
browser sequence is not qualified. The separate epic-review browser check likewise
stops at its obsolete **Project map** selector (`epic-review-browser-check.ts:122`).
No live model calls were made.

### Saved-response conflicts become Design questions (2026-10-28)

**Reused results and earlier failures:** when **Clarify in Design** reuses a current
completed result, Design and Processing & queue now say **Saved clarification result
reused** and **No new AI request was made**. A separate prior discovery/planning
failure is labelled as an earlier task rather than shown as this clarification's
outcome. Its diagnostic and logs remain available, and its package blockers are not
resolved. The local result notice expires when a new job/revision/project arrives;
saved-input and active-work status still take priority. No new job, model call,
approval or data migration is introduced. See
[UI compatibility](migrations.md#reused-clarification-ui-outcome-attribution-2026-10-28).

Verification for this UI correction: `npm test` passed (337 pretests + 667 main
tests), type check, UI build and 11 queue-activity tests passed. The Specification
browser check reproducing no-call reuse after an unrelated planner failure passed.
The full browser command again passed layout/model selection, then stopped at the
known obsolete **Project map** selector in `browser-check.ts:706`; later full-suite
checks were not reached. Existing bundle-size and React list-key warnings remain.

**Older frozen rationale:** new instructions to keep workflow commentary out of
rationale apply to newly written drafts, not retroactively to saved wording that
checks cannot rewrite. The original prose remains dated AI explanation; it does
not become human authority or a product rule. Factual and authorization checks
still apply. **Process saved responses only** can recheck an affected older v1
rejection once under compatible instructions, retaining the unchanged draft,
completed clarification/reads and spent attempts. It neither cleans up the rationale
silently nor approves the product rule. See
[authoring compatibility](migrations.md#non-retroactive-saved-draft-authoring-guidance-2026-10-28).

**Verification scope:** checking another evidence batch no longer presents its local
target list as the complete staged permission list. Original structural eligibility
is kept distinct from detailed evidence and human intent. Corrective checks receive
the original rejection as dated AI context; future drafts are told to keep workflow
arguments out of product rationale. An affected older failed check can be rechecked
once on **Process saved responses only**, without rewriting its frozen draft,
repeating clarification/reads or resetting spent attempts. A renewed semantic
rejection still stops; recovery is not approval. See
[verification compatibility](migrations.md#staged-verification-scope-and-dated-rejection-context-2026-10-28).

**Evidence-loading continuation:** successful requests for additional exact records
no longer consume the finite failed-attempt allowance. A step can keep loading new
linked evidence and then finish its draft/verdict, rather than stopping after four
useful reads. Duplicate/unknown evidence requests and malformed/failed calls still
spend the original finite allowance; context, receipt and cancellation bounds remain.
After updating the backend, **Continue clarification** reuses an older stopped
ledger's exact reads and completed steps. It does not restart question generation
or reset failure history. See [evidence-progress compatibility](migrations.md#clarification-evidence-progress-accounting-2026-10-28).

Staged follow-up distinguishes **evidence pins** from **current-input authority**.
A later answer added to resolve a saved-response blocker stays available for exact
comparison, but its own queued follow-up owns changes requiring that answer. The
original response's prompt/schema now advertise only its actual authorized input,
matching publication validation. Existing reads and spent attempts survive retry;
this correction does not grant more requests or repeat completed clarification.
See [authority compatibility](migrations.md#separate-staged-evidence-pins-from-input-authorization-2026-10-28).

**Completed-draft citation recovery:** an older fully checked draft can accidentally
mix the current answer and historical confirmation in its update-authorization
citations. **Process saved responses only** now reuses the checked draft without
model calls when the only extra citations are confirmations already retained on
the target and reviewed as evidence. Checked wording and original receipts remain
unchanged; only the current concrete input authorizes publication. Other invalid
citations still fail closed. New drafts reject this mistake before batch checks.
See [citation compatibility](migrations.md#checked-saved-response-authorization-citation-projection-2026-10-28).

**No-question recovery:** completed question preparation can conclude that no new
human choice is established while the saved response still has a rejected draft.
That outcome now permits one bounded corrective draft review, rather than replaying
the old rejection forever. It reuses the completed clarification and original reads,
checks the exact human evidence behind the rejection, and independently verifies the
corrected frozen draft against every original batch. A no-question summary is not
treated as human authority or approval. A genuinely unresolved conflict remains
blocked; unchanged correction cannot restart endlessly or silently gain allowance.
Newly completed clarification can continue the original response in the same manual
action. An older completed no-question result is reused on **Process saved responses
only**, without repeating question generation. Original input, rejected receipts,
history and the paused coordinator settings remain intact. See
[correction compatibility](migrations.md#no-question-clarification-to-bounded-corrective-draft-review-2026-10-28).

Verification: `npm test` passed (326 pretests + 666 main tests), type check and UI
build passed, and the focused 36-test saved-response/diagnostics suite passed after
the final provenance checks. The Specification browser check now exercises both
question-needed and no-question → correction → verified completion with the
coordinator enabled/paused, and passed on a separate rerun. The full browser suite
again passed layout/model selection, then stopped at the obsolete **Project map**
selector in `browser-check.ts:706`. An earlier focused run during a concurrent build
missed its Specification tab; the serial rerun passed. Read-only local preflight
of the reported state confirms the completed clarification is reusable, retains all
12 original reads and fits a 51,854-character corrective request under 96,000. It
plans one correction plus 12 independent checks, not another 46-request question
sweep. This is preflight only: no live calls or user-project writes were performed.

Follow-up correction: a coordinator that is **enabled but stopped** no longer
suppresses automatic question preparation after explicit manual processing or
definition refresh. The previous guard incorrectly treated the saved opt-in setting
as a running coordinator. Live-worker exclusion and coordinator-owned allowances
remain separate; manual processing does not resume or alter coordinator settings.
No data reset or previous-answer changes are needed. See
[compatibility](migrations.md#manual-clarification-with-a-stopped-enabled-coordinator-2026-10-28).

Correction verification: the enabled-but-blocked regression failed before the guard
fix and passes afterward. `npm run check`, `npm test` (323 pretests + 666 main tests),
the 46-test focused saved-response/assessment/coordinator run, focused Specification
browser check and diff check passed. The browser fixtures now preserve enabled/paused
coordinator settings through explicit manual recovery. Read-only local validation of
the reported saved state confirms a valid retained blocker, no other related input
gate, no previous format-3 attempt and a ready 23-batch/46-step exact clarification
plan. No user data, workflow grant/settings or provider allowance was changed; this
does not establish live question-generation success. Broader browser-suite selector
blockers documented below remain unresolved.

A retained exact saved-response `submissionBlocked` or rejected frozen-draft check
now triggers automatic questions-only triage, not repeated zero-request failures.
It reads the actual original inputs and treats both the rejected draft and blocker
as AI hypotheses. Only genuinely missing human precedence/exception intent produces
a new Design question with options. Technical limits or settled intent can return
no question; the failed draft is never silently approved. Preparation uses additional
AI allowance and the continuous exact clarification runner, not general gap discovery.

The original response and its completed evidence/check receipts stay saved. An
unanswered, deferred or delegated linked question prevents retrying that response.
Answer in Design, save/process the answer as usual, then continue the retained
response. The explicit answer permits a new draft/evidence plan without re-entering
the original input; earlier rejected work stays in history, not falsely current.
No original status is marked completed merely because a question was generated.
If preparation was stopped, **Continue clarification** resumes that task even though
its source response is still unfinished. Other related input conflicts still block it.
Reload/restart never repeats inference. See [compatibility and recovery](migrations.md#saved-response-conflict-questions-and-explicit-answer-recovery-2026-10-28).

Verification: `npm run check`, `npm test` (321 pretests + 666 main tests), UI build,
and the focused Specification browser check passed, including a retained conflict
producing a question without a Clarify click or original follow-up replay. A final
29-test saved-response/queue run also passed. The full browser suite was rerun:
layout and model-selection passed, then the same obsolete **Project map** selector
at `browser-check.ts:706` blocked the remaining sequence. No live calls or changes
to the reported user's project data were made.

For manual preparation/recovery, in **Specification**, expand **Let AI turn definition findings into Design questions**,
pick an area and choose **Clarify in Design → Prepare questions in Design**. The
confirmation explains AI usage; opening the control alone starts no call. An exact-evidence,
questions-only workflow reviews the area's current findings and exact evidence,
proposing up to three focused questions with answer options. It opens **Design** and
focuses a resulting question. Choose an option or type your own answer, then **Save
response**. Ordinary response consent/queue processing still applies; use **Continue
project** or **Process saved responses** when input is waiting.

Large manual clarifications use exact evidence batches instead of raising the
one-request limit. Every batch is read, then proposed questions are checked against
every batch before any questions publish. Requests target 96,000 characters;
ordinary preparation continues until finished, stopped or blocked, without a 32-request
or fifteen-minute action cutoff. Each request retains a five-minute timeout, finite
failed-attempt/evidence limits, rolling worker lease and stale-publication protection.
Design shows saved
read/check progress and **Continue clarification** after a pause/reload. Continuing
consumes allowance only for unfinished work; completed steps and spent attempts
persist. No requirement, assessment or pending saved response is resolved by this
read-only workflow. Indivisible or oversized supplemental evidence remains an
explicit blocker rather than truncated input. See the [migration ledger](migrations.md#resumable-exact-design-clarification-2026-10-25).

Paused clarification is also visible in **Processing & queue**, including its saved
step counts and a dedicated **Continue clarification** button. With no unfinished
saved input, the queue header prioritizes that continuation rather than offering
general discovery. The request retains the exact saved task; changed evidence or a
newer attempt rejects without silently restarting. Timeouts, failures and Stop still
require explicit continuation. Diagnostic exports now include these stage counts,
phase and next action instead of leaving the newer workflows unknown.

When retained responses need follow-up, **Process saved responses only** is the
primary queue action. It selects the saved inputs explicitly, performs no new
research and cannot proceed into gap discovery or unrelated clarification packages.
An exact saved-response semantic blocker can prepare its own Design question as
described above; this does not process unrelated saved input.
Answers need not be entered again. Concrete reconciliation answers without a narrow
requirement scope now use the same exact-batch overflow fallback; their original
broad authority is preserved. Question-preparation progress remains saved but its
queue continuation is disabled until unfinished input is processed or resolved.

If a saved step exhausts its four cumulative requests, ordinary processing does not
reset it. **Review additional allowance** opens a confirmation explaining the saved
work and scope. **Allow 4 more requests** grants at most four extra calls to that one
unfinished step (eight total), without repeating prior retrieval/completed steps or
starting research/gap discovery. Later steps retain their four-request limits.
Opening the confirmation or reloading grants nothing, and extra allowance does not
guarantee success. The exact-job consent and spend ledger survive reopening.

Saved targeted review follow-up is a separate workflow: an eligible review or
requirement-scoped answer that exceeds the ordinary 144k limit can now continue via
saved exact read/check batches. Use **Resume processing** or **Process saved
responses only**, not another submission of the same decision. No partial edits
publish; the original input, completed steps and spent attempts remain saved.
Processing shows bounded stage progress, while full receipts stay out of polling
snapshots. Research must be explicitly disabled for this fallback. See
[size recovery and limits](discovery-efficiency.md#oversized-targeted-saved-response-follow-up-2026-10-26).

Completed clarification ledgers that previously failed publication on a question
`localID` can use **Continue clarification** without another model request when
their evidence remains current. Publication validates the exact saved draft first,
then ignores unnecessary declaration aliases while assigning permanent question IDs;
it does not rewrite saved steps, evidence or options. See [compatibility](migrations.md#clarification-publication-aliases-2026-10-26).

Settled scope summaries need no reconfirmation. If no new product question is
established, Design shows the saved explanation instead of demanding a correction.
An unchanged completed result is reused without another request. Missing/indivisible
evidence and technical limitations remain blockers, not invented preferences. A new
reconciliation question can explain conflicting original rules and ask which governs
or is an exception, without choosing precedence or rewriting answers.

The latest stopped, explicitly blocked assessment for each active area still appears
under **Needs your decision**, with evidence and **Clarify in Design** as its primary
path. **I already know the correction** retains the optional manual note editor.
Earlier findings require refresh before submitting a new correction from them.
Saving/asking a question never marks an assessment resolved, approves a requirement
or starts coding. Inspect resulting specification updates and refresh affected
definition coverage after processing answers.

This uses existing assessments and the browser's recent job window, not a retrospective
full-history sweep or automatic bulk question-generation call.
A stopped review outside that window may need explicit refresh to become visible.
No SQLite schema, saved assessment identity or score changes; existing evidence and history
remain intact. The additive format-2 clarification task and preserved older receipts
are documented in [upgrade compatibility](migrations.md#area-clarification-and-assessment-inbox-correction-2026-10-25).

Area-clarification verification: all 884 tests (`npm test`: 227 pretests + 657 main
tests), type check, UI build and the focused Specification browser runner passed.
The browser fixture covers explicit consent, an answer-option question in Design,
save-only answers, a settled-scope no-question result and unchanged-result reuse,
plus mobile layout. Screenshots include
`.reqwizit-state/browser-definition-design-clarification-mobile.png`. No live model
calls or personal-project changes were made. The aggregate browser command still
stops at the existing **Project map** assertion noted below.

Earlier manual-path verification: all 878 tests (`npm test`: 224 pretests + 654 main tests), 65 targeted
UI/specification tests, type check, UI build, focused Specification browser runner (including
mobile, failed saves, filter draft retention and saved-response reload), and diff
whitespace check passed without live inference. `npm run test:browser` passed the
workspace-layout and model-selection runners, then stopped at the obsolete
**Project map** tab assertion in `src/web/browser-check.ts:706`; the aggregate
browser suite is not passing. The focused screenshot is
`.reqwizit-state/browser-definition-decision-mobile.png`.

## Unified run logs (2026-10-25)

**Application menu → Logs** automatically includes definition reviews and older
saved attempts alongside discovery and implementation diagnostics. **Overall progress
→ View logs** opens the same timeline. Filter by source/area/problems or load older
saved tasks; there is no extra assessment-log screen. New jobs record start/finish
times, old planning entries use already saved creation times, and available durations
are shown without guessing missing historical timing. See
[run timing and retention](workspace-navigation.md#unified-run-timeline-and-timing-2026-10-25).

Expanded **Log details** has a **Copy details** button at the top right. It copies
the available detail text with credential redaction (before display truncation),
and reports success or a manual-copy fallback if clipboard access fails. This is
presentation-only; saved data and migration formats are unchanged.

## Continue definition reviews through Refresh (2026-10-25)

Open **Overall progress → Refresh definition coverage**. Successful saved evidence
gathering is separate from failed/unfinished calls, so ordinary saved work continues
without navigating a recovery screen. If repeated failures exhaust the allowance,
Refresh asks inline for one additional request per listed area. **Continue refresh**
confirms AI usage and resumes the remaining normal steps after that step succeeds;
**Cancel** or reload starts nothing. Original evidence, calls and completed steps
stay saved, and genuine evidence/size blockers remain. See
[allowances and upgrade behavior](definition-coverage.md#refresh-resumes-saved-work-and-owns-extra-usage-confirmation-2026-10-25).

Progress-dialog actions use visibly bordered buttons with consistent padding and
44px minimum targets. Refresh/log and inline confirmation actions
align in equal-width desktop columns and stack on mobile. Focused recovery browser
checks verify alignment, wrapped-label heights, spacing and no horizontal overflow;
desktop/mobile screenshots are saved under `.reqwizit-state/browser-definition-recovery-*.png`.
No startup request or silent retry allowance is granted.

## Consolidated workspace (2026-10-24)

Specification now owns feature organization and requirement review; the separate
Project map requirement viewer is removed. Processing & queue focuses on unfinished
work. Technical disclosures and diagnostic exports route to **Application menu →
Logs**, while Overall progress owns assessment explanations and Activity owns saved
changes. See [workspace responsibilities and logs](workspace-navigation.md) for
boundaries, retention, compatibility and verification limits. Earlier descriptions
below of Project map, queue history or Technical details describe the preceding UI.

## Plain-language guidance

Main guidance now describes product decisions and next steps rather than internal
processing mechanics. Progress and error notices keep original diagnostics under
**Technical details**, with clearer outcomes and saved-work/recovery explanations.
Search labels use “features”; AI-generated prose has a shared plain-language policy
for future requests. Existing saved text and processing behavior are unchanged.
See [user-facing language](user-facing-language.md) for conventions and limits.

## Coordinated workflow preview

Continuation controls are consolidated: **Continue project** is the sole primary
queue/header action. With coordinated mode off, the header opens a scope/allowance
explanation before explicit enablement; merely opening it makes no model calls.
When enabled it resumes the existing bounded coordinator. Awaiting decisions shows
**Needs your decision**, with no duplicate Resume processing control. Manual scoped
processing, saved assessment recovery and exploration are under the queue drawer's
**Advanced actions**, using explicit operation names and unchanged allowances. They
remain available in advanced mode; mode selection stays in Project settings.

**Continue project** opts into project-wide coordination with eight requests/five
active minutes per explicit allowance. Project settings holds configuration;
Processing & queue holds status, Stop/pause and the decision inbox. Advanced
preferences survive, but legacy automatic maintenance is suspended while enabled.
Restart/shared-checkpoint adoption require explicit continuation. See
[coordinated workflow](coordinated-workflow.md) for readiness and remaining gaps.
`npm run test:browser:workflow` exercises the deterministic flow; screenshots are
`.reqwizit-state/browser-workflow.png` and `browser-workflow-mobile.png`.

Current unresolved definition checks can now produce targeted questions in the same
decision inbox, with answers triggering affected rechecks. This shares the existing
allowance and never marks a dimension resolved merely because a question was asked.
Evidence/technical blockers remain visible rather than becoming invented choices.

## Guided next steps and automatic maintenance

Workflow status and actions stay in Design, Specification, Overall progress and
Processing & queue rather than a duplicate **What’s next?** card. **Settings → Project
settings → Automatic maintenance** opts in to changed-area definition updates after a twenty-second
settle window, bounded at eight requests/five minutes/three areas per burst. Saved-input
processing keeps its separate consent setting, renamed **Automatically process saved
inputs**. A completed assessment no longer leaves a spurious idle Resume action.
Current evidence/compatible stages are reused, but delta-only assessment is not yet
implemented. No retrospective bulk sweep, automatic proposal approval, coding or
delivery; restart needs explicit resume. See [guided maintenance](guided-maintenance.md)
and the schema-6 [migration ledger](migrations.md#opt-in-guided-maintenance-2026-10-23).

Maintenance is project-specific and stored on this machine, not an app-wide or
repository-shared preference. Enable/disable and usage explanations are in Settings.
**Processing & queue** holds task status, blockers and pause/resume; Stop stays on
the current task. The **What’s next?** card has been removed entirely. The queue links directly
back to the settings section with keyboard focus; opening either view starts no calls.

Run `npm run test:browser:maintenance` for the deterministic guided flow, keyboard,
mobile and restart-consent checks; screenshots use `.reqwizit-state/browser-maintenance*`.

## Header activity feedback

Discovery is the overall question/specification workflow; its actions now describe
the next step explicitly. **Discover missing decisions** (formerly **Explore next
gaps**) finds missing decisions and asks follow-up questions in the selected feature
or all project areas. The same action is available in Design and in the top
**Processing & queue** bar when idle, including from other tabs. Both use the same
workflow handler, question target, scope and blocking rules; the idle bar shows scope.
Saved responses instead offer **Process saved responses**, and paused work offers
**Resume processing**. Saved responses are labelled **Saved · awaiting follow-up**.
When a saved exploration needs additional allowance, the header's **Continue
exploration** opens the existing review/confirmation rather than granting calls.
This is presentation-only: no saved schema, fingerprints, history or model budgets
change, and no forward migration or reassessment is required. Historical diagnostics
may retain the earlier labels.

Verification (2026-10-22): type check, UI build, 46 targeted UI tests, and the
workflow, saved-evidence navigation, portable and specification browser runners
passed (browser runners on Node 22.23.3), including idle-header feature scope,
cross-tab discovery, mobile width and continuation confirmation without inference.
The full `npm test` run had 631 passes and two failures in storage migration tests
(duplicate migration-history version and Windows SQLite cleanup lock). The main
browser runner stopped at a missing **Approve resolution** control in its refinement
flow; the aggregate browser suite is not claimed passing.

**Processing & queue → Discovery diagnostics** exports a bounded metadata-only JSON
report for selected recent discovery runs (initially the newest five). New runs
record planning/request timings, context sizes/counts and workflow matching counters.
Older timings remain unknown; running/interrupted measurements may be partial.
Export never starts inference or changes the specification. Original text, paths,
IDs, credentials and error prose are excluded, but counts/durations can still reveal
project scale: review the file before sharing. See
[discovery diagnostics](discovery-efficiency.md#export-a-representative-discovery-run)
for fields, limits and interpretation.

Foreground actions (including requirement review and saving answers) use a compact
spinner in a permanently reserved slot beside the header title. Activity starts and
finishes without adding a row or resizing the header. The action label remains
available through a status announcement and hover tooltip; multiple actions list
their labels in the tooltip. Detailed progress bars elsewhere are unchanged.
This is presentation-only; saved data and migration formats are unchanged.

All workspace modals use 60% of the viewport width and height rather than separate
narrow dialog limits.
Phones (540px and below) retain full-screen dialogs. Dialog bodies scroll while
their headings and close controls remain visible. This presentation-only change
does not affect saved data or require a migration.

## Continuous specification and decisions by exception

**Specification** replaces the Review tab. Explicit queued answers, notes and
targeted change requests can record/update requirements automatically, with an
expandable Design change summary and **Recorded from your answer** provenance.
**Current specification** shows active requirements; **Needs your decision** holds
ambiguous choices, conflicts, cleanup/resolutions and legacy proposals. **History**
retains earlier review outcomes. Use **Request changes** to correct current wording.
No separate approval or coding authorization is inferred from automatic updates.
Existing approvals and saved proposals are not converted on upgrade. The historical
Review instructions below still describe legacy/manual exception paths; eligible
answer-derived updates supersede their mandatory second-approval step. See
[continuous specification](continuous-specification.md) for exact boundaries and limits.

## Epic-first specification and implementation browsing

Specification and Implement show collapsed epic lists before their supporting
review/build controls. Expand an epic to inspect its requirements. Epic pagination
counts epics, not requirements; each expanded epic has its own independent
requirement pagination (10, 25 or 50 per page, initially 25). Hidden requirement
details are not constructed. Explicit requirement recovery opens the containing epic
and the correct requirement page; ordinary background updates do not open epics.

Both tabs provide case-insensitive, all-words search across epic IDs/names/purpose,
requirement IDs/wording/rationale and acceptance scenarios. Specification also
searches refinement wording and retained review feedback in the applicable views.
Search combines with existing feature, status and readiness filters, omits epics
without matches and resets pagination when the query or filters change. Review
drafts remain available when paging, collapsing an epic or changing search.
Implementation epic actions retain their full approved epic scope regardless of
the displayed search/status matches; the action includes an explicit scope note.

This is a browser-only projection change: SQLite, portable/project artifacts,
assessment fingerprints, evidence and saved jobs are unchanged. No forward data
migration or repeat model calls are needed.

The deterministic `specification-browser-check.ts` covers both tabs with 30 epics,
independent inner/outer pagination, search by ID/scenario/epic, empty results,
review draft retention, filters and mobile width. No live provider calls are used.
That check passed on 2026-10-22 using Node 22.23.3, along with the targeted UI
tests, full `npm test`, type check and UI build. The broader browser suite is tracked separately;
this focused check is not a claim that every legacy browser flow passed.

## Saved-response context blockers

**Refresh definition coverage** now runs continuously by default across the selected
pending areas—no shared fifteen-minute, ten-area or staged-action request cutoff.
Use the active header's **Pause assessment** control to stop; completed checks are
saved. Per-request five-minute timeouts, exact evidence/stage limits, spent attempts
and stale-result checks remain. Restart requires explicit continuation; automatic
maintenance and coordinated workflow retain their own allowances. See
[continuous refresh](definition-coverage.md#continuous-manual-refresh-by-default-2026-10-24).

**Overall progress → View assessment history** (also in Logs) reads saved definition
attempts beyond the recent-task window. Group/filter by area, distinguish failed
responses from pauses and evidence blockers, and open each earlier attempt's
**Failure details** or **View logs** link. Latest-per-area labels describe recorded
task order, not coverage freshness. Reading history never starts AI requests or
spends attempts; the metadata-only diagnostic export remains unchanged. See
[earlier definition failures](definition-coverage.md#finding-earlier-failures-2026-10-24)
for bounds, original-error display and verification results.

Definition coverage now shows area position, local preparation versus model waiting,
read/verification stages, saved work, evidence counts and ten-second elapsed-request
updates. Expand **Evidence in this request** in the assessment panel for bounded
record previews and shared/dependency context. Measured preparation/request timings
describe this run only. Oversized growing-draft requests try lossless unfinished-step
subdivision, preserving completed calls; stage totals may increase without increasing
the action allowance. Indivisible evidence still blocks explicitly. See
[progress and recovery](definition-coverage.md#explainable-progress-and-oversized-draft-recovery-2026-10-23).

For **Assessment outdated**, use **Overall progress → Refresh definition coverage**
rather than repeated gap discovery. It is shown as an accent-filled button;
per-area refresh actions use outlined buttons.
Both have a 44px minimum target, visible keyboard focus and full-width mobile layout.
This styling-only change does not affect saved data, freshness or model-call behavior.
Verified with type checking, UI build and the focused workflow browser runner,
including computed button styling, keyboard focus and mobile layout. The full
browser command still stops at the known **Approve resolution** assertion; no
live model calls were used.
Definition freshness now follows relevant saved inputs. Historical timeout receipts
distinguish the former shared fifteen-minute refresh window across
all areas from individual request timeouts, Stop and shutdown. Deadline stops show
**Paused—progress saved**; historical cancelled runs without a cause stay explicitly
unknown. Definition processing no longer inherits the generic **Discovery is paused**
footer. Resume retains completed stages and spent attempts without automatic calls.
The dialog shows assessment status separately from saved discovery package/blocker
counts. Refreshes assess whole current areas without changing the specification,
reuse current areas and use resumable exact batches when an area exceeds 96k. All
batches are read, then every batch checks the accumulated findings before publication.
New staged reading responses return only changed dimensions after the initial
assessment; unchanged findings remain saved. Refresh can pause before starting a
request estimated to outlast the remaining shared window, without spending a new
attempt. This reduces repeated output/wasted in-flight work, not verification or
evidence scope; live speed gains remain unqualified. Existing checkpoints upgrade
only at safe unattempted boundaries. See [definition coverage](definition-coverage.md#smaller-collection-responses-and-deadline-scheduling).
Single-record/stage-limit/missing-evidence blockers remain explicit; partial findings
never make coverage current. Paused/cancelled assessment Resume stays on assessment,
not gap discovery. A near-limit staged workflow
fallback trades draft capacity (8k rather than 12k) for exact evidence headroom; old
checkpoints retain their original policies. See [definition coverage](definition-coverage.md)
and the [migration ledger](migrations.md#definition-coverage-freshness-and-near-limit-staging-2026-10-23).

Workflow startup now reports **Preparing workflow evidence…** before a model request,
with local preparation counts and elapsed time. Expensive initial preparation runs
in an owned CPU worker so the API, **Stop**, and deadline remain responsive. It stops
at the first eligible package rather than preparing the whole backlog upfront.
Reports explicitly label examined-prefix counts; remaining packages are unassessed.
The default preparation deadline is two minutes, within the existing combined
discovery bound. Completed calls/attempt limits are preserved; progress itself is not
a completed check. Completed local planning groups now have separate exact-input
SQLite checkpoints: an explicit retry can reuse them even after restart, while the
unfinished group and pending model package prepare again. Progress shows how many
saved local groups were reused. Changes to planner inputs invalidate CPU reuse,
without discarding earlier model checks. See
[preparation details](discovery-efficiency.md#responsive-incremental-preparation-2026-10-22).

Preparation now also shows reviewed/waiting/blocked/eligible counts for the examined
prefix and reuse of intermediate contexts. Completed split siblings and exact staged
context probes can survive interruption inside an unfinished group. These are local
planning checkpoints, not new model reviews. Existing root checkpoints are preserved
by the schema-5 upgrade. See [intermediate reuse](discovery-efficiency.md#intermediate-preparation-reuse-and-explainable-progress-2026-10-22)
for cache bounds and the new timing diagnostics. Final gap outcome banners recognize
saved typed reports even after long preparation evicts the initial log message.

Staging now checks its existing target-only size gate before building the full
decision catalog, and reuses rendering only for exactly equal evidence closures
with identical task flags. Preparation progress/exported diagnostics distinguish
target-size, indivisible decision-size, batch-limit, context-limit, saved-evidence
and attempt-limit blockers; causes absent from older saved receipts remain unknown.
These counts cover the examined prefix and remain available after interruption.
See [staging optimization](discovery-efficiency.md#staging-cost-optimization-and-blocker-causes-2026-10-22).

The queue's **Resume processing / Process saved responses** action routes through
current server state: unfinished responses receive finite isolated follow-up; otherwise
Resume uses workflow discovery like **Discover missing decisions**, not legacy individual
checks. Selected-scope emptiness cannot trigger unrelated gap discovery. Existing
staged/headroom checkpoints and spent calls remain reusable without relabelling old
checks. See [Resume routing](discovery-efficiency.md#browser-resume-routing-2026-10-22).

Saved-response follow-up now applies the existing current-decision projection to
background guardrails: verified superseded plain approvals can be omitted, and
verified app-generated current cleanup/resolution receipts can expose their exact
approved decision without embedded old snapshots. Target and explicitly requested
supporting evidence retain original history. Human addenda, unknown review prose
and ambiguous supersession remain exact; genuinely oversized input still blocks.
Stored sources and decisions are unchanged. After restarting the updated app, use
the retained response's retry action rather than submitting it again. Retry replans
locally before any model call; this does not guarantee every oversized project fits.

Duplicate/conflict checks following an already saved response also receive the
144,000-character mandatory-only fallback when backed by their saved pending-pair
receipt. This fixes a mismatch where the response could finish at 111k but its
automatic check failed at 96k. Restart and **Resume processing** retries unfinished
checks without repeating completed response calls or re-entering answers. Ordinary
manual refinement keeps its existing bound. Failure messages now explicitly identify
the already saved response versus the unfinished check; evidence above 144k still
blocks without truncation. See [compatibility](migrations.md#saved-response-overlap-allowance-parity-2026-10-23).

If a single saved-response follow-up still exceeds 96,000 characters after the
existing compaction passes, it can now use a final **144,000-character mandatory-only
allowance**. Required human evidence remains intact; optional reconciliation candidates
and related-record hints cannot consume this additional space. Normal discovery,
gap exploration and help retain their existing limits. Larger evidence still blocks
before inference, and the allowance does not certify any provider's context capacity.

## Question-help context boundaries

Word explanations use a separate **definition-only** request (`define`), containing
the clicked word, its complete displayed text and the exact enclosing question
wording. The server checks that the text and word belong to the current question
or an option. It does not load the project's evidence chain, dependency guardrails,
other options or previous help merely to explain vocabulary. Definitions must not
recommend a choice, infer unseen decisions or invent a project-specific meaning;
ambiguous wording is identified explicitly. Saved legacy word explanations remain
visible, including their original revision. Requests can run while discovery or
implementation is active; waiting for that work would not reduce an oversized
saved evidence chain. No deferred-help queue is introduced.

The broader question help panel uses a dedicated question-local
context, not the discovery working-set planner. One 48,000-character application
input budget includes the current request, exact question/options, forward-linked
evidence, initial human input, current feature notes and project/dependency human
guardrails. Shared files and epic membership do not pull in unrelated records.
Generated summaries, coverage assessments, concept tooltip metadata and navigation
indexes are not included. Missing wider context must be stated, not guessed.

Up to six completed exchanges for the same question are included, newest last;
oldest exchanges are removed first if needed, with an exact omitted-exchange count.
Original help history remains saved. Mandatory evidence is never silently cut.
If it cannot fit even without history, a question-help-specific diagnostic is saved
before inference rather than advising users to split their project. Help remains
advisory, revision-linked, and independent of a running discovery/implementation job;
existing stale-result and cancellation checks still apply. Old completed help is
retained without replay; retrying a failed explanation is explicit.

## Application menu and header

The top-left **Application menu** replaces the persistent project sidebar. It offers
**New project**, **Open project** (the existing portable-project opening flow),
**Recent workspaces**, and **Settings**. Recent workspaces lists all saved local
projects, including those without a connected folder. Recently selected projects
come first; projects not yet selected retain their existing newest-created order.
The selection history is a bounded browser-local preference, separate from project
state, and survives reload. Older installations need no project migration.

The menu supports Tab, arrow keys, Home/End, Escape and outside-click dismissal.
Choosing an action closes it; Escape returns focus to the menu button. The header
fills the viewport width and uses the selected accent color with automatically
contrasting title/menu text. Processing and progress controls and Resume/Stop buttons
use subtle accent-tinted backgrounds and borders, contrasting text and meters, and
visible hover/keyboard-focus states instead of bright surface-colored cards. Their
behavior is unchanged; opened dialogs retain normal workspace surface colors.
Settings' back link is below the header. This styling change needs no data migration.
The compact header aligns processing and overall progress in matching-height panels,
with Stop/Resume grouped inside the processing panel. Task headlines and detail lines
truncate visually rather than expanding the header; full task details remain in
Processing & queue. Question totals and local-code findings remain in the progress
breakdown rather than the header. Smaller, evenly spaced tabs retain their counts.
At narrower widths, processing moves below project identity and progress. This is
presentation-only: saved project data, appearance preferences and jobs are unchanged.
The whole header uses a scoped accent palette: the application-menu dropdown,
recent-workspace list, selected/hover/focus states, separators, activity widgets,
tabs and count badges all follow the selected preset or custom accent. Text and
indicators use its contrasting foreground. Portaled dialogs and the workspace
below the header retain their normal palette; saved appearance settings are unchanged.

The Design, Review, Implement, Project map and Activity tabs occupy a second row
of the sticky header, below current processing and project progress. The tabs blend
into the accent background, with contrasting text/counts and an underlined, subtly
highlighted active tab. Reduced desktop padding, vertically centered project identity
and a wider progress card keep the header compact without hiding summary information.
Progress summary lines remain separate instead of running together. The tabs remain
visible while scrolling on desktop and mobile and are hidden in Settings and
project creation. Tab counts and navigation are unchanged. This layout-only
change does not affect persisted data or require a migration.

Only the content below the header/tabs scrolls; the scrollbar no longer extends
alongside the header. Its thumb follows the selected theme accent, with a workspace
background track. The viewport-sized layout also accounts for the desktop titlebar.
Settings and project creation use the same content scroller. No saved-data changes
or migration are needed.

All content below the header shares a horizontally centered, 1100px maximum-width
container, including Settings, page navigation, notices and foreground progress
feedback. Symmetric scrollbar gutters preserve centering relative to the header;
panel-specific vertical margins and internal text alignment are unchanged. This is
layout-only, with no saved-data or migration impact.
The header's workspace tabs are also horizontally centered, including each wrapped
row on narrow screens; tab order and navigation remain unchanged.
Header tab-row centering assertions passed at 390, 1000, 1440 and 2666px, along
with type checking, UI build and diff checking; the broader browser run still
stopped later at the missing **Approve resolution** button described below.

Centering verification (2026-10-22, Node 22.23.3): new browser assertions passed
for Settings/navigation, creation/foreground progress at 390, 768, 1440 and 2666px,
and the active workspace at 390, 1000, 1440 and 2666px. Type check, UI build,
55 targeted UI tests and the specification browser runner passed. The broader
browser runner later stopped on a missing **Approve resolution** button; the
portable runner stopped on a duplicate **Open shared checkpoint** selector. Those
flows are not claimed as passing for this change. No model calls were used.

Verification (2026-10-21): type check, UI build and browser/portable-browser
checks passed (browser tests on Node 22.23.3), including all five tabs staying
fully visible below processing controls after scrolling at 1440px and 390px.
The existing Vite chunk-size warning remains non-blocking; no inference was used.
The compact/accent-tab follow-up also passed type checking, UI build and full
browser/portable-browser checks on Node 22.23.3, including 1440px, 2666px and 390px
sticky-header layouts, contrasting tab text/active underline and desktop height
below 220px with processing controls visible. No persisted formats, preferences or
freshness rules changed; no data migration is needed.
Accent-tinted processing/progress controls also passed type checking, UI build and
browser/portable-browser checks on Node 22.23.3 at those three viewport widths,
including contrasting summary text, spinner and progress fill (no inference).
Whole-header palette verification also passed type checking, UI build and full
browser/portable-browser checks, including application-menu text, focus outline,
recent-workspace separators across all 12 presets and a custom accent. The existing
Vite chunk-size warning remains non-blocking. No data formats changed.

Desktop users also get **Quit**, using the same safe shutdown as closing the window,
without a confirmation or tray mode. It is hidden in regular browsers, which cannot
reliably close user-opened tabs. Saved data is retained; unsubmitted text is not saved.

Verification (2026-10-21, Node 22.23.3): type check, all 555 deterministic tests,
UI build, browser/portable-browser checks, and the reliability, focused retrieval,
saved-evidence navigation, retrieval-pilot and epic-review browser runners passed.
Menu coverage includes keyboard/outside/Tab dismissal, focus restoration, mobile
layout, malformed older preferences, recent selection/reload, all 12 accent themes
and custom accent color. Desktop Quit/window-close smoke checks passed against an
independently staged build; see [desktop verification](desktop.md#verification).
No live inference was used. The existing Vite chunk-size warning remains non-blocking.

## Understanding project progress

The processing header describes current work, queued responses, pauses and responses
needing attention, rather than promoting saved background outcomes to current status.
With nothing running or waiting it shows **Ready when you are**. Previous assessment,
implementation and discovery outcomes remain available in **Processing & queue**.
This is presentation-only; saved jobs and evidence are unchanged.

The header shows saved answer counts and current local complete/partial counts as
well as the existing overall estimate. Its breakdown separates **Questions answered**,
**Local implementation**, **Definition coverage**, **Requirements review**, and
**Verified delivery to main**. Questions in active areas count immediately; retired
questions are excluded, while deferred/delegated questions remain unanswered.

Missing definition assessments show **Not assessed**; outdated assessments show
**Assessment outdated**, without a coverage meter. Small task-sized discovery passes do
not refresh whole-area coverage. These labels do not establish missing decisions.
The overall estimate retains its existing equal-weight calculation using saved
definition coverage, review, and main delivery (unassessed coverage counts as zero).
Local completeness uses current approved-requirement assessments only; unknown,
unassessed and stale results are distinguished from missing code. Neither local
code nor manual claims certify delivery to main. This presentation change performs
no model calls, data upgrades or automatic reassessments.

The definition breakdown separates current critical gaps from previously flagged
critical areas needing rechecking. Unassessed areas say **gaps unknown**, never zero
gaps. Counts refer to critical coverage categories, not individual missing requirements
or unanswered questions; **No open questions recorded** is not a completeness claim.
Expand **Inspect definition assessment** within an assessed area to read all nine
categories, their status/importance, saved explanations and exact linked evidence.
Outdated assessments retain their original revision and are labelled as previous
findings rather than confirmed current problems. Current unresolved critical categories
say **Critical area needs clarification**; the UI does not manufacture more specific
findings than the saved explanation supports. Unavailable evidence is explicit.
Freshness still compares whole-project revisions: unrelated revisions can make an
assessment outdated. Relevant-input freshness and dedicated definition-refresh actions
remain follow-up work; this clarity change does not add inference or alter evidence.
Verification for the clarity change: type check, all 555 deterministic tests, UI
build, full browser/portable-browser checks and diff whitespace checks passed.
Browser coverage includes expanding a definition category and its linked evidence,
unknown-gap wording and mobile layout. Tests ran under Node 22.23.3; the default
Node 20 shell could not load the installed Node 22 SQLite binary.
Verification: type check, all 451 deterministic tests, UI build and full browser
checks passed on Node 22.23.3. Browser checks include separate answer/local sections,
live local-checkpoint updates without main credit and mobile progress layout.

## Moving between Design and Review

### Compact discovery and predictable review pauses (2026-10-22)

Design has one **Discover missing decisions** button, using epic workflow discovery, beside
a compact **Questions ready** input (1–50, default 5). The existing per-project
browser preference is retained. This is the project-wide unanswered-question target,
not a count of additional questions; final-package overshoot and bounded runs remain
unchanged. Details live in the tooltip and Processing & queue rather than a large
explanatory card. The question-target control and inline legacy continuation appear only in Design;
the idle header also offers the same discovery action from other tabs.
saved-job continuation also remains in Processing & queue. Review is for requirement
decisions, changes and linked clarifications, not starting gap discovery.

While discovery/scanning owns a live project snapshot, Review shows **Project
processing—decisions temporarily paused**. This is a project-wide restriction, not
a claim that each displayed requirement is being rewritten. Requirement decision
buttons and change-request submission are unavailable, while cards, evidence and
review notes stay accessible. Related queued input also pauses the affected decisions;
failed related processing is labelled **Needs attention**, not an endlessly active
update. Use **Process blocking input** or Processing & queue for the next step.

Finishing, cancelling or failing a worker releases its live-worker lock; other
clarification/input blockers still apply. Unchanged eligible items become actionable;
changed wording/evidence retains the existing comparison and note. A fresh decision
click is required. The UI no longer invites approvals to be queued during an unsafe
processing window. Existing durable submitted reviews still follow their original
storage/queue safety checks; no saved decision is erased or replayed by this UI change.
Submission-time checks remain authoritative for races between a render and a click.
Allowing unrelated decisions during active workers requires a separate enforced
write-scope/publication change and is not implemented here. Formats and fingerprints
are unchanged; see [compatibility ledger](migrations.md#compact-design-discovery-and-review-pauses-2026-10-22).

Verification (2026-10-22, Windows Node 22.23.3): type checking, all 573 deterministic
tests and the focused 23-test Review rerun passed. Production UI build, reliability,
main workspace, portable-project, legacy retrieval/navigation/pilot and epic workflow
browser runners passed, including a full `npm run test:browser:all` rerun, with
deterministic adapters and no live inference. Browser
fixtures verify paused map/Review clicks create no queued or failed attempt, retained
notes, fresh decisions after processing, Design-only controls, target persistence and
desktop/mobile layout. Screenshots: `.reqwizit-state/browser-design-controls.png`,
`browser-design-controls-mobile.png`, and `browser-review-paused.png`. Legacy browser
fixtures explicitly use the authenticated individual-check API rather than pretending
the consolidated workflow button still selects that strategy. The existing >500 kB
Vite chunk warning remains non-blocking. No data rewrite or live qualification ran.

### Shared modal behavior

Project progress, Processing & queue, and View & resolve use one shared modal
shell: centered rounded panels, consistent header/close controls and backdrop,
and a thin internal body scrollbar that cannot cover the rounded corners. Panels
retain content-appropriate widths; on mobile they fill the viewport. Processing
& queue is now centered rather than a right-edge drawer.

Close, Escape, and clicking outside dismiss the top modal and restore focus to
its opener. Inside clicks and drags starting inside do not dismiss it. Opening
View & resolve over the queue keeps the queue open and the page scroll-locked
until both are closed. Closing a modal does not stop background work.
These changes affect presentation only; saved data needs no migration.

Verification (2026-10-21): type check, all 497 deterministic tests, UI build and
full browser checks passed (tests on Node 22.23.3). Browser coverage includes all
three modal shells, backdrop/Escape dismissal, drag safeguards, fixed headers,
focus restoration, keyboard containment, mobile layout and nested scroll locks.
The existing Vite chunk-size warning remains non-blocking.

### Find and resolve processing problems

**Needs attention** in Review and **Processing & queue** is an all-project inbox,
grouped by stable requirement/question ID (notes remain separate). Its count is
affected items, not failed attempts. Entries show the current wording and current
decision blocker; previously saved diagnostics do not establish today's blocker.
The inbox and attempt history are paginated.

Each inbox item names its next step: **Answer question**, **Process blocking input**,
**Review requirement** / **Review changes**, or **Retry processing** (context-size
problems use **Review context**). These open the exact item in a focused dialog;
opening it does not submit a decision or start processing. The dialog bypasses feature,
review-status and page filters without changing the underlying view. It shows current
wording, acceptance scenarios, evidence, linked clarification editors, processing and
review/change-request actions using the existing Review checks. Related pending
refinements/resolutions are available in the same focused view. Problem activity entries
for saved responses offer the same shortcut; requirement changes in activity details
offer **View current requirement**. Job/execution-level problems retain their existing
queue/implementation recovery paths rather than inventing a requirement target.

Answer any clarification, use **Process blocking input** when automatic processing is
off, then review the updated information and explicitly submit your decision once. The
dialog does not automatically retry inference or reapply an old approval/rejection.
Review drafts survive closing/reopening the resolver within the current browser
workspace; reload clears unsent drafts. Escape, Close, or clicking the backdrop returns
focus to the previous control, including when opened over the queue drawer. Scrolling
is contained in the dialog body below the fixed header, preserving rounded corners.
Clicks inside and drags starting inside the dialog do not dismiss it. This is a
presentation-only change with no persisted-data or migration impact.
The corner/backdrop follow-up passed type checking, UI build, diff checks and the
full browser check on Node 22.23.3, including backdrop dismissal, focus/draft
restoration, inside clicks, inside-to-backdrop drags and body-only scrolling.

Once a later approval/rejection is applied with saved source evidence, earlier failed,
unapplied decision conflicts become history automatically—even opposite decisions or
attempts containing notes. No old note is applied. This does not wait for AI follow-up:
the later decision's own unfinished/failed processing remains visible separately. Later
wording changes or a new decision cannot resurrect those old failed attempts; the
current requirement can still need a fresh review. Unapplied change requests and
unfinished overlap follow-up are not automatically dismissed.

For existing stuck items, **Dismiss old attempts** at the top of the dialog dismisses
eligible failed attempts for that requirement together (up to 1,000 per action).
It preserves every note and does not change requirements, questions, saved decisions
or unfinished processing. **Undo dismissal** restores only that batch while the dialog
remains open. Neither action starts a model call. If notes still describe wanted changes,
submit them through **Request changes** rather than dismissing them as obsolete.

Expand **Saved attempts & notes** for original wording, notes, timestamps and historical
diagnostics. **Archive attempt… → Confirm archive attempt** moves only an unapplied,
conflicting review to history. It preserves the original input/diagnostic, does not
answer or retire a question, and cannot archive an applied decision or unfinished
follow-up. Remaining clarifications stay accessible in Design and the requirement.
Proven resolved attempts remain visible as **Resolved · history only**; old diagnostics
do not establish a current blocker. Reviewed history also retains original notes.

See [upgrade compatibility](migrations.md#requirement-level-attention-cleanup).

Attention simplification verification (2026-10-21, Node 22.23.3): type check,
all **497 deterministic tests**, UI build, full browser checks and diff checks passed.
Coverage includes opposite failed decisions with retained notes becoming history,
no resurrection after later edits, protected failed/unfinished follow-up, transactional
bulk dismissal/Undo across SQLite reopen, authenticated API bounds and a full Undo
batch fitting the 128 kB request limit. Browser checks exercise the next-step labels,
preserved rejection notes, one-click dismissal, Undo without restoring an earlier
individual archive, unchanged linked questions, reload, focus and mobile layout.
The final shared 1,000-attempt bound was type/test/build checked after the browser run;
the browser fixture uses three attempts. No live model calls or user-data cleanup ran.
The existing approximately 553 kB Vite chunk warning remains non-blocking.

Verification (2026-10-21, Node 22.23.3): type check, all **496 deterministic tests**,
UI build, full `npm run test:browser` and diff checks passed. New coverage includes
650-reviewed-item exact targeting, bounded 600-item attention paging, cross-feature
dialog access, retained notes across close/reopen, original correction history,
explicit archive/reload, queue-overlay Escape/focus, mobile width and inline answer →
manual follow-up → explicit updated-context acknowledgement. No live model calls or
user-data cleanup were performed. The approximately 550 kB Vite chunk warning remains
non-blocking. Screenshot: `.reqwizit-state/browser-focused-resolver.png`.

Design and Review are views of the same evolving specification, not sequential gates.
Review remains available while Design has open questions. **To review** shows scoped
readiness counts/filters: **Ready to review**, **Needs a decision**, **Updating**,
**Changed since review**, and **Needs attention**. The initial expanded card prefers
ready work on the current page; a selected card stays open as its information changes.
All items remain accessible with **All**. These labels describe deterministic decision
availability, not semantic completeness or implementation readiness.

Explicitly linked pending/deferred/delegated clarification questions can be answered
inside expanded requirement and refinement/resolution cards using the existing Design
editor, options, advisory help, draft handling and durable answer submission. Design
links remain available. A queued answer displays its processing state instead of a
second editor. Approval is disabled while an explicitly linked choice is unresolved;
reading, notes and rejection remain available under the existing safety rules.
**Process blocking input** resumes the actual blocking submissions'
feature scope, even if a linked question belongs to another feature; blockers spanning
multiple features resume the project queue. Automatic-processing preferences still apply.

An opened Review requirement captures a transient copy of its displayed wording,
scenarios and evidence basis, even before a note is typed. When relevant information
changes, the card retains the note, displays previous wording/scenarios or explains a
context-only change, and lists new relevant supporting evidence. An **Updated since you
started reviewing** warning appears immediately above the decision buttons. No separate
acknowledgement is needed: Approve, Reject or Request changes uses the currently
displayed revision and retains the note. Submission-time checks still prevent a decision
from applying to information changed after that display; old decisions are never replayed.
This is a comparison with the current browser review, not a reconstructed historical
snapshot or an exhaustive semantic evidence diff. Reloading clears these transient drafts
and comparisons; durable submitted notes/history remain recoverable as before.

Verification (2026-10-21): type check, all 512 deterministic tests, UI build and full
`test:browser` check passed (runtime checks on Node 22.23.3). Coverage includes warning
placement, wording/context-only updates, retained review/change-request notes, decisions
using the displayed revision without acknowledgement, failed-submit retention and the
focused resolver. The existing Vite chunk-size warning remains non-blocking.

Approval/rejection still require current evidence, worker ownership and transactional
storage checks. No approval is automatically reapplied after an answer. Targeted change
requests and the narrower scope rules below avoid treating independent input as a
feature-wide blocker. Independent specification publication during discovery remains
future work.
No data migration or inference replay is required; see [the migration ledger](migrations.md#inline-review-clarifications-and-readiness).
Verification (2026-10-21): type check, all **466 deterministic tests**, UI build,
full `npm run test:browser`, terminal/spike help smoke checks and diff checks passed
on Node 22.23.3. Browser coverage includes inline clarification → explicit processing
→ retained note/context comparison, linked-choice approval blocking without blocking
rejection, readiness filtering over 500 requirements, previous-wording comparison and
Project map note recovery after viewing Review without typing. The previously stale
processing-header test now expects the documented **Ready when you are** idle state;
completed no-call-reuse evidence remains checked in the queue. No live model calls
were made. The approximately 531 kB Vite chunk warning remains non-blocking.

## Request changes without approving or rejecting

Expanded active requirements in Review and Project map offer **Request changes** with
a separate, required **Requested changes** editor. **Send change request** saves that
exact feedback as its own durable review intent; it never also approves/rejects the
requirement or submits the separate optional approval/rejection note. Draft feedback
survives closing/reopening the editor, paging, and explicit acknowledgement of updated
context within the current workspace. Reload still clears unsent drafts.

The existing automatic-processing preference applies. With automatic processing off,
use **Process saved responses** (or **Resume processing** if paused) to process the saved request. While running, current worker,
pending-input and relevant-evidence checks remain enforced. Linked unanswered Design
questions do not themselves block a request for a revision; they still block approval.
Stale/conflicted feedback is retained for an explicit new submission, not auto-applied.

Follow-up is target-specific:

- An unapproved requirement can be revised in place, preserving its ID/evidence and
  remaining unapproved.
- An approved requirement keeps its existing wording and approval; its replacement is
  proposed under **To review / Refinements**. Compare **Saved change requests** and
  explicitly approve the replacement or keep current wording.
- Ambiguous intent can produce a linked clarification or an explanation of what remains
  open. The app does not manufacture a design answer or require a cosmetic revision.
- Requests cannot withdraw/reject requirements, archive features, revise unrelated
  items, reorganize the project or change global interpretation. Broader changes need
  their existing explicit decision paths. No automatic pair-check run is added solely
  for a change request.

History and Processing & queue distinguish **Changes requested · no approval or
rejection** from actual decisions. A failed follow-up retries without creating a second
feedback source. Completed requests and original notes survive reopening without model
replay. Existing approval/rejection addenda retain their earlier semantics; they are not
silently reclassified. See [upgrade compatibility](migrations.md#targeted-requirement-change-requests).

Verification (2026-10-21): type check, all **479 deterministic tests**, UI build,
full browser checks, terminal/spike help smoke checks and diff checks passed on
Node 22.23.3. Browser checks exercise separate Project map feedback drafts, required
feedback, cancel/reopen retention, updated-context acknowledgement without losing either
editor's text, unapproved revision, unchanged approved wording until explicit replacement
approval, saved-request comparison/history and mobile layout. Screenshots:
`.reqwizit-state/browser-change-request-proposed.png` and
`.reqwizit-state/browser-change-request-approved.png`. No live model calls were made;
live generation for this intent is not yet qualified. The existing approximately 536 kB
Vite chunk warning remains non-blocking.

## Narrower blockers and bounded answer follow-up

Sharing a feature no longer automatically makes **targeted** work a blocker for every
requirement there:

- **Request changes** affects its target, explicit shared-question/source relationships,
  and dependent/shared areas, not an independent same-feature sibling.
- Newly queued answers can carry a server-captured **targeted answer scope** when the
  question explicitly cites only active requirement IDs in its own non-shared feature
  (at most eight, including known consumers of earlier answers). Corrections remain
  targeted only when the prior answer has matching scoped provenance. Direct legacy
  answer paths and older unscoped responses are not retroactively reclassified.
- Unlinked/source-only questions, project/shared questions, general notes and legacy
  approval/rejection addenda remain conservative. Shared clarifications, explicit source
  ownership, dependencies, target changes and pending pair comparisons still block the
  affected decisions. No lexical/AI independence guess authorizes a decision.

For scoped answers the exact linked requirements enter mandatory context. Runtime
schemas/prompts and transactional publication limit follow-up to those records and
eligible linked questions/replacement proposals. It cannot create unrelated requirements,
retire questions, change shared/project interpretation or organize other features. New
clarifications stay in the original feature and link a target. Broader human requests
remain saved verbatim; follow-up explains that they need **Add information** rather than
silently applying them. Design, inline Review questions and Processing & queue identify
targeted answer scope. Deferral/delegation still cannot establish a confirmed preference.

An independent review can be queued while scoped inference runs and apply afterwards
without another human submission when its own evidence is unchanged. Direct writes still
wait for every live discovery/scan worker, including another process: jobs still publish
against a whole-project revision. Failure/manual pause remains a queue-level pause and
requires explicit resume; it does not authorize automatic inference retries. A failed
scoped response alone is not an unrelated requirement's decision blocker.

New evidence/check keys are scope-aware. Older review bases, proposals, pair verdicts and
individual no-change checks retain original provenance and can be reused when equivalent,
without redoing model calls solely for this workflow change. See [the compatibility
ledger](migrations.md#narrower-decision-blockers-and-scoped-answer-evidence) for formats,
legacy snapshot verification and conservative missing-provenance handling. Saved outcomes
are not upgraded into proof of semantic consistency or project readiness.

Verification (2026-10-21, Node 22.23.3): all **491 deterministic tests**, full browser
checks and the UI build passed. The browser scenario verifies targeted scope notices,
independent same-feature readiness, manual processing preferences, a review queued during
scoped inference, and application afterwards without resubmission. Screenshot:
`.reqwizit-state/browser-narrow-blockers.png`. Type checking and all **31 decision-
availability tests** passed again after the final scope-capture optimization. No live
model calls were made. The approximately 542 kB Vite chunk warning remains non-blocking.

## Typing in Design and Review

Design question cards and Review requirement/refinement cards now display their own
submission or processing errors, including on collapsed cards. Failed requirement
follow-up stays in **To review** even if its decision was already applied. Its
**Resume discovery** action retries follow-up, not the human decision; scope follows
the selected feature, and the existing queue remains available for diagnostics.
Unapplied conflicting reviews show the current blocker and **Open blocking clarification
in Design** directly on the requirement; expanded cards also offer inline clarification
answers. Answer with **My answer**, process follow-up,
then review and resubmit the retained decision/note. Deferral/delegation does not settle
that choice. If the blocker has cleared, the card says so instead of treating a saved
historical diagnostic as the current state. No decision is automatically reapplied.
Request failures retain drafts and no longer force navigation to Processing & queue.
Verification: type check, all 462 deterministic tests, UI build and diff checks passed.
Browser checks passed the new in-card error and saved-note recovery assertions, then
stopped at the previously documented unrelated processing-header expectation (**Saved
gap checks reused** versus **Ready when you are**). The full browser suite did not pass.

Review's **Anything to add?** editor keeps keystrokes local and retains the latest
draft in the queue without rerendering the whole review list on each character.
Submission reads that latest draft; paging, review recovery and automatic display
of updated requirement context preserve it. Existing submission-time stale-review checks remain.
Design answer edits reuse unchanged word/concept explanation elements instead of
rebuilding them on each character. Text updates immediately, without debouncing.
These changes address code-level rendering hotspots; no measured typing-latency
improvement on a user's live project is claimed.
Portable Node 22.23.3 ran all 453 deterministic tests successfully. The first type
check passed; a later check encountered a concurrent `findLast`/library-target
error in `src/storage/decision-availability.test.ts`. The browser run passed the
typing, latest-note submission, paging retention and stale-draft checks before an
unrelated processing-header assertion expected **Saved gap checks reused** instead
of **Ready when you are**. The complete browser suite is not recorded as passing.
System Node 20 could not load the installed Node-22 SQLite module.

## Discovery alias failures

Model-created epics, questions, requirements and research findings share one response-local
`new:` alias namespace. Exact repeated new-epic declarations are collapsed without changing
their references; conflicting epic definitions, cross-kind alias collisions and malformed
aliases reject the round before alias allocation or pending-decision updates. Diagnostics
identify the offending field and, for collisions, the original declaration, without echoing
model values. The discovery prompt explicitly describes the shared namespace.

Saved submissions remain intact. After updating/restarting the app, explicitly resume
discovery to request a corrected response; do not re-enter answers or reset project data.
No automatic live retry was performed. Type check and all 453 deterministic tests passed
on Node 22, including alias collision atomicity, identical declaration/reference handling
and explicit corrected-response retry. Live model behavior remains unverified.

## Exploring gaps in large projects

When shared project/dependency decisions exceed the normal package target, new work
can now use **staged decision review**. Exact guardrails are split into bounded
batches; drafts are checked against every batch before any questions/requirements
publish. Processing & queue shows drafting/checking progress, saved stage counts and
total attempts. Saved v1 staged contexts retain their 72k ceiling, including drafts.
New otherwise blocked indivisible leaves can use `staged-headroom-v2`: exact evidence,
stage instructions and the full 12k draft reserve must fit the existing 96k ceiling.
Above-72k requests show reduced headroom explicitly. Old stages/attempts remain intact;
old local size blockers are reconsidered on explicit Resume without resetting data.
An indivisible oversized evidence chain still blocks explicitly; nothing is silently
summarized or deleted.

One click now continues a staged package through up to **32 requests or fifteen
minutes**, instead of pausing every six calls. **Stop** preserves saved stages.
Intentional budget stops show **Paused—progress saved**, not failed analysis; Resume
continues unfinished stages. Restart never starts calls, and reloading during a live
run does not start a second worker. This removes babysitting, not model-call cost:
a sixteen-batch package still needs 32 successful stages. The request bound is per
package; existing ten-package/fifteen-minute queue-action limits remain. Staged review does not
support research or extra file loads; indispensable missing facts block, and enabled
research is explicitly rejected. Compatible saved reviews keep their old policy.

New workflow exploration proactively targets **72,000 characters** for its full
context package, including workflow instructions, within the existing 96,000-character
ceiling. It applies safe compression before splitting, including lossless sharing
of repeated phrases, and defers static file motivation when necessary. The remaining
24k is headroom for evidence growth/explicit loads, not a promise every file fits.
Runtime/schema overhead and provider token limits are separate.

**Epic workflow review** in Processing & queue shows context use, headroom and the
available evidence allowance (or largest prepared package/above-target counts for a
no-call report). Indivisible mandatory human constraints can exceed the soft target:
the reduced buffer is explicit, not hidden by dropping decisions or increasing the
hard cap. Compatible saved reviews, stages and spent attempts keep their original
context policy and are not repeated just to optimize their representation. No
automatic refill or startup model calls are introduced.

Oversized workflow contexts now try a minimum-package fallback that defers static
file contents while retaining exact requirements, scenarios and human constraints.
Omitted requirements have compact navigation previews, not evidence-authoritative
summaries. The explorer can request exact displayed file IDs within its existing
one-batch allowance; oversized explicit loads still block. All-blocked runs say
**Gap exploration blocked**, and expanded blockers include section sizes and largest
exact record IDs/sizes. Large human sources are never silently truncated or replaced
with summaries. Restart the updated app and explicitly select **Explore next gaps**
to reconsider previously local size blockers. See [workflow recovery](epic-workflow-review.md).
Blocker diagnostics respect the existing saved-report length bound and visibly mark
shortened diagnostic text. Identical failed-job/progress errors appear once in
Processing & queue rather than under both the gap outcome and last-round failure.
Distributed project-wide approval history has an additional lossless fallback:
canonical approval snapshots can reference the identical exact requirement wording
and scenarios already loaded, retaining the original decision and entire addendum.
This reduces duplication without summarizing human decisions or raising the input
limit. Unknown or mismatching historical prose remains intact. Existing completed
checks retain their evidence identities; explicitly retry exploration after restart.
For packages still just over the bound, a final fallback compacts repeated
app-authored instructions/encoding explanations and explicitly omits a long generated
advisory summary. It does not shorten human input or raise the limit. The full
workflow envelope, not just its evidence working set, must fit before inference.

**Discover missing decisions**, in Design or the idle header, starts combined, epic-scoped reviews.
It prepares exact linked evidence locally, reviews up to six related records across all
three lenses together, and permits only one extra evidence batch before final review.
Declared dependency-boundary packages follow workflow packages. Select a feature to
restrict scope. It has separate reviewed/waiting/blocked progress in **Processing & queue**
and preserves all legacy checks. Manual epic reviews leave queued responses paused;
use ordinary Resume to process them. See [epic workflow review](epic-workflow-review.md)
for grouping limits, upgrade compatibility, recovery and outstanding live qualification.
The retained API/terminal per-record path described below is unchanged; it is no
longer a competing main browser button.

After the initial interpretation, legacy individual-check exploration works from a durable task
backlog rather than loading a whole feature. Requirements offer three bounded lenses:
workflow/behavior, failures/recovery, and acceptance boundaries. Questions and human
notes offer one behavior lens. These are opportunities to investigate, not a checklist
that must all be run to finish a specification. Choose a feature to restrict the scope.
An explicitly selected empty feature can start from the original idea and its saved
purpose, without inventing a new evidence record or changing the original input.

**Design → Questions ready** selects a project-wide stopping threshold
from 1–50 (default 5), remembered per project in this browser. **Explore next
gaps** continues through sequential workflow packages
until the threshold is reached, no eligible packages remain, or the run reaches
10 packages / 15 minutes. Questions appear after each validated package publishes.
The target is not an exact quota or a hard output cap: four pending plus three
useful questions becomes seven, then scanning stops. The model is not asked to
invent questions to fill the target. Existing five-per-response schema bounds
remain; the old five-pending aggregate restriction is bypassed only for explicitly
targeted gap packages. Other discovery/follow-up can still save zero-question
results when the project already has more than five pending questions.

The feature filter restricts packages, not the project-wide pending count. Stop,
failure or stale publication ends the run without undoing earlier saved packages;
restart never restarts inference. Saved submissions take priority in ordinary
discovery; responses arriving during a package pause scanning for explicit follow-up.
No background auto-refill is enabled. API/terminal calls without a question target
retain their one-package policy. Completed checks and spent request allowances are
reused without being reset when the target changes.

Epic-review continuation was corrected on 2026-10-22: new pending questions stay
out of requirement/note grouping and boundary pairing. Workflow-specific questions
that also cite a shared source no longer act like global discovery blockers.
Directly affected workflows and genuinely unscoped/global questions still wait;
the separate human approval safeguards are unchanged. A deterministic browser
regression verifies ten selected, three questions per package, four packages and
twelve retained questions within one epic.

By default each task makes **at most three model request attempts across explicit retries** (initial
interpretation keeps its existing one-request path). Compatible completed checks are reused,
including after restart. Unresolved target-linked questions wait for a concrete answer;
deferral/delegation does not settle them. If everything in the selected scope is already
checked or waiting, the app explains that outcome **without calling the model** or
creating a specification revision. New proposals add tasks without automatically
replaying unrelated completed work. Human input conservatively reopens affected feature
and dependency scopes; an unrelated feature edit or an advisory summary/revision change
does not. Rescans reopen checks because evidence currentness may have changed.

The current-decision view preserves exact current wording/scenarios and all original
human notes. Proven superseded plain approvals can be omitted from a request, but never
deleted from history. App-generated cleanup/resolution receipts can show verified current
approval facts instead of their embedded old snapshots, only when they exactly match a
saved accepted proposal and current requirement. Source/proposal IDs remain explicit.
Older human addenda and unknown review prose stay intact, even after a later plain
approval; conflicting intent still needs clarification. Omitted history cannot be cited.

**Processing & queue → Gap exploration backlog** shows checked, pending, waiting and
context-blocked counts for that exploration's input scope/revision, plus whether a model
request was attempted. Counts are not a live completeness score. Up to twenty candidate
packages are checked locally per package-selection pass. Oversized tasks retain their evidence and are
recorded as blocked so later tasks can proceed; changing their scope reconsiders them.
Queued-response follow-up, scans, question help and Refine keep their separate policies.

These are adjacent-gap passes, not whole-feature reviews or proof of completeness.
Unrelated history is explicitly omitted/indexed and cannot support new decisions.
Global interpretation and whole-feature coverage are unchanged by partial passes.
After updating/restarting the app, retry **Explore next gaps** explicitly; upgrading
never automatically resumes a failed call or replays completed responses.

Deterministic checks include a 1,000-requirement catalog, repeated SQLite reopening,
failure/cancellation/staleness, legacy-check adoption, exact human addenda and unsupported
future formats. Browser checks exercise three lenses followed by no-call reuse, reload
and mobile layout (`.reqwizit-state/browser-gap-backlog.png`). Live semantic quality and
live-provider retrieval quality remain unqualified. The staged protocol is described below.

### Bounded exact-evidence stages

The [deterministic first-query baseline](retrieval-baseline.md) measures fixed queries over
1,487–5,987 saved records through the real service/checkpoints. It retains intentional
paraphrase, distractor, field/window/scan and oversized-load failures; completing a job does
not imply the desired evidence was retrieved. It changes no search semantics or budgets.
The [offline candidate comparison](retrieval-evaluation.md) adds field-aware/ranking/sampling
experiments and a second domain. It records regressions as well as gains; density-ranking
and sampling policies remain disabled in browser search.
The [prefix-preserving merge evaluation](retrieval-merge.md) now exercises auxiliary-field
gains through real service/checkpoints and legacy receipt reuse, without enabling the
candidate during that evaluation or changing budgets. A [default-off browser pilot](retrieval-browser-pilot.md)
now exposes explicit, tab-local manual opt-in, policy/limit/omission UI and switch-back reuse.
Terminal and automatic workflows retain default search. Independent relevance review is pending.

Gap tasks can defer saved static-file motivation instead of requiring the entire file
closure up front. Human constraints/addenda, current decisions and applicable guardrails
stay exact in **every** stage. Index labels, related-record hints and unseen source links
are navigation, not authoritative evidence. A model can request up to eight displayed,
unseen record IDs in a strict `retrieveEvidence` envelope instead of returning proposals.
The app loads exact saved records and their human dependencies in a fresh context, keeps
previously loaded evidence, and independently rejects unseen citations/changes.

Loading a shared workspace excerpt does not automatically include other requirements
merely because they cite that file. Explicitly requested requirements and their evidence,
previously loaded evidence, and mandatory human guardrails remain included. This avoids
turning a file lookup into an oversized review of unrelated requirement histories.

Before a new model request, the app can expose up to 32 additional exact saved IDs
mentioned only in quoted explanations as `quotedRecordNavigation.recordIDs`. Candidates
must exist in the saved project, be omitted from detailed evidence, and occur as whole
IDs in the current package. Existing structured handles are not duplicated. These hints
use only spare context space and never displace evidence or expand a budget. Ordinary
prose strings are not automatically retrieval handles; only the explicit navigation list
offers these references. As with search handles, exact retrieval is still required before
citation or changes. Invalid requests identify duplicate, already-loaded, unavailable or
not-offered handles; unknown model-supplied strings are not echoed as record IDs.

This does not restore attempts already consumed by a failed call. A six-request task is
still exhausted and incomplete; retry does not gain another allowance. **Explore next
gaps** skips matching six-attempt checks without a saved final response and selects another
pending check. This applies to the same target/lens/evidence key and saved model/connection;
unrelated revisions do not reset the blocker. A genuinely changed evidence/scope key can
create new work, but the original failure and six attempts remain in history.

The backlog separates **request-limit blocked** from context-size blockers and lists up
to 20 exhausted checks with their target/lens. They do not count as checked or complete.
If the selected scope contains only blocked or waiting tasks, the app reports that without
inference or a specification revision. Saved final responses still follow publication
recovery without another model call, even when their six attempts have been spent. Tasks
at three attempts keep the existing explicit **Continue exploration** option. Startup
never starts another task automatically. The navigation browser check covers routing away
from a legacy exhausted check, retained history, reload and mobile layout
(`.reqwizit-state/browser-gap-exhausted.png`). Live discovery quality remains unqualified.

If relevant handles are absent from those indexes, the model can instead return ONLY
`{searchEvidence:{format:1,query:"quartz archive",limit:8}}`. This searches omitted saved
project requirements, questions, sources and research, including historical records, not
the filesystem or internet. Query length is 1–160 characters with at most twelve literal
whitespace-separated terms; all must match, case-insensitively. Regex syntax has no special
meaning. Matching examines IDs, epic IDs and bounded prefixes of requirement statements,
question/source text or research findings, in saved order (requirements, questions, sources,
research). It does not search every field, use embeddings, or rank semantic relevance.
At most 5,000 records and 1,000,000 text characters are examined per search; each text prefix
is at most 4,096 characters. Results contain 1–8 requested maximum handles (possibly zero
matches), kind/epic and labels of at most 180 characters. Records unavailable for exact
loading in this context are not offered. Displayed results are **navigation only**:
`retrieveEvidence` must explicitly load selected handles before citations or changes.

Search and exact loading **share**, rather than extend, the two navigation stages and
three cumulative model attempts. Search → load → analysis fits. Repeated searches, failed
requests or oversized results may leave insufficient budget to load and analyze; retries
do not reset it. Mandatory human constraints remain exact even in the search-result request.
The queue shows saved search handle counts, further prefix matches omitted, unexamined
records, prefix-limited text and failure blockers. These are local bounds, not an exhaustive
search claim or a specification-completeness measure.

#### Search refinement and bounded continuation

New search results may include `page: {format:1, snapshotRevision, scopeKey, limit,
recordOffset, textOffset, moreText, inputCursor?, next?:{cursor,recordOffset,textOffset}}`.
To request the offered next window, return the strict search envelope with the **same**
query and limit plus `cursor: savedEvidenceSearch.page.next.cursor`. Only a cursor returned
by a saved stage of this task is accepted; arbitrary offsets, invented cursors or cursors
from a different query/limit/scope are rejected. No client-supplied path or network URL is
followed. Unknown/stale handles retain original receipts and explain their blocker.

Ordering is the original revision's saved order (requirements, questions, sources,
research). Continuation reads that immutable revision even after unrelated edits add or
reorder today's navigation. It advances to the first omitted prefix match or unexamined
record; after that record pass, it can advance to the next 4,096-character text window.
Earlier deferred text is retained across result pages. Whole text windows are deferred,
not partly skipped, when the one-million-character cap is reached. Previously offered
handles are not re-offered on continuation. A new query **without** a cursor refines search
from the beginning of the current snapshot instead; it still costs a navigation stage.

Every page retains the eight-result, 5,000-record and one-million-text-character bounds.
The local text-window range is at most sixteen windows (offsets 0–61,440). Matching is
within individual windows; terms split across windows, other fields and deeper text can
be missed. Queue status shows the original snapshot, record/text-window position,
continuation availability and omissions. No next cursor means only that none is offered
within these local bounds, **not** that saved evidence or the specification is complete.

There is **no additional model allowance for paging**: search → page → exact load leaves
no request for analysis under the existing three-attempt cap and is explicitly blocked.
The page's labels cannot substitute for loading. Compatible retry reuses receipts and
cumulative attempts without generating new cursors for legacy receipts. The ability to
page does not reopen completed gap checks or invalidate implementation assessments.

There are at most two completed navigation stages and three total adapter attempts,
including failed requests across retries. Context targets 48,000 characters and has a
96,000-character hard evidence cap; final saved output also has a 96,000-character cap.
Oversized human constraints or cumulative evidence block; they are never silently
summarized, truncated or forgotten. The existing five-minute job deadline still applies.
Research is opt-in under the existing permission profile (at most four tool calls per
adapter request, twelve across a three-request task); saved-record retrieval itself uses
no tools, arbitrary paths or network access. Direct-provider research remains unsupported.

#### Explicit additional exploration allowance

When a saved gap task has used all three attempts without a final response, **Continue
exploration** appears in the workspace. It first explains the cost and limits; **Allow up
to 3 more requests** grants one additional allowance for that exact saved task. The same
action is available directly beside the failure in **Processing & queue**, without closing
the dialog. When only an exhausted gap task remains, its ordinary **Resume discovery**
button is hidden to avoid repeating the unchanged blocker. Waiting responses retain their
separate Resume action. Cancel makes no request. This is distinct from following a saved search page's continuation
cursor. Ordinary **Resume** / **Explore next gaps** never grants extra calls or resets spent
attempts.

The grant raises the task's lifetime ceiling to **six attempts and five navigation stages**.
Failed/cancelled calls count, and no second grant is available. Saved navigation stages are
reused with their original revision/session/evidence; an unsuccessful, uncheckpointed
request may need to be made again. The continuation keeps its saved model, connection,
research permission and search policy. It does not process waiting submissions or
automatically start another gap task. Each explicitly started job retains its five-minute
deadline and cancellation controls. Research remains at most four tools per adapter
request (at most 24 across a fully granted task); evidence stays capped at 96,000 characters.

The API validates the expected revision, source project/task, latest failed attempt,
current evidence and model before granting. Changed evidence can still block reuse;
navigation labels never authorize decisions. Restart does not infer or grant anything.
The durable receipt and attempts survive restart; ordinary retries reuse their remaining
allowance. Reaching six requests still blocks without declaring completeness.

Deterministic tests cover legacy exhausted jobs, repeated reopening, stage reuse, spent
attempts, grant duplication, model/revision/ownership checks and authenticated requests.
The navigation browser check exercises confirmation/cancel, a successful additional exact
load/analysis, reload, retained history and mobile layout
(`.reqwizit-state/browser-gap-allowance.png`). Live continuation quality remains unqualified.

Processing & queue shows saved navigation stages, cumulative request attempts and failure
blockers. After an interruption, click **Explore next gaps** explicitly in the same scope.
The app reuses committed stages with matching authoritative evidence/model/research
permission, including across unrelated specification revisions; it does not repeat
compatible completed calls. Original wire hashes and model-call revisions stay saved. A
schema-valid, citation-checked final response is checkpointed before normal transactional
publication and can be reused after publication interruption. Publication still performs
all existing reference/revision/lease/approval checks. Invalid references never authorize
changes. Startup/reload never resumes inference. Relevant human or target changes create
a new task identity. Changes to already retrieved supporting constraints block saved-output
reuse; old results remain available, never silently applied or replayed.

Cross-revision reuse excludes only revision labels, advisory previous interpretation,
navigation indexes/hints, the navigation epic map, omitted-record counts and advisory
saved-search results. Lossless wire encodings are expanded before comparison;
exact displayed human text, records, task lens,
feature/dependency scope and retrieval policy remain binding. A previously displayed handle
can still load its exact saved record after unrelated additions move its hint out of the
bounded index; this does not authorize citations before its contents are loaded. Older
checkpoints without the new basis are adopted only after rebuilding their immutable input
revision and verifying the original exact wire hash. No startup rewrite is needed.
Search checkpoints keep their original results even when today's labels/order/matches
change; retries do not silently rerun searches or claim those labels are current facts.
Loading a returned handle uses today's exact saved evidence. Once loaded, changed evidence
still prevents reuse of later completed calls. Missing handles block rather than redirect.

Processing & queue displays source/retry revisions and the number of reused stages/final
responses. A reused result still faces current reference, pending-question-budget and
revision/lease publication checks. A rejected publication consumes no task check. Failed
attempts still count toward the three-request limit across revisions; unrelated edits and
repeated clicks do not reset it. A concurrent edit during retry still makes the worker
stale, even if that edit itself would permit another explicit compatible retry.

The loader and lexical search read saved evidence only, not uncaptured files, arbitrary
text ranges or a semantic search index. Loaded evidence is cumulative: this is **not** a way to divide
mandatory human constraints into lossy summaries or process an unbounded evidence union.
Only displayed handles are requestable. Exhausted request budgets require a meaningful
scope/evidence change, not repeated clicks. Crash-before-checkpoint model responses cannot
be recovered automatically; a later explicit retry may need another bounded attempt.
Retrieved facts never become user preferences, and finishing a lens never certifies
completeness. Browser recovery coverage includes saved-stage failure, explicit retry,
reload/no-call replay, preserved records and mobile layout (`browser-gap-retrieval.png`).
Run `npm run test:browser:retrieval` for the independently runnable deterministic
retrieval UI/API scenario (`browser-gap-retrieval-focused.png`), without the full suite's
unrelated tooltip timing dependency. It uses an in-memory database and no model calls.
`npm run test:browser:navigation` separately exercises an undisplayed handle search,
durable search interruption, cross-revision explicit retry, exact loading before analysis,
shared request budgets, omissions/blocker text, reload, preserved history and mobile width
(`.reqwizit-state/browser-gap-navigation.png`). Both focused browser checks and the full
browser suite passed on 2026-10-20 with this extension; the known tooltip timing flake was
not reproduced or fixed. Live-provider search quality and semantic entailment remain
unqualified; structural citation validation cannot establish the truth of model prose.
The continuation extension adds an isolated second browser project checking original-
snapshot paging across unrelated revisions, shared-budget exhaustion, displayed blockers,
reload without budget reset and mobile width (`browser-gap-continuation.png`). Its first
run timed out waiting for Design after a reload; an independent diagnostic-enabled rerun
passed. This is not evidence that the reload timing issue is fixed. The full browser suite
and focused exact-retrieval scenario passed on this extension; the tooltip flake did not
reproduce. Available verification at that stage still used Node 20.11 rather than Node 22.12+.

### Browser startup and verification reliability

Saved workspace snapshots no longer depend on the project list finishing first. Previously,
the initially empty sidebar list was treated as proof there were no projects, so a loaded
saved project could show the new-project form with no Design tab while listing was slow or
failed. Listing now has a separate in-memory loaded flag. A known selected snapshot renders
its tabs immediately; the automatic new-project form appears only after a successful empty
list with no selected project (or an explicit **New project** action). API errors remain
visible. No saved evidence, selection key, approvals, assessments or request budgets change.

`npm run test:browser:reliability` runs controlled startup orders rather than random sleeps:
snapshot before list, list before snapshot, a poll overtaking an older load, selection changes
while an old response is held, failed listing with a usable snapshot, cold loading and a
confirmed empty list. It verifies zero model calls and preservation of original snapshots.
This reproduced the list-dependent missing-tab state before the fix. The exact cause of
the previously uninstrumented navigation timeout cannot be established retrospectively.

Tooltip verification now distinguishes two input preconditions. Escape dismisses an open
hover, but focusing another element does not move the pointer: a second `hover()` over the
same trigger may emit no new enter event. The test explicitly leaves/re-enters. Touch uses
a current locator target instead of cached coordinates that can go stale when repository
detection moves the activity bar. A trial hover checks visibility/stability/hit testing;
the subsequent tap intentionally bypasses Playwright's enabled check for the app's
`aria-disabled` explanation button. Assertions still require disabled state, visible
explanation, keyboard/touch dismissal and **no assessment execution**. The focused check
reproduces the Escape precondition, stale coordinates after a deliberate layout shift,
blur-timer cancellation and keyboard/touch behavior. Tooltip product behavior is unchanged.

Use `npm run test:browser:all` to build once and run reliability, full workspace, exact-
retrieval, saved-navigation and default-off pilot scenarios sequentially. Do not run individual build-and-test
scripts concurrently against the same `dist/web`: Vite replaces assets that another running
fixture may be serving. No whole-test retries or longer assertion timeouts were added.
Full/reliability/navigation failures save `.json` diagnostics and `.png` screenshots under
`.reqwizit-state/browser-{full,reliability,gap-navigation}-failure`. Diagnostics retain at
most 100 browser/network failure events, selected fixture ID and rendered tabs, without
request headers, cookies, response bodies or URL queries; error messages are redacted.
Expected injected API failures may also appear in these fixture diagnostics.

Windows Node 22 verification uses an isolated clean repository snapshot and separate
dependencies, not the user's database or the checkout's Node 20 native modules. The official
portable Node **22.23.3 win-x64** archive was checked against its published SHA-256:
`2b0ff57b049cda1bbcea2240eec20467018713c1efe1f7360c2681859b90ed71`.
It is unpacked under the approved OpenCode temporary directory, without changing global
Node, system/user PATH or shell configuration. `npm ci` succeeded with Electron binary downloading
disabled (desktop packaging is not part of this check); all **417 deterministic tests**,
type checking and both terminal `--help` entry points passed on Node 22.23.3. UI production
build and the complete serial `test:browser:all` command also passed on that runtime.
The final outcomes and compatibility assessment are recorded in the
[migration ledger](migrations.md#browser-startup-readiness-and-verification-isolation-2026-10-20).
The initial Node 22 full browser run reproduced the touch-tooltip failure; the first
locator-tap test revision also correctly refused the intentionally disabled control until
the enabled-check exception was made explicit. Neither failed run is counted as passing.
The existing large-JavaScript-chunk warning and clean-install audit's eight moderate
dependency findings remain; no dependency upgrades or live provider probes were performed.
Specific startup/input failure modes now have deterministic regressions; these passes do
not prove that all timing failures are eliminated. The checkout's original Node 20.11
installation remains unchanged; the focused reliability check also passed there.

## Repeated questions and overlapping requirements

### Direct duplicate removal and outdated proposal recovery

**Remove as duplicate…** is available in the Review toolbar, expanded active
requirements (including Reviewed), and pending refinement/resolution cards. Select
the record to remove and the requirement to keep, compare their **current** wording,
scenarios and evidence, then confirm. This is a human decision with no model call:
the survivor remains byte-for-byte unchanged, including its approval status. Unique
scenarios on the removed record are not automatically merged into the survivor.
The removed requirement becomes rejected, retaining its stable ID, original evidence,
implementation history and a rejection source/review note referencing the survivor.
Pending proposals involving the removed record are dismissed; previous revisions
remain readable. Pending relevant human input must finish first. A changed revision
requires explicitly reviewing the updated records rather than silently submitting
against a newer snapshot.

Outdated cards explain whether the primary/related requirement or broader human/
feature context changed. They expose **Dismiss outdated proposal** and **Refresh
this comparison** (or **Refresh this requirement** for individual wording). Refresh
checks only that pair/requirement using current evidence; it does not run broad
candidate retrieval or repeat other completed tasks. Successful non-blocked results
retire old stale proposals in the same transaction as publication. Failed, cancelled,
stale, malformed and blocked checks retain the old proposal for retry/dismissal.
Saved jobs/results survive restart; inference never automatically resumes on startup.
Distinct/no-change outcomes appear in saved job history and Processing & queue, not
as an invented replacement proposal. Existing completed-check reuse is unchanged.

Freshness remains conservative: feature/dependency human input can contain broader
product constraints. This change explains that invalidation and provides local
recovery; it does not ignore those decisions or change persisted fingerprint semantics.
Deterministic tests cover direct removal, revision/input guards, exact survivor/history
preservation, repeated SQLite reopen, and targeted refresh publication/failure/cancellation/
staleness. Browser checks exercise stale-pair refresh, explicit dismissal availability,
model-free removal and mobile layout. These checks use fixtures, not live inference.

### Automatic targeted checks after answers and reviews

When an ordinary concrete answer or requirement review finishes discovery, the queue
compares affected/new/changed requirements with related active requirements across
features. It schedules at most three strongest uncached lexical candidates per response,
not every project pair. Proposed and needs-review requirements can participate, but
their AI wording is not confirmed human intent. Rejected records and archived features
are excluded; a proposed replacement for a rejected record can still be checked.
Notes, deferrals and delegations do not trigger this additional stage.

Checks use the same resolution proposals and targeted clarification questions as Refine.
No resolution changes either original until **Approve resolution**. Processing & queue
and submitted-review history show checked/skipped/remaining counts and additional
unscheduled candidates. A skipped pair is not a new semantic verdict; lexical retrieval
can miss differently worded conflicts, and this is not a completeness guarantee.

Discovery and its original review response are saved before pair calls. Failure,
cancellation or interrupted-worker recovery pauses for **Resume discovery**, retaining
human decisions and completed pair work without replaying successful discovery.
Automatic-processing preferences still apply: saved responses get these checks when
their follow-up is processed, not simply when viewing Review. Legacy completed responses
are not backfilled or reprocessed. No live semantic-quality qualification is claimed.

### Resolve candidates through Refine

Use **Review → Refine requirements** for both wording cleanup and duplicate/conflict
resolution. The separate **Check approved requirements for duplicates and conflicts**
section was removed. Choose **All project areas** for project-wide checks; a selected
feature limits Refine to pairs touching that feature, including cross-feature
counterparts and their full evidence. Only approved requirements in active features
participate in pair resolution; proposed, rejected, needs-review and archived-feature
records are excluded from that explicit stage (unlike automatic targeted checks above).
Refine checks candidate approved pairs first,
then unfinished individual wording tasks, using bounded AI requests.

- **Resolution proposed** appears under **To review / Refinements**. Compare both
  originals, both sets of scenarios, the proposed wording and cited supporting decisions.
- **Approve resolution** applies exactly the reviewed changes together. Consolidation
  retains one stable requirement ID with combined behavior/evidence and rejects the
  redundant record; its ID, original wording, evidence and history remain. Coordinated
  corrections replace both requirements and keep both approved.
- **Keep both unchanged** dismisses the proposal without editing either requirement.
  A changed target, relevant human input, clarification or dependency context makes an
  old proposal outdated; it cannot be approved. Pending human input must be processed first.
- If intent is ambiguous, AI asks one targeted question in **Design** instead of choosing
  between human preferences. A concrete queued answer automatically returns to that
  pair check when processing runs (or when resumed if automatic processing is off).
  Resulting fixes still require approval. Deferred/delegated answers do not settle intent.

Each Refine action runs at most **20** unchecked pair calls; progress explains how to
continue with another Refine action. Candidate retrieval retains at most 200 eligible
pairs per pass; previously completed/pending/dismissed pairs are filtered before that
bound so subsequent actions can reach later candidates. A current pending resolution
prevents competing pair proposals or fresh independent cleanup against either record.
Approve/dismiss pending work, answer clarification questions, then refine again for
remaining overlaps. Unchanged completed pair checks and dismissed fixes are reused;
failed/cancelled work resumes only explicitly. No-change individual cleanup checks
from earlier app versions remain valid and are not replayed for this workflow change.

**Processing & queue** now shows refinement stage counts and a measured progress bar:
**Step 1 of 2 · Checking overlaps**, then **Step 2 of 2 · Wording cleanup**. Counts
advance after successful saved checks, not when requests start; model activity does
not replace the stage counts. Percentages describe the current stage of **this run**,
not an exhaustive audit or a time estimate. Preparation is indeterminate; ineligible
work can be skipped and further overlaps can remain after the 20-call cap. Stopped,
failed and blocked outcomes retain partial counts without marking unfinished checks
complete. These counters are in-memory telemetry: page reloads can recover them from
the running server, but server restart discards them. Durable check reuse and explicit
retry behavior remain unchanged.

Verified with the 296-test deterministic suite and Playwright browser checks, including
live 0/3 → 1/3 → 3/3 wording counts, accessible progress values and the completed outcome.
No live model calls were needed for these presentation/orchestration checks.

Checks preserve exact pair evidence, applicable human guardrails and linked clarification
history within the existing hard context bounds. Missing/oversized evidence blocks the
task rather than dropping decisions. Five pending questions remains the project-wide
limit; blocked clarifications explain the prerequisite and remain retryable. Lexical
retrieval can still miss paraphrases; model reconciliation is advisory, not a guarantee
of complete or correct conflict resolution. Live resolution quality is not yet qualified.

Resolution proposal citations use an explicit basis-specific **source-ID allowlist** in
both the prompt schema and publication checks. Requirement IDs motivate clarification
questions but cannot substitute for source IDs on a proposed fix. Superseded evidence,
deferrals/delegations, unknown/out-of-context IDs and repeated citations are rejected;
workspace observations cannot establish a human-decision basis. Diagnostics identify
the offending `resolution.evidenceIDs` entry and reason without echoing source text.
After a stopped resolution check, restart an older running app to load updates and use
**Refine requirements** again. Saved approvals/input and compatible completed checks are
retained; no data reset or automatic repeat model call is required.

Verification (2026-10-20): type checking, all **268 deterministic tests**, the UI
build, Playwright browser checks and diff checks passed. Resolution checks cover
atomic consolidation/coordinated correction, both-target/context staleness, missing or
out-of-task evidence, pending human review, cancellation/context bounds, question limits,
clarification-answer routing, bounded/resumable calls, legacy/new proposal reopening and
rejection of future formats without overwriting saved jobs, and source-only citation
allowlists/diagnostics with explicit retry. Browser checks exercise Refine as the sole
check action, all-feature scope, dismissal, reviewed consolidation and ambiguous
intent → Design answer → proposed fix → approval. Screenshot:
`.reqwizit-state/browser-resolution.png`. Tests used the available Node 20.11 environment;
the development baseline remains Node 22.12+. No live model calls were made.

### Discovery safeguards and individual comparisons

Discovery now retrieves up to twelve related-record navigation hints from the whole
saved project, including older answered, retired and rejected records outside the
recent index. Ranking uses at most 24 current task/working-record texts; it is lexical,
not embedding-based semantic search. Hints use only spare context space (at most
8,000 additional characters), never displace mandatory evidence or authorize new
citations, and are omitted when they cannot fit. Suspected already-covered decisions
should wait for focused discovery rather than be inferred from incomplete labels.
New decisions should explain their distinct scope or changed/conflicting evidence.
Question help, refinement-only passes and scan prompts keep their existing context
policies; this retrieval applies to ordinary discovery and queued follow-up.

Duplicate wording checks now ignore repeated whitespace and terminal sentence/question
punctuation as well as case. Internal punctuation, operators, numbers and negation
are preserved. Near matches are **not** automatically blocked, merged or deleted:
opposite rules can look almost identical. New close matches produce advisory notices
with record IDs under **Design → Latest changes**. The expanded requirement in
**Review** shows **Possible overlaps or conflicts**, with up to three cross-feature
comparisons, statuses, scenarios and supporting decisions. This also works for
existing records under Reviewed without repeating model calls. Use review notes to
request a correction or clarify a conflict; existing review/revision safeguards apply.

Limits: lexical matching can miss paraphrases and flag legitimate related rules.
There is no semantic conflict verdict, automatic project-wide cleanup or guarantee
against repetition. Exact duplicates still reject a discovery round atomically;
saved human responses are retained. Historical data and approval/freshness remain
unchanged; see [compatibility details](migrations.md#discovery-wording-similarity-safeguards-2026-10-20).

Verification (2026-10-20): type checking, all **247 deterministic tests**, UI build
and Playwright browser checks passed. New deterministic checks cover old
out-of-index retrieval, hard budgets/citation boundaries, opposite rules, unchanged
evidence, Review rendering and repeated SQLite reopening. No live model calls were
made, so reduction in actual model repetition has not yet been measured. Browser
checks also open opposite-rule comparisons, verify mobile width and reload, and
assert that comparison does not mutate the saved project.

## Operation availability and disabled-action explanations

### Keeping waiting review items current after processing

Successful response completion now reconciles the existing waiting review list in the
same SQLite transaction as publication. Changes are visible on the next browser poll;
each affected item shows **Updated after processing**, **Supporting context updated**,
or **Proposal withdrawn after processing**, with a reason, job, saved-response IDs and
revision under **Why this changed**. Activity also records the per-item outcome.

The existing response call may return version-1 `pendingChanges` to revise an unanswered
question or an unapproved requirement in place, or withdraw a **never-approved** proposed
requirement. Revised wording still needs human review. A withdrawn requirement keeps its
ID/text/evidence and rejected storage lifecycle, but Review labels it **Proposal withdrawn**,
not a human rejection. Previously confirmed behavior cannot be withdrawn by this path;
approved/rejected requirements keep the existing human-review protections. Ordinary plain
approvals, deferrals, delegations and workspace facts alone cannot authorize these changes.
Multi-requirement comparison clarifications keep their exact wording/routing; they are
answered or retired through the comparison workflow rather than repurposed in place.
Each change must cite current concrete human input from this batch in detailed context;
original supporting links are retained separately. Competing operations, invented/out-of-context citations and
updates/retirements against unfinished human responses reject the round atomically.

The queue retrieves at most **four** related pending candidates from explicit links or
lexical similarity and adds them to the current response's context only if their entire
evidence fits. Shared project notes can retrieve across features; other responses stay
within their feature/dependencies unless explicit links identify another feature. This
does not combine submissions, add a separate model call or force oversized optional work
into the response. Omitted candidates cannot be changed. Lexical selection can miss
paraphrases and model decisions remain advisory, not a completeness/correctness guarantee.

A deterministic completion pass also notices changed supporting context, including human
input applied **before** inference began. It withdraws affected outdated refinement or
resolution suggestions from actionable review while keeping them under **Reviewed** with
an explicit automatic-withdrawal explanation. Human dismissals remain distinguishable.
Known generated comparison questions can retire when a newer comparison supersedes them
or their exact pair leaves active scope, but only with original job provenance and no
unfinished/saved answer. Generic questions are not retired simply because related records
changed; context notices do not establish that a human choice is resolved.

Question and requirement editing drafts remain intact. Changed question wording **or
options** requires **Use draft with updated question** before submitting; current browser
answers reference the reviewed saved revision, letting storage check the exact question
fingerprint so an old tab cannot silently answer newly changed options. Retired questions
with unsaved drafts remain visible as **Draft retained**
and can be saved as a project note. Failures, cancellation, expired leases, stale results
and blocked pair outcomes do not perform completion reconciliation. Startup/reload does
not retrospectively sweep old work or repeat model calls. See the
[compatibility ledger](migrations.md#completion-linked-pending-review-reconciliation-2026-10-20).

Verification (2026-10-20): type checking and all **343 deterministic tests** passed.
The UI build and Playwright browser checks also passed, including completion-time
updates/withdrawals, retained question drafts, changed-question acknowledgement and
reload without repeated inference. Screenshot: `.reqwizit-state/browser-review-completion.png`.
The build retains a non-blocking approximately 508 kB main-chunk warning.
Live-model reconciliation quality remains unverified; these fixtures establish workflow
and validation behavior, not semantic completeness.

### Decision safety during queued work

#### Earlier failed attempts resolved by later reviews

Failed plain approval/rejection attempts no longer remain actionable under **Submitted**
when a later completed human review of the same story and decision is still current.
They appear under **Reviewed** as **Resolved · history only**, explain **Already approved
by a later completed review** (or rejected), and offer **View approved story** instead
of asking the user to approve again. Processing & queue excludes them from attention
counts and retains them under replaced-response history. Merely navigating to Reviewed
does not change a decision. Existing matching attempts reconcile on reload; new ones
reconcile as the successful follow-up completes.

The shared read-only check requires the later review's real, non-superseded human
source, completed follow-up, current matching statement/rationale/scenarios/feature,
matching decision and durable later submission order. A later explicit review can
replace a plain failed attempt at older wording; the original attempt is never
represented as having approved the new wording. Notes, opposite decisions, applied
failed follow-up, unsupported fingerprints, changed current requirements or missing
provenance remain actionable. No records, warnings or input are deleted or rewritten.
Startup does not pause an otherwise idle queue merely for these resolved attempts;
existing explicit pauses/failures are not cleared and no model work is resumed.

Verification (2026-10-20): type check, all **367 deterministic tests**, UI build and
Playwright browser checks passed. Coverage includes duplicate failed approvals for two
stories, current/historical wording, rejection, genuine notes, SQLite repeated reopen
with exact payload preservation, startup without inference, browser polling/reload,
attention counts, viewing the approved story and mobile layout. Screenshot:
`.reqwizit-state/browser-resolved-reviews.png`. User data was inspected read-only:
the three reported attempts classify as resolved, leaving zero actionable reviews.
This does not fix the separate oversized whole-feature **Explore next gaps** context.

#### Current blockers and retained review recovery

Submitted conflicting reviews now show a read-only **Current review recovery** check.
Their original warning remains under **Previous attempt diagnostic (saved history)**,
not as a claim that an already-answered question is still unresolved. When the blocker
has cleared, **Review current requirement with saved note** opens the current record
and restores the retained note without overwriting an existing draft. The user must
explicitly approve/reject again; recovery never applies the old decision automatically.
This also opens originals normally hidden behind a matching refinement.

Unresolved clarification warnings name the question, status and feature. Review cards
and submitted-review recovery offer **Open blocking clarification in Design**, selecting
the question's feature, appropriate filter and page even for deferred/delegated questions.
Failed pending-item updates now distinguish omitted detailed context from unfinished
human input and identify the exact target ID. Validation protections are unchanged;
these diagnostics do not establish that an invalid model proposal was safe to apply.

Recovery verification (2026-10-20): type check, all **350 deterministic tests**, UI
build, Playwright browser checks and diff checks passed. Browser checks open a linked
clarification from Reviewed, distinguish cleared blockers from historical diagnostics,
and restore a saved review note without applying its decision. No live model calls or
user-data repairs were performed. The existing approximately 511 kB Vite chunk warning
is non-blocking. The original failed model proposal's exact invalid operation was not
recovered; clearer future diagnostics do not constitute a live-model behavior fix.

Requirement review, refinement/resolution approval and duplicate removal share explicit
relationship checks in `src/core/decision-availability.ts`. Relevant work includes the
target(s), linked clarification/evidence, feature/shared input and transitive dependency
input. Applied responses with unfinished or failed follow-up still count as pending;
retained conflicting/superseded responses do not permanently block replacement decisions.
For approval, an explicitly linked unanswered/deferred/delegated clarification must be
answered and processed first. Ordinary requirement rejection does not require answering
questions about the behavior being declined: reject with a note to request a replacement
such as beacon respawning instead of partner revival. Rejection retains those questions
unchanged; normal follow-up can propose replacements and retire obsolete questions with
provenance. Explicitly linked questions are prioritized among the bounded, budget-checked
review follow-up candidates rather than relying only on wording similarity; oversized
optional candidates still cannot block the original review. Pending human input, changed evidence, stale revisions and active-worker
protections still apply to rejection. Earlier blocked rejections remain unapplied history;
use **Review current requirement with saved note** and explicitly reject again. These are
deterministic safeguards, not semantic proof of consistency.

- Direct reviews, cleanup approvals, duplicate removals and cleanup dismissals cannot
  change a live discovery/scan snapshot, including a worker in another local process.
  Even focused jobs currently publish against a whole-project revision. Advisory help
  does not hold this lock; existing implementation ownership checks remain in force.
- Answers and notes remain saveable. Ordinary review responses also remain saveable,
  but related pending input or changed evidence retains the review as **needs-attention**,
  with its exact note/decision and no applied approval/rejection. After processing related
  work, review current information and resubmit; resuming never applies that conflicted
  review automatically. Plain independent same-feature approvals and unrelated feature
  input do not invalidate one another solely because the project revision changed.
  Nonblank review addenda are conservatively feature-level input because their follow-up
  can request wider changes; their saved decisions also enter that feature's guardrails.
- New queued reviews capture a versioned relevant-evidence basis. Browser requests also
  identify the revision actually reviewed, so an old tab cannot approve against newer
  evidence merely because the requirement wording still matches. Storage rechecks this
  basis and pending work transactionally when applying the queue. New individual wording
  proposals capture the same basis and become outdated on relevant evidence changes;
  resolution proposals retain their existing exact pair/context checks.
- Review and Project map retain editing notes when supporting context changes and ask
  the user to acknowledge the updated information. Refinement/duplicate-removal actions
  explain their blockers. Completed or conflicting historical work alone does not pause
  fresh follow-up after a focused queue run.

Legacy reviews/proposals without a captured basis retain their original target-only
provenance checks; the upgrade does not invent an earlier evidence snapshot or require
replaying completed work. See the [migration ledger](migrations.md#human-decision-availability-and-evidence-bases-2026-10-20).

Verification (2026-10-20): type checking, all **321 deterministic tests**, the UI build,
Playwright browser checks and diff whitespace checks passed. Browser coverage includes
retaining an unapplied review while a related answer runs, preserving its note and
explicitly resubmitting afterwards, and re-review after a feature-level addendum finishes.
Screenshot: `.reqwizit-state/browser-decision-safety.png`. Tests used Node 20.11; the
development baseline remains Node 22.12+. No live model calls were made. Vite reports
a non-blocking warning for the approximately 505 kB minified main UI chunk.

### Implementation ownership

Assessment, main verification and coding hold a stable specification from startup
through completion. Answers, notes and ordinary requirement reviews can still be
submitted: they remain durable waiting submissions and do not change that snapshot.
Discovery, scans and refinement cannot start while that worker is active. Direct
specification mutations (including refinement approval, organization, model changes,
manual implementation progress and folder rebinding) are blocked at storage as well
as in the browser. Advisory question help and browsing remain available.

When the worker completes, queued automatic follow-up can continue, preserving manual
pause and per-submission automatic-processing preferences. A failed, cancelled or
expired worker leaves waiting work paused for explicit **Resume discovery**. Reloading
or reopening never repeats model work automatically. Processing & queue distinguishes
saved responses waiting on implementation from manually paused discovery.

Buttons that are unavailable explain the current blocker on hover, keyboard focus
or tap. They remain focusable with `aria-disabled` and an accessible description;
activation cannot submit the action. Escape dismisses an open explanation first,
including inside the queue dialog. Local prerequisites (blank responses, folder
selection, pending reviews, stale refinements and unconfigured implementation) have
their own explanations. Frozen settings keep their fields disabled and explain their
save action. The shared UI implementation is `src/ui/action-button.tsx`.

New-requirement prompts enumerate only current eligible source IDs present in the
detailed round context. Missing, superseded, deferred, delegated and duplicate citations
identify the proposal and source in validation diagnostics. Rejection remains atomic;
saved input is retained and invalid citations are never silently replaced.

Discovery omits individual malformed glossary annotations from otherwise valid-size
concept arrays, as well as annotations with missing/ambiguous/overlapping phrase
references. Valid explanations and question wording/options are retained, and the
saved round changes report omission counts. Invalid containers or oversized arrays
still fail validation. Substantive schema failures identify the failing field paths
and expected shape without echoing model values; the entire round remains unapplied
and saved human input is preserved. Cleanup adds no model calls.

Verification (2026-10-19): type checking and all 228 deterministic tests passed, as
did the UI build and Playwright browser checks. The browser checks cover hover,
keyboard focus and touch explanations, accessible descriptions, blocked activation,
waiting-state feedback and Escape dismissal inside the queue dialog. The existing
500-requirement DOM/navigation check also passed. No live model calls were made.

## Project activity

**Activity → Changes & outcomes** defaults to **Highlights**, with **25 entries per
page** and Newer/Older controls at the top and bottom. Highlights include item changes,
saved human decisions, stopped discovery/help/scan jobs, submissions needing attention,
and assessment/coding/delivery outcomes. Routine revisions without recorded item changes
are hidden; **All activity & revisions** exposes every revision plus retained outcomes.
Implementation progress is grouped by run outcome rather than each worker checkpoint.
Problems remain highlights regardless of whether they changed the specification.

Entries show affected item names, change counts, decision excerpts and feature names.
**View changes & details** reveals original revision reasons, stable IDs, before/after
text and links to current features. Details mount only on expansion. Historical names
and evidence are retained even if the current feature is renamed or archived.
The feature selector now filters activity; type and literal text search run across the
whole saved history, not only the displayed page. Applying search/filters starts at
the latest page; changing feature resets the activity controls. Empty results and
failed requests have explicit feedback and retry controls.

Paging uses a fixed activity-sequence anchor. Polling only checks a lightweight head
when project/job/submission/execution state changes; **New activity available** refreshes
explicitly, so new work does not shift the list while reading older entries. Requests
are aborted on filter/project changes to prevent stale responses replacing the page.
The legacy `/history` API remains available; the UI uses `/activity` and `/activity-head`.

Upgrade **database 2 → 3** builds a transactional, additive activity index from original
snapshots and currently retained outcomes. Historical revision dates were not recorded
and remain explicitly undated. Backfilled outcomes are recorded after revision entries;
their original run start dates are shown when present, without claiming a reconstructed
cross-source chronology. New events are ordered by local recording sequence. The index
records new decision/job/submission event dates as **Recorded**, separately from known
run **Started** dates. Historical undated entries are not assigned upgrade dates. It
does not alter specification/execution revisions, evidence, freshness or workspace files;
see [migration details](migrations.md#project-activity-index-v1-2026-10-19).

Verification (2026-10-19): type checking, all **233 deterministic tests**, UI build
and Playwright browser checks passed. The activity exercise uses 1,000 routine
revisions plus 64 highlights, checks bounded 25-entry rendering, anchored navigation,
new-work notification, full-history search, disclosures, type/feature filters and
mobile width. Screenshot: `.reqwizit-state/browser-activity-mobile.png`. Checks used
the available Node 20.11 environment; the documented development baseline remains
Node 22.12+. No live model calls or production-data resets were performed.

## Large-project responsiveness

### Design, Review and Implementation paging

Question filters, requirement/refinement review (including submitted/reviewed history),
and the filtered Implementation requirement list use shared Previous/Next controls,
item ranges and page counts. Pages default to **25 items**, with **10/25/50** choices;
main multi-page lists repeat controls at the bottom. Feature/status/search filters apply
before paging, across the full dataset. Implementation retains feature headings and
existing ordering; a feature spanning pages shows only that page's rows, while its
progress totals and **Implement epic** action still cover the whole feature.

Question drafts, review notes, and planning dependency/order/notes edits live outside
paged rows. Explicit answer links and review auto-advance reveal the target page.
Background refreshes use stable item IDs for navigation and clamp pages when a list
shrinks. Work packages, execution order, dismissed questions, previous plans and
assessment/implementation runs are paged as well. Closing lazy history drawers resets
their local navigation on reopening. Page size/position are in-memory UI state, not
project settings, and reset when their owning view is remounted.

Paging bounds rendered rows, not initial snapshot size or engine evaluation. Assessment,
planning, execution, progress and review counts retain their existing full scope. No
saved-data format, assessment fingerprint or freshness rule changes; existing evidence
does not need migration or reassessment. See [compatibility](migrations.md#workspace-list-paging).

Verification (2026-10-20): type checking, all **291 deterministic tests**, the UI
build, Playwright browser checks and diff checks passed.
Paging checks cover bounded 500-item rendering, unchanged full-list counts and evidence,
empty lists, partial final pages and clamping after shrinkage. Browser checks cover
cross-page navigation, global search, retained answer/review/planning drafts and dependency
choices, review auto-advance/focus, answer links to later pages, and mobile width.
No live model calls were
made; checks used the available Node 20.11 environment (baseline remains Node 22.12+).

### Processing refreshes (2026-10-20)

The browser sends bounded, per-section content tokens on its existing authenticated
snapshot request. The server omits unchanged sections from the JSON body; unchanged
polls return `{}`. Progress-only refreshes do not retransmit or parse the specification,
coverage or execution evidence. Tokens cover actual section content, not only revision
or execution counters, so worker interruption, help jobs, queue state and workspace
outcomes remain visible without a specification change. Tokens live only in memory.
Clients without the new header still receive the original full snapshot.

Each response merges against its own request's baseline, retaining equal section
identities and removing vanished optional fields. Aborted, old out-of-order, wrong-project
and older revision/version results cannot replace newer accepted state. Background
refreshes retain React transitions. Implementation and overall-progress components skip
unrelated progress-only renders; disabled-action preparation retains unmodified element
branches rather than cloning every element. Existing accessibility/blocking behavior is
preserved. The project map and overall-progress header share one memoized score calculation.

The server keeps a bounded 16-entry immutable revision/coverage cache and reads job
history once per snapshot. Volatile sections are still evaluated on every request;
workspace synchronization/conflict detection and recovery are intentionally unchanged.
Execution checkpoint changes still transfer the whole execution section, and synchronous
storage/filesystem work is not moved to a worker by this pass.

Processing & queue mounts completed/replaced submission history and recent background
details only when expanded. Completed/replaced responses have 25-item pages, newest
first; active and waiting submissions remain visible. Closing a history disclosure
unmounts its contents; reopening starts at the newest page.

Compatibility: no persisted data, schema, assessment semantics, freshness fingerprints
or workspace formats change; no reset, migration or repeated model call is required.
See the [migration ledger](migrations.md#processing-refresh-transport-and-rendering-2026-10-20).

Verification (2026-10-20): type checking, all **288 deterministic tests**, UI build,
Playwright browser checks and diff checks passed. The 500-requirement fixture exercises
checkpoint/progress refreshes, typing and focus retention, expanded details, prerequisite
drafts, scrolling and navigation. Queue checks cover unmounted collapsed history,
25-item pages and access to older entries. In one local run, the initial JSON body was
**154,695 bytes**, versus **41 bytes** for a progress-only body (excluding HTTP headers),
with no observed browser long tasks during the instrumented interactions. This is a
deterministic synthetic check, not a before/after end-to-end latency benchmark or live
provider/desktop qualification. No model calls were made. Checks used the available
Node 20.11 environment; the development baseline remains Node 22.12+.

### Earlier large-project rendering work

Implementation feature drawers, requirement bodies, assessment details and run history
mount their contents on expansion rather than constructing hidden evidence/log trees.
Under **Implementation settings → Requirement prerequisites**, choose one requirement
to edit its prerequisites. Only that requirement's candidate list is mounted; choices
for other requirements remain in the settings draft. Closing/reopening the prerequisite
drawer and assessment polling retain the draft.

Snapshot polling waits for the preceding poll to finish and aborts its outstanding
request when leaving the project. Equal snapshot sections retain their object identity,
and unchanged responses do not replace the rendered state. Independent job progress,
worker interruption and workspace outcomes still update, including changes without a
specification revision or execution-version increment. Background refreshes use React
transitions. Implementation plans, freshness summaries and progress scores are memoized
against their snapshot inputs; evaluation-scoped indexes reuse relevant-decision
fingerprints without retaining them across changed snapshots.

Compatibility: these are rendering, polling and in-memory evaluation changes. SQLite,
workspace files, settings/dependency payloads, saved assessments, fingerprints and
freshness semantics keep their existing formats. No forward migration or reassessment
is required; existing valid evidence remains valid.

Verification (2026-10-19): type checking, all 215 deterministic tests, the UI build and
Playwright browser checks passed. The browser fixture covers 500 approved requirements
across ten features, a collapsed Implementation DOM below 500 elements, one mounted
prerequisite selector, retained edits across target/drawer changes and polling, lazy
requirement bodies, checkpoint updates while searching/scrolling, and tab navigation.
The observed initial Implement tab switch was 87 ms in that run (Playwright wall time,
not a cross-machine benchmark or a before/after measurement). Existing checks also
exercise concurrent assessments, relevant-decision invalidation and progress dialogs.
No live model or GitHub calls were used; the user's running desktop session has not
been profiled by these checks.

## Running-work feedback

Active operations show a spinner and a slim progress bar. The header's **Processing
& queue** control stays visible in Settings as well as the project workspace, and
its drawer shows separate indicators for concurrent background tasks. Foreground
work (loading, project creation, saving responses/settings, folder browsing/preview,
repository inspection and connection operations) also appears beneath the header
title while it runs. Routine snapshot polling does not trigger activity indicators.

Folder scans use saved batch counts, and assessment/coding bars use assessed or
verified requirement counts for the current run. These measure that operation's
work, not delivery to main or overall project completion. Unknown-duration work
uses an indeterminate bar; concurrent background tasks each retain their own bar
in the drawer. Stopped, failed, blocked, completed and awaiting-merge tasks do not
continue animating. Indicators respect the current theme and reduced-motion
preferences, with accessible progress labels and counts.

Deterministic queue tests cover progress counts and startup/terminal-state behavior.
Browser checks exercise header/drawer indicators, Settings visibility, measured
assessment checkpoints, concurrent help/assessment, interrupted-task cleanup,
sign-in feedback, reduced motion and mobile sizing.

## Project progress summary

The **Progress (N%)** tab shows the overall percentage. Open it to view
**Project progress**, then expand **Definition coverage**, **Specification
decisions**, or **Verified delivery to main** for epic-level percentages, statuses and counts.
The summary always covers the whole project, independently of the Feature filter.
The breakdown is inline, not a dialog; switch tabs to return to other work.

- **Definition** retains the evidence-gated coverage rubric: equal weight per active
  epic plus project-wide information, excluding an empty inbox. Unknown areas stay
  at zero; freshness, open questions, critical gaps and scope confidence remain visible.
- **Requirements review** counts approved/rejected decisions over identified
  requirements in active epics. A matching pending refinement makes its target
  awaiting review again; stale suggestions do not reopen current wording. Saved
  decisions count immediately, without waiting for AI follow-up.
- **Implementation** counts current, repository-matching verified delivery to main
  over all non-rejected requirements in active epics. Unapproved requirements remain
  in the denominator. Manual progress, static assessments and unmerged PRs earn no
  delivery credit. Changed requirement fingerprints invalidate previous delivery;
  new delivery evidence also checks relevant human context and dependency guardrails.
  The Implementation breakdown separately shows **local code completeness**, with
  project/epic meters and counts for complete, partial, missing, unknown, not-assessed
  and stale working-folder results over approved requirements. These update during
  assessment; a main-only finding cannot raise local completeness. The stage and overall
  percentages continue to use verified delivery rather than this local-only measure.
- **Overall** is an equal-weight average of the three stages. Empty stages count as
  0%; empty epic rows explain their missing scope. Review/implementation percentages
  cannot round up to 100% with outstanding items, and overall is capped at 99% until
  all stages reach 100% without stale definition assessments, open questions, critical
  gaps or pending organization review. This describes tracked scope, not proof of
  exhaustive completeness or readiness. New scope can lower these estimates.

Scoring lives in `src/core/progress.ts`; the browser derives it from the current
project, coverage and execution snapshot without changing persisted project state.
Verified with deterministic scoring tests (empty/archived scope, refinements,
repository/fingerprint invalidation, delivery-only credit and completion gates),
plus browser dialog expansion, focus restoration, Escape/close and mobile width.
The mobile screenshot is `.reqwizit-state/project-progress-mobile.png`.

The main workflow tabs are **Design → Review → Implement**.
**Implement**, beside Review, is an integrated local build pilot (DEC-023).
It shares the existing tabs, feature filter, expandable rows/groups and appearance
preferences. Its badge counts accepted active requirements not verified as delivered
to main. See [implementation-workspace.md](implementation-workspace.md) for assessment,
local OpenCode execution, automatic commits, four GitHub strategies and remaining
live-qualification gaps.

Implementation settings detect the GitHub owner/repository from the connected Git
root's `origin` remote automatically. Detection is local/read-only, supports HTTPS and
SSH, and can be refreshed with **Detect again**. Manual edits are retained; detected
changes to a saved repository require saving settings before starting execution.

The same local inspection suggests verification commands from recognized root project
metadata (package scripts, Rust, Go, .NET, pytest or Godot). New settings prefill these
commands; saved commands and edited drafts are preserved. **Use suggested commands**
replaces a draft explicitly. Suggestions identify their source and have not been run.

Implementation epic drawers start closed. Expand one to inspect its requirements.
Each header shows local assessed/completeness counts plus a separate verified-main
fraction, updating after each checkpoint. Counts cover the full approved epic even
while search/status filters hide rows; unknown is assessed, not complete. Stale local
findings appear as needing reassessment rather than inflating the completion count.
Search matches epic/requirement text, IDs and acceptance scenarios and combines with
the Feature selector and status filters. Missing, not assessed and needs-reassessment
filters help narrow the list; matching counts and a clear-filters empty state are
shown. These controls filter presentation without changing saved execution scope.

Assessment/verification show explicit run state, selected/completed counts, code
assessment totals and **Assessment details** with command exit codes/output, capture
scope and progress. Failed or zero-assessed runs do not imply missing implementation.
**Complete in code** filters existing code separately from confirmed main delivery.
The Implement tab shows three main actions: **Check progress**, **Prepare plan**, and
**Start implementation**. The last becomes **Resume implementation** for an unfinished
run or **Verify delivery** when awaiting a merge. A next-step message explains what is
needed, and Stop stays visible while working. **Check options** hides the less-common
**Preview changes** and **Recheck everything** / **Recheck feature** controls by default.
Check scope follows the selected feature; plan scope is explicitly all approved
requirements. These labels preserve existing operations and saved-data compatibility.

**Check progress** performs local assessment followed by remote-main verification
in one action, automatically choosing the strongest supported status. Local/main
evidence is retained separately; failed remote access or checks preserve local results
and previous dated delivery evidence. Only complete, verified main counts as implemented.
Unchanged assessments are reused independently per scope on explicit retry; main checks
still run each time.
This includes missing, partial and unknown results: being assessed is separate from
being complete. **Recheck everything**, **Recheck feature** (with a Feature filter), and the
per-requirement **Reassess** button bypass reuse explicitly. Run details show reused
versus freshly assessed counts and forced attempts. Completed checkpoints survive
restart; failed/cancelled retries retain older dated evidence. Freshness reasons identify
requirement, decision/guardrail, workflow/skill, model and latest captured-code changes.
Code snapshot invalidation is conservative across the captured scope, not just cited files.
You can keep submitting answers during assessment: submissions wait until both phases
finish before changing the starting specification snapshot. Unrelated answers preserve
current results and reuse when applied afterward. Changed
supporting decisions, feature/project notes or dependency guardrails mark affected
results **Needs reassessment** and invalidate new delivery evidence's current credit,
even when requirement wording is unchanged. Retry **Check progress** against
current decisions; assessment does not require archiving a coding run.

Coding and assessment process one requirement at a time with independent contexts.
The owned OpenCode profiles now load bundled, versioned role-specific skills; details
retain the assessment skill version, and context preflight includes its content.
Assessment still uses only supplied captured evidence; skills do not grant filesystem,
shell or research tools to that profile. See [bundled skills](implementation-workspace.md#bundled-opencode-skills).
Even epic PRs use separate coding sessions per requirement. Assessment sends focused
captured-evidence windows and may request up to two additional bounded windows for the
same target. Details show per-requirement context/session counts and context blockers.
Full-request preflight includes instructions/schema, reserved overhead and saved
session history; oversized mandatory input pauses before inference without truncating
human decisions or advancing to another requirement.

Status: first playable local browser application. It shares the existing SQLite
projects with the terminal client. No desktop installation is required.

## Requirement cleanup

Use **Review → Refine requirements** to check existing requirements, including approved
ones, for code-level wording or incidental gameplay tuning. Discovery also checks the
requirements in its detailed working set. The feature filter scopes the explicit
cleanup run; All project areas selects all eligible requirements. The run processes
one requirement at a time with its linked evidence and applicable human constraints,
instead of loading an entire feature's approval history. Completed checks (including
no-change outcomes) are saved as revision-linked jobs. After failure, stop or restart,
click **Refine requirements** again to continue unchecked work. Completed unchanged
tasks are skipped; changed requirements or applicable constraints permit a new check.
A genuinely oversized individual task still stops before inference, retaining earlier
results. Suggestions remain subject to review; this is not proof of completeness.

Refinements are individual expandable review items, alongside new/revised requirements
under **To review** and in a dedicated **Refinements** filter. The Review count includes
these pending decisions. A matching pending refinement replaces its original's pending
row to avoid reviewing the same wording twice; keeping that original wording restores
its ordinary review row if it still needs approval. Stale suggestions do not hide newer
requirement wording.

The **Refinement proposed** badge describes the pending work; the current requirement's
approval status is displayed separately. Expanding an item shows original and proposed
wording/scenarios, supporting evidence and the reason. **Approve refinement** makes the
new wording approved under the same ID; **Keep current wording** remembers the dismissal.
Successful decisions advance and focus the next item; failed saves retain the current
item. Both outcomes remain under **Reviewed** as expandable comparisons, including after
reload. **Refine requirements** is a Review toolbar action; processing progress stays in
the header's **Processing & queue** drawer. A pending
human review must finish before replacement approval. Changed/archived targets cannot
accept stale suggestions; dismiss the old suggestion and refine the current wording.
Current exports continue using active wording until approval. Implementation progress
linked to the older requirement fingerprint then needs review.

Verified with deterministic service/API/UI tests and the browser fixture: mixed review
items/counts, feature/refinement filters, expansion, approved-target proposals, reload,
approval, dismissal, auto-advance/focus, failed-save retention, history and mobile width. Prompt rules retain
explicit constraints and meaningful numeric product rules; live model cleanup quality
has not been qualified.

## Existing-project initialization

Source-folder initialization is available during creation: choose **Existing project**,
select a folder first, review editable local name/description/type suggestions, and
choose **Create & initialize existing project**. Preview uses no AI calls. Connected projects also offer **Initialize from
folder**, or **Rescan folder** after the first scan, on the Project map and in workspace
Settings. Review inferred requirements before explicitly starting **Explore next gaps**.
Last-scan details expose inspected files/evidence, changes and omissions. See
[initialization and rescanning](project-workspaces.md#initialize-definitions-and-rescan)
for source transmission, limits, exclusions and verification status.
Scans save validated results in small sequential batches and automatically continue
across execution windows while running; progress reports the continuation and saved
batch count. **Stop** retains checkpoints for explicit resume. Interrupted scans offer
**Resume scan** to reuse saved batches and the displayed file snapshot, or **Start new
scan** to read current files. Older failures without checkpoints offer **Retry initialization**.
Ordinary discovery stays blocked until initialization succeeds. Expanded questions include **Unrelated / dismiss** beside
**Save response**. **Design → Bulk question actions & history** provides batch dismissal
and evidence-grounded replacement, retaining answered/queued input
and retirement history. Godot project/configuration/scenes and larger source excerpts
are supported with explicit inspected ranges and omissions.

## Run

```powershell
npm ci
npm run app
```

Open **http://127.0.0.1:4317** (or the address printed by the app). Keep the terminal
running; Ctrl+C stops the local service and cancels its active discovery work.

On Windows, exit running Reqwizit CLI/app sessions before `npm ci`: they can lock
SQLite's native module. During this iteration, a clean reinstall encountered that
lock in an existing interview process. `npm install` restored the dependency tree
successfully without stopping the user's session; the final clean-install check
remains blocked until that session exits. Project data is separate from dependencies.

Optional development store/port:

```powershell
npm run app -- --data-dir .reqwizit-state --port 4318
```

Default storage is the same user-local `reqwizit/projects.sqlite` used
by the CLI, so existing projects appear in the project list. If the new data
directory does not exist, an existing `requirement-wizard` directory is reused
in place, including protected provider credentials. Browser preferences migrate
to `reqwizit-` keys while preserving values already stored under the new name.
Old snapshots gain
project-wide and inbox areas on read without losing record IDs, original input,
or revision history. New fields are saved on subsequent mutations; the SQLite
table schema is now version 2 for transactional execution-data upgrades, with separate
execution JSON schema versions and retained original payloads. See [migrations.md](migrations.md).

**Settings → AI connections** now supports in-app direct ChatGPT sign-in, saved
accounts, account-specific model catalogs, explicit connection tests, reconnect,
and disconnect. Open Settings using the gear icon in the sidebar, also available
before creating your first project. Settings has its own `#/settings` page with
**Back to workspace** navigation and browser Back/Forward support. Opening the
Settings URL directly or reloading it keeps Settings open; the back button also
works when there is no previous workspace entry. Within the current page session,
returning preserves your selected project, workspace tab, feature filter, and drafts.
Choose a direct account/model and **Save model** to switch an existing project;
new projects use the selected connection. Direct discovery/help need no OpenCode
executable but remain live-unqualified. Direct web research is unavailable and
disabled in the UI. See [direct-providers.md](direct-providers.md) for details.

Connecting an account and applying it to a project are separate actions. The header
shows the project's **Active connection** and model. Unsaved connection/model changes
show a notice and disable **Explore next gaps** until **Save model** applies them.
Sign-in success describes an account connection, not a completed project switch.

Existing projects retain their OpenCode selection until explicitly changed. For
that route, use `opencode auth login` if needed; Settings still accepts an explicit
OpenCode model ID. There is no automatic provider/model/account fallback.

## Workflow

The project header spans the available width beside the sidebar and stays pinned to
the top while scrolling. Between the project title/connection and definition progress,
it centers a clickable processing summary between equal-width side columns: current task (submitted response/review,
feature exploration, requirement cleanup, scan batch, implementation check, coding,
verification, Git delivery or question help), stage, waiting count and
items needing attention. Clicking opens **Processing & queue** in a right-side modal
drawer over the workspace. Beside the summary, **Stop discovery** is available while
discovery is active, **Resume processing** when paused, and **Process saved responses**
when saved or queued responses can be processed. **Discover missing decisions** is
available when idle without pending processing; **Continue exploration** opens saved
allowance review when available. These controls reuse the workspace/drawer's
actions, selected feature scope and disabled states without opening the drawer;
they wrap on narrow screens. Implementation and question-help cancellation remain
task-specific controls inside the drawer, which also retains discovery controls.
This is a presentation-only change; persisted data and pause/resume semantics are unchanged.
Closing with
Close, Escape or the backdrop restores focus to the header and leaves work running.
The drawer uses the full screen on narrow viewports and keeps keyboard focus inside.
OpenCode stages distinguish runtime startup, model/session preparation, awaiting the
model, receiving output and validation; research reports tool requests. Direct ChatGPT
reports request/response stages too. These are application/runtime observations, not
an AI-generated account of internal reasoning or a completion percentage. The status
wraps below the title/progress on narrow screens, and completed/stopped/error states
remain in the header. Progress messages are transient; saved jobs retain their results
and diagnostics as before.

Header discovery controls verified (2026-10-20): type checking, all 296 deterministic
tests, the UI build and Chromium browser checks passed. Browser checks exercise
processing saved responses directly from the header, keyboard stopping, paused-state
reload and resuming without opening the drawer, with header controls fitting 1440px
and 390px viewports. No live model calls were used.

The drawer aggregates the selected project's background work across all features.
Concurrent work has separate task cards and cancellation controls; the header reports
the active task count. Implementation checks show the local assessment followed by
main verification, with assessed/selected counts, current requirement and saved stage.
Coding reports its current stage and verified/selected count. Question help is listed
even when discovery is idle. **Stop implementation** and **Stop question help** target
their own workers. Discovery pause/resume only affects discovery. Recent background
work retains assessment/execution/help outcomes and diagnostics; awaiting merge is a
waiting outcome, not an active worker. Snapshots restore activity after page reload.

Shared-queue verification (2026-10-19): type checking, all 208 deterministic tests,
the UI build and Chromium browser checks passed; the final queue/implementation
changes also passed 20 targeted tests. Browser fixtures cover simultaneous assessment
and help, the local/main phase transition, task-specific cancellation requests,
reload, interrupted/failed/completed outcomes and mobile width. The mobile capture is
`.reqwizit-state/queue-implementation-mobile.png`. These fixtures use snapshot overlays;
they do not qualify live model or GitHub delivery behavior.

Verified with deterministic service/API tests and Chromium at 1440px and 390px:
task/stage rendering, one status display, full-width header edges, sticky position
after scrolling, drawer controls/focus/dismissal and no horizontal overflow. Header and
drawer screenshots are saved as `.reqwizit-state/{header,queue}-{1440,390}.png`. No live model calls were used
for these checks; provider streaming remains subject to the runtime's emitted events.

### Appearance and dropdowns

Open **Settings → Appearance** to change the entire browser/desktop workspace:

- Six light presets: Sage (default), Paper, Cloud, Ocean, Lavender, and Sand.
- Six dark presets: Forest, Charcoal, Midnight, Deep Ocean, Aubergine, and Espresso.
- **Customize current preset** copies its accent, background, surface, and text
  colors into a custom palette. **Custom theme** reopens your saved palette without
  replacing it when switching presets. Borders, secondary text, selection, and hover
  colors are derived automatically. Low body-text contrast displays a hint.
- **Interface font** offers system sans, Inter/modern sans, humanist sans, book serif,
  and monospace stacks. Fonts resolve locally with fallbacks; there are no network
  font downloads, and Inter is used only when already installed.
- **Text size** scales interface typography from a 12–20px base (14px default).
- **Reset appearance** restores Sage, the default font stack, text size, and custom
  palette. Changes apply immediately and are saved under `reqwizit-appearance` in
  local browser storage, independently of project revisions and exports. Preferences
  persist across reloads in that browser profile or desktop installation; browsers,
  separate origins, and the desktop shell have independent local preferences.

Dropdowns share theme-matched borders, spacing, focus/disabled states, and chevrons.
Browsers supporting `appearance: base-select` also render themed rounded option
menus with selected/hover states and scrolling. Other browsers retain their native
option menus with themed closed controls. Native keyboard navigation, type-to-select,
and screen-reader semantics are retained. Forced-color mode uses native controls.

Deterministic Chromium checks cover preset application, custom palette/font/size
persistence, reset, contrast hints, actual picker keyboard selection/dismissal, and
390px mobile layout at 20px text size. Appearance screenshots are written to
`.reqwizit-state/appearance-{dark,mobile,dropdown}.png` by `npm run test:browser`.

Projects can connect to a local folder during creation or through **Settings → Project
workspace**. Generated requirements/progress files update after app and CLI changes;
the header shows their saved revision or sync conflict. **Project map → Manual
implementation records → Implementation progress** records manual build status and verification evidence independently of
requirements review. See [local project workspaces](project-workspaces.md) for file
layout, folder browsing, reconnect/retry, conflict resolution, and recovery behavior.

1. Create a named project with an idea; **Create & explore** starts its first round.
2. Start in **Design**. Use the feature filter to focus on an area if needed.
3. The first unanswered question opens automatically. Choose an option or type an
   answer, then save; the response moves to Submitted and the next question moves
   to the top and opens automatically. Other compact rows can be opened manually.
   Only one question is expanded at a time; unsaved answer drafts survive switching
   questions and background polling within the current page. No IDs are needed.
4. By default, submitted responses queue a follow-up organization/discovery round.
   Keep answering while discovery runs; waiting answers are processed individually after the active job.
   In **Settings**, disable **Automatically explore queued answers** to save without starting another
   round, then choose **Explore next gaps** when ready.
   Research and automatic-follow-up preferences are retained in this browser.
5. Expand **Add information** for free-form ideas/corrections. Original text is retained.
6. Open **Review** beside Design to approve/reject requirements one at a time,
   optionally adding direction for AI follow-up. **Project map** still exposes acceptance
   scenarios, supporting decisions, and confirmation/rejection controls. Review
   changes to confirmed information before applying reorganization proposals.
7. Use **Activity** for processing history, revisions, research sources, and technical
   context diagnostics. **Definition progress** is collapsed under the map/activity
   views; selecting a feature exposes its detailed assessment categories and evidence.

### Requirement review queue

**Review** shows a project-wide count of proposed/needs-review requirements not already
submitted. The feature filter scopes its cards. **To review** opens the first pending
requirement and advances after submission; **Submitted** shows durable processing,
saved/paused work, conflicts and failures; **Reviewed** includes approved/rejected
requirements and completed AI responses. Approval and rejection need no rationale.
An optional **Anything to add?** note is retained verbatim with the reviewed wording
and acceptance scenarios. Drafts survive tab changes and polling within the page;
submitted decisions survive reload/restart. Unsaved drafts are not persisted on reload.

Reviews use the answer queue, single-submission follow-up, automatic-processing preference, cancellation,
and explicit resume. While discovery runs, reviews wait for the next revision-bound
round without mutating its snapshot. An exact requirement fingerprint rejects changed
wording, acceptance, membership, evidence or status; unrelated project revisions do
not invalidate a review. A conflicting review retains its decision/note for resubmission.
An applied decision survives failed AI follow-up and is not duplicated on retry.

Each current review receives an AI response describing changes or remaining uncertainty.
Discovery prompts explicitly list the current batch's authorized review source IDs,
and their response schema restricts review responses to that list. Historical reviews
remain evidence but do not request another response; rounds without queued reviews
require an empty review-response list. Publication independently validates the batch.
Wider changes have a separate allowlist containing only current-batch reviews with
nonempty addenda. Their schema restricts change source IDs to that list, or requires
`reviewChanges: []` when no addenda exist. Approval/rejection is already saved before
AI follow-up and must not be replayed as a wider change.
With a nonempty addendum, discovery can revise an existing requirement (same ID,
**Needs review**), reject explicitly unwanted related requirements, or archive an
explicitly removed feature with its requirements rejected and open questions retired.
The change must cite a current review source in that exact batch. Whole-feature
retirement requires full detailed context and cannot discard waiting answers.
History, original input, prior revisions and answered questions remain. New requirements,
features and questions use the existing proposal path. Ambiguous direction calls for
targeted questions rather than assumed scope removal. Wider requests outside the bounded
working set require a focused follow-up. Ordinary reorganization of confirmed material
still uses organization review.

Deterministic checks cover optional notes, duplicate/stale decisions, atomic invalid
follow-up rejection, stable-ID revisions and feature archival. Chromium exercises
auto-advance, draft retention across tabs, approval with an addendum, rejection without
one during active discovery, reload, AI responses, new review items and mobile width.
Screenshot: `.reqwizit-state/browser-review.png`. These checks use fixtures, not live inference.

### Compact workspace and revising responses

The main header contains the project name, active connection, and project-wide
**Definition progress** percentage and bar across workspace views. The estimate
stays project-wide when filtering by feature and flags stale coverage as **Review
needed**. Settings opens from the sidebar gear icon, including on mobile.
The previous hero, statistics strip, permanent epic column, and permanent
health column are replaced by a single content column with expandable details.
User-facing feature groups correspond to the existing epic records. Reserved groups
are labelled **Shared project decisions** and **Items to organize**.

Question rows show their feature and, when available, a validated coverage category
(for example **Permissions**). New discovery prompts request the category and a
feature-specific rationale; older questions without a category remain valid and are
not heuristically classified. Expand **About this feature** for its saved purpose.

Use **Previous answers**, **Deferred / delegated**, or **Submitted**, then **Edit
answer** to change a response. Save confirmations also offer an immediate editing
shortcut. **Cancel** discards that question's draft and restores its saved response.
Saved answers retain their supersession lineage; linked requirements are marked for
review when a changed answer is applied. The map also provides answer-editing links.

A waiting response can be replaced atomically through the submission's optional
`replaces` ID. The replaced response stays in processing history as **superseded**
and is never applied. Replacement rejects responses that have already been applied,
started processing, or belong to another question/project. Retry uses the same
submission ID. A response already processing remains editable: the correction queues
against its current answer source for the next round, leaving the active snapshot
intact. Races/conflicts retain the draft and report an error instead of overwriting
newer information. Drafts are in-page state, not persisted across reloads.

**Project map** is an epic-level overview. Each active epic shows its saved purpose
without expansion, lifecycle status, delivery percentage/count, and outstanding
requirements/questions. **Open Design**, **Open Review** and **Open Implement** select
that epic in the destination tab. Shared project decisions and unorganized items appear
after the named epics with their own labels; empty special areas and archived epics
are omitted, while named epics without requirements remain visible.

Delivery reuses the same `projectProgress` calculation as Overall progress: current
verified delivery to the configured repository's main branch divided by all identified,
non-rejected requirements, including those awaiting approval. Manual assessments,
unmerged work and complete local code do not earn delivery credit. An empty epic says
**Scope not defined yet** rather than showing a misleading 0% bar; an area containing
only rejected requirements says **No active implementation scope**. Status labels are
Defining, No active scope, Needs review, Approved to build, In progress and Delivered.
Approved to build indicates reviewed scope, not runtime configuration/readiness.
Started coding, current partial/complete local evidence, or partial delivery make an
epic In progress. Outstanding reviews/questions remain visible alongside that status.

**View details** mounts requirement lists, acceptance scenarios, supporting evidence,
feature editing, dependencies, notes and organization controls only when opened.
Definition coverage remains a separately labeled estimate, with local assessment
counts distinguishing complete, partial, missing, unknown, unassessed and stale work.
The sidebar's **Definition progress** also retains its existing calculation; neither
definition measure certifies completeness or build readiness. Source scan controls
follow the overview. **Manual implementation records** retains the existing manual
editor behind a lazy disclosure, separately from automatic delivery tracking.

This is a presentation-only upgrade: persisted project/execution formats, stable IDs,
manual notes, assessment/delivery evidence and freshness rules are unchanged. Existing
projects display the overview directly without migration or additional model calls.

Verification (2026-10-19): type checking, all six progress calculation tests, the UI
build and deterministic Chromium browser checks passed. The map checks cover visible
purpose text, scoped navigation, lazy requirement/manual editors at 500 requirements,
empty and archived epics, mobile width, manual records earning no delivery credit,
33%/100% delivery and removal of stale delivery credit through polling. Screenshots:
`.reqwizit-state/browser-map.png` and `.reqwizit-state/browser-map-mobile.png`.
These checks ran on the available Node 20.11 environment; the documented development
baseline remains Node 22.12+. No live model calls were made.

Each round is bounded and stops for the human. It does not autonomously run an
unlimited sequence of calls: automatic follow-ups run only for new saved submissions.
Model calls consume subscription allowance and can
take a minute or more for detailed assessments/research.

### Processing and queue

Click the processing summary in the project header from any workspace tab to open
**Processing & queue**. Counts and contents cover all project areas regardless of
the feature filter. Idle, paused, stopped and attention states remain accessible.
The drawer shows the current task/stage, diagnostics and:

- **Currently processing**: full question text, exact submitted response, response
  type, submission time, and batch identifier for the active discovery round.
- **Waiting next**: durably saved submissions in submission order. These do not
  change the active round's revision; they are applied together at its boundary.
- **Saved · awaiting discovery**: applied answers/notes awaiting a manual round when
  automatic discovery was disabled.
- **Recent completed work**: submissions whose discovery result was successfully applied,
  collapsed by default.
- **Replaced responses**: superseded waiting answers retained only for history,
  collapsed by default.
- **Needs attention**: unsuccessful batches or responses whose question/previous
  answer changed before application. Original submitted text remains available.
- **Context blocked**: applied input whose compacted follow-up cannot fit even as a
  single response. Its answer/approval is saved; preflight records the revision,
  characters/budget, selected areas and largest sections without starting an AI job.

Questions and notes remain usable while discovery runs. Submitted questions move out
of the main question list and previous-answer forms while queued/processing; their
full text and responses appear in **Submitted** and **Processing & queue**. The Design tab counts
the remaining questions to answer. Other question drafts survive polling and
background round completion. Completed answers return to the previous-answer view;
responses needing attention become available for review again. Submitted responses
can be edited from the Submitted filter even while a round is active.
The queue and active-job view survive page reload. Each saved response receives its
own AI job, processed sequentially with fresh context at the latest committed revision.
Context includes the target and its linked evidence, project/dependency guardrails and
feature notes. Unrelated same-feature answers/reviews/requirements are explicitly
omitted or indexed; they are not pulled in just because they share an area. These
partial follow-ups cannot assess/reorganize the whole feature or change omitted records.
Progress reports one active response and how many are waiting.
An indivisible oversized response is isolated so fitting responses can continue.
The round status and Review submission history distinguish context-blocked follow-up
from a failed model call. After fitting work completes, blockers keep the queue paused.

Stop, a failed/stale round, or interruption pauses automatic processing. Open the
queue and choose **Resume discovery** (or **Explore next gaps**) to explicitly retry
applied responses and include waiting inputs, without adding duplicate human sources.
Conflicting unapplied responses need review and resubmission against the current
question; a retired question's retained response can be copied into a note. Restart
retains pending submissions and requires explicit resume rather than repeating model
calls. Context planning uses no model calls. Completed items stay completed when
a later item fails; resume retries only unfinished work and reuses saved sources.

A focused resume applies and analyzes only that area's queued/saved responses,
one response at a time. The drawer explicitly names the discovery scope inherited
from the workspace feature filter. Other areas stay pending, and the queue
pauses again if unrelated work remains. Select **All project areas** to let the
queue process remaining responses across areas sequentially. An indivisible queued
task whose mandatory human constraints still exceed the budget stops at preflight
with its budget summary retained on the submission; review that area's notes/dependency
scope or split its work, then resume to recheck. Unchanged retries do not create failed
batches, and corrected scope reuses the existing human source. Saved human input is
preserved. Direct service jobs still retain attempted manifests for oversized contexts.

## Epic organization

### Automatic requirement decomposition (2026-11-24)

New **Continue specification / Continue / Play** consent includes checks for large
accepted requirements, even when their wording already has human approval. Manual
**Improve requirements** also considers eligible proposed/accepted requirements.
Opening/upgrading a project, polling, and assessment-only **Review changes** do not
enable decomposition. Pending decisions/input still take priority. Existing completed
compatible refinement checks and dismissed proposals are reused, not repeated merely
because the workflow gained this capability.

Local advisory signals are 4,000 combined statement/rationale/scenario characters,
a 1,600-character statement, or at least six acceptance scenarios. These signals
invite semantic consideration, not mandatory splitting. A cohesive requirement may
remain intact. Split only independently testable behaviors, not implementation phases,
technical layers or arbitrary text lengths. Small compound requirements below these
signals are not automatically sent through decomposition in this slice.

Candidates use format-3 exact refinement batches with the full target and all its
supporting sources pinned. Every mandatory batch reads the draft and checks the
entire frozen proposal before publication. All original scenarios must have explicit
child mappings; the map alone does not establish semantic preservation. Missing or
oversized evidence blocks rather than being truncated. The existing 18,000-character
draft, 96,000-character request, 32-batch and cumulative four-attempt-per-step bounds
remain. Calls consume the current workflow's allowance. Completed empty outcomes need
no verification call; Stop/restart/portable adoption retain reads and spent attempts.

**Specification → Review** shows the original and 2–5 proposed children, their
scenarios and original-scenario mappings, with **Approve split** or **Keep current
wording**. All splits require approval, including unapproved originals. Approval
creates all children as accepted requirements in the same feature in one revision;
the original ID/body remains retained with a superseded explanation (internally its
status is `rejected`, as for consolidation), and the reviewed proposal records child
IDs. Every child inherits the parent's original source links and its own explicit
approval evidence. Historical references stay on the original rather than being
silently rebound to narrower behavior. Unresolved questions with explicit parent
write targets block approval; their permissions are never expanded to children.
Stale or pending-input approvals fail without partial changes.

Original implementation/check/delivery evidence is not copied as credit for children.
Dated definition findings stay saved; normal input fingerprints mark affected
assessments/plans outdated. Unchanged accepted children do not immediately enter
another decomposition pass; edits or added source evidence can make them eligible.
Existing epic checks can subsequently propose new features; combined requirement/epic
approval and editable child allocations are not implemented.

`npm run test:splitting` covers automatic/shared-budget scheduling, scenario/ledger
validation, atomic approval/history, anti-churn, cancellation/retry, pending input,
reader upgrade/rollback, multi-batch preservation, indexed archive exclusion and
portable continuation. `npm run test:browser:splitting` passed
preview, reload-without-calls, mobile layout and approval using a deterministic adapter.
Screenshot: `.reqwizit-state/browser-requirement-split-mobile.png`. Live semantic
quality and real-project threshold calibration remain unqualified. Decomposition is
not a guarantee that shared evidence will fit a smaller AI context.

### Automatic feature organization checks (2026-11-15)

New **Continue specification / Continue** permission includes candidate feature
organization checks. Once saved input and outstanding decisions are resolved, eligible
large features can be checked before further discovery/definition work. The existing
size hints (25 active requirements, 15 unresolved questions or 48,000 characters of
non-retired organized records) invite a semantic check; they never require splitting.
Question collection is not interrupted, and assessment-only **Review changes** does
not authorize organization work. A split always becomes a Specification decision,
with all existing records/choices unchanged until the user reviews and applies it.
Already-started tasks and compatible paid definition checkpoints take priority over
new advisory organization work. While questions are outstanding their count remains a
manual-check hint, not permission to work past the decision boundary.

These requests use the same owned workflow allowance and run receipt, not a separate
worker or an extra spending grant. Each organization window still allows at most eight
requests/five minutes, narrowed to the workflow's remaining allowance. A longer check
pauses for explicit continuation; completed reads/drafts/checks are retained. Pause
can save the current reply before stopping; Cancel aborts the owned task. No publication
occurs after a pause or input change. Failed dispatch reservations roll back both the
attempt and shared request charge. Other workers cannot spend or publish this work.

Automatic scheduling does not repeat completed keep/blocked/rejected-verification or
dismissed-split outcomes for unchanged feature evidence. Unrelated feature-map/model
metadata does not automatically cause paid rechecks. The scheduling key is a separate
local/dependency/incoming-boundary digest, **not** publication freshness authority:
every eventual proposal still needs the full exact-input basis and original validation.
Relevant changed records permit a new check. Accepted splits suppress immediate
resplitting of unchanged large destinations using their original review snapshot and
simulated map; missing originals defer automatic work instead of inventing a baseline.

Only the coordinator's own interrupted matching task resumes on a later explicit
Continue. Unrelated stopped manual checks remain available through their explicit
controls. Missing/oversized evidence or an unfit initial request remains advisory and
does not create a new readiness gate; other eligible work may proceed. A technical
failure during dispatched work still pauses normally and retains its checkpoint.

SQLite 81 preserves older grants and all format-1 organization checkpoints unchanged.
Opening/upgrading a project or selecting a processing mode neither opts old grants in
nor starts calls. Manual processing still needs an explicit action; organization policy
is local workflow consent, not portable permission. Conditional portable 52 continues
to carry the same task/review evidence. See [compatibility](migrations.md#coordinated-feature-organization-policy-2026-11-15).

`npm run test:organization` includes automatic sequencing, shared accounting, atomic
reservation rejection, anti-churn, Pause/Play and reader-upgrade fixtures. The automatic
mode of `npm run test:browser:organization` checks real Continue consent, shared request
counts, proposal review, no-spend reload and mobile width. Screenshot:
`.reqwizit-state/browser-check-organization-automatic.png`. Live boundary quality,
threshold calibration with real projects and editable allocations remain unqualified.

### Explicit feature organization checks (2026-11-14)

In **Specification → Organize features**, choose **Check feature organization** for
an active feature. Confirm the selected AI connection's use: each action allows up
to eight requests/five minutes. Opening a project, changing settings or seeing a
size hint starts no work. Shared Project-wide/Unorganized ideas areas cannot be split.

The check reads exact saved information in bounded batches, proposes keep/split/blocked,
then checks a keep/split decision against every original batch. Collection summaries
are provisional and cannot alone justify publication. Split proposals must allocate
every source question (including retired questions), requirement, note and research
finding exactly once into 2–10 new, nonempty, distinctly named features. IDs and human
choices are preserved. Original source bodies, incoming dependency definitions and
project/dependency guardrails remain authoritative; no research or coding is authorized.

The preview shows proposed names/purposes, record placement and dependencies. Applying
a split archives the original feature and redirects its incoming dependencies to the
destinations using existing organization validation. Original dated assessments remain
saved, but are not copied as current reviews of new features. Related definition
reviews and implementation plans can become outdated. The preview explains this cost.

All splits from this explicit action require review, even when their records are
unconfirmed. Existing ordinary discovery still follows DEC-010's automatic organization
rule for unconfirmed material. **Keep current** dismisses the proposal. Rechecking
unchanged inputs reuses the completed outcome, including a dismissed proposal, without
new calls or another pending decision. Relevant changed information permits a new check.
New check proposals have an exact-input basis: unchanged feature evidence/organization
survives unrelated model/review metadata revisions. Legacy proposals retain their
strict created-revision rule. Changed relevant inputs always block application.

**Continue organization check** explicitly grants another bounded window after Stop,
interruption or failure. Matching original reads/drafts/checks survive SQLite reopen and
portable adoption. Concurrent edits retain valid original replies before stale publication
is blocked. Changed exact inputs require fresh work; no automatic replay or silent
truncation is allowed. Indivisible records over 16,000 characters, more than 256 evidence
batches, or complete request/proposal packages over 48,000 characters block safely.

Advisory size hints currently use 25 active requirements, 15 unresolved questions or
48,000 characters of non-retired organized records. These are initial heuristics, not
proof that a split helps or a readiness gate. A cohesive large feature may stay together;
implementation phases and technical layers alone do not justify a product split.
Automatic scheduling was not implemented in this first slice; the dated follow-up
above adds it. Editable split allocations, nested feature hierarchies and live semantic
qualification remain outside the implemented scope.

Verification: `npm run test:organization` exercises deterministic storage/service/API,
upgrade and portable recovery. `npm run test:browser:organization` exercises explicit
consent, no-spend cancellation, the before/after preview and application with a fixture
adapter. Screenshot: `.reqwizit-state/browser-check-organization.png`. See the
[migration ledger](migrations.md#explicit-feature-organization-checks-2026-11-14).

### Existing discovery organization

Epics have stable identities, purpose, dependencies, and question/requirement/note/research
membership. **Project-wide** holds cross-cutting information. **Unorganized ideas**
is a provisional inbox, including old projects awaiting organization.

AI organization supports create/edit, move, split, and merge operations. New records
use temporary aliases in model output; application code assigns durable IDs and
validates references. Splits must account for every source record. Merges preserve
records and redirect dependencies. Dependency cycles are rejected atomically.

Only questions, requirements, research findings, and notes are movable records.
Original ideas and answer/review evidence remain provenance sources; organize the
related question or requirement instead. Discovery context explicitly lists movable
IDs. Invalid organization references reject the round atomically with a diagnostic
identifying the operation and ID, including undeclared aliases and evidence sources
mistaken for records. Saved human responses remain intact; use **Resume discovery**
or **Explore next gaps** to explicitly retry a failed round.

Routine organization of unconfirmed work is applied automatically. Changes moving
answered/delegated questions or confirmed requirements, or changing their epic's
definition, are queued for human review. Outdated proposals cannot be approved over
newer edits; reject and rerun discovery to obtain a fresh proposal.

Use **Add feature** in Project map, **Edit feature** inside a feature group,
and the requirement's feature selector to move a requirement explicitly. **Restore map
before this round** in **Latest changes** restores earlier membership/epic structure while retaining all
current human answers, requirement decisions, and research. New records move to the
inbox; coverage assessments are cleared for re-evaluation. It is a map undo, not a
rollback of human input.

## Definition coverage

Every active epic has nine fixed coverage areas:

1. Purpose and scope
2. Users and workflows
3. Behavior and rules
4. Data and lifecycle
5. Permissions
6. Dependencies
7. Failure behavior
8. Quality and operations
9. Acceptance scenarios

The model proposes statuses, importance, explanations, and evidence IDs. The
application validates references and computes the score:

| Status | Credit |
| --- | --- |
| Unknown / needs review | 0 |
| Partial | 0.5 |
| Defined | 1 |
| Not applicable | Excluded only with resolved human evidence |

Importance weights are critical **3**, important **2**, minor **1**. Missing areas
remain in the denominator with weight 2. A detailed unconfirmed proposal cannot
earn defined credit; unsupported partial/N/A assertions with no evidence earn none.
Research alone cannot resolve a user's product preference. Superseded/rejected
evidence invalidates affected checks; versioned question-answer links detect changed
responses. Each assessment is tied to its project revision and marked stale after
subsequent changes.

Project coverage uses equal weights for active epics plus the project-wide component.
An empty inbox is excluded; an inbox with active questions, non-rejected requirements,
notes, or research findings is included.
Epics without assessments count as zero. Split/merge operations do not inherit old
assessment credit. Structural discovery can legitimately lower the estimate.

The UI shows the current estimate, critical assessed gaps, open decisions, scope
confidence, and the change from before the most recent successful round. Confidence
is qualitative, not a statistical probability. Even **100% is only coverage of the
identified checks**, not proof that every feature is known or the release is build-ready.
Semantic evidence relevance and check importance are model judgments, not mechanically
proven entailment. Open a coverage area to inspect the actual supporting records.

## Question explanations and decision support

Discovery proactively requests explanations of technical terms, acronyms, and
context-dependent wording, with up to eight saved annotations per question.
Newly generated questions may include subtly underlined concepts in the question,
its rationale, and suggested answer labels/consequences. Hover, focus with the
keyboard, or tap to read **What it means** and **What it changes**. Escape, moving
away, or tapping outside dismisses the tooltip. Tooltips use saved annotations and
need no model call. Existing questions without annotations still work normally.
Invalid phrase/option references are omitted without failing the round; the round
changes report the count, and valid explanations and question wording are preserved.
Option selection has a separate **Choose** control so opening an explanation never
selects an answer. Users' own answer text is preserved as entered.

Click or keyboard-focus and activate any other word in an expanded question,
rationale, or suggested answer, then choose **? What do you mean by this?**.
This opens the question-help panel and asks the selected model to explain that
word with its exact surrounding text and project context, including for older
questions without annotations. The word tooltip stays open with a spinner while
the job runs, then shows a brief summary from the explanation's opening paragraph.
New requests ask for a one- or two-sentence opening summary; long openings are
excerpted to 420 characters. The full explanation remains in the help history below.
Reopening the word reuses its saved explanation without another model request,
including after reload. Earlier-revision summaries are labelled as earlier project
context, and any assumptions are flagged for review in the full explanation.
Word shortcuts share the saved concept tooltips' theme colors, typography, spacing,
borders, and shadow. Use **×** to close a word popup (keyboard focus returns to the
word), or **Canceled** to stop its pending/running clarification.
Closing the popup leaves an active request running; cancellation is explicit.
Escape or a click outside also dismisses the word shortcut; on mobile it appears
at the bottom of the viewport. The shortcut uses the same saved advisory history,
cancellation, and error handling as other follow-ups and never chooses an answer.

Expand **Help me with this question** on a question card to:

- **Rephrase simply** while preserving the original question and options.
- **Explain why it matters** for the project.
- **Show an example** with hypothetical details labelled as examples.
- **Help me decide** through contextual tradeoffs, conditional recommendations,
  assumptions, and a small follow-up when relevant information is missing.
- **Ask a follow-up** in your own words.

Each request uses the selected model allowance with research disabled. The original
question and current answer draft remain available. Responses, assumptions, follow-up
prompts, and request messages are saved locally as advisory job history and survive
reload/restart. Help never selects, saves, or delegates an answer and never confirms
a requirement. Save product decisions explicitly through the answer controls.

The panel shows loading, **Stop clarification**, and failed/cancelled/interrupted/
stale requests. Retry using a help action. One help request per project may run at a
time; discovery and answering remain available. Project changes during generation
make the result stale rather than presenting it as current advice. Saved earlier
exchanges show their context revision. Up to six recent completed exchanges join
new focused context, with an explicit omitted-history count; older exchanges are
dropped from the request as needed to fit. All exchanges remain stored. Help reserves
12,000 characters of the 48,000-character package for its request/history and can use
question evidence plus project guardrails independently of a large epic. Oversized
mandatory context fails before inference. Like other jobs, interrupted work
is recovered after its lease expires without automatically repeating model calls.

## Context management

Every round creates a fresh, revision-bound working set instead of replaying an
ever-growing OpenCode chat. It includes:

- Original human idea and project-wide notes; focused notes and any exact source
  records needed by selected requirements/answers. Notes added inside an epic are
  scoped to it; AI can reclassify notes while preserving their original text.
- A compact epic map and the previous interpretation, marked stale when appropriate.
- Full records/evidence for focused and project-wide areas, plus transitive dependencies.
- A recent-record index (up to 100 labels, clearly marked as excerpts).
- Relevant research excerpts, assessments, and pending organization proposals.

Before rejecting an oversized working set, the engine compacts avoidable overhead:
it omits AI-authored concept-tooltip annotations from question records and removes
recent-index labels that duplicate records already included in detail. It preserves
exact question wording, rationale, options, answer links, human sources, requirements,
assessments, and dependency scope. Tooltips remain saved and available in the UI.
The package explicitly describes these omissions; its manifest records the original
character count and counts of omitted annotations/duplicate labels. Section sizes
and the final budget check use the actual compacted JSON. This is deterministic
metadata removal, not AI summarization or truncation of human decisions.

Without an explicit focus, small projects initially include all active areas. If
that context is too large, selection retries with a submitted-response area, a
pending-question area, or the first ordinary epic. Larger projects start focused;
submitted-response areas take precedence over unrelated pending questions. Every
area required by the current batch and all selected dependencies remain included.
Without an explicit question target, the five-pending-question limit is project-wide. Discovery prompts report the global
pending count and remaining slots even when some questions are outside the working
set. The response schema caps new questions at the available slots plus detailed
pending questions eligible for evidence-backed retirement; deferred retirements free
no slots. A full batch can still receive summary, requirement and assessment updates
with no new questions, including when targeted gap runs already saved a larger
backlog. Explicit targeted gap packages instead have a per-response bound and may
exceed the project-wide soft stopping target; see Questions ready above.
Input detail normally targets **48,000 characters**. If full detail still does not fit,
the deterministic task planner switches to an explicitly partial working set:

- Pin current input records, all current human sources in selected discovery areas
  (including project-wide and transitive dependency decisions), non-proposed
  requirements, related proposals, and exact task/unconfirmed-requirement evidence.
- For historical answered questions pulled in by retained human answers, keep exact
  wording, options, answer links, and provenance links, but make workspace excerpts
  that only motivated those questions optional. A task question (or its current
  answer source) still pins its files; unconfirmed requirements still pin their source
  files. Human evidence links continue to resolve. `tasks-v3` packages explicitly
  list omitted historical question/file links and prohibit citing those omitted
  files or claiming their implementation was reviewed.
- An accepted background requirement with current human confirmation keeps its exact
  statement, acceptance scenarios, provenance links and all human evidence, while
  workspace excerpts used only to motivate it are optional. `tasks-v6` packages list
  those links in `omittedRequirementWorkspaceEvidence`; omitted files cannot be cited
  or treated as reviewed/current implementation. A requirement/review being processed
  now, or cited directly as motivation by the current question, still pins its files.
  Any other included evidence needing a file pins it too. Needs-review/unconfirmed
  requirements and missing, superseded or mismatched approvals keep full file evidence.
  Approvals still persist and receive queued follow-up; this changes evidence selection.
- Keep question wording, options, status, and answer links exact. Remove generated
  concept annotations and `whyItMatters` outside task questions. Human text is never
  summarized or truncated. Previous assessments and organization proposals stay saved.
- Broad discovery can fill remaining space with fitting related proposals, open questions,
  and research. Isolated queued follow-up does not refill unrelated feature detail.
  A separate index of up to 60 excerpted labels is navigation only. Its oldest
  labels are dropped as needed to fit exact evidence and optional detail; an
  oversized navigation index cannot cause a mandatory-evidence budget failure.
- Preserve project summary, goals, actors, assumptions, scope confidence, and existing
  assessments when applying partial results. Partial passes cannot perform organization
  operations or replace whole-area coverage assessments.
- Process each queued submission with its own exact evidence closure and guardrails,
  regardless of how many other responses could fit. Each commits independently and
  the next replans at the latest revision. No job claims multiple submissions.

This continues finite submitted work, without autonomously generating discovery
rounds beyond the queue. After context selection and compaction, a discovery task whose
mandatory evidence exceeds 48,000 characters can use a **96,000-character hard
fallback bound**. This fallback retains exact human constraints and linked evidence,
adds no optional detail, and records the expanded budget and selection reason in
the job manifest with a visible progress message. Before rejecting a package above
that hard bound, discovery also removes task questions' AI-generated `whyItMatters`
explanations. The package lists affected question IDs and the manifest records the
omission; exact question wording, options, answers, and linked evidence remain.
Saved question help remains available in the UI. Lossless sharing now targets the
normal **48,000-character** bound for oversized mandatory-only discovery packages,
even if they already fit below 96,000. A compacted package that fits keeps the normal
budget and does not refill the recovered space with optional detail. Discovery shares
repeated text fields and exact repeated lines of at
least 80 characters (including ordinary short requirement review statements)
through a `sharedText` table. This lossless wire encoding also handles wording embedded
in saved review snapshots: records retain their IDs and links, and text fields use
references or ordered literal/reference parts. Expanding them reproduces the exact
text, including whitespace. The prompt explains the encoding and requires citations
to record IDs, never text-table keys. `tasks-v2` manifests record original/final sizes,
shared-text/reference counts, and final section sizes. The table is used only when
it reduces the package size; saved records and UI text remain intact.
If repeated text is insufficient to reach the normal target, another pass shares repeated record and
scope IDs through `identifierTable`. Integer values in identifier fields (`id`,
names ending in `ID`/`IDs` except `sharedTextID`, and `dependencies`, including array
elements) reference the table's exact original strings. Other numbers and human
prose are unchanged. The prompt requires expanded original string IDs in all output
and citations; validation and manifests retain original IDs. `tasks-v4` manifests
record identifier/reference counts and pre/post sizes. This pass is retained only
when it saves space and does not raise the hard bound.
If the package is still above the normal target, `tasks-v5` replaces repeated field
names with record tables: ordered `columns` and `rows`, plus `absent` coordinates
for missing fields. Source/question/requirement records and nested options can use
these tables. Values, whitespace, record order, and provenance are preserved exactly;
the prompt requires table expansion before resolving ID/text references. Both each
table and the complete pass must save space. Manifests record table/row counts and
original/final sizes. Stored/UI data keep their original object representation.
Question help and scan planning keep their separate bounds. Mandatory evidence beyond 96,000 characters still fails
before inference and may require a scope/dependency split.
Omitted records and excerpted indexes are explicitly reported; references to evidence
outside the working set are rejected. Each job records a versioned context manifest,
revision, focus, included/omitted IDs, character count, and section sizes. Task packages
also record partial scope, task/indexed IDs, selection reason, and submission IDs.
Activity technical details distinguish task-sized passes and their response counts.
Oversized
failures also retain their attempted manifest and report the actual size, budget,
number of included areas, and largest sections before any model call.

This is a conservative working-data character budget, not an exact model tokenizer,
total prompt-size limit (instructions/schema are additional), or dynamic provider
context-window calculation. Persisted source records remain authoritative;
epic descriptions and AI interpretations do not replace them.

Partial passes also use a smaller task-specific prompt and response schema. They
return fixed valid placeholders for global summary/scope and empty global arrays,
whose values are not applied to the project. Full organization/coverage instructions
and schemas stay available to complete passes. Research-disabled calls require empty
research findings, and a zero-question budget has no question-item payload schema.
App-authored table explanations define lossless decoding without duplicating all
those instructions in every prompt. These changes reduce input/output overhead while
storage independently enforces scope, evidence, and stale-revision rules.

## Research

Targeted research is enabled by default in the browser and can be disabled before
creation or in **Settings**. Sources appear under **Activity → Research sources**. The CLI remains opt-in:

```powershell
npm run reqwizit -- analyze --project "project-id" --expected-revision 1 --research
```

The research profile exposes only `websearch` and `webfetch`. The prompt requests at
most four calls; event monitoring cancels unexpected tools or budget overruns, and
the final stored tool trace is checked before applying proposals. This is a monitored
budget, not a guaranteed pre-dispatch billing ceiling for parallel tool calls.

Findings must cite URLs observed in successful tool output. Fetched pages and search
snippets are distinguished. Links merely appearing inside a fetched page are not
treated as retrieved pages. Sources retain retrieval dates, excerpts, and findings;
full runtime tool output remains associated with the recorded OpenCode session.
Citation validation proves retrieval provenance, not the truth or entailment of every
model-authored claim. Retrieved content is evidence, not a user's product decision.

## Local service boundary

The server binds only to 127.0.0.1, validates Host, requires a per-launch session token
for APIs, checks same-origin mutations, bounds request bodies, and serves only built
UI assets. OpenCode/provider credentials remain in the runtime. Browser clients never
access SQLite or provider credentials directly.

Discovery runs as background work in the foreground service process, so closing or
reloading the page does not cancel it. Shutdown cancels owned work. After an unclean
exit, expired leases are classified without repeating model calls or stealing live
leases. CLI processes still use the shared store/service in process; automatic
daemon discovery and CLI-to-HTTP attachment are not implemented.

## Verification and known limits

October 15, 2026:

- Inline summary follow-up: type checking, all 76 deterministic tests, production
  UI build, and Playwright checks passed. Browser coverage verifies the word
  tooltip stays open through loading and completion, shows only the opening
  summary while retaining the full response below, dismisses with Escape even
  after its request button is replaced, and reopens saved summaries on mobile
  and after reload. Earlier project context is labelled. No live model calls
  were made for this follow-up.

- Proactive concept/word-help update: type checking, all 76 deterministic tests,
  the production UI build, and Playwright browser checks passed. New browser
  coverage exercises question and suggested-answer word shortcuts, keyboard
  activation/Escape, immediate and running-job spinners, preserved drafts and
  option choices, persisted clarification history after reload, and mobile layout.
  No live model calls were made; the more proactive annotation prompt's live
  explanation frequency and quality remain unqualified.

- Compact-workspace checks passed type checking, deterministic tests, the UI build,
  and Playwright browser checks. Browser coverage includes collapsed question rows,
  feature/category context, editing/cancelling saved answers, waiting-answer
  replacement with retained history, the grouped map and requirement confirmation,
  explanation tools, draft preservation across question switching and round completion,
  queue reload persistence, and mobile layout without horizontal overflow. API checks
  exercise corrections during processing and the next round's authoritative answer.
  These checks use deterministic adapters; no live model call was made for this UI change.

- Deterministic core/API checks cover organization, evidence validation, scoring,
  backward compatibility, context bounds, CSRF/session checks, revisions, and jobs.
- Resume-overflow regression checks cover failed-job size diagnostics, zero adapter
  calls on overflow, focused recovery of answers/notes without duplicate sources,
  retained submissions in other areas, and size-aware automatic context selection.
  In this fix's verification run, the type check and relevant deterministic tests
  passed and the UI built. The full browser check stopped at the existing mobile
  concept-tooltip tap assertion (`src/web/browser-check.ts:79`), before queue checks;
  this run does not establish a passing end-to-end browser result.
- Follow-up compaction checks passed type checking and 34 relevant deterministic
  core/service/API tests. They verify oversized focused contexts can fit by removing
  explanatory metadata and duplicate labels, exact saved records remain intact, the
  adapter receives the compacted JSON, and still-oversized inputs remain blocked.
  No live project/model verification was performed for this follow-up.
- Question-help checks cover exact concept references, advisory-only persistence,
  history across SQLite reopen, malformed responses, cancellation, failures, stale
  revisions, expired leases, concurrent-request guards, and input/context bounds.
  Browser checks cover tooltip hover/focus/tap/Escape, separate answer selection,
  rephrasing, follow-ups, cancellation, saved history, and draft preservation.
  These checks use deterministic adapters; live model explanation quality and
  semantic preservation of rephrasing have not yet been live-qualified.
- Playwright exercised project creation, epic selection, option-based answering,
  confirmation, answering during deliberately held background rounds, processing/
  waiting views, draft preservation across round completion, queue reload persistence,
  and a 390px mobile layout without horizontal overflow. This uses a synthetic adapter
  with no model calls. Deterministic storage/API tests also verify batched contexts
  across epics, idempotent submissions, conflicting answers, failure pause/retry, and
  explicit resume after service shutdown/restart.
- A real ChatGPT `gpt-6.1-sol` round fetched the official RSS 2.0 specification and
  Atom RFC 4287 through two webfetch calls. It saved four source-backed findings,
  two functional epics, three questions, two proposals, and coverage assessments.
  The resulting project estimate was **27%**. Job:
  `0a810ac4-d98f-4ea9-948d-5aca908c38a8`; pre-rename local demo store: `.wizard-state/browser-live`.
- The preceding research attempt hit an unintended 90-second HTTP deadline and
  preserved revision 1. The shared HTTP wrapper was fixed to retain SDK Request
  cancellation and allow a five-minute prompt deadline; the retry completed.
- Live webfetch is verified. Websearch exposure/extraction is implemented but live
  websearch, adversarial permission enforcement, and over-budget cancellation have
  not yet been live-qualified. No claim of a general tool sandbox is made.

Historical-question evidence follow-up (2026-10-16): read-only planning against the
reported saved batch `3f545e12` at revision 75 reproduced the 105,552-character
failure even after shared-text compaction. Eight workspace excerpts were included
only through historical answered-question motivation, with no links from included
requirements. Making that motivation optional reduced this exact task package to
78,576 / 96,000 characters, retaining human decisions, questions/options, requirements,
and required file evidence. This was local planning only, with no inference or changes
to saved project/submission state. Regression coverage also checks that making an old
question or its answer the current task restores mandatory file evidence.
`npm run check`, all 141 deterministic tests, and `npm run build:desktop` passed.
The rebuilt desktop planner was also checked read-only against this same saved batch;
all previously included human sources and requirements, plus question wording/options/
answer links, were verified exact. The saved requirement remains accepted; its failed
AI follow-up awaits explicit resume. The build emitted Node engine warnings under
the available Node 20.11 host; Node 22.12+ remains the development baseline.

Queue preflight guards (2026-10-16): `npm run check`, 49 targeted core/storage/API
tests, `npm run test:browser` and `npm run build:desktop` passed. Regression coverage
isolates an oversized first answer while a second feature completes, retains blockers
across queue restart, verifies repeated unchanged resumes create no failed jobs, and
checks successful scoped recovery without duplicated human input. The browser check
approves a requirement against oversized unique guardrails and verifies that acceptance
is saved, Review/round/queue show the context blocker, reload preserves it, repeated
resume adds no job, and diagnostics fit mobile width. Screenshot:
`.reqwizit-state/browser-context-blocked.png`. The desktop build succeeded after closing
the app to release SQLite's native file lock; the Node 20.11 host emitted engine warnings
and Node 22.12+ remains the development baseline. A compiled-desktop queue fixture
also verified two unchanged over-budget resumes create zero jobs/model calls and only
one copy of the human source. No live model call was made.

Review-related context follow-up (2026-10-16): read-only planning against failed
answer batch `c3ee3fb3` at revision 118 identified 22 accepted requirements pulling
five workspace excerpts (32,566 characters of file text) into later task context.
Making only confirmed background requirements' workspace motivation optional reduced
the package from **98,165 to 86,032 / 96,000 characters**. Two excerpts were omitted;
three remained required by the current question and its motivating requirement.
All previously included human sources, requirement records and question wording/options/
answer/evidence links were reconstructed exactly. The saved answer “Adopt 3D graphics
for this release” remains intact. No inference, retry or project/submission mutation
was performed. New regression coverage checks current review/requirement/approval-linked
question file restoration and retention for unconfirmed, superseded or wrong-owner
approval evidence. Live response quality remains unverified.
`npm run check`, all 147 deterministic tests, desktop TypeScript compilation, and
`git diff --check` passed. The compiled desktop planner also produced 86,032 characters
for this batch in a read-only check.

Prompt/planning optimization follow-up (2026-10-16): on saved batch `0418c5e0` at
revision 108, the full discovery prompt shrank from 100,237 to **93,457 characters**
while the evidence package remained exactly 82,048 characters. Instructions/schema
overhead fell from 18,189 to 11,409 characters. Read-only warm planning samples were
roughly 33 ms before versus 14–16 ms after incremental index sizing; this is a local
microbenchmark, not a model-latency claim. Partial response placeholders are checked
against the normal Analysis contract and preserve global interpretation in storage.
New checks cover no-research/zero-question schemas and exact escaped/Unicode index
size accounting. Live token usage, model interpretation, and output-latency savings
remain unverified; no inference or queue retry was performed.
`npm run check`, 46 targeted core/service/research/API tests, desktop TypeScript
compilation, and `git diff --check` passed. The compiled desktop prompt was also
checked read-only at the same 93,457-character total.

Proactive compaction follow-up (2026-10-16): the same saved batch at revision 108
now plans at **82,048 / 96,000 characters**, down from 104,810 before lossless sharing
and 87,994 with text/ID sharing alone. Tables save a further 5,946 characters; exact
source, requirement, question/options/evidence-link, and task-ID reconstruction was
verified read-only, with no model call. Deterministic coverage also verifies early
compaction within the normal budget and five saved responses sharing a mandatory-heavy
background in one call. Large-context live use of record tables remains unverified.
`npm run check`, 43 targeted core/service/API tests, and desktop TypeScript compilation
passed. The compiled desktop planner also produced 82,048 characters in the read-only
saved-batch check. No inference or queue retry was performed.

Identifier-sharing follow-up (2026-10-16): read-only planning against saved batch
`0418c5e0` at revision 108 reproduced its 102,952-character shared-text package
(104,810 before text sharing). Lossless identifier sharing reduced it to
87,994 / 96,000 characters. Decoding both tables reproduced the included sources,
requirements, exact question wording/options/answer/evidence links, and task IDs.
Saved project state was unchanged; no model call or automatic queue retry was made.
`npm run check` and 30 targeted working-set/discovery/help tests passed, including a
synthetic package that exceeds the hard bound after text sharing alone and exact
round-trip coverage for both encodings together. `npm run build:desktop` passed
after closing the running app to release its native SQLite file lock; the rebuilt
desktop planner also produced 87,994 characters for this saved batch in a read-only
check. The Node 20.11 host emitted engine warnings; Node 22.12+ remains the baseline.
Large-context live output quality
and successful model use of the new identifier encoding remain unverified.

Single-submission queue correction (2026-10-16, DEC-021): queue inference now processes
one submission per job, with isolated context from the start rather than grouping
saved responses or importing unrelated feature history. Read-only checks against
revision 264 reproduced all 12 saved blockers individually at roughly 96,100–96,400
characters under the old planner: grouping alone was not the cause. The isolated
planner fits each at **45,839–46,627 / 48,000 characters**. Exact included sources,
requirements and question wording/options/links were verified, and other waiting
review sources were excluded. The compiled desktop planner produced the same bounds.
The database was unchanged and no live inference or queue retry was performed.
`npm run check`, all 152 deterministic tests, `npm run test:browser` (including the UI
build), desktop TypeScript compilation and `git diff --check` passed. Regression
coverage includes 12 separate review jobs, serial processing across reloads, fresh
revisions, guardrail/file retention, blocked-item skipping, failure/cancellation,
explicit restart/resume and no replay of completed work. Earlier grouping/compaction
measurements below describe their dated implementations, not current queue policy.

Hard-bound review fallback (2026-10-16): read-only planning reproduced the spark-emitter
review submission `cdaf000e` at revision 261 at **120,493 / 96,000 characters** after
lossless sharing. A final `tasks-v7` pass explicitly omits generated rationales for
currently human-confirmed background requirements and unselected historical option
consequences, reducing this package to **95,544 / 96,000 characters**. It retains exact
human sources, requirement wording/scenarios/links, question wording, all option labels
and selected consequences. Option consequences are omitted only for a unique exact
current answer-label match; freeform, ambiguous, superseded and current-task-linked
answers retain all consequences. Current task requirements and unconfirmed requirements
retain their rationales. This pass runs only after the encoded mandatory package still
exceeds 96,000 characters; the cap remains unchanged and oversized human evidence still
blocks inference. Omissions are named in context and must not justify new decisions.
No model call, queue retry, or project/submission mutation was performed.

Verification: `npm run check`, all 151 deterministic tests, and desktop TypeScript
compilation passed. Read-only decoding of this saved package verified 87 source
records exactly, 57 requirements with only the named background-rationale omissions,
and 28 questions with only the named unselected-consequence omissions. The spark-emitter
task's full requirement remains present. Project and submission payloads were unchanged.

Lossless context-sharing verification (2026-10-16): `npm run check` and all 140
deterministic tests passed. Regression coverage includes a 105,552-character mandatory
package, exact reconstruction of shared review/requirement evidence, unchanged stored
records, adapter/prompt delivery, persisted diagnostics, and a genuinely oversized
unique-evidence package that still stops before inference. No live model call or
verification against the reported project's saved data was performed.

Automatic context management verification (2026-10-15): `npm run check` and all
62 deterministic tests passed, including a 50,777-character post-compaction fixture,
multi-area and single-area grouping, dependency/confirmed-evidence retention,
partial-result guards, later-group failure/cancellation, restart/resume, and bounded
question help. `npm run test:browser` passed with Chromium and includes the production
UI build. These checks use deterministic adapters; large-context live model output
quality has not been qualified by this change.

Remaining work includes deeper scenario/conflict review, readiness baselines, richer
requirement editing, tokenizer/model-capacity calibration and live qualification of
large-context task passes,
provider auth onboarding and portable handoffs. The [Electron desktop wrapper](desktop.md)
now reuses this workspace and adds native folder selection and quit/cancel lifecycle.

### Browser check setup

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.reqwizit-state/browsers"
npx playwright install chromium
npm run test:browser
```

Browser checks build the UI and write ignored screenshots under `.reqwizit-state/`.
The rename checks verify the Reqwizit page title and branding, migration of legacy
browser preferences, and preservation of newer preference values. Existing
Playwright installations can be reused by setting `PLAYWRIGHT_BROWSERS_PATH` to
their installation directory.
Routine checks: `npm run check`, `npm test`, `npm run build:ui`, `git diff --check`.
## Processing performance diagnostics (2026-11-28)

Updated backend diagnostics distinguish runtime setup, completion wait and saved
reply reads per measured adapter attempt. Individual read/check packets expose raw
pinned/background/draft/envelope sizes, and rejected shared cohorts expose numeric
packet/reserve/original-support breakdowns. Older work stays unknown rather than
receiving fabricated measurements. No new model calls, retries or grants are added.
Historical packet reuse reduces repeated local encoding; it does not skip AI checks.
See [delivery plan](processing-improvement-plan.md) and
[measured scope](discovery-performance.md#implemented-seventh-slice-historical-packet-reuse-and-processing-attribution).
