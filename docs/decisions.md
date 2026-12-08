# Decisions and open questions

## Confirmed product direction

**Process a completed answer batch automatically (2026-12-07).** The user wants
answer processing to run once all questions have been answered, without a separate
Process answers click. A new browser save that answers the last outstanding active
question authorizes the existing finite answer-review path, limited to untouched
saved answers (at most 128), without research or subsequent discovery/coding.
Deferred questions and unresolved blockers keep the batch waiting. This narrowly
supersedes click-only dispatch for completed Manual/Guided answer batches; it is
not permission to retry failed/stopped work, renew grants or run on page load.
Session Stop and persisted workflow human pause remain authoritative. Existing legacy
per-answer opt-in remains compatible.

**Automatic resolution options and one save action (2026-12-07).** When a
saved-response question/conflict needs a human decision, the user wants AI
resolution options prepared automatically, not another Show choices click.
The visible resolution workspace may prepare one bounded advisory request per
exact current conflict/revision, serially and only when other work is idle.
It never selects an option, changes requirements or resumes verification.
Reuse completed advice; a saved failed/cancelled/interrupted attempt prevents
automatic retry across reload/restart. Explicit retry remains available.
Already-settled draft corrections are not new choices and do not trigger advice.
Consolidate the duplicate submit controls into one **Save & continue** action:
save the chosen human decision, then request the existing bounded review.
This narrowly supersedes earlier no-inference-on-view guidance for current
resolution cards only, not history, Settings, generic navigation or background
startup scans.

**Definition-first progress (2026-12-07).** The user approved separating visible
definition progress from delivery, exposing live saved-work counts and assessment
freshness, showing epic/topic coverage, and explaining changes or unchanged scores.
New Design search receipts must be visible without treating question volume,
empty searches or paid calls as completeness. Reuse existing exact evidence and
targeted refresh; no automatic assessment/model spending is enabled by viewing
the workspace. The former lifecycle percentage stays secondary. See
[implemented scope and remaining automation](browser-workspace.md#definition-first-progress-2026-12-07).

**Faster target-based Design collection (2026-12-04).** After the updated explorer
produced only one question, the user requested optimizing discovery first and
then continuing until the desired question count is ready. Fresh renderer clicks
now explicitly authorize a bounded target collection rather than a single review.
Reuse current frozen preparation, bound concurrent IO/search caches and publish
once; continue after successful partial/empty batches with different topics.
Keep Stop, finite duration/round/no-progress limits and explicit shortfalls.
Never invent questions, retry failed paid calls automatically, widen old grants,
discard prior evidence or claim live performance/yield qualification from fixtures.

**Opportunity-first Design (2026-12-03).** After further empty reviews, the user
approved replacing normal Design's fixed scenario-category selection with
product-experience/opportunity discovery followed by prior-decision validation.
Prioritize consequential unfinished choices and thin/unvisited intended areas,
not the most elaborate settled rules. Track concrete topics without claiming
feature/category completeness; include source-grounded features lacking existing
requirements. Keep separate repair findings, explicit per-click allowance, old
paid progress/results, citation/ownership checks and normal human answer handling.
No question quota, automatic retries or proof of live semantic yield is approved.

**Plain-language workspace (2026-12-03).** The user rejected exposing the discovery
engine's internal explanation, OpenCode/AI terminology, checkpoint controls and
report/export/status buttons as normal Design UI. Show normal question cards,
brief outcomes and simple progress/Stop instead. Keep account/provider information
in Settings and diagnostic tooling under Logs' existing technical disclosure.
This presentation change does not alter paid-call consent, publication validation,
saved evidence or recovery semantics.

**Agent-led specification exploration experiment (2026-12-03).** The user approved
testing whether OpenCode can discover useful gaps/conflicts by navigating a
readable whole-specification workspace instead of receiving app-selected evidence
packets. This authorizes an isolated, explicitly bounded experiment, not replacing
SQLite, changing normal discovery, publishing unverified questions or resetting
paid jobs. The terminal slice exports a frozen current Markdown projection and
exposes app-owned read/search/list tools; proposals remain separate for human
comparison. Live semantic yield, cost and adversarial runtime permissions remain
unqualified. See [commands, scope and verification](specification-exploration.md).
The user subsequently approved opt-in browser integration. The Specification panel
reuses that engine and its original evidence/checkpoints, adds explicit allowance
consent and owned cancellation, and keeps exact human repair preview/approval
separate from exploration. This does not approve replacing ordinary discovery or
automatically publishing model findings.
After the desktop capture still exercised the unchanged Design packet pipeline,
the user explicitly approved connecting whole-specification OpenCode exploration
to the normal Design question workflow. Fresh manual Discover/Find more actions
may now create structurally validated pending question cards with options/evidence;
the human's later answer uses existing processing. This does not authorize
automatic requirement repairs, question quotas, repeated paid calls after an
empty screen, old-job replay, or widening saved continuous grants.

**Efficiency by design (2026-11-24).** The user requested a standing agent rule to
consider processing and storage efficiency when adding features. New features and
substantial changes must assess applicable runtime/memory, startup/polling, AI usage
and persistent-growth costs, with representative checks for scaling-sensitive paths.
Prefer bounded incremental work and exact sharing, never omitted evidence or lost
paid/recovery history. This adds development guidance only; no persisted format,
assessment semantics or runtime behavior changes. See the
[architecture checklist](architecture.md#efficiency-design-checklist) and
[agent rule](../AGENTS.md#processing-and-storage-efficiency).

**Lossless storage optimization (2026-11-24).** The user approved committing/pushing
the preceding changes, then implementing storage optimization without duplicated or
omitted information. Prefer exact shared records and preserved historical meaning
over age-based deletion. The first implemented slice is opt-in shared revision
storage with a verified offline compacted copy; it does not authorize automatic
replacement of a running user's database, history expiry or resetting paid work.
Broader receipt sharing/compression and retention controls remain follow-on work.
See [implemented scope and safeguards](storage-optimization.md).

**Review includes bounded review usage (2026-11-24).** The user explicitly requested
that clicking Review imply permission for that review, without a separate Allow
action. Saved-response Review/Continue review now includes an eligible ordinary or
one-time transport-recovery extension in the same exact-job request. Keep usage
disclosure, finite caps, original attempts and backend freshness/eligibility checks;
viewing tabs, issues or reloading is not review authorization. This does not authorize
unrelated work, research, coding, repeated recovery grants or automatic product approval.
See [implemented interaction](browser-workspace.md#review-click-includes-bounded-ai-usage-2026-11-24).

**Helper visibility in the app (2026-11-24).** The user requested app controls instead
of terminal-only process management. Experimental Settings now shows safe lifecycle/
connection observations and offers explicit-consent check/sign-in/stop. This does not
select an account/model for coding, widen the helper protocol, launch it on page load
or remove credentials. Reuse the explicitly authorized store in place, and surface
unconfirmed cleanup rather than silently reset data or take over another worker.
See [behavior and limits](embedded-helper-auth.md#app-controls-2026-11-24).

**Embedded helper authentication slice (2026-11-24).** Continuing the approved helper
pilot adds a separately consented, SDK-native ChatGPT authentication profile, not a
coding enablement or default route switch. Source inspection found plaintext SDK
SQLite credentials; developer login requires explicit storage acceptance and private
Windows CurrentUser/LocalSystem ACLs. Existing direct-provider DPAPI/legacy OpenCode
credentials are not copied. The metadata profile and saved work retain their original
identity/capabilities. Manual authorization was user-reported and one OAuth connection
persisted across two clean reopens without provider/model requests. Refresh, model
access, remote revocation, coding safety and distribution eligibility remain
unqualified. See [implementation and limits](embedded-helper-auth.md).

**Embedded coding engine direction (2026-11-24).** The user approved evaluating
direct providers for requirements work and the embedded OpenCode V2 SDK for coding,
rather than immediately forking or replacing the agent engine. The offline spike
passes under Electron's Node 24 but blocks on the shared Node 22 baseline; published
dependency engines, packaging, authentication/session continuity and coding safety
remain gates. No default route/runtime-baseline change, credential copying, session
reset or live inference is authorized by the spike. See
[findings and rollout gates](embedded-opencode.md).

Follow-up proposal (not a shipping/default decision): an app-owned Node 26 helper
can satisfy SDK 2.1.4's offline runtime/dependency checks without raising the shared
Node 22 baseline. It retains a process and adds packaging weight, so lower overhead
must still be measured. Keep the current SDK/client version as candidate; comparison
2.4.1 did not resolve same-process compatibility. Helper IPC, packaging, credentials,
session adoption and coding safety are not yet qualified.

The user subsequently approved the opt-in helper transport/packaging pilot. Its
implemented first slice is **metadata-only**, using the separately pinned private
Node 26/SDK 2.1.4 graph without changing app runtime requirements or default routes.
It has stable private-session identities and no prompt/tool/auth RPC. The measured
uncompressed bundle is about 427.4 MiB; do not infer lower overhead or release
readiness. See [implemented pilot and remaining gates](embedded-helper-pilot.md).

**Project-focused responsibilities (2026-11-11).** Users answer questions, approve
requirements only when needed and resolve conflicts with clear choices directly in
their responsible tab. Internal batching, scheduling, checks and safe technical
recovery belong to the app; diagnostic detail belongs in exportable Logs. Necessary
lower-level authorization uses a high-level project explanation, clear consequence
and one approval action with optional Details. Simplification must not silently
expand usage, disclosure, coding or publication permission. See
[contract, first implementation and remaining work](project-focused-workspace.md).

**Guarded joint-input exception (2026-11-09).** After read-only selected-model capacity
investigation, the user approved **200,000 characters** as an exception ceiling for
indivisible joint evidence, with **96,000 as the ordinary packing target**. A larger
packet needs separate whole-prompt/model-capacity admission with full output and runtime
headroom. Preserve all 14 paid replies and joint flags; do not repeat inspection to
shrink the group, truncate evidence, silently change models or raise the ceiling again.
See [compatibility and verification](migrations.md#guarded-200k-joint-evidence-exception-2026-11-09).

**Evidence-first lookup recovery (2026-11-09).** After the v2 model correctly refused
to certify separation without seeing the missing bodies, the user approved a bounded
evidence-acquisition pass with the draft frozen, followed by conservative exact joint
comparison groups. Inspection is not approval, original-step coverage or independence.
Retain all paid work and all flagged joint constraints; oversized indispensable groups
must still stop. See [compatibility and verification](migrations.md#evidence-first-blocked-lookup-inspection-2026-11-09).

**Counterpart-preserving lookup clarification (2026-11-09).** The user approved
extending Play's model clarification to oversized lookups with non-pinned counterparts.
Only an explicit model confirmation may separate the requested originals; every
comparison must retain ALL counterparts, complete support, the full draft and pinned
answers. Genuine all-requested-bodies comparisons or uncertainty still stop. Preserve
paid work/attempts and every mandatory verification; never infer semantic independence
from geometry. See [compatibility and verification](migrations.md#counterpart-preserving-lookup-clarification-2026-11-09).

**Progress-based technical corrections (2026-11-08).** After the two-repair cap
blocked preservation of another already-settled exception, the user approved replacing
that flat cap with bounded progress-based recovery. Play may continue a distinct,
source-backed correction without another gameplay answer or technical allowance button.
Preserve original answers, all paid work/usage and complete post-repair verification.
Stop repeated failures, unchanged/cycling drafts, unknown evidence and genuine human
conflicts. The implementation retains a finite eight-total-repair backstop within
the existing request/page/storage ceilings; legacy work changes only at an explicit
Play boundary. See [compatibility and checks](migrations.md#progress-based-shared-answer-corrections-2026-11-08).

**Simple Play / Pause / Stop processing (2026-11-08).** The user approved replacing
routine technical authorizations with one processing action. Play should own evidence
loading, technical continuation and faithful reconciliation across feature boundaries;
users decide actual product questions, not packet layouts or repair allowances.
Keep original evidence, usage history, revision checks, full verification and hidden
loop/usage safeguards. Do not infer conflicting intent, approve proposals, start coding,
scan files or research the web from Play. The first implemented slice adds unified
controls, cooperative Pause/owned Stop and shared-answer Play adoption. Other legacy
engines retain their existing safety/recovery behavior; this is not yet universal
automatic recovery. See [implemented scope](coordinated-workflow.md#simple-processing-2026-11-08).

**Bounded change-review batches (2026-11-04).** The user approved a broader fix after
cumulative exact change-check evidence again exceeded the joint limit despite lossless
ID sharing. Preserve paid lookups, exact source evidence and charged attempts; save
bounded local comparisons and require a final joint consistency verdict. Local batch
results do not establish semantic independence/currentness, and unresolved concerns
cannot be silently discarded. Implemented behavior and qualification limits are in
the [migration ledger](migrations.md#bounded-change-review-batches-and-joint-verdict-2026-11-04).

**Durable incremental workflows (2026-11-03).** The user approved addressing
decision-triggered loss of usable progress across all long-running processes, not
just Continue specification, with efficiency as an explicit goal. Preserve original
work, reconcile changed inputs and repeat only justified work without weakening
stale-publication, evidence or consent safeguards. The phased
[resilience plan](workflow-resilience.md) distinguishes implemented response
preservation, collection reuse and conservative review scheduling from pending
cross-workflow reconciliation and narrower verification.

The implemented scheduling slice is deliberately limited to definition evidence
reviews outside waiting questions' recorded dependency/provenance scope. It does not
establish semantic independence or authorize proposal updates, verification skips or
coding while decisions wait. Other workflow reconciliation remains pending; see
[implemented limits](coordinated-workflow.md#question-scoped-review-scheduling-2026-11-03).

**Automatic Design clarification (2026-10-27).** The user approved automatically
preparing Design questions when reviews identify unresolved choices, rather than
requiring routine Clarify clicks, and continuing preparation to completion without
the 32-request/fifteen-minute action cutoff. Stop, individual request timeouts,
evidence limits, failed-attempt allowances and explicit interruption recovery remain.
This authorizes question preparation, not answering questions, specification edits,
approvals or coding. See [browser behavior](browser-workspace.md).

**DEC-033 — Clear workspace responsibilities and consolidated logs (2026-10-24).**
The user approved merging Project map into Specification, keeping the queue focused
on unfinished work, separating meaningful Activity from technical Logs, and replacing
duplicate viewers with brief status/deep links. Keep recovery and consequential
consent visible; preserve all saved evidence. See
[implemented boundaries and limits](workspace-navigation.md).

These choices come from the project conversation. They do not imply acceptance of
every technical detail proposed in the planning documents.

| ID | Decision | Source |
| --- | --- | --- |
| DEC-001 | Start from a human idea and iteratively research, ask questions, and define requirements. | Initial project request |
| DEC-002 | Serve technical and nontechnical users. | User selected both audiences |
| DEC-003 | Provide desktop and terminal experiences. | User selected both interfaces |
| DEC-004 | Originally prioritize GitHub Copilot and ChatGPT connections; initial-release provider scope superseded by DEC-007. | Original provider selection, retained as history |
| DEC-005 | Include work organization and implementation planning. | Initial project request |
| DEC-006 | OpenCode is an acceptable initial build integration; integrated coding is a future goal. | User's build-workflow preference |
| DEC-007 | Use ChatGPT for now and defer Copilot support. Copilot compatibility is not a current milestone or release gate. | User explicitly deferred Copilot support |
| DEC-008 | Prioritize a local browser application for the first playable visual experience. Desktop remains a later wrapper target. | User approved browser-first delivery |
| DEC-009 | Organize ideas into evolving epics, continually evaluate their gaps, and support splitting/merging/refining them. | User described the discovery workflow |
| DEC-010 | Automatically organize unconfirmed information; show changes and review changes affecting confirmed decisions. | User approved AI-driven organization |
| DEC-011 | Show estimated completeness for epics and the project, with explanations and explicit uncertainty. Manage AI context as part of the engine. | User requested progress feedback and appropriate context management |
| DEC-012 | Explain ambiguous concepts inline and offer question-level rephrasing, context, examples, and decision support without automatically answering the question. | User requested concept tooltips and clarification/help deciding, then approved the proposed behavior |
| DEC-013 | Make the browser question-first with a compact expandable list, visible answer revision, feature/category context, a grouped feature map, and on-demand progress/details. | User selected the compact question list, requested broader map/health/header cleanup, and approved implementation |
| DEC-014 | Add existing-project discovery as a follow-on after core review and portable handoffs: reconstruct evidence-backed requirements from a local source folder, review them with the user, and use them as the starting point for feature work. | User proposed importing existing projects and approved the recommended follow-on scope |
| DEC-015 | Move toward app-owned AI connections, authentication, and model selection without requiring OpenCode for discovery; start with a direct ChatGPT-plan compatibility spike. | User requested independence and approved the staged recommendation; distribution/license and live direct access remain unresolved |
| DEC-016 | Give each project a persistent local workspace connection with automatically generated requirements/progress files. Start with app-generated outputs and track both discovery and manual implementation progress, retaining external-edit conflicts for review. | User requested per-project local repos/workspaces, chose app-generated files and discovery plus implementation tracking, then approved implementation |
| DEC-017 | Build the desktop application with Electron. Closing the window quits and cancels active work, without tray/background mode or confirmation; retained work requires explicit resume. | User approved Electron implementation and specified quitting active work on close |
| DEC-018 | Bring source-folder initialization forward: offer it during creation and after workspace selection, plus explicit rescanning. Generate reviewable definitions/requirements before gap discovery. Existing specification documents are evidence alongside code/tests, not structured imports. | User requested initialization/rescan, selected review first and existing definitions as evidence, then approved implementation |
| DEC-019 | Explicitly distinguish New idea from Existing project. For existing projects, choose the folder first and suggest editable name/description from local metadata/documents, then initialize before gap discovery. Add unrelated-question cleanup and evidence-based replacements; improve Godot/source capture and incomplete-initialization recovery. | User reported irrelevant questions for Rust Grind Galaxy, requested existing-project identity autofill, then approved the combined implementation |
| DEC-020 | Add a dedicated Review tab with approve/reject, optional addenda, auto-advance and durable AI follow-up. Carry out clearly requested wider changes, including feature removal, preserving history; ask about ambiguous scope. Revised wording returns to review. This explicit-request path is an exception to DEC-010's additional organization-review step. | User requested a question-like review workflow, chose automatic application of explicit requests, and approved implementation |
| DEC-021 | Process queued AI follow-up one submission at a time, each with its own focused revision-linked context. Do not combine the queue or include unrelated feature history solely because it shares an area. Retain exact target evidence and explicit guardrails; preserve omitted records and request wider context when needed. | User requested individual processing/contexts after repeated queue-size blockers |
| DEC-021 | Split generated requirements by stable feature ID, keep original evidence in shared referenced files, and avoid rewriting unchanged outputs. Retain an on-demand combined specification export. | User reported large generated files and confirmed both reading/coding-agent context and disk/Git efficiency as goals after the feature-based export recommendation |

## Coordinated project workflow (DEC-032)

Confirmed follow-up (2026-11-06): a read-only check established that the reported
missing source was a stored superseded confirmation omitted by current-decision
projection, while edit validation required its original body. The user approved
exact historical-source loading plus a separate, explicit, one-time recovery grant
of up to four additional correction requests for the exhausted original group.
Preserve the four spent requests, all blockers/replies and original answers; require
full re-verification. Authorization starts no calls and does not choose precedence
between human decisions. SQLite 36/portable 10 preserve the additive support/grant.

Confirmed follow-up (2026-11-06): the user approved fixing a shared-answer dead end
where verification correctly rejected a draft that added cancellation but left an
incompatible existing acceptance scenario unchanged. Add bounded draft correction
using the original answers and exact evidence, preserve paid reads/rejected versions,
and require every evidence batch to verify the corrected draft. Implemented repair
is limited to two accepted corrections per original group and the existing charged
step-attempt limits. Genuine human ambiguity remains an explicit blocker, not guessed
precedence. SQLite 35 preserves saved rejected groups for explicit continuation.

Confirmed follow-up (2026-11-06): the user's real-project diagnostics showed repeated
Continue prompts, individual 19–21-request answer processing, fourteen-request scans
and roughly 85 seconds still outside the newest answer's named phase/request timings.
The user approved fixing unnecessary successful-work continuation boundaries, tracing
unmeasured bookkeeping/gaps and explaining grouping/recheck selection. Implemented:
explicit-adoption policy-2 automatic work windows under continuous consent, preserved
per-task failures/paid stages, metadata-only routing/stop reasons, and expanded local
attribution. This does not approve failed-request auto-retry, cross-feature grouping,
verification skipping or a claimed fix for unlocated real-project time.

Confirmed follow-up (2026-11-06): the user approved starting latency/workflow
improvements after reviewing their diagnostics. Prefer scan → question batch → save
answers → integrate → review, instead of AI work between each answer. The first
implemented slice is explicit save-first collection and local phase measurements;
shared answer integration is now implemented for fresh unscoped same-feature groups;
bounded collection across existing eligible question-discovery packages is now
implemented for new continuous runs (five pending-question soft target, five package
passes/sixteen request attempts/five active minutes). Existing waiting batches stay
intact. Broader grouping and one-request cross-feature question generation remain
follow-ons; no live speed or question-quality qualification is implied.
Preserve exact original input, compatible paid work, finite failed attempts and
validated atomic publication; no verification bypass or unmeasured speedup is approved.

Confirmed follow-up (2026-11-03): after the review reached eight successful lookups
inside one step, the user approved bounded exact retrieval bundles for directly
linked questions, answers and approval provenance, rather than raising another
limit. Preserve original loads, receipts and spent attempts. Keep the existing
lookup/failure limits and indispensable joint-evidence safeguards; links do not
establish approval, precedence or a missing human decision.

Confirmed follow-up (2026-11-03): the user approved a bounded, versioned capacity
upgrade after the live review reached 64 collection partitions. Raise exact-evidence
partitions to 128 per phase after validated saved-work continuation; preserve original
receipts, evidence, citations and spent attempts. Keep execution, linked-page, request,
failure and recovery ceilings unchanged. No unlimited retries, truncation, historical
resets or bypass of indispensable joint-evidence checks.

Confirmed follow-up (2026-11-02): the user approved bounded evidence paging within
one unfinished assessment check. Preserve complete selected findings, whole records,
supplied current question/answer pairs, original receipts and spent attempts. Pages
share existing partition/execution limits and cannot establish joint relationships or
publish an area independently. Append the original check; reload indispensable joint
evidence exactly or stop if it still cannot fit. No unlimited paging or new allowance.

Confirmed follow-up (2026-11-02): the user approved stage-scoped supplemental evidence.
Retain every original load/receipt and spent attempt, but stop automatically carrying
completed steps' load bodies into unrelated later steps. Evidence needed again must
be reloaded exactly, never summarized or guessed. Preserve supported saved findings
and citations; omitted evidence cannot justify new findings or product changes.
Reloads stay inside existing consent and per-step request/failure/recovery limits.

Confirmed follow-up (2026-11-02): the user approved exact linked-answer recall when a
later scoped check revives ambiguity already addressed by saved human evidence. Restore
the full directly linked question/answer pairs, preserve completed stages and spent
attempts, and keep omitted AI findings out of the evidence context. Links and dates do
not automatically establish precedence; only exact human scope can establish replacement.
No new model allowance, partial evidence selection or automatic product change.

Confirmed follow-up (2026-11-02): the user approved extending bounded correction to
invalid **assessment citations** as well as lookups. Both share the existing
three-failure limit; no guessed replacements or partial application. Preserve saved
checks and spent attempts, including compatible legacy continuation. Other malformed
responses, genuine blockers and separately confirmed exhausted-step recovery retain
their stop/consent rules.

Confirmed follow-up (2026-11-02): the user selected **bounded correction** for invalid
definition evidence lookups. Give validation feedback and permit correction within the
existing three-failure/action allowance; preserve progress and charge every attempt.
Never guess IDs, silently drop an invalid reference or apply part of an invalid batch.
Other errors, genuine blockers and explicit exhausted-step recovery retain their rules.

Confirmed follow-up (2026-11-01): repeated eight-request/five-minute pauses are
unwanted. The browser's **Continue specification** now explicitly authorizes continuous
specification work until completion, a decision/blocker, Stop or shutdown. It consumes
AI-plan usage without an overall action-time/request cutoff. Per-request timeouts,
failed-attempt/context/schedule bounds and separate recovery consent remain. Previously
saved bounded grants are not silently widened; restart still requires explicit Continue.
No new research, coding, approval or delivery authority is granted. See
[continuous workflow compatibility](migrations.md#continuous-specification-consent-2026-11-01).

Confirmed continuation-control follow-up: the user approved consolidating normal
continuation into **Continue project**, with clear first-entry scope/allowance
explanation and narrow manual recovery under **Advanced actions**. Do not silently
relabel a scoped/manual Resume as authorization for project-wide coordination.
Waiting decisions show their status rather than a misleading resume action. Mode
configuration stays in Project settings; existing evidence and budgets are unchanged.

Confirmed direction (2026-10-23): the user approved coordinating idea → questions →
requirements → implementation-readiness while preserving existing views and evidence.
Faithful requirements become current automatically; choices/conflicts go to the user;
relevant changes trigger rechecks. Configuration stays in Project settings and
operational controls in Processing & queue, without the redundant What's next card.

Implemented opt-in preview: Continue project, shared allowance, decision inbox,
provenance/checkpoint reuse and revision-linked receipts. Do not manufacture approval
or promote legacy proposals. Specification checks passed differs from ready to
implement, which also requires a current reviewed plan and configuration; neither
authorizes coding. Automatic planning and delta-only assessments remain follow-on
work. See [coordinated workflow](coordinated-workflow.md).

Implemented readiness follow-up: the user selected targeted readiness questions as
the next slice. Current unresolved definition checks can request up to three scoped,
evidence-linked questions for one dimension using the same allowance. Answers
trigger affected rechecks, not automatic approval. Technical/evidence blockers stay
blocked; unchanged completed no-question tasks are reused across restart/Continue.
No automatic planning or coding authority is added.

## Guided workflow and bounded automatic maintenance (DEC-031)

Confirmed direction (2026-10-23): simplify the growing set of long-running operations
with one next-action recommendation and opt-in background maintenance after stories
and accepted decisions change. Preserve explicit approval, coding and delivery
boundaries, model-usage limits, Stop and no automatic repeat inference on restart.
The user approved the staged implementation recommendation in this conversation.

Originally implemented first slice: What’s next guidance, decision-triggered area scheduling,
twenty-second coalescing and eight-request/five-minute/three-area bursts, durable
blocked/paused tasks and explicit restart consent. Individual process actions remain
available. Delta-only evidence review and consolidating every advanced control are
follow-on work, not verified capabilities. See [guided maintenance](guided-maintenance.md).

Confirmed placement follow-up: maintenance is a per-project, machine-local setting.
The user approved configuration in Settings → Project settings, operational status
and pause/resume in Processing & queue, and only brief status/navigation in What’s
next rather than a maintenance configuration panel repeated across workspace tabs.

Superseding UI simplification: the user requested removal of the entire What’s next
card because it duplicated information already visible elsewhere. Its presentation
and card-only navigation helpers are removed; Design, Specification, Overall progress,
Processing & queue and Project settings retain the actual workflow controls.
Automatic maintenance, consent, saved preferences and task checkpoints are unchanged.

## Continuous specification (DEC-030)

Confirmed direction (2026-10-22): the user approved replacing routine requirement
approval with automatic creation/revision from explicit answers, visible changes and
review by exception. Product decisions belong in questions; faithfully restating an
answer should not require another approval. Preserve the distinction between explicit
human approval, answer-derived wording and AI inference. Keep coding authorization
separate. This supersedes DEC-020's mandatory rereview for eligible answer-derived
wording, not its preserved review-addendum/removal workflow.

Implemented first slice: bounded current-input `specificationUpdates`, additive
answer-derived authority, Specification / Needs your decision UI and portable evidence.
Legacy proposals/approvals, scans, pure cleanup and pair resolutions retain their
original review semantics. See [continuous specification](continuous-specification.md)
for boundaries and verification limits.

## Portable team project state (DEC-029)

Confirmed direction: commit `.reqwizit/` alongside code so a teammate can clone,
open in Reqwizit and continue saved requirements work without unnecessary repeated
assessment/model calls. Preserve sufficient current decisions, original evidence,
unresolved input, reusable results and continuation checkpoints—not every user action
or historical database snapshot. Accounts, folder bindings, processes and logs remain
local. Safely migrate legacy `.requirement-wizard/` folders without discarding existing
work. Start with coordinated editing per branch and explicit conflict-safe adoption;
automatic concurrent merging and local-history deletion are not in scope.

The first implementation uses manifest 3 plus independently versioned continuation
artifacts and explicit browser/API/terminal opening. See
[project workspaces](project-workspaces.md) and [migration ledger](migrations.md).
Cross-machine coding sessions/worktrees are not reconstructed. Deterministic clone/
assessment reuse is tested; real-project/live cross-machine workflows remain unqualified.

## Epic-by-epic alternative (DEC-028)

Confirmed direction (2026-10-21): the user approved changing gap discovery toward
epic/workflow reviews, preparing evidence locally, combining lenses, checking cross-epic
boundaries and reusing unaffected reviews rather than repeatedly increasing allowances.
Implemented first slice originally added **Review next epic workflow** alongside legacy discovery;
the approved 2026-10-22 UI consolidation now presents it as the single **Design →
Explore next gaps** action, with a compact **Questions ready** target and no discovery
controls in Review. Legacy API/terminal discovery and saved-job recovery remain.
Workflow mode uses deterministic bounded candidate packages (not inferred/named workflows), exact linked
evidence, one extra evidence batch and separate progress/check identities. Declared
dependency boundaries receive bounded counterpart passes, not exhaustive integration
coverage. Existing saved work is preserved. Live usefulness and provider cost reductions
remain unqualified; see [epic workflow review](epic-workflow-review.md).

## Explicit bounded gap-exploration continuation

Confirmed direction (2026-10-21): after a saved task exhausted the three-request evidence
allowance, the user approved an explicit **Continue exploration** recovery action that
preserves saved work and grants a bounded additional allowance. Implemented policy: up
to three additional requests once for the same evidence-bound task, at most six attempts
and five navigation stages across retries. Ordinary Resume never silently expands the
allowance; original evidence, provider selection, research permissions and hard context
limits remain protected. See [browser behavior](browser-workspace.md#explicit-additional-exploration-allowance)
and [upgrade compatibility](migrations.md#explicit-one-time-gap-continuation-allowance).

## Narrower Design/Review blockers (DEC-027)

Confirmed direction (2026-10-21): the user requested implementation of narrower blockers
after the separate change-request action, so independent work need not repeatedly
invalidate another review solely because it shares a feature.

Implemented approach: target-specific change requests and newly captured explicit answer
scopes can remain independent, with the same scope enforced at publication. Shared input,
legacy/general notes/answers/addenda, explicit relationships and dependency guardrails
remain conservative. Existing saved evidence/checks have read-only compatibility rather
than reset/replay. Global discovery snapshot locking and queue pause/resume are not
replaced by parallel feature workers. See [browser behavior](browser-workspace.md#narrower-blockers-and-bounded-answer-follow-up)
and [compatibility](migrations.md#narrower-decision-blockers-and-scoped-answer-evidence).

## Targeted requirement change requests (DEC-026)

Confirmed direction (2026-10-21): the user approved adding an explicit **Request changes**
action next, separating requested revisions from approval/rejection notes. Narrower
feature-level blockers were implemented next under DEC-027; project-wide discovery-lock
changes remain a separate follow-up.

Implemented approach: save required feedback as a separate durable review intent;
preserve the current approval/rejection state, propose replacements for approved
wording, and allow target-only unapproved revisions. Requests are not permission to
remove requirements/features or modify unrelated records. Old review addenda keep
their original semantics and are not converted. See [browser workflow](browser-workspace.md#request-changes-without-approving-or-rejecting)
and [compatibility](migrations.md#targeted-requirement-change-requests) for behavior and
checks actually run. Live model compatibility for this new intent is not yet qualified.

## Reviewable implementation planning (DEC-025)

Confirmed direction: discover and explain dependencies before coding, distinguish hard
prerequisites from preferred order and unresolved decisions, review work packages and
derive a deterministic dependency-safe sequence. User approved the proposed workflow.

Implemented first slice: one requirement-linked package with technical steps and
verification per approved requirement, bounded checkpointed proposal sessions, individual
hard-edge review, order adjustments and cycle/freshness validation. Approved guidance
feeds sequential execution. Existing epic guardrails remain; cross-requirement packages,
independently executable subpackages and automatic dependency discovery during coding
remain follow-on work. No new live model qualification is claimed.

## Incremental implementation assessment (DEC-024)

Confirmed direction: minimize repeated requirement assessments with durable per-target
evidence, explainable change impact and a pending queue. Preserve original evidence and
upgrade compatibility. Distinguish semantic assessment, test execution and verified
main delivery. User approved the change-driven assessment recommendation.

Implemented: optional human-reviewed per-requirement/feature code boundaries, shared
paths and conservative prerequisite/capture fallback; new/deleted-file detection;
model-free local queue preview; manual reassessment requests; equivalent-content commit
reuse and opt-in local/main semantic reuse with independent verification. Automatic
dependency-boundary inference and scenario-level test/assessment scheduling remain
future work. See [implementation-workspace.md](implementation-workspace.md).

## Requirement refinement (DEC-022)

Confirmed extension (2026-11-24): automate candidate detection, drafting and
preservation verification for overly broad requirements, alongside the existing
growing-epic organization workflow. Split by independently testable behavior, not
text length alone. Require review before changing agreed scope/structure; retain
original evidence, scenario mappings, stable lineage and compatible completed work.
The first implementation adds verified requirement splits to refinement review and
new explicit Continue consent. Epic splits remain separate decisions rather than
a combined preview/approval. See [implemented behavior and remaining limits](browser-workspace.md#automatic-requirement-decomposition-2026-11-24).

Confirmed October 20, 2026: integrate duplicate/conflict candidates into Refine, with
AI-prepared fixes requiring human approval. Consolidate true duplicates while preserving
scenarios/evidence, propose coordinated corrections when explicit current human decisions
resolve an inconsistency, and ask one targeted question when intent is ambiguous. Do not
silently choose a product preference or overwrite approved requirements. Implemented as
bounded checkpointed pair tasks, retained resolution comparisons and atomic approve/keep
both actions; queued concrete clarification answers return to the same resolution path.
See [resolution workflow](browser-workspace.md#resolve-candidates-through-refine) and
the [migration ledger](migrations.md#reviewable-requirement-resolutions-v1-2026-10-20).

Confirmed simplification: remove the standalone approved-requirement audit section;
Refine is the single manual duplicate/conflict resolution entry point. Retain its internal
candidate scan and all existing review/approval safeguards and saved work.

Confirmed extension: ordinary concrete answers and requirement reviews automatically
prepare targeted resolution checks after discovery. Compare affected/new/changed records
with relevant active counterparts, including proposed/needs-review records without
promoting AI wording to confirmed intent. At most three strongest uncached candidate
pairs per response; show additional unscheduled candidates. Save discovery and a durable
follow-up receipt together, then checkpoint pair calls independently. Preserve completed
work on failure/restart, require explicit resume and never replay successful discovery
to retry pair checking. Approved requirements still require explicit resolution approval;
ambiguous intent still needs a targeted question. Explicit Refine keeps its approved-only
pair scope and existing 20-pair-call limit. Implemented and deterministically tested;
live semantic resolution quality remains unqualified.

Confirmed review presentation: refinement proposals are individual expandable items
in the shared Review queue, with a Refinements filter, approve/keep-current actions,
automatic advance and retained comparisons in Reviewed history. Display pending-work
status separately from active requirement approval. User approved this layout.

Requirements remain detailed at the behavioral/product level. Discovery
refines implementation-heavy wording and incidental tuning values, including in
previously approved requirements. Show separate cleanup proposals and preserve active
wording until replacement approval; preserve IDs, sources and history. An explicit
refinement action supports already-extracted projects. Confirmed by the user's
requirement-cleanup request and approval, including approved requirements.

Implemented: shared scan/discovery writing policy, persistent cleanup proposals,
bounded discovery/refinement-only passes, Review before/after comparison and
approve/dismiss actions, stale checks and unchanged-target repeat suppression.
Deterministic tests verify the lifecycle and browser interaction; actual model cleanup
quality has not been live-qualified.

## Integrated implementation (DEC-023)

Confirmed October 18, 2026: add **Implementation (x)** beside Review, matching existing
tab/row/group/theme styling. Assess approved requirements against file evidence and
recommend dependency-first order by epic. Implement requirements, epics or Continue
sequentially through local persistent/resumable OpenCode sessions, stopping on
failures/blockers. Automatically commit successful verified work with requirement-
specific titles/details. Support GitHub PR per requirement, PR per epic, named branch
and direct main. Execution and Git delivery remain independent; only verified main
delivery counts as implemented. The badge counts accepted active requirements not
delivered. PR strategies wait for user merge; no auto-merge. OpenCode installation is
external initially; installer management is a future option. User approved the plan,
matching style and implementation. The pilot has deterministic checks and a bounded
live sandbox coding/completed-session continuation pass. In-flight recovery and full
coding/GitHub delivery remain unqualified. See [implementation-workspace.md](implementation-workspace.md).

## Proposed implementation defaults

| ID | Proposal | Rationale / validation |
| --- | --- | --- |
| TECH-001 | Local-first TypeScript service with SQLite. | SQLite/in-process service and authenticated loopback browser API implemented. CLI still attaches to storage in process; daemon discovery remains planned. |
| TECH-002 | React browser first; add an Electron shell using the same service and UI. Ink remains a later option. | Browser delivery follows DEC-008; Electron implemented under DEC-017. See desktop.md for packaging and verified checks. |
| TECH-003 | Use OpenCode as the initial model/tool runtime, migrating toward direct providers under DEC-015. | User approved migration to OpenCode V2 on 2026-10-25 after V1/V2 credential divergence. The shared adapter now uses @opencode/client 2.1.4 and V2 credentials owned by OpenCode; live synthetic JSON response recovery and a bounded skill-backed assessment passed. Coding/GitHub delivery and actual-project clarification remain unqualified on V2. Direct-provider status is unchanged. See runtime-spike.md and direct-providers.md. |
| TECH-004 | Use ChatGPT subscription sign-in for the initial release. | Current provider scope follows DEC-007; verify actual account/model availability. |
| TECH-005 | Export build packages before embedding build execution. | Test specification quality with a fresh coding session before adding orchestration. |
| TECH-006 | Windows first for verification. | Current development environment; portable core preserves later platform options. |
| TECH-007 | Keep requirements in structured ordinary-language records. | Traceability without requiring a new programming language or compiler. |
| TECH-008 | Use better-sqlite3 11.10.0 and a readline terminal prototype for the first vertical slice. | Native module verified on Node 20.11/Windows; keeps persistence usable before introducing the richer Ink interface. |
| TECH-009 | Use Vite 6.4.4 and React for the browser build. | Compatible with Node 20.11; built assets served by the local Node API. |
| TECH-010 | Nine fixed coverage dimensions with evidence-gated statuses and 3/2/1 importance weights. | Implemented deterministic estimate; calibration and model semantic judgment remain limitations. |
| TECH-011 | Fresh revision-bound context with a 48,000-character detail budget. | Implemented deterministic task working sets and automatic queue grouping on overflow, with pinned human guardrails/evidence closure, versioned manifests, and scope-validated partial results. Help reserves room for bounded history. Exact tokenization/model-capacity adaptation remain future work. |
| TECH-012 | Capture read-only bounded snapshots, analyze sequential batches, retain content/hash/path evidence and inspected/omitted scope, and offer manual hash-based rescans. | Implemented under DEC-018; see project-workspaces.md for limits. Automatic watching and configurable selection remain future work. |

## Open questions

| ID | Question | Resolve by | Initial handling |
| --- | --- | --- | --- |
| OPEN-001 | Which installed OpenCode/client versions support the needed behavior? | Milestone 1 | Current client pinned to @opencode/client 2.1.4, tested against OpenCode 2.1.4. Historical V1 SDK/runtime 1.18.32 observations remain dated; V2 verification gaps are explicit in runtime-spike.md. |
| OPEN-002 | Can supported auth flows be embedded, or must onboarding launch OpenCode? | Milestone 1 | Accept external connection flow initially. |
| OPEN-003 | Which search/fetch integration should research use? | Milestone 1 recommendation; milestone 4 verification | OpenCode webfetch verified on two official specifications; websearch path implemented but not live-qualified. |
| OPEN-004 | How reliably can discovery tool profiles exclude coding tools and inherited workspace instructions? | Milestone 1 | Test effective behavior before relying on the runtime profile. |
| OPEN-005 | How should service discovery, lifecycle, and local authentication work? | Milestone 2 | Foreground loopback browser server with per-launch token and same-origin checks implemented; daemon discovery/CLI attachment remain open. |
| OPEN-006 | What budgets should apply to discovery and research? | Milestone 4 | Start with bounded configurable calls/retries; calibrate from observed use. |
| OPEN-007 | What export layout best supports fresh OpenCode sessions? | Milestone 5 | Feature-based workspace definitions and shared evidence implemented under DEC-021. Evaluate fresh-session usability, baselines and per-phase packages; the split definitions do not complete handoffs. |
| OPEN-008 | Which files and snapshot limits give useful existing-project coverage without excessive context or storage? | Milestone 7 | Fixed capture rules/budgets implemented and fixture-tested; real-project calibration, configurable selection, ignore-rule integration and larger-project snapshot storage remain open. |
| OPEN-009 | Does intended distribution qualify for OpenAI's direct ChatGPT-plan preview, and does the direct flow work for the account? | Direct-provider migration | Confirm open-source/local versus paid/hosted distribution; run independent live sign-in/catalog/inference/refresh checks. No direct live access claimed. |

## Revision policy

Record new product decisions with their human source or explicit delegated scope.
Keep technical recommendations marked as proposals until adopted or verified by the
relevant implementation work. Supersede decisions with rationale rather than removing
their history. A failed capability check should change the affected plan explicitly.
