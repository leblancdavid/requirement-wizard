# Discovery performance review — 2026-11-25

## Verdict

The work has produced real storage, recovery and deterministic request-count gains,
but production discovery/answer latency has not been qualified against a fixed
baseline. We are repeatedly improving variants of packing, routing and historical
matching while the dominant individual-answer read/check protocol remains costly.
Stop treating another passing synthetic packing fixture as end-to-end qualification.

This is a read-only review of the supplied `reqwizit-discovery-diagnostics.json`
and `reqwizit-logs.json`, repository history, documentation and current source,
including the pre-existing uncommitted optimization work. The attachments contain
20 measured runs and additional older log records. No production database was
opened, model call made, application build changed or paid work modified.

## Latest measured evidence

| Path | Observation | Interpretation |
| --- | --- | --- |
| Six completed individual-answer runs | 137.7–167.2 seconds, 22–28 adapter attempts each; 903.9 seconds total, 875.0 inside requests (96.8%) | Local-only improvements cannot remove most of this wait. Even eliminating all measured non-request time saves only 3.2% in this sample. |
| One completed shared-answer run | Two grouped answers, 262.2 seconds, 33 requests; 93.4% inside requests | Sharing is not automatically cheap. This is not a controlled comparison with the individual runs. |
| Seven completed measured discovery runs | 592.1 seconds total, 353.8 inside requests (59.8%); four finished with no surviving questions | Both planning and request count matter. These totals exclude interrupted/blocked/failed runs and do not describe a full user journey. |
| Successful full discovery passes | 13 requests/152.8 seconds for one question; 14/142.9 seconds for one | Candidate-first is active, but survivors still need 12–13 verification batches. |
| Discovery continuation | Interrupted run followed by completion at the same revision: 149.4 + 54.6 seconds, 13 + 2 attempts for two final questions | Measure the whole continuation chain, not just the final 54.6-second completion. One earlier attempt has no returned response in the export. |
| Project review | 124.0 seconds, zero requests, 2,761 context preparations, four examined packages, all batch-limit blocked | A separate local planning failure. Recorded activities include 69.5 seconds staging and 35.9 seconds saved-policy work; those are subdivisions, not extra elapsed time. |
| Latest running answer job | 24.8 seconds recorded; two completed steps of 26, phase read | Partial only; not evidence of its eventual duration. |
| Workspace publication | Separate revision: unavailable after 52.8 seconds; history phase 9.5 seconds | Independent unresolved cost. Do not add it to answer timings or infer the failure cause. |

The six individual runs contain 143 attempts with a median request duration of
5.42 seconds and 11.67 million aggregate context characters. This measures repeated
application input volume, not unique evidence, tokens, provider billing or pure model
inference. Requests include adapter/runtime/provider work. A 22-call sequential
protocol naturally creates a minutes-long wait even at these per-call durations.

## What we already tried

See [the implementation ledger](discovery-performance.md),
[browser behavior](browser-workspace.md) and [migration history](migrations.md).
The following groups separate mechanisms instead of counting each follow-up fix
as a new optimization strategy.

| Strategy already implemented | Evidence of gain | Remaining limitation |
| --- | --- | --- |
| Shared history storage, offline compaction, streamed/heap-aware portable publication | Documented real-store size reduction of 94.7%; bounded/fixture memory checks | Disk reduction is not proof of faster inference or publication. Latest publication is still unavailable. |
| Lossless text/identifier/record encoding and local preparation caches | Exact context preservation and fewer repeated renders in fixtures; latest shared run records 41 reused size measurements out of 184 probes | Mostly reduces local work, not mandatory model calls. More caches alone will not fix the individual-answer wait. |
| Shared answers, scoped permissions, smaller cohorts and target-first proposals | Earlier fixtures show useful sharing and proposal-first reductions | Latest individual selections include evidence-unit fit failures. New shared support-unit packing cannot help a job that never takes the shared route. |
| Support-unit shared verification | Documented same-project deterministic adapter comparison: 22 legacy versus 17 new requests | Production export does not identify the full active policy/build. Individual staged verification does not use this scheduler. |
| Cost-based shared/individual selection, later corrected to check-phase forecasts | Documented deterministic comparison: two automatic individual calls versus five explicitly shared calls | Forecasts do not reduce an expensive individual protocol; latest cohort fit failures occur before a usable cost comparison. |
| Candidate-first discovery, larger candidate capacity, relevance-first checks, empty-screen early stop | Latest empty screens use 1–4 requests and report 7–14 checks not requested | This is visible production behavior, not a controlled before/after. Surviving questions still need the full verification schedule; capacity five is not yield five. |
| Exact completed-work reuse, unchanged-empty-screen skips, historical inventory/semantic negative proofs | Latest reports explicitly skip unchanged scopes; fixtures avoid 26 historical preparations | Changed inputs frequently invalidate reuse. Latest discovery selection reasons include changed human/other evidence, targets and layouts. New negative proofs save matching CPU, not checks on new drafts. |
| Owned-runtime reuse, cancellation/recovery and explicit continuation | Avoids unnecessary restarts/replaying compatible successful work | Runtime versus provider time is not separated in these attachments; a provider/model switch is not an established remedy. |

The ledger's synthetic results use different fixtures, baselines and protocols.
Do not add their percentages together, or compare them with earlier production
runs as though project size, drafts, policy and model were held constant.
The working tree already contains four documented optimization slices; their
existence does not prove the running desktop/backend loaded them. Started paid
layouts deliberately retain historical policies after an upgrade.

## Concrete code findings

1. `src/core/submission-stages.ts` only enables the one-read scoped proposal when
   `scopedProposalRecords()` returns a fitting complete target/support packet.
   Missing scope, support outside the inventory, more than 512 selected IDs or
   packet/headroom overflow can retain the full read/check route. Historical paid
   schedules retain it too. The export does not distinguish these causes.
2. That planner builds and validates the entire reserved all-read layout **before**
   trying the scoped proposal. Shared-answer direct proposal admission already
   avoids an analogous unused-read prerequisite; the individual path still has it.
   Fixing local admission does not by itself eliminate mandatory checks or make an
   oversized complete target/support packet fit.
3. Individual frozen verification already repacks against the actual draft through
   `packSubmissionVerification()`. Re-proposing "pack after freezing the draft" is
   not new work. It uses flat record batches, not the shared support-unit scheduler.
4. Cohort search checks its five-second limit **between** probes. The latest local
   cohort searches took about 6.0 and 6.6 seconds; one synchronous probe can overrun.
5. `src/core/epic-change-impact.ts` already authenticates a prior review and prepares
   exact deltas, but deliberately returns only an untrusted impact hypothesis.
   Owned dispatch, durable attempts, original lookups, independent verification,
   publication and portable ancestry are not wired. It cannot currently authorize
   changed-evidence reuse. Candidate-only screens also do not establish its required
   full-review baseline, so eligibility must be measured before investing further.

## Recommended order of work

### 1. Establish one reproducible benchmark and policy identity

Use an explicitly selected isolated copy/portable clone, never the live project.
Capture the active backend build and per-job planning/proposal/verification policies,
fresh versus retained work, read/check/lookup/repair counts, proposal fallback reason
and packet size/headroom, input volume, context preparation counts and publication
outcome. Keep diagnostic exports content-free and preserve unknown older fields.

Replay the same representative saved answers and discovery frontier against the
baseline and candidate with a deterministic adapter first. Keep the original input,
scope, evidence and draft/check behavior fixed where the comparison requires it;
include unscoped answers and large support, not only convenient small scoped cases.
Real-model qualification then needs an explicit bounded provider/model run; it is
not part of this review. Record whole continuation chains, not only final jobs.

### 2. Fix the individual-answer route actually dominating the logs

First expose why target-first is not selected; do not silently broaden permissions
to force it. Test individual direct proposal admission before unused all-read
preflight, following the already implemented shared-path approach. Where complete
support still cannot fit, report that exact reason and evaluate bounded staged
support acquisition rather than assuming a one-call proposal is available.

Then measure whether flat individual checks repeat support unnecessarily, and
whether a shared support-unit abstraction can reduce that work while retaining
every original mandatory comparison. Check the distribution before porting it:
large independent bodies will not shrink merely by changing the scheduler.
Preserve pinned inputs, full frozen-draft checks and joint comparisons.

### 3. Reproduce and bound the zero-call planner failure

Turn the four-package/batch-limit case into a representative deterministic work-count
regression. Measure new staging separately from historical matching. Apply the
existing negative-semantic proof first, then profile the remaining staging work.
Check cancellation/time budgets inside expensive partition/probe loops, and reuse
exact proven blockers through existing revision-linked checkpoint mechanisms where
valid. A bounded stop is honest; repeatedly rebuilding thousands of candidates is
not progress. Do not simply raise the two-minute timeout or batch limits.

### 4. Reduce repeated full passes, not just their local preparation

Measure exact affected scopes and eligibility for the existing impact prototype.
Finish that foundation only with independently validated change boundaries and
recoverable durable work; an AI "unaffected" assertion or missing graph edge is
not a safety proof. Broad guidance/conflict changes still require broad checking.
This is the longer-term opportunity to make work scale with a change rather than
rechecking a large inventory on each answer. It is proposed, not implemented.

For discovery, measure surviving useful questions per verified pass and rejection
causes. Candidate-first, max-five output and relevance ordering already exist;
merely asking for more questions again is not a new strategy. Preserve legitimate
empty results instead of manufacturing choices to improve a metric.

### 5. Consider bounded verification concurrency only after request reduction

Independent checks of one immutable draft may overlap, but reads/draft edits,
repairs and publication cannot be treated as independent. Start with a small
explicit cap only after proving quota behavior, durable per-attempt checkpoints,
cancellation and draft invalidation. Parallel early-rejection checks can spend
more allowance on drafts sequential verification would already have discarded.
Concurrency is a latency tradeoff, not a request/token saving.

## Definition of a meaningful gain

- Publish baseline/candidate request counts and local work counts on the same
  representative cases, plus all fallbacks and regressions. A proposed acceptance
  target is at least 30% fewer answer-processing requests on the expensive target
  cases, not a claim that this is already achievable or achieved.
- Report median/tail end-to-end timings only after enough comparable live runs;
  retain planning, adapter, publication and continuation components separately.
  One changed project run cannot establish a percentage improvement.
- Repeated unchanged blocked/resumed planning must avoid repeating expensive proven
  work. Add deterministic bounds, cancellation, long-history and memory tests.
- Preserve original answers, exact evidence, stable IDs, charged attempts, completed
  compatible work and expected-revision checks. Existing paid plans stay unchanged.
  New persisted policy/checkpoint semantics require transactional reader fences,
  portable/reopen/recovery tests and a migration-ledger entry alongside the change.
- Prefer one representative end-to-end benchmark over another isolated best-case
  fixture. Do not claim a release/performance milestone from this review.

## Review checks

Parsed both attachments and recomputed the aggregates above; inspected relevant
current planners, prototype, migration/optimization documentation and Git history.
No application code or persisted format changed. No application tests, live model
calls, desktop rebuild or production-project writes were performed for this review.

## Subsequent implementation

The first follow-up adds a same-input service benchmark, individual fallback/phase
diagnostics, check-first scoped admission and an explicit target-first requirement
change-request policy. The benchmark distinguishes a real review request-count
reduction from scoped-answer local-only gains; unscoped answers remain unchanged.
See [implemented results and qualification](discovery-performance.md#implemented-fifth-slice-individual-path-benchmark-and-target-first-reviews).
The code findings above describe the pre-change review baseline, not the updated
planner. The project-wide timeout, publication and incremental-impact work remain
open; this first slice does not establish an overall production speedup.

A second follow-up reproduces the four-batch-limit-blocker mechanism and reduces
dense packing's materialized record-array characters by 72.3%, with identical
blockers and no calls. It preserves all checks and old paid algorithms; this does
not qualify the original production timeout as fixed. See
[bounded-prefix measurements and limits](discovery-performance.md#implemented-sixth-slice-bounded-prefix-discovery-packing).
