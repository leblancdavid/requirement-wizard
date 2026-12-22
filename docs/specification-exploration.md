# Whole-specification discovery experiment

Status: used by manual **Design → Discover/Find more** for interpreted OpenCode
projects, and available as a separate read-only terminal/Specification-panel pilot.
Fresh runs use format 3 (compact feature/status navigation and classified findings).
SQLite remains authoritative. The exploration engine writes reports, not project
edits or verification credit. The Design adapter can publish validated pending
question cards under the user's Discover consent. Only a separate explicit human
repair-approval action can change requirement wording. No paid call is replayed
automatically.

## Normal Design discovery

For an already interpreted project using OpenCode, use the normal **Design →
Discover** button. Source-browser and desktop entry points explicitly register
this capability; embedded legacy-adapter harnesses retain their existing route
unless they register Design discovery/an exploration adapter. The UI follows the
backend capability rather than guessing from a model's name.

**Quick** (default) sends `collectionPolicy: single-review` with a one-review
limit and room for up to five new questions within the 50-pending cap.
Numbered targets send **`collectionPolicy: target-collection-v2`**.
Both use **Design metadata format 3 / browser receipt format 3**. A numbered target authorizes
successive bounded opportunity reviews toward the selected pending-question
target (1–50), not just one review. Each review retains at most five questions,
one to three concrete opportunities, 60 tool calls, 750,000 tool-output characters,
32 configured model steps and five minutes including its setup. New Design-3 tools
reserve the last four calls for `finish-required` notices; they do not abort a paid
reply merely for reaching 56 evidence calls. No unread record gets citation credit.
Legacy single-review Design-1/2 tool exhaustion remains unchanged.

Design-3 prompts include a navigation guide of at most 4,096 characters from
the frozen catalog. It links original intent and up to eight candidate features.
Where space permits, each includes one example per status group: open
(pending/deferred/delegated), answered and accepted requirement. These are
the last matching entries in export order, with no inference of recency,
priority or completeness. Examples drop first under space pressure; missing
owner or intent navigation falls back to the overview. Complete original reads,
cross-feature searches and citation checks remain required. The guide changes
neither the exported evidence nor the workspace fingerprint.

### Rust Grind Galaxy offline measurements (2026-12-21)

The December 7 target-10 collection ran 902 seconds. Of 23 completed reviews,
20 returned no questions. The three questions appeared in reviews 6, 11 and 13.
The adapter (including runtime and tools) accounted for 880 of 892 completed
review seconds. Quick bounds spending but can miss later questions. Across 13
collections, 64 of 86 completed reviews were empty. At revision 4496 all 23
saved assessments were stale, so the guide uses current records. Building it
100 times for the initial eight candidates took about 30 ms; the guide used
3,970 characters. No live question yield or latency improvement was measured.

Reconstructing ten saved answer jobs from their historical revisions and
freezing the same drafts reduced planned verification from 120 to 109 checks,
and rendered check prompts from 15,964,371 to 13,241,658 characters. The
largest prompt fell from 138,209 to 132,220 characters. Each plan retained
every mandatory record and repeated its pins. These counts exclude proposal
requests and possible supplemental reads. Reusing each rendered context for
receipt validation and response handling reduced median local replay of one
13-request job from 72 to about 36 ms over ten repetitions. No model calls
or writes to the original project were involved.

Fresh opportunity reports carry `featureReadPolicy: audited-owner-v1`: the
tool audit must prove the owning feature was completely read. The separate
`featureID` already supplies ownership, so repeating that exact ID in the
review's citation list is optional. All cited originals and human/requirement
grounding remain mandatory; unread/partial owners still reject. Unmarked paid
reports retain their original citation-list contract. This corrects captured
false read failures without replaying calls or changing stable question IDs.

Numbered collection stops at the target, explicit Stop/shutdown, 50 reviews,
15 minutes, exhausted memory, malformed/failed
work or stale input. A failed batch is never retried. A partial/empty *successful*
review can lead to a different-topic review under this same explicit grant.
Empty reviews do not end new v2 collection: the supplied December 7 capture
showed two v1 searches stopping after three empty reviews at 122/139 seconds,
with zero of ten requested questions. Older v1 grants retain that three-empty
stop; inspecting/recovering them never expands consent or repeats paid work.
The target is not a question quota or a guarantee that enough genuine unresolved
decisions exist. **Find more** raises the desired count by five, respecting current
pending cards and selected scope. No web research, coding, requirement edits or
assessment work is authorized. Empty results do not prove completeness.
The project must already be interpreted, but an individual feature
needs no active requirement: original human intent can ground its proposed choice.
Feature descriptions or missing requirements alone cannot establish a gap.

The prompt first maps intended activities/systems/journeys, then identifies
materially different user-visible choices and checks requirements plus original
questions/options/answers across statuses before proposing anything. Settled
examples get concrete no-finding notes, not reconfirmation questions. Up to eight
priority owning features are selected from current metadata: least visited first,
then fewest active requirements, with stable ties. This is a navigation heuristic,
not completeness scoring; cross-feature evidence remains available.

Each opportunity records its exact topic, intended experience, decision gap,
consequences, prior-decision check and fully read evidence. The checkpoint keeps
at most 200 small topic/outcome/report references. New concrete reviews do not
complete a broad category or feature. Normalized exact completed-topic repeats
reject; semantic paraphrases still depend on model/human judgment. Blocked topics
remain dated attempts; subsequent reviews should seek different supported topics,
not repeat failed requests.
At saturation, dispatch stops without deleting history. Prompt memory is bounded
to 48,000 characters of whole recent references with explicit omitted counts;
original reports and all checkpoint references remain retained.

The explorer sees the whole frozen specification, not a preselected evidence
packet. Every proposed question must be linked to exactly one owning feature's
opportunity review, have options/why-it-matters and cite at most eight completely
read original sources/questions/requirements/research IDs. Feature/refinement
IDs are navigation/review evidence, not valid normal question citations.
Existing duplicate/reference/scope checks are retained. These are structural
guards, not semantic novelty/independence proof. Conflicts remain report findings,
not questions reconfirming a recorded decision. The main screen shows only a
short product-level notice and **Review requirements**, not technical report controls.
Under **Activity & logs → Logs → Technical processing controls and retained
preferences → Question discovery diagnostics**, **Inspect Design discovery report**
opens the exact report; requirement repairs still need separate human approval.
The **Download Design discovery report** button there exports the exact report plus
publication metadata/build identification for diagnosis; it contains question
text and evidence IDs, so review it before sharing. The older job-based discovery
diagnostic export is not a measurement of these independent Design requests.

Valid results create ordinary **pending** cards in one expected-revision
transaction after collection stops. All batches use the same frozen specification.
Prior draft question texts enter subsequent prompts as unverified navigation,
never decisions/citations; normalized exact cross-batch duplicates reject.
The store independently revalidates every completed report, ownership and the
aggregate target before publishing. Stop/failure retains and can publish compatible
earlier completed batches, never the cancelled/failed batch. Stale evidence publishes
nothing. Requirements, original human sources, existing jobs and decisions
are not rewritten. The cards use the existing answer/help/deferral/delegation/
submission pipeline. Their stable UUIDs bind the original report, frozen identity,
exact question and owning feature under `reqwizit-design-question-v1`. Re-reading
the same already-published result acknowledges those IDs without another revision
or overwriting later answers/retirement. Partial identity collisions reject.

The small `experiments/design-heads/<project-id>.json` format-1 head retains
the latest request and last compatible completed checkpoint, not full reports.
No directory/history scan is needed. A failed/exhausted request never discards
the previous checkpoint and therefore cannot silently restart exhausted scenarios.
When input changes, previous reviews remain dated; there is no cross-revision
semantic reuse. To adopt an earlier same-revision terminal or Specification-panel
checkpoint, open the same Logs diagnostics and expand **Reuse an existing
exploration checkpoint**, then enter its
report ID before Discover. This is consumed once; it cannot replace a newer
current Design checkpoint with older paid progress.

Older Design-format-1/2 results retain their original validation and stable
question IDs, including saved-result recovery without inference. Continuing a
matching old report preserves its broad category/finding/target progress and
imports only that selected report's up to two exact concrete review explanations
as navigation memory. It does not scan older reports, invent missing topic history,
rewrite paid files or mark legacy categories newly reviewed. Subsequent Design
requests use the new opportunity protocol even if all legacy categories were
exhausted. Separate terminal/Specification scenario passes retain their old behavior.

Deterministic tests cover source-grounded thin features, ownership/citations,
topic repetition and rotation, bounded 1,000-feature priority selection, old-result
continuation/recovery and stale/failed reply preservation. These are structural
checks, **not live useful-question yield qualification**. No new provider calls or
installer qualification are implied.

Historical 2026-12-03 verification: `npm run check`, 104 exploration tests, 23 browser
service tests, both dedicated Design/Specification Playwright checks (including
UI builds), and `git diff --check` pass. The full `npm test` invocation reached its
120-second runner timeout during `pretest`; it is not recorded as passing. No
live model inference or rebuilt desktop installer was exercised.

Legacy Design requests use **format-2 browser receipts**, with the original Design
limits/source report and optional question-publication revision/IDs. Updated requests
use format 3 with the original target, limits, pending count, start time, bounded
round reservations, found count, stop reason and aggregate publication IDs.
Older callers omitting the new collection-policy field still get one Design-2
review; saved grants are never implicitly widened. Generic
read-only reviews keep format 1. On interruption, inspect saved work rather than
repeating inference. The main screen's **Show saved questions** action (labelled
**Recover saved Design questions without another model call** in technical controls)
can publish compatible completed reports or acknowledge IDs already committed
before a lost response, without resuming collection or spending allowance.
Collection recovery inspects only its at most 50 exact reserved reports, not the
archive. Stale, cancelled, failed, read-only or future-format individual batches
cannot authorize cards. Empty collections do not write a project revision.

### Preparation efficiency (2026-12-04)

The supplied Design-2 capture shows 7.16/8.36/27.38 seconds in export/setup, 49–60
tool calls and one 60-call abort without a final reply. These are observations,
not proof that file IO explains all latency. Fresh export and exact stream-hash
verification now use at most eight owned file operations and create each distinct
directory once. Failures/cancellation await outstanding operations; originals,
manifest bytes and content fingerprints are unchanged.

One owned collection projects current originals once and shares the immutable
workspace/catalog across reviews. Its source export is written or verified once;
subsequent batches reuse that exact in-memory preparation, with no repeated
whole-export verification/write inside the owner. A new click/process still
revalidates saved exports. Tools never trust cached disk contents for model reads.
Search caches retain at most 4,000,000 lowercase UTF-16 characters plus eight query
rankings/20,000 record references; pagination can reuse exact rankings without
rescanning bodies. Caches grant no citation authority and disappear with the owner.
`tools.searchCache` counters are cumulative over that catalog's lifetime, not
per-batch inference savings. Preparation timings distinguish initial projection,
artifact work, verified-owner reuse and adapter duration (not pure inference).

Deferring publication avoids a full project revision/workspace save per partial
yield; a three-question fixture from four reviews writes exactly one revision and
reuses one workspace object, with zero later export bytes. Deterministic checks
cover bounded concurrency, 500-record export preservation, search reuse/bounds,
tool-reserve credit, empty/partial continuation, Stop, stale/failure/duplicate
handling and no-call recovery. Live end-to-end latency/useful-yield improvement
and production installer qualification remain unverified.

Current verification: both TypeScript checks, 143 discovery/service tests,
89 storage/migration/API/log/snapshot tests, the full `npm run test:browser`
lifecycle (including posttest checks), both CLI help commands and diff checks pass.
All model adapters used for these checks are deterministic fixtures.

Active polling reads only in-memory owner metadata, avoiding contention with
atomic report/receipt replacement on Windows. After ownership ends, status reads
the exact bounded saved receipt/report; a single local reread distinguishes a
final receipt replacement from genuine interruption. This never retries inference.

Initial interpretation, folder initialization, direct-provider discovery, answer
processing, and resuming existing queued/coordinated/legacy work retain their
original contracts and allowances. The new route applies to fresh manual Design
actions only; it does not widen old continuous grants. Terminal-only discovery
and separate Specification review are not silently repurposed into publication.

## Why

The supplied 2026-12-03 capture contains 20 runs at revision 4373: 19 completed
empty screens and one evidence-blocked run, totalling 1,143.7 seconds and 157
adapter requests (46 searches, 41 loads). Planning takes 204.1 seconds, adapter
requests 835.5 seconds, other local work 104.1 seconds. Fifteen empty runs never
reach question verification; four lose their drafts during verification. Several
log explanations report an already-answered retained-materials decision. Those
are model judgments, not independent proof of correct rejection. Truncated log
details cannot reconstruct exact historical prompts.

The hypothesis: letting the agent navigate the whole current specification will
find useful unresolved scenarios with less repeated settled ground. Markdown
alone is not the hypothesis.

## Browser integration

Open **Specification → Experimental specification exploration** after starting
the updated app (`npm run app`, with the usual `--data-dir` if needed). Opening the
panel or loading a report starts no model work. Check the allowance-consent box,
then **Start specification review** to request two feature/scenario pairs. The
saved model must be an OpenCode selection; direct accounts are never switched.
The panel has progress and **Stop specification review**; switching tabs exposes
the shared running-task card with a plain **Stop** button. Backend shutdown cancels its owned review.

Paste an existing `spec-exploration-…` directory name into **Saved report ID** and
load it to inspect earlier terminal or browser work in the same data directory.
No arbitrary filesystem path is accepted. Use **Use this report for next review**
to populate continuation; starting the next call still needs separate consent.
Optional concrete-target JSON uses the same format and validation as the terminal.
Current completed targets cannot be replayed using their continuation checkpoint.
Old revision reports remain viewable, but cannot authorize current continuation
or repair. Unverified questions are displayed, not automatically queued.

For a conflict, choose **Review repair**. Inspect original evidence and related
rules, edit statements/rationales/acceptance, fill your review note, and review
every scope candidate. Selecting unchanged removes that rule from proposed edits;
selecting changed adds its current exact wording for editing if needed. The
advanced JSON editor supports coordinated changes, but cannot change the saved
finding or evidence-provenance inventories. **Preview exact repair** validates
everything and displays original/new wording plus digest without writing project
state. Any edit invalidates the displayed preview. Only a separate checked human
approval and **Apply approved repair** use the normal atomic store write.

The browser writes independent **format-1 request receipts** below
`experiments/browser-requests/<request-uuid>.json`. Browser local storage keeps
the current request ID only; original paid work stays in the existing artifact
directories. The receipt is created exclusively before work and linked to its
report before inference. A duplicate request UUID is inspected, not dispatched
again, even after restart. Unknown future receipt versions reject without rewrite.
After interruption an accepted receipt is explicitly unresolved; there is no
automatic retry or claim that the paid request did not happen. Retain these
receipts alongside reports; they are not project-portable state.
If a status read fails, **Refresh saved review status** retries only the local
read, never the model request.

There is no directory-wide report scan, automatic cleanup or new work on routine
project refresh. The backend permits one review per project/two across that
backend. Open active panels poll owner metadata every two seconds, then load the
bounded saved receipt/report at completion; closed/finished panels do not poll.
The regular project snapshot adds
only in-memory active-review metadata. Existing 16 MiB artifact and 128,000-byte
HTTP request bounds apply; oversized originals/repair payloads fail explicitly,
not by truncation. Existing reports, fingerprints, SQLite and portable formats
are unchanged. Active polling now uses owner memory rather than opening files
being replaced; completed/historical results are loaded explicitly. Multi-backend/terminal coordination remains outside this pilot;
do not run independent concurrent reviews against the same paid checkpoint.

The deterministic browser check covers consent, zero-call opening/reload,
saved-result recovery, repair preview invalidation and approval, cancellation,
dated reports and mobile layout. It does not establish live provider permission
enforcement, semantic question quality, or desktop installer qualification.

## Commands

Use the same data directory as the app and the revision you actually inspected:

```powershell
# Export only: ZERO model calls.
npm run experiment:discovery -- --project "<id>" --expected-revision 4373 --data-dir "<app-data-directory>"

# A NEW independent run, explicitly permitting provider allowance usage.
npm run experiment:discovery -- --project "<id>" --expected-revision 4373 --data-dir "<app-data-directory>" --allow-inference

# Installed-runtime metadata check; no project access or model inference.
npm run experiment:discovery:check
```

The example revision is illustrative. `npm run reqwizit -- list`/`show` can display
IDs/revisions; that normal CLI can initialize/migrate stores. The experiment itself
opens an existing database read-only, without migration, history inspection or
workspace publication. Omitted `--data-dir` uses the app's legacy-aware selector.
Direct-provider projects can export but cannot infer here: routes/accounts are
never silently switched.

Ctrl+C cancels the owned session/runtime. There is no automatic retry or resume.
Running the command again starts a new experiment, not recovery of old spend.
Nothing is added to the question queue.

## Review and repair saved conflicts

New review packets use **repair format 2**. In addition to the cited originals,
`related-originals.json` contains every active requirement read by the original
run and direct requirements linked to its recorded decision/question evidence,
with exact supporting sources/questions/current answers. `report-limitations.json`
keeps the original warnings visible. Optional model `scopeReview` metadata can
name remaining active candidates without claiming they were completely read.

Every `scope.reviews` entry starts **pending**. Review each candidate's statement
**and acceptance examples**, then mark it `changed` (with matching complete wording
in `changes`) or `unchanged` (with an explicit explanation). Remove unchanged
entries from `changes`. Any pending/missing/duplicate disposition blocks approval;
up to eight coordinated changes can include related scope candidates beyond the
original conflict pair. Scope is capped at 100 candidates and related originals
at 32 MiB; overflow/missing evidence rejects rather than truncating.

This checklist is human-attested, not a semantic completeness certificate or an
automatic whole-project search. It catches encountered/linked wording, not every
paraphrase in the specification. Exact scope notes are stored once as a linked
human source on approval. Existing format-1 repair packets retain their original
approval contract and can still be previewed/applied without a new model call;
recreate a format-2 packet to get the stronger related-wording checklist.

Review is available in the browser panel described below or with these terminal
commands. No extra model call is needed to review an existing report. Supply the current displayed revision:

```powershell
# Save exact cited originals, instructions and an editable repair.json.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --data-dir "<app-data-directory>" --review-report "<report.json>" --finding 2

# After reviewing originals.json and editing repair.json, preview exact wording.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --data-dir "<app-data-directory>" --repair "<repair.json>"

# Explicit approval of the digest printed by the preview; no inference.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --data-dir "<app-data-directory>" --repair "<repair.json>" --approve-repair "<digest>"
```

Conflicts are numbered from one in `proposals.conflicts`. A recorded-decision
mismatch can supply optional `proposedChanges` with coordinated complete statements,
rationales and acceptance scenarios. These are **unverified drafts**, never applied
by exploration. Earlier reports without drafts start from unchanged current wording:
the reviewer must edit it rather than repeat a paid call. Unresolved human intent
cannot supply a model-selected repair; the reviewer must explicitly choose wording.

Every packet requires a nonempty human `reviewNote`. Preview/apply reject unchanged
packets, duplicate/out-of-reviewed-scope targets, inactive requirements, stale revisions,
wrong project/content identity and invalid current decision references. Approval
uses the exact parsed packet digest; editing it after preview changes the digest.
The packet describes all affected rules, even when only some need edits. A human
must ensure the resulting wording resolves the contradiction and preserves exceptions;
structural checks do not prove this.

**Only `--approve-repair` opens the normal writable store** (including its standard
forward migrations/workspace publication). Live discovery/execution or relevant
pending decisions block approval. All named changes commit in one revision, retain
requirement IDs and old revisions, preserve original sources, and add explicit human
confirmations containing the previous wording, finding, approval digest and note.
This is a **new human review**, not fabricated historical answer provenance.
Replaying the old packet is rejected as stale. No model call or attempt reset occurs.

## Bounded scenario passes and continuation

### Explicit concrete targets

Targeted prompts now include a bounded required-read plan: at most eleven
original IDs (feature included) and their page counts, derived from the current
frozen inventory. Read the feature directly by `recordID`, not by listing catalogs
to resolve it. The general “list features first/select a scenario” instruction is
omitted for targets. Original bodies are not added to the prompt and no read or
citation credit is granted until the actual tools succeed. Follow related rules
as needed; the plan is not a cap on necessary evidence. Existing target keys and
receipts remain valid: this prompt-only optimization never reopens a saved review
or authorizes another paid call for it.

Broad categories do not pin a concrete transition: a `recovery` pass can choose
beacon return instead of reconnection/sharing. Use `--target-scenario <request.json>`
when that distinction matters. A request is navigation focus, **not** a new product
decision, permission grant, or game implementation test:

```json
{
  "format": 1,
  "projectID": "<project-id>",
  "featureID": "<active-feature-id>",
  "scenario": "recovery",
  "instruction": "Compare this exact actor, trigger and transition against the recorded decisions.",
  "requiredOriginalIDs": ["<active-requirement-id>", "<question-id>", "<answer-id>"]
}
```

The instruction is limited to 2,000 characters and at most ten distinct required
original IDs; include an active requirement from the selected feature. The feature
original is also required automatically. Unknown projects/features/originals and
unsupported formats reject before dispatch. Required pages are serialized with the
same pure read-result projection as real tool calls; admission reserves 100,000
of the unchanged output characters and ten of the unchanged tool calls for further
navigation. This local sizing grants **no actual model read/citation credit**.

```powershell
# Preview/export only, preserving an existing same-snapshot checkpoint.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --target-scenario "<request.json>" --continue-from "<completed-report.json>"

# ONE explicitly authorized model request.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --target-scenario "<request.json>" --continue-from "<completed-report.json>" --allow-inference
```

Use the usual `--data-dir` when needed. `--scenario-pass` is unnecessary for an
explicit target. A target can be reviewed even if its broad category was previously
sampled. Its result must echo the exact current target key/feature/category and
cite **every completely read required original** for a non-blocked outcome.
Wrong keys, missing/partial evidence and ordinary scenario responses reject while
preserving raw output. A response still can be semantically wrong despite satisfying
this structural gate; focus quality remains unqualified.

Target outcomes live in a separate bounded `pass.targetReviews` inventory (100
references maximum) and never add, remove or replay broad reviewed/blocked pairs.
Existing format-1 checkpoints without this optional field retain their original
credit. The key binds the current fingerprint, exact instruction and required-ID
set (ID ordering does not create a new target). Continuing from a completed target
report and requesting the same target stops before another paid request, including
after a valid `blocked` outcome; inspect the retained original report instead.
There is no implicit retry or recovery of failed, cancelled or stale calls.

The report saves the exact prepared target and `targetReview`, with a separate
`target.json` receipt. Keep the original input request for future commands.
Same-root export reuse and all global budgets remain unchanged. Direct reads by
original ID are suggested before catalog browsing to avoid choosing another topic;
the agent can still follow other originals. This is not automatic semantic
checkpoint reuse across specification revisions.

```powershell
# Preview the assigned pair of scenarios and export; ZERO model calls.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --scenario-pass

# Explicitly permit ONE new scenario pass with the saved model.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --scenario-pass --allow-inference

# Next pass on the SAME specification; not a replay/recovery of the old model call.
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --scenario-pass --continue-from "<completed-report.json>" --allow-inference
```

Use `--data-dir` consistently when needed. Scenario passes are opt-in; omitting
`--scenario-pass` retains independent free exploration. The fixed inventory is five
scenario categories per active feature: normal, cancellation, failure, recovery and
cross-feature. At most **two pairs** are assigned per run. The agent chooses concrete
actions/state transitions within them and can follow any current original.

Responses separately account for each assigned pair: `finding`, `no-finding` or
`blocked`, with explanations, complete-read evidence and zero-based finding links.
Non-blocked outcomes require a completely read feature and at least one of its
active requirements. All proposed questions/conflicts must be linked to a reviewed
pair; claims without this minimum evidence reject the result, preserving paid output.
Blocked pairs stay pending but rotate behind unattempted work rather than starving
the rest of the inventory. Completed pairs are not reassigned by continuation.

Reports save an independent `pass` format-1/`feature-scenarios-v1` checkpoint and
exact `scenarioReviews`. Only **completed**, same-project/revision/fingerprint
reports can continue. Failed, stale, cancelled or export-only runs never advance
the checkpoint or authorize repeating their call. Their output remains inspectable.
An ordinary older report has no scenario checkpoint: it stays useful review evidence,
but cannot be relabelled as a completed scenario pass.

The checkpoint stores at most 20,000 pairs and 200 finding-navigation references
(shortened labels, evidence IDs, exact-duplicate keys and originating report names).
Exact original findings remain in their original reports, not copied into each
checkpoint. Do not delete those reports. The prompt includes only ten latest finding
labels, explicitly noting omissions; these labels are not citation authority.
Exact repeated findings reuse their original navigation reference while retaining
the new paid result/review; semantic repetition remains possible.
At more than 190 saved references, further paid passes stop before dispatch rather
than dropping findings. Input artifact reads are capped at 16 MiB. No archive scan,
startup worker, polling loop or automatic model call is added.

Same-data-directory continuation also **reuses the first exact frozen export**:
the new report's `specificationSource` and `specification-reference.json` point to
the originating experiment directory instead of copying all Markdown again.
Every expected file and the manifest are stream-verified against the current
in-memory projection before dispatch. Missing/changed originals stop the pass;
they are never overwritten or silently repaired. Retain the source directory.
If the projection is missing/damaged, explicitly add `--fresh-export` to continuation
to create a new owned copy from the same authoritative snapshot. It retains reviewed
pairs/findings without repeating the earlier model call or altering damaged evidence.
`export.bytes`/`totalBytes` describe the logical shared export, while `writtenBytes`
is zero for reuse (excluding the new report/prompt/audit). Verification still reads
the whole bounded export; this saves duplicate storage/writes, not all local I/O.
Continuation from a report outside the current experiments root creates a new
owned export rather than following arbitrary directory references.

**This is an exploration inventory, not completeness coverage.** One concrete
scenario does not exhaust a feature/category. Empty results, even after the inventory
is traversed, do not establish readiness. Specification changes require a new
checkpoint: prior reviews/findings remain dated evidence, not silently current.
There is not yet cross-revision semantic checkpoint reuse or
live qualification of systematic-pass yield.

### Remember findings from earlier independent reports

Explicitly include earlier reports when starting or continuing a scenario pass:

```powershell
npm run experiment:discovery -- --project "<id>" --expected-revision <n> --scenario-pass --continue-from "<latest-report.json>" --include-report "<earlier-report.json>"
```

Omitting `--allow-inference` remains export/preview only. Repeat `--include-report`
at most five times; all imported navigation references carry forward in subsequent
completed checkpoints, so do not re-add them every time. No directory/history
scan or automatic inference occurs. Import validates completion, project/revision,
original format-specific fingerprint and complete-read citations. Same-snapshot
format-1/2/3 reports are supported; missing old conflict classifications remain
`legacy-conflict`, not inferred new human decisions. Import adds **no scenario
review credit** and never rewrites original paid results/checkpoints.

The prompt exposes ten saved finding keys/labels, explicitly noting omissions.
When a reviewed scenario encounters an already known issue, the model can link
`knownFindingKeys` instead of proposing it as new. Such a scenario remains `finding`,
not `no-finding`; unknown keys reject. These references do not grant original-read
or citation credit. `findingSummary` distinguishes new, exact-reused and known-key
references. Exact duplicate references are coalesced without discarding raw output
or failing otherwise valid paid review; semantic deduplication remains unverified.

## Export and agent access

Each new owned `<data-dir>/experiments/spec-exploration-*/specification/` export has
the following files; same-root scenario continuations reference their source export:

- `overview.md`: authority/scope guidance, AI interpretation and navigation.
- `index/`: paginated feature/requirement/question/source/research/refinement links.
- One Markdown file per exact schema-decoded original, retaining complete fields,
  options, answers, statuses, original IDs and supersession references.
- Bidirectional links between referenced originals; popular records' reverse-link
  lists are paginated under `links/`.
- `manifest.json`: format 3, revision, content fingerprint, complete-page read
  policy, compact navigation metadata and file inventory/page counts. Older
  single-page format 1/paged format 2 directories are preserved unchanged.

Current record bodies are stored once rather than copied into every feature.
Paths hash stable IDs instead of using user-supplied names or paths. Historical
sources still present in the current snapshot remain, with supersession links.
The export excludes the full revision/job archive, live codebase, assessments,
implementation sessions, credentials and saved provider/account configuration.
Private text a user placed inside a record remains private original input.

OpenCode selects its reading sequence through `reqwizit_spec_list`,
`reqwizit_spec_search`, and `reqwizit_spec_read`. These operate over the same
**immutable in-memory documents** written to Markdown, not arbitrary disk files.
It can read any exported original and follow cross-feature links, without the old
three-turn proposal frontier.

Current `list` defaults to features and returns at most 20 compact entries with
export-local refs, shortened labels, statuses and feature question-status counts.
Filter by `kind`, `feature` (ref or original feature ID) and/or `status`; follow
`nextOffset` when needed. Exact zero pending counts do not require reading every
historical question index, and do not prove completeness.

Current `search` visits only the requested kind/feature/status bodies and ranks
literal **ANY-term** matches by distinct terms, then original record order.
`mode: "all"` is available for exact multi-term navigation. It returns at most
eight shortened excerpts, with explicit continuation offsets. Filters and rank
are navigation, not semantic findings. Legacy formats retain their old ALL-term
search/read behavior. Search/index labels are not citation authority: only
successful complete original reads are. Final validation rejects unknown/unread
citations, malformed output and normalized-exact duplicates of saved or draft
questions. Semantic novelty, independence and conflict correctness still need
human judgment. Empty results do not prove completeness.

Read by **exactly one** of `ref`, original `recordID`, or Markdown `path`. Short refs
avoid repeatedly copying UUIDs/hash filenames during navigation; complete originals
still expose stable original IDs for citations. A source ID in a requirement can
be read directly without another search. Refs are never accepted as evidence IDs.

Large originals remain **one exact Markdown file** on disk; they no longer block
export merely for exceeding 128,000 characters. `read` accepts a zero-based `page`
(default 0), returning `nextPage`, `remainingPages` and character ranges for a
multi-page file. Read **all distinct pages** before citing that original:
`recordComplete:true` means its complete text has been returned, not that it is
semantically correct. Search, repeated pages and reading only the last page do
not establish completeness. An original too large for the total run allowance
must remain explicitly partial/unread; the overall budgets are not increased.

## Isolation, costs and limits

The runtime Location is a disposable Git repository under the OS temporary
`opencode/` directory, not the user's source repository or database directory.
Git is required for host-owned initialization; no commit is created.
Its agent denies everything except the three MCP actions:
no native filesystem, shell, edit, research, skill, Code Mode or subagent grants.
Tool implementations have no filesystem access and accept only inventory paths.
This is app isolation, **not an OS sandbox against a compromised runtime/plugin**.

The loopback tool endpoint requires a per-run bearer token, checks Host, rejects
Origin headers and bounds request bodies to 16 KiB. No endpoint token is written
to experiment reports. It is not a provider credential. The runtime stages a
credential-free agent definition in its owned Location, explicitly activates that
disposable canonical project's live catalogs, connects the endpoint, resolves the
exact agent and checks permissions/step limits before dispatch. It refuses to
refresh a different canonical project. Temporary runtime files are removed after
the owned process closes; paid evidence stays in the experiment directory.
Additional built-in denials are accepted, not later grants.

| Resource | Limit |
| --- | --- |
| Original records | 20,000 |
| Source snapshot/export bytes | 32 MiB each; format-3 export includes its manifest |
| One read page | At most 128,000 characters, with Unicode-safe boundaries |
| Read/search/list calls, including malformed arguments | 60 |
| Successful returned tool data | 750,000 characters, plus bounded fixed error envelopes |
| Configured maximum model steps | 32 |
| Run deadline | Five minutes, including runtime startup |
| Accepted final response | 32,000 characters; five questions/five conflicts |

One submitted prompt can involve multiple provider/model steps and allowance.
It is **not a one-inference cost guarantee**. Usage/cost comes from observed
runtime assistant messages, not subscription billing; characters are not tokens.
Evidence exceeding the overall export limit fails explicitly; individual large
records are paged, never silently truncated or replaced by summaries.

Export traverses the current records/explicit links only. Navigation pages have
100 entries for manual Markdown browsing; compact tool lists return at most 20.
Catalog metadata is bounded by current originals, never history; filtered searches
normalize each selected body once, then perform up to eight literal term searches,
keeping at most one match descriptor per current
record before ranking/slicing. Repeated searches repeat that work. Snapshot,
catalog metadata, Markdown strings and serialized responses coexist in
memory; byte caps are not measured peak-heap limits. Runtime tool-output limits
are set above a complete read page's worst-case encoded size, rather than
relying on defaults which could shorten a tool reply. There is no startup watcher,
polling loop, background inference, history packing or paid-result cache.
Each explicit run retains a new export: storage grows linearly with runs. There
is no automatic cleanup of paid evidence; delete only selected experiment folders
when no longer needed. Nothing enters portable continuation or project snapshots.

## Reports and comparison

Each fresh run retains `report.json` (format 3; older formats remain unchanged;
status, revision/fingerprint, limits, paged-document counts, timings, available
usage and unverified proposals), exact `prompt.txt`,
`session.json` checkpointed before dispatch, and bounded `tool-audit.json`
checkpointed after every call. Returned paid text is saved as `response.txt`
**before** structural validation, cancellation/freshness checks. The audit records
page numbers and partial reads; `readIDs` contains only completely read originals.
Navigation/original-output counters are separate. The selected model is recorded
without account credentials; absent older model identity remains unknown.
Prior directories, paid output and fingerprints are not rewritten.
`export.bytes` retains its Markdown-byte meaning; `manifestBytes` and `totalBytes`
show the additional manifest cost and actual combined artifact size.

Format-3 conflicts include `kind`, `affectedRequirementIDs` and
`recordedDecisionIDs`. If exact current human evidence already settles the choice,
`recorded-decision-mismatch` describes a proposed **specification repair**, not
another request to decide/confirm. It must cite the exact current human source
and complete original question for an answer. `unresolved-human-intent` is reserved
for a genuinely missing choice, and has no recorded-decision IDs. Structural
validation cannot prove either semantic judgment; neither kind applies an edit.

Revision changes before inference stop dispatch. Changes during exploration
retain valid proposals as **stale**, never current. Errors/cancellation preserve
session/audit/returned output; an interrupted `running` report never authorizes
replay. Dispatch count can remain unknown after transport failure rather than
falsely claiming zero spend.

Compare against normal-discovery diagnostics from the same revision/model; do
not replay old paid jobs just to establish a baseline. Human review should count:
useful new decisions, semantic duplicates/reopened choices, incorrect conflicts,
elapsed/export time, tool/model steps, reported usage and scenarios explored.
No automatic semantic quality scorer or A/B runner is implemented. More questions
alone is not success. Yield, cost and runtime permission enforcement must be
qualified before replacing ordinary discovery.

## Verification

Tests cover original preservation/links, fingerprints, read-only database and
future-version refusal, traversal rejection, read-only citation authority,
duplicates, budgets, malformed responses, stale/cancelled work, preserved paid
output, no retry and direct-route refusal. A 5,103-additional-source fixture
checks index/reverse-link paging and repeated 60-call accounting.
Oversized refinement fixtures cover exact Unicode-safe reconstruction,
out-of-order/repeated/missing pages, budget/cancellation rejection, format-1
preservation, format-2 CLI exports and MCP page checkpoints.
Synthetic adapters are not live semantic qualification. See the latest
[check results](discovery-performance.md#whole-specification-exploration-experiment-2026-12-03).

## Design search priorities (2026-12-21)

Within the least-visited features, prioritize those without requirements,
those needing review, and those with dependencies. Format 3 uses the same
4,096-character navigation budget for tentative leads about resource use,
post-decision outcomes and failure behavior. The hints use incomplete labels;
the model must read originals and rule out settled questions. Hints never
establish missing behavior, human preferences or review credit.
