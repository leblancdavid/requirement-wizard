# Lossless local database compaction

## Repeated continuation-selection identity reuse (2026-12-07)

Publication now uses one bounded exact definition-input key index across ordinary
selection, assessment-expanded scopes and shared-change guards. Repeated scopes
previously rebuilt/hashed the same current evidence for each historical job on
the expanded/guard paths. Cache keys contain a feature ID and sorted unique
evidence IDs; this reflects the existing set-based inclusion semantics, not a
new interpretation of record order. The original v1 digest function and guard
area sequence are unchanged.

The index is owned by one immutable invocation, holds at most 256 entries and
131,072 UTF-16 key characters, and does not retain evidence bodies or carry
identities across edits/startup. Oversized scopes bypass admission; evicted scopes
recompute. High-cardinality scope streams can therefore still repeat computation.
No cache table, paid result invalidation, evidence pruning or startup work is added.
Portable continuation selection/deltas/artifacts otherwise retain their original
behavior. A full incremental artifact exporter is not implemented by this change.

`npm run benchmark:continuation` measures a synthetic 1,000-record/400-repeated-guard
workload at **1,794.6 ms direct / 6.3 ms with reuse** in one run. A separate
work-count test observes **one computation / 799 hits** over 800 key requests,
checks exact direct digest/guard equality, bounded eviction, large-key bypass and
changed-project identity. These microbenchmark results do not establish a
production 22-second-save speedup, peak memory reduction or AI-token improvement.
The benchmark's historical snapshot fixture now includes the current disposable
source-digest table and revision view, rather than failing on missing test tables.


## Reuse temporary object-entry pairs for sharing signatures (2026-12-01)

The primitive-signature slice was committed/pushed as `7013d2c`. A fresh profile
still attributes 2.36 s self time to sharing visits and 0.52 s to GC in a 5.46 s
history replay. This follow-up reuses the private `Object.entries` tuples as the
exact ordered signature: each tuple's temporary value becomes its child's
identity, while a parallel temporary array retains child values for a possible
cache miss. Caller objects, keys, values and getter enumeration order are not
changed. Only misses reconstruct an output object, using the same safe
`Object.fromEntries` semantics for keys such as `__proto__`.

Previously, each original entry was copied once into a child-result tuple and
again into a signature tuple. Across 227,796 visited objects / 972,092 properties
in the actual history, the retained candidate avoids **1,944,184 pair-array
constructions** and **227,796 intermediate arrays**. These are deterministic
construction counts from the traversal and measured signature shapes, not
allocator/peak-memory telemetry. Native JSON call/character counts, SHA inputs,
all 3,875 job hashes, reused/created nodes (4,604,819 / 286,233), replacement
containers (134,947) and peak accounted cache bytes (7,452,288) match exactly.
No cache metadata, budget or persisted format changes are introduced.

Uninstrumented history replay measures **5.18 → 5.00 s**. A full publication
comparison uses the same frozen committed-source baseline and isolated copy:
**23.54 → 23.25 s**, history **5.10 → 5.08 s**, with all **2,318 artifact hashes**
and authoritative physical-table hashes identical. Both retain 1,341 selected
jobs, 865 snapshots, 162,171,083 continuation bytes and 216,313,651 artifact bytes
under the unchanged 256-MiB JavaScript heap cap. These small differences do not
establish a reliable overall speedup or a peak-memory gain. Only private replay
databases/folders are written; no model calls or production writes occur.

All **804 targeted tests** passed, including exact ordered identity checks,
prototype-sensitive keys, original getter enumeration order, 1,000 repeated
shares proving original temporary tuples reach native signature encoding,
caller/output preservation and clear/reuse. Both TypeScript checks and
`git diff --check` passed.

### Rejected cached-result-record experiment

A preceding experiment reused cached entries as visitor-result wrappers, avoiding
4,604,819 hit-result constructions but charging eight extra bytes per retained
entry. All evidence/files matched, but accounted metadata grew 65,536 bytes and
history replay regressed **5.18 → 5.25 s**. Full publication was effectively
unchanged (**23.539 → 23.546 s**). It was removed: the retained entry-pair version
does not add that reference or change cache admission boundaries. This negative
result is not evidence that fewer JavaScript constructions always reduce runtime.

## Direct exact primitive sharing signatures (2026-12-01)

The preceding changes were committed/pushed as `f1b1ad0` before this next slice.
A fresh private source baseline and the same isolated actual workload are used.
History profiling attributes about 3.18 s self time to structural-sharing visits,
0.58 s to GC and 0.38 s to stored-job decoding in a 6.46 s profiled replay. This
is a profile of publication history preparation, not discovery/model execution.

The candidate builds the **same** primitive signature tuple JSON directly for
short strings without quotes/backslashes/control characters/surrogates, numbers,
booleans, null and undefined. The 51-code-unit string bound matches the largest
unescaped string that fits the existing 64-code-unit signature policy. Escaped,
surrogate and longer strings retain the native tuple encoder. Negative zero,
nonfinite numbers, numeric exponent formatting and undefined retain native
tuple semantics; unsupported BigInt still uses the same native failure path.

No IDs, SHA input bytes, cache entry sizes, admission/eviction rules, sharing
choices or output structures change. There is no additional cache or retained
text, altered schema/freshness rule, startup work, model call or budget increase.
The change avoids temporary primitive tuple arrays/native encoder calls, not the
necessary signature strings themselves. Long evidence is not scanned by a new
unbounded escaping routine; it takes the unchanged native path.

### Actual-workload qualification

Across all 3,875 original jobs:

| Work | Before | Candidate |
| --- | ---: | ---: |
| Native stringify calls during history preparation | 4,916,949 | 714,209 |
| Characters returned by those native calls | 549,656,764 | 358,978,099 |
| Stored-job parse calls / input characters | 3,875 / 215,849,191 | Same |
| SHA calls | 688,312 | Same |
| Reused / created nodes | 4,604,819 / 286,233 | Same |
| Created replacement containers | 134,947 | Same |
| Peak accounted sharing-cache bytes | 7,452,288 | Same |

All 3,875 complete job hashes and sharing/work profiles match. Native stringify
calls fall **85.5%**, but the unchanged signature bytes are now constructed
directly for those scalars; do not describe the native-character reduction as
eliminating all corresponding string allocation or reducing model tokens.
Uninstrumented sequential history preparation measures **6.47 → 6.16 s**.
Instrumented counter/profile timings are not production timing guarantees.

Sequential full publications under the unchanged 256-MiB JavaScript heap cap
measure **30.62 → 24.27 s**, with history **7.47 → 5.94 s**. All 2,318 artifact
hashes and authoritative physical-table hashes match; both retain 1,341 selected
jobs, 865 snapshots, 162,171,083 continuation bytes and 216,313,651 artifact bytes.
Unrelated selection/snapshot/render intervals also improve, so this pair does not
establish a reliable overall speedup attributable to primitive encoding.
Continuation-staging heap samples increase from 195 MB to 254 MB; samples are not
peaks and no total-memory improvement is claimed. All writes remain in private
publication copies/folders, not production data or the live workspace.

All **803 targeted tests** passed, including exact signature-ID comparisons for
all lone surrogate code units, controls, boundary-length strings, numeric edge
cases and native fallbacks. A repeated-use fixture verifies zero native JSON
calls for ordinary scalars without expanding the cache bound. Both TypeScript
checks and `git diff --check` passed.

## Digest-ordered refinement evidence reconstruction (2026-12-01)

The preceding uncommitted narrowing/direct-basis source was frozen privately
before this investigation. A read-only phase replay of all 305 real historical
origins measured 3.66 s SQL reconstruction/extraction, 0.95 s native JSON parsing
and 0.83 s schema validation, returning 593,280,734 projection bytes. Every origin
uses exact shared-chunk storage; the work is not a repeated whole-project decode
in JavaScript. There are 194,154 source, 30,064 question, 108,120 requirement and
7,930 epic rows across these required reads.

The retained candidate sorts only digest identities, then fetches each object
body in that numeric order for concatenation. The baseline sorts full object
bodies. All chunks are still read and the complete document is reconstructed
before extracting the same four fields: no unrelated corruption can be hidden.
The format/policy fences, object-count check, missing-object rejection and final
SQL JSON extraction/native parse/schema validation remain in place. The general
revision-document view is unchanged; only refinement evidence uses this query.

An aggregate-local `group_concat(... ORDER BY ...)` experiment was slower and is
not adopted. The controlled SQL replay measured baseline **3.67 s**, aggregate
ordering **3.91 s**, digest ordering **3.17 s**, baseline repeat **3.42 s**. All
305 projection-text hashes match. The earlier JSONB experiment remains rejected.
A separate uninstrumented selection pair measured **8.42 → 8.24 s** overall and
**5.90 → 5.69 s** in the 305 origin reads; this is a modest sample, not a fixed
latency guarantee.

SQLite VM inspection confirms that object text is fetched after the identity
sort, rather than pushed back into sorter records by the query planner. Across
813,937 chunk occurrences in those origins, the variable-length sorter inputs
change from **965,574,279 object-text bytes to 52,091,968 digest bytes** (94.6%
less). This excludes numeric keys, SQLite record overhead and allocator behavior;
it is not an allocation/peak-RSS measurement. The same objects are still fetched.

All 305 complete validated evidence-output hashes match the original query,
including field values/order/defaults. All 1,341 selected-job hashes and all 305
required origin reads match; neither variant reads full project baselines.
Full publication under the unchanged 256-MiB JavaScript heap cap measured
**26.06 → 23.68 s**, preserving all **2,318 file hashes**, authoritative physical
table hashes, 865 snapshots, 162,171,083 continuation bytes and 216,313,651 artifact
bytes. Other phases also improved (snapshot reads 3.30 → 2.07 s); do not attribute
the entire difference to this query or claim a reliable overall speedup.

No new cache, extra retained project graph, startup scan, native page-cache
budget, model call, database/artifact growth or persisted-format change is added.
SQLite still creates a sorter, but its variable-length values are IDs rather than
historical bodies. Exact peak native allocation/RSS gains are not yet measured;
the unchanged JavaScript heap cap is not a bound on SQLite's native memory.
The continuation-staging sampled JavaScript heap is higher in this candidate
pair (187 → 254 MB); these phase samples are not peak measurements and do not
establish an overall memory reduction. Production data/workspaces were not
written: read-only source access and an owned private publication copy were used.

All **802 targeted tests** passed, including legacy/compacted projections, numeric
chunk order, repeated source/chunk identities, duplicate top-level fields,
malformed manifests, future formats and missing/malformed unrelated objects.
`npm run check`, desktop TypeScript checking and `git diff --check` passed.

## Lazy narrowing indexes and single-parse fingerprint rows (2026-11-30)

This slice keeps the preceding uncommitted direct-basis implementation as its
frozen comparison baseline. Narrowing now builds requirement/question indexes
only when a lookup is needed, retaining `Array.find`'s **first** matching record.
The existing source map deliberately keeps its **last** matching record.
Relationship collection still visits every matching target/source row, including
duplicate aliases; routing indexes cannot discard their original links.

Every target/guardrail fingerprint row is parsed once. Retained guard source
lists and already-parsed target frames supply their same explicit source IDs
without a second JSON parse. Decoded guard descriptions/acceptance arrays are
not retained for that reuse. Guard tuple references, order, source-ID order/duplicates,
pins, missing-evidence conservatism and malformed-frame rejection are unchanged.
Incomplete guard frames keep their original conservative interpretation; no new
frame format, missing provenance or freshness authority is invented.

Review-addendum lookup is progressive: each query first reuses exact qualifying
witnesses from the scanned prefix, then scans only an unseen suffix until it
finds a match or exhausts the supplied originals. A lone early match still reads
only that prefix; no review query creates no review index. All guard queries
together examine at most one source-ID traversal, not one traversal per guard.
The first experimental version performed a normal first scan then built a full
index on the second query. It was replaced because its 1,224 prefix probes plus
1,411 index visits exceeded the actual baseline's 2,166 probes. The progressive
version retains only the 1,224 needed probes.

### Actual-workload work counts

The read-only actual selection exercises 619 narrowing calls:

| Work | Before | Final candidate |
| --- | ---: | ---: |
| Requirement-row comparison visits | 11,109,206 | Lazy index / lookup |
| Question-row comparison visits | 10,444,565 | Lazy index / lookup |
| Rows visited building both indexes | 0 | 394,138 |
| Requirement / question map queries | 0 | 31,242 / 45,174 |
| Review source probes (10 queries) | 2,166 | 1,224 |
| Native `JSON.parse` calls in selection | 31,409 | 15,857 |
| Characters supplied to parse | 684,173,145 | 638,410,031 |

Index construction and map lookups are real added work, not zero-cost substitutes
for comparisons. The total native parse count falls 49.5%, but parsed characters
fall only 6.7% because large unique-origin reads remain necessary. Stringification
counts/characters remain exactly 38,086 / 340,439,512. Neither changed output
size, model-visible evidence nor token savings are claimed.

All 1,341 selected-job hashes, 305 required origin reads, zero full-project
baseline reads and all 838 current/historical key/source comparisons match.
Counter timings are excluded: the final counter replay overlaps independent
key checks/tests and uses instrumented source. The initial profile remains
dominated by original-evidence reads and GC; narrowing work alone is not an
established large end-to-end bottleneck.

### Publication and regression checks

Sequential uninstrumented full publications under the unchanged 256-MiB heap
cap measured **23.20 s baseline → 22.87 s candidate → 22.88 s final candidate**.
These small differences do not establish a reliable overall latency improvement,
especially given the preceding mixed direct-basis timings. All **2,318 artifact
hashes**, 1,341 selected jobs, 865 snapshots, 162,171,083 continuation bytes and
216,313,651 total artifact bytes match. Authoritative physical-table hashes match
and each replay verifies that its source evidence remains unchanged. Only private
database copies and private output folders were written; no live model calls ran.

All **800 targeted tests** passed, including frozen-oracle malformed/duplicate/
ordering checks and a 512-guard fixture proving one parse per fingerprint row,
bounded total review-source visits and single-match short-circuit behavior.
`npm run check`, desktop TypeScript checking and `git diff --check` passed.

Indexes/witness sets live for one call and retain only current-project/origin
metadata/references, not an archive or extra text cache. There is no startup,
database/artifact growth, model request, larger budget or paid-work reset.
SQLite 105, portable formats, snapshot generation 3 and all saved key/freshness
rules remain unchanged. Peak heap/RSS and a reliable overall speedup are not
established by work counts.

## Direct decision-basis calculation without JSON round trips (2026-11-30)

The next investigation targets the 305 unique historical refinement origins that
remain in publication selection. A read-only SQLite experiment materialized each
manifest as JSONB and reconstructed the same four original fields. All 305
projection hashes matched (593,280,734 returned bytes), but query time increased
from **3.79 s to 4.09 s**, with a **3.65 s** baseline repeat. That query is **not
adopted**; `readRefinementEvidence`, source reconstruction and its validation are
unchanged. No historical-project cache or new table was introduced.

The retained candidate instead builds a decision's scope once, passes that same
scope into its legacy basis and works with validated tuple data instead of
serializing/parsing its own intermediate v1/v2 key strings. Source selection uses
the resulting exact source IDs directly rather than serializing then parsing the
final key solely to retrieve those IDs. Newly generated tuples still pass the
existing legacy schema. Saved legacy **text** retains its independent JSON parse,
schema fence and conservative narrowing; no old key gains invented routing data.
No scope, record, fingerprint, sorting rule or returned key format is changed.

These are synchronous per-call computations, not a retained cache. A later input
or relationship mutation always rebuilds its scope. Other source/dependency
traversals and all original-evidence reads remain necessary.

On the isolated actual selection, native-JSON-call-counted runs preserve all
1,341 selected-job hashes, 305 origin reads and zero full-project baseline reads:

| Instrumented selection work | Committed baseline | Direct basis |
| --- | ---: | ---: |
| `JSON.stringify` calls | 39,943 | 38,086 |
| Characters returned by stringify | 498,900,260 | 340,439,512 |
| `JSON.parse` calls | 33,266 | 31,409 |
| Characters supplied to parse | 842,633,893 | 684,173,145 |
| Observed instrumented elapsed | 9.0 s | 8.3 s |

This removes **158,460,748 characters in each direction**, not evidence or model
tokens. Counted elapsed is not an uninstrumented or fixed-percentage guarantee.
An independent byte comparison covers **838 cases**: all 532 current targets,
one multi-target case and 305 historical-origin cases. Legacy/current key bytes
and complete selected-source values/order all match the frozen implementation.
No inference or live-store/workspace write was made.

A fresh serial full-save pair on the same owned revision-4316 database preserves
all 2,318 exported file hashes and authoritative physical tables under the
unchanged 256-MiB old-space cap:

| Stored full-save interval | Committed baseline | Direct basis |
| --- | ---: | ---: |
| History preparation | 5.3 s | 7.7 s |
| Selection | 10.2 s | 11.9 s |
| Snapshot reads | 2.0 s | 2.7 s |
| Total publication | 24.7 s | 31.1 s |

**This first pair does not qualify an overall runtime gain.** Even phases whose
algorithms are unchanged are slower; these measurements do not isolate a cause
or justify attributing the whole difference to decision-basis calculation.
The deterministic round-trip reduction is separate from wall-clock variability.

A serial fresh-process/folder repeat on the same owned copy took:

| Repeat stored full-save interval | Committed baseline | Direct basis |
| --- | ---: | ---: |
| History preparation | 7.6 s | 7.3 s |
| Selection | 13.2 s | 11.6 s |
| Snapshot reads | 2.6 s | 2.4 s |
| Total publication | 32.0 s | 29.5 s |

All file hashes, authoritative physical-row hashes, 1,341 selected jobs, 865
snapshots, 162,171,083 continuation bytes, 216,313,651 artifact bytes and 5,108
object reads match across both pairs and the preceding committed final export.
Warm normalization/cache writes/full source reads remain zero. The repeat is
shorter, but the first pair regresses; these samples do not establish a reliable
fixed total-save improvement. Required origin queries still dominate substantial
work, and the rejected JSONB change is not a fix for that cost.

There is no persisted-data/artifact growth or startup backfill. Temporary scope
and tuple data remain bounded by the current project/origin rather than the
archive; no completed work or attempts are reset. Peak heap/RSS, cold publication,
installed desktop activation, full repository/browser checks and useful-question
yield remain unqualified. Private qualification exports/profile files are finite
research artifacts, not new application background work.

Verification: **796 targeted tests**, `npm run check`, desktop TypeScript checking
and diff checks passed. New frozen-oracle tests preserve legacy/current key bytes,
selected-source values/order, cycles, corrections, wide/unknown scopes, Unicode,
duplicate/empty target requests and malformed/future saved-key rejection.
A 1,000-unrelated-record fixture asserts scope dependency lookups and complete
target/guardrail filter visits fall from three traversals to one, with no stale
cross-call reuse. Existing old-format upgrade/reopen, portable adoption,
stale/cancellation, paid-attempt and publication-failure recovery tests pass.

## Bounded first-pass continuation-byte replay (2026-11-30)

Multipart staging previously serialized every `[key, record]` twice: once to
measure exact UTF-8 bytes for its existing part boundary, then again to write.
Explicitly transferred, publication-private records can now retain at most
**128 KiB of already-encoded chunks for one record**, replaying those exact
chunks immediately instead of walking/escaping the same JSON a second time.
There is no joined whole-record string, cross-record memo or startup work.
The normal serializer's bounded buffers are additional to that encoded-byte cap;
this is not a measured peak-heap/RSS reduction.

If a record exceeds the cap, its captured prefix is released and the serializer
still measures/validates the **entire** remaining record. The ordinary complete
second pass then writes it. Caller-owned/non-transferred graphs retain the
existing two reads; reuse requires the explicitly owned JSON graph to stay
immutable through writing. Cycles, unsupported prototypes, actual part/project
size bounds, failure cleanup, lease/journal handling and durable SQLite evidence
are unchanged. Record size claims are never accepted from a saved manifest.

### Actual-record and full-save qualification

The prior real-copy export contains **5,030 records in 883 continuation parts**,
161,960,753 part bytes (excluding its 210,330-byte index). A distribution pass
measures 4,966 records / 147,474,095 encoded record bytes fitting the 128-KiB cap:
98.7% of records and 91.1% of encoded record bytes. The largest record is 820,793
bytes. Thus 64 records retain two-pass serialization; no evidence is truncated.
The fixed cap is not increased for larger records or projects.

A per-original-part replay reads only those private exported bytes, validates
every source hash and reproduces every part boundary/hash/byte count. It keeps
input setup separate from the measured append interval and does **not** reproduce
the full publisher's retained-history memory pressure. The first distribution-
instrumented baseline took 4.29 seconds; the candidate took 3.77 seconds. This
single, partially instrumented timing is not a production speed guarantee.

Separate native-JSON-call-counted replays preserve all 883 hashes:

| Staging replay work | Previous two-pass path | Bounded replay |
| --- | ---: | ---: |
| `JSON.stringify` calls | 5,751,983 | 3,043,751 |
| Characters returned by those calls | 235,387,610 | 129,149,735 |
| Original part hashes/bytes | Identical | Identical |

This is **47.1% fewer calls** and **45.1% fewer serialized characters** within
that staging replay, not the whole app. Counted runs execute concurrently with
each other and focused checks; their elapsed values are excluded from comparison.
The normal 8-MiB part policy, 64-MiB per-artifact bound and 256-MiB project bound
remain unchanged.

A fresh serial full-save pair used the same owned revision-4316 database and
fresh private output folders/processes under `--max-old-space-size=256`:

| Stored full-publication measurement | Committed baseline | Bounded replay |
| --- | ---: | ---: |
| History preparation | 5.7 s | 5.3 s |
| Selection | 11.1 s | 9.9 s |
| Snapshot reads | 2.15 s | 2.01 s |
| Total continuation interval | 18.3 s | 16.1 s |
| Total publication interval | 26.9 s | 24.1 s |

Every **2,318 file hash** and authoritative physical-table hash matches, including
the preceding committed final result. Both retain 1,341 jobs, 865 snapshots,
162,171,083 continuation bytes, 216,313,651 artifact bytes and 5,108 snapshot
object reads. Snapshot normalization/cache writes/full source reads remain zero.
Some of the total difference comes from unrelated phase variation; this pair is
not evidence that replay alone always saves 2.8 seconds or a fixed percentage.
The preceding regressing/variable full-save samples below remain relevant.
No model call or live-store/workspace write occurred. Private scripts, database
copies and exported diagnostics remain ignored, separate from application data.

SQLite 105, portable formats, snapshot generation 3, saved layouts/attempts and
freshness identities are unchanged; no migration or paid-work replay is needed.
Cold publication/import, peak heap/RSS, installed desktop activation, browser/full
repository checks and question yield remain unqualified for this slice.

Verification: **794 targeted tests**, `npm run check`, desktop TypeScript checking
and diff checks passed. New deterministic checks compare exact Unicode/indentation
bytes, the UTF-8 cap boundary, oversized-prefix release and continued validation,
2,000 owned records needing one serializer traversal versus two for caller-owned
records, oversized two-pass fallback, identical parts and partial-failure cleanup.
Existing heap-capped large/repeated paid-ledger publication, old-schema/cache
upgrade, portable adoption, stale/cancel/recovery and lease ownership checks pass.

## Short primitive sharing keys and indexed refinement selection (2026-11-30)

History sharing now uses the exact typed JSON signature directly for primitive
signatures of at most 64 UTF-16 code units, under a `p:` namespace that cannot
collide with hexadecimal SHA-256 identities. Containers and longer primitives
still use SHA-256. Ordered structure, negative-zero distinction, values and
sharing decisions remain unchanged. No second cache is added; the existing
8-MiB/8,192-entry pool accounts for any key characters beyond its former 64-code-
unit digest allowance. Large evidence is never retained as an extra literal key.
These are disposable sharing identities, not saved evidence/freshness keys.

On all 3,875 actual stored jobs, SHA calls fall **4,891,052 → 688,312 (85.9%)**.
All complete job hashes, 4,604,819 sharing hits, 286,233 misses, 134,947 constructed
replacement containers and the 7,452,288-byte peak pool estimate are preserved.
The standalone candidate took **5.3 seconds**, versus the preceding deferred-only
9.1-second sample; this is not a fixed-percentage time or peak-memory guarantee.

Selection's refinement matcher builds first-match requirement/question/epic ID
indexes and the superseded-source set once for its immutable current project.
It derives scoped and legacy keys from the same exact ordered context data
instead of constructing it twice. Each historical origin receives only a
temporary local index; there is no retained historical-project cache, source
truncation or change to identity documents/hashes. Original legacy evidence is
still read and validated when required. Other decision-scope/evidence traversal
is unchanged; this does not make the complete matching path linear or eliminate
the cost of reading unique origins.

A read-only selection profile found **305 distinct historical refinement origins**,
none with compatible warm portable snapshots. An old-snapshot memo or reuse of
the existing portable cache would not help those unique cold origins, so neither
was added. The profiled baseline selection was 15.5 seconds, including 7.7 seconds
inside original-evidence reads. A separate unprofiled indexed sample was 8.9
seconds, including 5.6 seconds reading originals; **do not compare those timings
as a controlled pair**. Both retain exactly the same 1,341 selected-job hashes,
305 original-evidence reads and zero full-project baseline reads.

### First full-save comparison

The same owned revision-4316 database was published to fresh folders/processes
under `--max-old-space-size=256`; neither application limits nor paid work changed:

| Stored publication measurement | Committed baseline | Short-key/indexed candidate |
| --- | ---: | ---: |
| History preparation | 9.1 s | 5.4 s |
| Selection | 12.1 s | 10.5 s |
| Snapshot reads | 2.0 s | 2.3 s |
| Total continuation interval | 19.3 s | 28.2 s |
| Total publication interval | 31.3 s | 38.2 s |

**This pair does not qualify an overall save speedup.** The candidate spends
additional time in continuation work outside selection/snapshot/delta intervals,
and rendering also increases (1.2 to 2.4 seconds). The phase counters do not
isolate that remainder's staging/allocation/GC contributions. Reduced SHA work
and faster named phases must not be presented as a reliable total latency gain.

A serial fresh-process/folder repeat used the same owned database and audits:

| Repeat stored publication measurement | Committed baseline | Short-key/indexed candidate |
| --- | ---: | ---: |
| History preparation | 9.1 s | 5.6 s |
| Selection | 14.2 s | 10.5 s |
| Snapshot reads | 2.8 s | 2.1 s |
| Total continuation interval | 23.6 s | 17.8 s |
| Total publication interval | 36.7 s | 26.3 s |

This repeat is shorter, but the candidate's **26.3–38.2-second** total range
overlaps/exceeds the baseline's **31.3–36.7-second** range. History work/time and
selection intervals improve in both pairs; a reliable fixed total-save speedup
remains unqualified. The unchanged continuation-stage algorithm still measures
then writes large paid records, and phase timing does not identify the cause of
the variable remainder. No extra staging cache or raised memory budget was added.

Every **2,318 file hash** and authoritative physical-table hash matches across
these four publications and the preceding committed final result. They retain
1,341 jobs, 865 snapshots, 162,171,083 continuation bytes, 216,313,651 artifact bytes
and exactly 5,108 object reads under the same heap cap. Snapshot normalization,
writes, full source reads and source hashing remain zero. Private copied
databases, profiling scripts and generated folders stay ignored; no live
store/workspace changes or model calls occurred. Cold-source performance,
installed desktop activation, peak heap/RSS and question yield remain unqualified.

Verification: **791 targeted tests**, `npm run check`, desktop TypeScript checking
and diff checks passed. A final focused short-key rerun also passes the 64-code-
unit boundary/key-byte-budget assertions. Coverage includes a frozen pre-index
identity oracle, a 500-route fixture forbidding per-source `.find` scans, first-
match/reordered/superseded/dependency/missing-route inputs, mandatory legacy-origin
reads, an independent old sharing oracle, type/Unicode/negative-zero/key-space
distinctions, long-value fallback, existing schema/cache upgrades and paid-work
continuation/cancellation/failure recovery. The full repository suite, browser
checks and installer activation were not rerun.

## Authenticated current-snapshot references and history allocation (2026-11-30)

Publication can borrow up to **4,096** already-live current comparison strings.
Their digest index does **not** grant authority: the first historical occurrence
must still load, inflate and authenticate its cached object (or use an existing
authenticated memo entry). Only then can later matching identities reuse the
current string and its exact measured byte length. Every occurrence still counts
toward the 64-MiB expanded-snapshot bound. Other historical strings retain the
existing 16-MiB pressure-aware memo. This avoids retaining a second historical
copy of evidence that the delta builder already needs as its current baseline.

The additional index and reader-local authentication set are bounded metadata,
not another growing history/body cache. The index copies string references, not
caller-owned arrays/objects; caller mutations cannot change its contents.
Changing reference sets, clearing the reader, failed authentication and failed
transactions release the associated authentication grants. The store clears the
reader before continuation staging. Oversized current inventories beyond 4,096
distinct strings use the ordinary validated path. Cold/older cache computation
and its generation-1/2 upgrades are unchanged; matching current identities never
excuse a missing/corrupt cached object's first authentication.

History structural sharing now constructs a replacement array/object only after
its exact signature misses the sharing cache. The existing 8-MiB/8,192-entry
structural sharing pool, signature hashes, negative-zero treatment, evidence
values and sharing/admission decisions are unchanged; no extra text cache is
introduced. An experimental 256-entry short primitive-digest cache was removed:
it avoided only 268,219 of 4,891,052 hashes in the actual history and its measured
history replay increased from 9.2 to 11.4 seconds. The experiment also used
per-node deferred-construction closures, replaced by plain child references.
These samples do not isolate the cache's contribution, and neither that cache
nor the closure implementation is retained.

Neither optimization adds startup work, model calls, database/artifact growth or
new persisted formats/freshness keys. These are publication-local computations;
SQLite 105, portable files and disposable snapshot generation 3 remain compatible.

### Actual-workload qualification

Fresh processes published the same already-audited private revision-4316 copy
under the unchanged `--max-old-space-size=256` cap. The baseline includes the
preceding pressure-aware memo optimization:

| Stored publication measurement | Previous optimized baseline | Final reference/deferred-container implementation |
| --- | ---: | ---: |
| Object reads / inflates / authentications | 259,427 | 5,108 |
| Authenticated object/reference hits | 1,714,679 | 1,968,998 |
| Snapshot-read interval | 19.5 s | 2.0 s |
| History preparation | 9.0 s | 9.7 s |
| Selection interval | 12.1 s | 12.1 s |
| Total publication interval | 50.4 s | 31.9 s |

The same actual save performs **98.0% fewer object reads**; this final elapsed
sample is **36.8% shorter overall**, not a guaranteed percentage or installed-app
result. History/selection speed is **not** established by that pair. The earlier
identity-only trial took 37.4 seconds, with a 7.95-second snapshot-read interval:
it did not yet reuse exact immutable reference byte lengths. An intermediate
byte-length implementation with the subsequently rejected primitive cache and
closures took 33.4 seconds (2.03-second snapshot reads, 11.3-second history).
The final version retains byte-length reuse but not that extra digest cache.
Timing variability and the earlier non-improving memo-only pair below remain
part of the qualification record.

All **eight** publications (the four prior trials and these four) preserve all
**2,318 file hashes**, all authoritative physical table hashes, 1,341 selected
jobs, 865 snapshots, 162,171,083 continuation bytes and 216,313,651 artifact bytes.
Warm snapshot normalization, cache writes, full source reads and source hashing
remain zero. No live-store/workspace write or model call was made. Private
research copies/exports stay ignored, separate from application state.

The independent history replay covers all **3,875** stored jobs, not just the
1,341 selected for publication. Its deferred-only sample took 9.1 seconds versus
9.2 seconds before: essentially similar time, not a qualified history speedup.
Exact job hashes, ordered sharing hits/misses and the 7,452,288-byte peak sharing
cache estimate are preserved. A separate work-count run compares **448,712**
container occurrences (which the previous implementation always materialized)
with **134,947** output containers actually constructed now: **69.9% fewer
replacement containers**, not fewer decoded input/temporary signature containers
or a measured peak-memory reduction. All 4,891,052 signature hashes remain.
That count run overlaps the test suite; its 13.6-second timing is excluded from
the elapsed comparison. Selection (~12 seconds) and history (~9–10 seconds)
are now the major remaining local-save phases. All-cold publication, real-export
import memory, peak heap/RSS, full repository/browser checks and an installed
desktop activation remain unqualified for this slice.

All **564 targeted tests**, `npm run check`, desktop TypeScript checking and diff
checks passed. Coverage includes bounded/reference-index mutation, oversized
repeated scans, initial corrupt-object authentication, every-occurrence size
accounting, changed-reference/failed-transaction grant clearing, old cache/schema
upgrades, source invalidation, portable adoption and publication failure/recovery.

## Pressure-aware publication snapshot sharing (2026-11-30)

The existing publication-local 16-MiB exact-string memo admitted its first fitting
records forever, even when later snapshots stopped using those versions.
Under pressure it now releases only versions absent from the next authenticated
manifest. It retains needed records during an oversized scan rather than evicting
them to admit the scan's tail; ordinary LRU would make repeated scans all misses.
The temporary needed-key set contains at most the already-memoized entries.
Oversized/unretained originals still load and validate in full. Retention before
pressure, cache clearing and transactional failure behavior remain unchanged.

Read-only SQLite comparison on the isolated real copy covers all **868** existing
generation-3 warm snapshots (not exactly the export's 865 selected snapshots).
Each revision's complete encoded fields/order/scalar-array-null distinctions
produced identical content hashes:

| Reader-only measurement | First-fill memo | Pressure-aware memo |
| --- | ---: | ---: |
| Object reads / inflates / authentications | 415,007 | 261,832 |
| Authenticated memo hits | 1,567,648 | 1,720,823 |
| Observed elapsed including content hashing | 45.9 s | 34.7 s |
| Normalizations / cache writes / full source reads | 0 | 0 |

This is 36.9% fewer object reads, with the same long-lived memo bound and exact
snapshot outputs. The single elapsed pair is a reader replay, not a full-save,
all-cold, peak-memory or live-workspace performance qualification. Original
revision authentication, record digests, size bounds and fallback were not relaxed;
SQLite/portable formats and disposable generation remain unchanged.

All **551 targeted tests**, the ordinary TypeScript check and desktop TypeScript
check passed, including a moving-working-set memo regression and an independently
implemented first-fill reference, repeated oversized scans, bounded retention,
clearing, source replacement/corruption, generation-1/2 upgrades, portable adoption
and publication ownership/failure recovery. No model call or production-folder
write was made.

### Full capped-memory publication qualification

The current copied revision 4316 was also published to fresh private folders with
`--max-old-space-size=256`. This state includes the queued, unapplied answer saved
after the diagnostics export, so it is not an exact replay of that earlier save.
Both source variants preserve the same input state and export 1,341 jobs,
865 snapshots, 162,171,083 continuation bytes and 216,313,651 total artifact bytes.
All **2,318 actual file hashes** match between variants. Physical-row audits match
the target project's project/revision/job/submission/execution tables and the
shared immutable revision-object/check tables; no authoritative data was changed.
Only copied folder bindings and disposable computation are allowed to differ.

| First full-save sample (stored publication metrics) | First-fill memo | Pressure-aware memo |
| --- | ---: | ---: |
| Object reads | 411,859 | 259,427 |
| Snapshot-read interval | 30.3 s | 25.6 s |
| History preparation | 9.1 s | 12.4 s |
| Total publication interval | 62.8 s | 65.7 s |

**This first full-save pair does not qualify an overall speedup.** Lower read work
and its shorter interval were offset by slower history/selection and other phases.
The saved publication interval is not the whole qualification-script duration.
The baseline reached durable `saved` state with its lease released, but a naive
post-publication audit rebuilt every full historical revision and hit the
300-second wrapper limit. A separate read-only recovery verified its completed
journal, every file hash and exact physical source rows. Subsequent audits compare
raw manifests and shared objects once instead of reconstructing thousands of full
projects; the application timeout and memory limits were not raised.

A second comparison used the corrected physical audits for **both** variants,
fresh processes/folders and the same already-audited private database:

| Repeat full-save sample | First-fill memo | Pressure-aware memo |
| --- | ---: | ---: |
| Object reads | 411,859 | 259,427 |
| Snapshot-read interval | 40.3 s | 26.7 s |
| History preparation | 12.9 s | 12.9 s |
| Total publication interval | 82.1 s | 70.4 s |

Every file hash, authoritative table hash, selected-job/snapshot count and byte
total matches across **all four** publications. All finish under the unchanged
old-space cap. The repeat demonstrates a shorter save in that pair, but the
62.8–82.1-second baseline range and overlapping candidate range mean these few
samples do **not** establish a reliable fixed-percentage overall improvement.
The repeatable work result is 37.0% fewer object reads in the actual save path;
selection, history preparation and total-save variability remain open bottlenecks.

The memo adds a manifest-key/memo pass only under pressure. Histories with few
obsolete versions can receive little read benefit; preserved oversized-scan hits
are not a claim of universal faster execution. Switching repeatedly among disjoint
historical working sets can reload versions that were evicted as unnecessary for
the intervening snapshot. All-cold publication, real-export
import memory, peak heap/RSS and an updated installed desktop remain unqualified.
Qualification retained two secondary database copies and four generated export
folders separately for review. Those finite private research artifacts are not
created by application startup, refresh or the memo optimization; production
database/artifact growth is unchanged.

## Portable-save memory qualification on an isolated real copy (2026-11-28)

The user approved investigating the reported save crash. A read-only SQLite backup
of the current local store was created under
`%LOCALAPPDATA%\Temp\opencode\reqwizit-save-memory-jfSXkr`; only the copy was opened
by the app reader and connected to a new workspace inside that temporary directory.
The original database, its connected folders and running application were not
replaced, migrated or restarted. No model calls or credentials were involved.

### Reproduction and correction

At project revision **4264**, the original source path reproduced heap exhaustion
under `--max-old-space-size=256`: history entered continuation around 198 MiB, then
loading/normalizing a historical snapshot exceeded the cap. Releasing only discarded
jobs and avoiding duplicate current-array JSON reduced pressure but did not fix
the complete save. Further iterations exposed the separate rendering/hash peak.

Publication now:

1. Selects exactly the same jobs, required ancestry and revisions. Under the existing
   pressure policy it stages selected paid ledgers into existing format-2 parts
   **before** historical snapshot normalization, then releases those private graphs.
2. Streams each distinct historical delta object once into the same bounded parts.
   Digest identities remain in memory for deduplication; compact **format-only**
   marker projections preserve format selection across consumed objects. They are
   never serialized as evidence or used for freshness, checking or permission.
   Metadata scans use the current delta, not a repeatedly rescanned growing archive.
3. Keeps current-array per-record encodings, without also retaining a duplicate
   joined JSON string for every array.
4. Selects multipart state metadata before serialization, avoiding a full state
   parse/stringify solely to raise its format floor. Streams `execution.json`
   through the existing exact pretty-JSON staging writer instead of retaining and
   hashing a very large flattened string.

The same copy then published successfully with the **unchanged 256 MiB V8 cap**:

- **1,228 jobs, 28 submissions, 828 snapshots, 2,714 distinct historical objects.**
- Continuation: **151,753,951 bytes**; all artifacts: **205,504,757 bytes**.
- Publication: **69.3 s**, including 11.3 s history and 54.5 s continuation.
  This fixes the reproduced failure; it is not a measured speedup over a successful
  old run. Phase samples were at most about 213 MiB, **not a measured peak heap/RSS**.
- Snapshot cache: **827 hits, one forced normalization miss at revision 4067**.
  This is not all-caches-cold qualification; the exact formerly failing origin was
  deliberately uncached again.

### Preservation and verification

A read-only ordered-row audit matched six authoritative tables exactly between
source and copy: four projects, 3,814 jobs, 1,061 submissions, 4,365 revision rows,
14,336 immutable revision objects and one execution-state row. Only copied binding,
derived caches and migration bookkeeping were allowed to differ. The original
remains schema 100; the copy adopted schema 101 from the earlier answer-protocol
slice. The memory correction itself requires no schema or identity migration.

A separate reference audit verified **all 2,253 artifact hashes** and compared
every exported job, submission, snapshot delta and historical object against
ordinary **non-streaming** `continuationState` output from the copied store. All
counts and exact ordered JSON digests matched. This reference audit used the normal
verification-process heap, not a raised publication cap.

Type check, desktop TypeScript emission and **199 relevant tests** passed, including
portable/snapshot/workspace and saved-answer continuation suites. New tests cover
cross-phase ownership, once-only object staging, exact format metadata, unchanged
execution/manifest bytes, failed-stage cleanup and a phased synthetic 256-MiB run.
The existing structural-sharing fixture now explicitly transfers a disposable
array while asserting its borrowed graph remains unchanged.

### Remaining limits

The fix is in source; no updated installer was activated and the production folder
was not republished. Full all-cold publication and full real-export import memory
are not qualified. Existing project normalization, initial history decoding and
execution state still scale with input size. Part partitioning adds private files,
hashes and disk work; current artifact/import limits remain unchanged. A larger
project or archive can still hit those supported capacity bounds or a different
memory peak. Publication still takes about a minute in this copy: investigate its
repeated reads/planning separately rather than claiming this is a latency fix.

## Why the database grew

Read-only inspection on 2026-11-24 found a roughly 23,743 MiB database with 4,174
historical revisions and effectively no freelist space. Recent project snapshots
were 13,404,328 bytes, including about 8.6 MB of refinements. Repeated full-project
JSON snapshots, not simply the latest user's input, were the primary reproduced
growth mechanism. A single snapshot compressed by 77% in a read-only sample; that
is not a measured whole-database saving.

## Implemented first stage

SQLite 92 adds **opt-in exact shared revision storage**. It does not delete older
history or convert a production store during startup.

- `revision_objects` stores immutable SHA-256-addressed exact JSON fragments.
  Top-level array records are separated so unchanged answers, requirements,
  refinements, assessments and other records are stored once. Punctuation,
  whitespace, Unicode, unknown fields, key order and original escaping are retained.
- `revisions` retains project ID, revision number and reason, with a small ordered
  manifest instead of a repeated full snapshot. Different events/decisions retain
  their separate identities even when they share identical text.
- `revision_documents` reconstructs the exact original JSON through ordinary
  SQLite SQL, without extension/UDF installation. All application historical
  readers use this view. Its byte metadata preserves existing bounded reads without
  first expanding oversized snapshots. Missing objects fail, rather than silently
  omitting evidence. Immutable-object triggers prevent accidental updates/deletion;
  the explicit verification pass also checks object and full-snapshot hashes.
- `revision_checks` shares historical compatibility-marker projections by content.
  Startup validates these distinct retained markers plus manifest metadata instead
  of rebuilding every historical project. These are not evidence/assessment caches
  and cannot establish new freshness or authorization. Legacy rows still receive
  their original validation; the existing question-target index is now used.
- The latest project remains a normal single current-state row. Project listing
  reads just navigation metadata rather than parsing all project records in JS.
- Once explicitly enabled in a converted copy, ordinary app writes and portable
  adoption use shared revision storage. Unconverted stores retain their old write
  representation until compaction is explicitly selected.

Paid jobs, saved submissions, original answers, activity, migration/import backups,
execution/delivery state, optimistic revision counters and allowance/lease records
are retained. No freshness policy, model prompt, assessment identity or portable
file format changes. Existing portable record sharing and exports remain compatible.

## Safe offline command

Close Reqwizit and allow its workers to stop. Supply explicit file paths:

```powershell
npm run db:compact -- --source "D:\AppData\projects.sqlite" --output "D:\AppData\projects-compacted.sqlite"
```

This is a maintenance tool, not a startup action or automatic replacement:

1. Refuse an existing output, the source as output, unsupported versions and live
   worker leases. Check free space for a consistent SQLite backup (including
   logical pages currently held in WAL), later conversion and space reclamation.
2. Use SQLite's backup API to create `projects-compacted.sqlite.building`. Never
   mutate the source, copy credentials or publish to connected workspace folders.
3. Upgrade/validate only the copy through the ordinary app reader. Convert one
   revision transactionally at a time, checking exact reconstruction before commit.
   Conversion yields between eight-revision batches and checkpoints its WAL.
4. Verify all object hashes, every reconstructed revision, SQLite integrity and
   foreign keys. Keep all non-rebuildable tables. Only the three derived portable
   caches are cleared: `portable_snapshot_cache`, `portable_record_cache`, and
   `portable_source_digests`. They rebuild without AI calls.
5. Use `VACUUM INTO` a new reserved output to actually reclaim disk space. Reopen
   it with the app reader and repeat revision/hash/integrity checks. Check that the
   source's database/WAL size and modification signatures stayed unchanged. Only
   after success remove this operation's exact staging/sidecar files.

The original remains the backup. **The tool never swaps it out or changes the app's
data directory.** Do not manually swap database files while any app/process has them
open, or separate a database from its uncheckpointed WAL. Deployment/replacement
of a real store is a separate explicit step after reviewing the successful report;
keep the original until the compacted store and its history/recovery have been checked.
Older app binaries reject schema 92 rather than attempting to overwrite manifests.

The initial staging backup needs roughly 1.3× the source's logical size plus 64 MiB
free; reclamation separately checks headroom against the copy's used pages. These
are conservative preflight checks, not guarantees against disk exhaustion by other
processes. Any later write failure retains the original and committed staging work.

### Interruption and failure

After an interruption **following a completed staging backup**, use the same paths:

```powershell
npm run db:compact -- --source "D:\AppData\projects.sqlite" --output "D:\AppData\projects-compacted.sqlite" --resume
```

Committed revisions are not converted twice; a failed revision transaction rolls
back its manifest, objects and check projection. Verification can safely repeat.
If the source changed, resume is refused rather than treating an older copy as
current. Preserve it and choose a new output name for a new backup. An interrupted
initial backup has no completed-copy marker and is not resumable through this
command; use a new output path. Never blindly delete a staging file you did not
create. SIGINT is observed between conversion batches; a process killed during
synchronous verification retains the same committed staging work.

## Qualification and remaining scope

The 52-revision synthetic fixture reduces shared payload bytes from 1,779,567 to
289,334 (84%), preserving every original snapshot byte. Tests cover exact JSON
representation, unknown fields, schema upgrade/reopen, atomic interruption/retry,
stale writes, future markers/settings, immutable/missing objects, original-file
preservation, actual file reclamation, resume after cancellation, source edits and
live-lease refusal. A separate staged saved-response test continues from a paid
receipt after compaction without repeating it and roundtrips portable evidence.

The full `npm test` run passed (1,056 pretests, 875 main tests and 460 posttests;
later targeted additions also passed). Type/UI build checks and portable,
Specification and conflict-card browser checks passed, including the conflict
workflow against a newly compacted copy (`npm run test:browser:storage`).

A separate read-only sample of three consecutive real snapshots converted **only
in an in-memory database**, preserved every snapshot digest, and reduced measured
payload bytes from 40,270,230 to 15,040,837 (63%, about 926 ms on this machine).
This sample is not a whole-store size or conversion-time estimate. No live provider
calls were made for compaction qualification.

### Full local copy qualification (2026-11-24)

On the user's subsequent request, the offline command completed conversion and
verification of all **4,181 revisions** in the actual local store. The verified
copy occupies **1,333,219,328 bytes**, versus **24,994,840,576 bytes** originally
(94.7% smaller). The command checked exact per-row reconstruction, object and
revision digests, SQLite integrity/foreign keys, and the final reclaimed output.
This qualifies this local copy, not every possible historical store or platform.

The application storage reader opened the compacted copy and loaded all four
current projects with matching identities/revisions: about 7.0 seconds for local
startup validation and 7.3 seconds including project reads on this machine. This
was manual-publication mode, without workspace writes or provider/model calls;
it is not a timed end-to-end desktop/browser launch.

The subsequent original-to-copy audit checked every revision digest/reason against
the original and exact ordered row digests for **26 non-cache state tables**. It
passed. On the user's explicit apply request, the verified copy was installed at
the existing app-data path using Windows atomic file replacement with the original
temporarily retained as backup. The rebuilt schema-92 desktop reader was available
before the switch. A local verification certificate and apply journal were kept
outside the repository; no project data or database file was committed.

Post-install validation confirmed the default data-root selection, all four current
projects, all 4,181 history manifests, foreign keys and the same 26 state-table row
digests. This used the app reader without model calls or workspace publication.
After those checks, the user's separate original-file cleanup request was applied:
the 24,994,840,576-byte pre-compaction backup and its retired sidecars were removed.
The active database remains 1,333,219,328 bytes. The original raw file is therefore
**no longer available for rollback**; all verified history remains in shared storage.
This one-off authorized activation/cleanup does not change the maintenance command's
default policy of producing a separate copy without replacing/deleting its source.

A follow-up regression also covers compacting an already-compacted database:
fresh staging replaces its copied prior-operation marker, never the source's marker
or paid/project state. Interruption/resume keeps the same source-change safeguards.

Follow-on optimizations from the broader design remain **proposed**, not delivered:
independently shared append-only AI checkpoint receipts across continuation jobs,
compression of cold unique objects, further indexed job-startup metadata/validation
reuse, field-selective reconstruction, general cache quotas/garbage collection and
optional retention policy/UI. No old decisions or history are expired to obtain
the implemented savings. SQL-based maintenance must read `revision_documents`,
not assume that physical `revisions.payload` is always a complete project JSON.
