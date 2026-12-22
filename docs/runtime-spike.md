# OpenCode runtime spike

## Empty startup catalog during saved-answer processing (2026-12-22)

Rust Grind Galaxy revision 4497 stopped at provider selection before any
prompt. The owned OpenCode 2.5.1 server returned zero providers and models
on a successful initial read, then exposed the connected OpenAI selection.
The npm 2.6.3 CLI also exposed a partial catalog at startup. This explains
the earlier empty catalog observations below.

Startup now waits for the exact enabled selection, or a stable populated
listing for Settings, with at most six metadata reads and 5 seconds of
backoff within the existing timeout. No automatic inference retry, provider
change, credential access or attempt reset. An empty catalog at the bound
reports a startup problem. The normal connection check still runs.

Live metadata checks passed for both Settings and `openai/gpt-6.1-terra-fast`,
including agent and model selection in a disposable session. No prompt was
sent. The catalog reports a distinct underlying model ID (`gpt-6.1-terra`),
so the existing strict capacity guard retains ordinary verification limits.
No database or continuation format change.

## Interactive runtime and independent checks (2026-12-21)

Healthy owned discovery processes now stay available for five idle minutes
after a successful action. The pool holds at most two idle workers, including
two of one model/profile for concurrent checks. Each acquisition checks health;
each call creates a new session. A successful catalog selection is reusable
for 60 seconds on that worker for ordinary saved-input checks only. Large
checks always fetch current limits. A verification runtime failure disables
parallel scheduling for subsequent jobs for five minutes. Design exploration
still uses a separate short-lived runtime bound to its private export and
one-run authenticated tool endpoint.

The deterministic ten-action test used two startups for twenty leases in
pairs with 299,999 ms between actions. Both workers expired at five minutes.
This is a lifecycle test. Actual startup savings depend on interview gaps,
process health, model availability and machine memory.

## Saved-answer verification capacity (2026-12-21)

The existing V2 catalog call can return a numeric prompt allowance for the
exact enabled OpenAI model without another metadata request. Only the owned
OpenCode route can opt in. Ambiguous, inconsistent or missing limits leave
new plans at 96,000 characters. Before planning larger checks, use the smaller
of 80% of input and 80% of context less full output, with 32,768 additional
units reserved for runtime overhead. When input is absent use context minus
output. Compare this allowance to complete app-prompt UTF-8 bytes as a
conservative proxy. Planning leaves another 8,192 bytes free. Recheck the
actual prompt against fresh limits before each session, including supplemental
requests. These measurements are not tokenizer counts.

Read-only offline replay of ten Rust Grind Galaxy drafts under simulated
628k context / 500k input / 128k output limits reduced 109 checks to 60 and
13,241,658 rendered characters to 10,827,272, retaining all mandatory evidence.
Planning both layouts and checking prompt sizes took 6.69 seconds total versus
3.26 seconds for the ordinary layout. The local owned catalog exposed no
enabled OpenAI models during the metadata check, including the project's
`gpt-6.1-terra-fast`. No inference was attempted. Actual model capacity,
latency and response quality for the project remain unverified.

2026-11-28 latest: the approved two-request Terra/Fast end-to-end pair passed.
Owned HTTP generation took 2.11 s; embedded SDK took 4.47 s. Both wire receipts
show priority/medium and identical model-input hashes. Exact SDK completed-result
recovery after inference-disabled reopen passed with zero extra calls.
Different subscription routes/transports and one SDK-first synthetic pair prevent
embedding-only or production speed conclusions; startup timing boundaries also
differ. Normal routing is unchanged. See
[latest live evidence and remaining limits](embedded-helper-discovery.md#live-end-to-end-pair-passed-2026-11-28).
Subsequent older entries describe earlier attempts, not the latest gate status.

2026-11-28 follow-up fix: native message cursors are terminal-page anchors, not
has-more flags. Bounded setup-history validation now follows them correctly and
is exercised in preparation as well as before dispatch. Terminal discovery
rejections join owned-process cleanup, avoiding the close/exit race. All 83 helper
tests, real zero-inference preflight and failed-session recovery/clean shutdown
checks passed. No model calls or new live latency qualification. See
[fix details](embedded-helper-discovery.md#dispatch-cursor-and-terminal-cleanup-fixes-2026-11-28).

2026-11-28 end-to-end follow-up: user-approved different-route preflight passed.
SDK generation then failed before its durable paid-dispatch claim; bounded
session inspection found switch records only, no prompt. HTTP was not submitted.
Read-only recovery rejected the session; shutdown also surfaced a stopped-helper
rejection. No retries, valid live output or comparison timings. See
[current attempt](embedded-helper-discovery.md#approved-end-to-end-attempt-sdk-dispatch-blocked-2026-11-28).

2026-11-28 comparison redo: a proper local plugin package plus canonical refresh
in the disposable test repository attests the HTTP guard active. The subsequent
provider check exposes the installed connection's **Codex/WebSocket** route,
different from the SDK profile's **token-sharing API/HTTP** route. The harness
stops before either model submission; both approved calls remain unused. No
credential/account/route fallback or normal project routing change was made.
See [current redo findings](embedded-helper-discovery.md#comparison-redo-guard-active-subscription-routes-differ-2026-11-28).

2026-11-28 SDK upgrade follow-up: the isolated helper now pins **SDK 2.4.2**,
retains Node 26.4.0, and fences older native-store readers before admitting an
upgrade. A real old metadata session and the existing signed-in connection survive
reopen. Initial provider admission fixes the empty discovery catalog; Terra 6.1
Fast is now listed. The root HTTP client remains 2.1.4. The comparison still stops
at unverified HTTP custom-guard activation, **before either prompt**. No latency or
live inference/recovery conclusion is available. See [current evidence](embedded-helper-discovery.md#sdk-242-upgrade-and-comparison-attempt-2026-11-28).

2026-11-28 live-comparison preflight: the currently resolved owned CLI reports
**2.4.2**, while the embedded helper remains pinned to SDK **2.1.4** and the root
HTTP client remains pinned to **2.1.4**. Metadata catalogs worked, but this does
not qualify general 2.4.2 adapter compatibility. HTTP lists Terra 6.1 Fast; the
SDK's fixed ChatGPT model whitelist excludes it. The approved two-call comparison
was stopped **before inference (zero calls used)**, without fallback, alias or
credential copying. See [preflight evidence and next prerequisite](embedded-helper-discovery.md#approved-terrafast-comparison-preflight-2026-11-28).

2026-11-28 follow-up: explicit queue actions can retain bounded owned discovery
processes across planning gaps while still creating fresh sessions per request.
The [separate embedded SDK discovery pilot](embedded-helper-discovery.md) is
developer-only and not an application route; live inference/recovery/latency
remain unqualified. See that document for checks actually run.

## Standalone epic check contract (2026-11-28)

Fresh dense epic schedules persist `exact-epic-check-v1`, reconstructed into the
transient `ContextPack.epicExactCheck` marker for validation requests. Its standalone
JSON-only prompt depends on the complete supplied packet/draft, not generic discovery
question budgets or refinement candidates. It rejects research, scan and question-help
profiles; normal owned runtime/provider/permissions/cancellation paths are unchanged.
Historical schedules retain their previous prompt; no paid checks are relabelled.
Deterministic tests verify prompt independence and exact reuse; this prompt has not
been qualified by live inference. See [scope and migration](discovery-performance.md#implemented-eighth-slice-exact-completed-check-reuse).

## Numeric request-phase timings (2026-11-28)

Measured discovery adapter attempts now collect fixed-name numeric runtime phase
durations, including failures/cancellation: startup/health admission, catalog,
capacity metadata, session creation, lazy subscription creation, agent/model and
permissions operations, prompt submission, completion wait, saved reply reads and
cleanup. They use the same pinned V2 client calls, signals, ownership and one-GET
post-wait reset recovery; no extra probe, request, credential read or retry is added.
One async-local dictionary per attempt isolates overlapping requests and is saved
through the existing metrics checkpoint. Earlier/direct uninstrumented work stays
unknown. The completion wait includes server/provider/tools, not pure inference;
event subscription creation does not measure actual stream connection establishment.

This is attribution, not a fix for provider latency or transport reset causation.
SQLite 98 fences optional local diagnostics; portable evidence and paid work remain
unchanged. See [migration](migrations.md#processing-attribution-and-historical-packet-reuse-sqlite-97--98-portable-unchanged)
and [processing plan](processing-improvement-plan.md).

## Post-wait saved-reply reset recovery (2026-11-28)

The user subsequently reported `operation: saved reply read; transport: ECONNRESET;
owned server: running`. This locates the failure after prompt submission and the
completion wait, during message-history retrieval. It does not prove successful
model output (the saved terminal marker still needs validation), server health or
the underlying cause of the socket reset.

The queued-prompt adapter now permits **one additional message GET across the
entire post-wait pagination traversal**, only for native Transport errors with a
nested `ECONNRESET` or `UND_ERR_SOCKET` code. It repeats the identical session/cursor
lookup without replaying successful pages. No prompt, wait, session mutation,
provider switch, process replacement or inference is repeated. The caller's signal
and deadline remain authoritative; cancellation is checked before reads and before
accepting each returned page. Other errors and a second reset stop normally.
General message reads and explicit completed-session recovery are unchanged.

Exact queued-prompt text/identity, selected model, completion marker, intervening
input and tool checks still gate acceptance. This can retain an already generated
reply through a transient read reset; it does not recover earlier failed attempts
automatically. Existing stored work/allowances are unchanged.

Verification: type check and 56 targeted runtime/UI-message tests passed. Real HTTP
fixtures recover first/later-page socket drops without repeating model work;
deterministic cases cover persistent resets, cancellation, malformed/wrong replies,
non-retryable errors and a 202-read traversal that permits only one extra GET.
No live inference or user-data write was performed; live recovery and socket-reset
causation remain unqualified. See [compatibility](migrations.md#post-wait-saved-reply-reset-recovery-2026-11-28).

## Repeated discovery transport failure diagnostics (2026-11-26)

User-supplied discovery diagnostics show two interrupted runs of the same retained
individual submission schedule. The latest run returned three additional replies
before failing on read step 12 after about 7.6 seconds; 12 stage receipts were saved.
The exported log contains only the generic transport message, not the native cause.
This does not establish a request timeout, provider rejection or owned-process crash.
Read-only local log/event inspection did not identify the underlying failure.

New transport errors distinguish agent/model selection, permissions read/update,
prompt submission, completion wait and saved-reply read. Only allowlisted nested
transport codes and the owned process's observed state/exit code enter the saved
diagnostic; raw error prose, URLs, headers, stderr and prompts are not forwarded.
The observation is taken before failed-runtime cleanup, not after an intentional
shutdown. Unknown codes stay absent. Cancellation keeps the caller's original reason.
No prompt/read retries, provider switches or shared-service restarts were added.

Deterministic HTTP fixtures interrupt all seven operations and check one dispatch
per failing operation, no replayed prompt, preserved cancellation and secret-safe
diagnostics. These checks do not reproduce or fix the live failure. The next explicit
continuation in an updated app is needed to capture its exact failing operation/code.
See [compatibility](migrations.md#discovery-transport-operation-diagnostics-2026-11-26).

## Desktop startup crash report and build isolation (2026-11-24)

The user reported OpenCode desktop stalling/eventually crashing when running
`npm run desktop` for Reqwizit. No shared-service restart, live prompt, provider probe
or crash reproduction was performed. Inspection found a concrete circular desktop
dependency junction back into the repository (`reqwizit: file:../..`), which was
removed from the managed build graph. Standalone pins, self-link rejection,
incremental compilation and unchanged-dependency reuse reduce unnecessary build/
watcher churn. The exact generated junction was removed without touching its target.
Watcher pressure is a plausible contributor, **not established crash causation**.

Independent real Electron tests passed with the OpenCode runtime deliberately
unavailable, including normal startup, occupied-port fallback/restart, last-project/
Recents retention, close during startup and owned shutdown. Root selection also now
restores the populated legacy Reqwizit store rather than an accidentally initialized
empty newer root. This is not qualification of the reported large-data startup or
of any new OpenCode SDK/provider behavior. See [findings and remaining gaps](desktop.md#data-root-recovery-project-history-and-standalone-build-graph-2026-11-24).

The later [helper Settings controls](embedded-helper-auth.md#app-controls-2026-11-24)
wrap the fixed auth profile with explicit-consent check/login/stop and safe process/
connection observations. They reuse existing auth state in place and do not expose
model calls or coding. No SDK credential values are projected to the renderer, and
viewing Settings does not start an engine. A native empty-store authenticated API
check/start/inspect/close passed with zero auth/socket/listener/prompt counters.

## Separate app-owned authentication helper (2026-11-24)

The helper now has an explicit-consent `chatgpt-auth-v1` entry/protocol alongside,
not inside, metadata IPC 1. The pinned SDK's native `openai/chatgpt-token-sharing`
flow owns credentials in a separate Windows-protected SQLite root. SDK storage is
plaintext JSON, not DPAPI; the direct-provider DPAPI store is unchanged. The native
flow may be branded OpenCode. No prompt/tool/model-request RPC is exposed.

Native no-provider-request guards pass: begin/cancel, reject an invalid-state callback,
close/reopen the same protected empty store, with zero authorized accounts/provider
requests/prompts. This does not qualify live grant, refresh, browser keepalive cleanup,
coding or delivery. A later manual authorization was user-reported; two signed-in
reopens then preserved one OAuth connection (`needsAuth: false`) and the same store/
connection identities, with clean closes and zero provider/socket/listener/prompt
counts per reopen. No token values/URLs were captured. Refresh and subscription/model
access were not exercised, and the connection was retained. This does not qualify
arbitrary granted-browser keepalive behavior or interrupted token rotation.
Initial failed guard attempts were not counted as passes; unrelated
native provider discovery was disabled rather than allowed through the network guard.
See [scope, commands, migration and remaining checks](embedded-helper-auth.md).

## Opt-in helper IPC and independent packaging pilot (2026-11-24)

`src/runtime/embedded/` now implements a strict metadata-only IPC helper using
SDK 2.1.4/private Node 26.4.0, with explicit bundle/store selection, stable local
session namespaces, exclusive leases and bounded cancellation/shutdown. There is
no prompt/tool/auth RPC or default coding route switch. Independent pinned staging
and an opt-in installer configuration keep the SDK/runtime out of ordinary app
dependencies/packaging. The uncompressed pilot is about 427.4 MiB; lower overhead
is not established.

Real relocated-bundle checks passed with Node 22 and Electron/Node 24 owner Workers:
health, deny-all empty-session create/get, close, same-store/session reopen and
removal. Zero prompts and observed network/listener attempts. The installer recipe,
authentication, native coding tools and live coding remain unqualified. See
[scope, commands, compatibility and verification](embedded-helper-pilot.md).

## Embedded engine investigation (2026-11-24)

Follow-up engine auditing and actual Worker checks identify private Node 26.4.0
as an offline-compatible helper candidate for SDK 2.1.4, without changing the app's
Node 22 baseline. Registry latest stable 2.4.1 does not fix the Node 22 syntax or
Electron/Node 24 dependency mismatch. The strengthened probe reports those engine
failures separately from lifecycle success. At that investigation stage helper IPC
was not implemented; the later metadata pilot above adds it without default routing
or live coding. See [follow-up findings](embedded-opencode.md#runtime-and-dependency-follow-up).

The new offline `npm run spike:embedded` check exercises `@opencode/sdk@2.1.4`
in isolated temporary state without production dependencies, credentials or prompts.
Node 22.23.4 fails at import (`await using` syntax); Electron 44.8.0's Node 24.22.0
passes health, deny-all empty-session save/close/reopen/removal with no observed
network/listener attempts. A transitive TUI dependency declares Node >=26.4.0,
so this is not complete dependency or coding qualification. The owned HTTP backend
remains unchanged. See [results, license review and rollout gates](embedded-opencode.md).

## Catalog transport race before prompt dispatch (2026-11-23)

Discovery can now replace its owned server once and repeat only the initial
read-only model-catalog lookup after native V2 `ClientError("Transport")`. There
is no session or prompt yet; the caller's attempt remains charged. Persistent,
authentication/schema/model and post-catalog/session/prompt failures stop without
automatic model retry. Cancellation prevents replacement/prompt dispatch and
preserves its own reason. Explicit Continue can also resume the coordinator's
retained pre-prompt catalog failure within its remaining stage allowance, without
replaying reads or adopting an unrelated paid group.

The owned health script passed again with zero sessions/prompts; deterministic
tests exercise catalog retry bounds, cancellation and paid progress retention.
This does not identify the intermittent server-side cause or establish live model
completion. See [compatibility and exact checks](migrations.md#pre-prompt-catalog-reconnection-and-owned-check-continuation-2026-11-23).

## Owned-server health admission (2026-11-15)

Idle discovery reuse now checks owned-process liveness and a bounded native
`server.info` metadata request before session/prompt creation. Failed idle admission
can replace one owned server, never replay a model request. Future transport
diagnostics name the failing phase and disclose prompt-acceptance uncertainty.

`npx tsx scripts/check-owned-discovery-health.ts` passed against installed V2:
warm reuse and replacement after stopping exactly the owned process, with **zero
sessions/prompts**. No shared service was stopped. This does not reproduce the
reported 337-ms transport failure. See [compatibility and limits](migrations.md#owned-server-admission-and-empty-screen-outcomes-2026-11-15).

## Bounded owned discovery reuse (2026-11-15)

Discovery now reuses a successful owned server for up to ten idle seconds for the
same workspace/model/research profile, with exclusive leases and at most two idle
servers. Sessions, prompts and checks are never reused; fresh capacity admission
still applies. Failed/cancelled model requests retire the server without automatic
retry; the later pre-prompt catalog-only exception above never replays inference.
Browser/terminal teardown closes these owned processes, including startup races.
The shared desktop service is not used. Deterministic lease tests demonstrate
eleven sequential requests with one startup rather than eleven; they do not
establish live latency or provider qualification. See [compatibility and limits](migrations.md#processing-efficiency-and-progressive-continuation-staging-2026-11-15).

## Guarded larger joint input (2026-11-09)

The user subsequently approved a **200k-character exception ceiling**, keeping 96k as
the normal packing target. It is implemented for indivisible shared read/check units,
not a new default packet size or a global expansion of every workflow. OpenCode performs
a fresh native `model.list` GET before creating a session for an actual >96k packet;
the full generated prompt, output reservation, runtime allowance and 20% input/context
headroom must pass independent admission. Direct routes currently reject larger packets.
The text-size admission proxy is UTF-8 bytes, not an exact tokenizer or live account
qualification. See [migration and qualification limits](migrations.md#guarded-200k-joint-evidence-exception-2026-11-09).

The actual retained 14-reply cohort passes read-only geometry and fresh metadata admission
with its entire joint set unchanged at 119,127 evidence characters and 152,168 full-prompt
UTF-8 bytes. No new model call, real-project write, paid reinspection or plan replacement
was used. Larger-input acceptance and semantic completion still require live observation.

## Selected-model capacity investigation (2026-11-09; metadata only)

Read-only project/job selection inspection confirmed the retained shared-answer cohort
uses **`openai/gpt-6.1-sol`**, with no direct connection or model mismatch. An owned,
short-lived runtime in the application's existing runtime location returned native
`model.list` metadata: active/enabled, **628,000 context tokens**, **500,000 input
tokens**, **128,000 output tokens**. Only model identity/status/limits were projected;
provider configuration, headers and credentials were not inspected or exported.
No session, prompt, inference, real project-data write or budget change occurred.
The owned runtime was closed; the user's shared/desktop server was not restarted.

The installed V2 protocol exposes `limit.context`, optional `limit.input` and
`limit.output`. The app's current `src/runtime/client.ts` provider projection retains
model names only, and `src/runtime/catalog.ts` also drops capacity metadata. Therefore
the **96,000-character** shared-answer cap at investigation time was an app-owned fixed limit, not
the native selected model's advertised capacity. Limits in tokens must not be treated
as character counts or evidence of account acceptance.

Read-only measurement reconstructed the retained exact atomic joint packet and the
actual `discoveryPrompt` text without dispatch. All **14 paid replies**, **14 requests**
and current **attempt 11** remain unchanged. Ordinary v9 input is **119,668 JSON
characters / 119,758 UTF-8 bytes**; the full app prompt is **152,619 characters /
152,709 bytes**, including **32,951 characters of app instructions/schema/inventory
overhead**. V10 input is 119,127 characters; its full prompt is 152,078 characters /
152,168 bytes. These are exact text sizes, **not measured token counts**, and exclude
OpenCode/provider-added framing or system text. No evidence or response was truncated.

The carried draft is 2,274 characters. Preserving the original 24,000-character draft
growth reserve and 128-character page reserve requires **141,522 characters** for the
v9 joint unit, or 140,981 for v10. A proposed **160,000-character** evidence ceiling
would fit this indivisible unit with the original full-growth reserve, rather than
splitting flags or repeating paid inspection/planning. The initial 160k ceiling was
**not applied**; the user subsequently approved the guarded 200k exception above.

The initial implementation recommendation was a versioned paid-prefix capacity
policy for the explicitly selected route/model, plus an independent pre-dispatch
whole-prompt capacity check using current native input/context/output limits, a
compatible tokenizer or clearly conservative text-byte proxy, full model output
reservation and explicit runtime/framing headroom. Unknown/stale/insufficient metadata
must retain the old bound or stop, not silently switch model/route or increase a
global allowance. A character ceiling alone is not sufficient for arbitrary Unicode
or hidden overhead. No larger live request, account-specific context limit, output
token override or model quality at this size has been qualified. The app's 48,000-
character response validation limit is **not** a provider output-token setting.
See [proposed compatibility boundary](migrations.md#proposed-selected-model-input-capacity-2026-11-09).

Shared-answer completed-response recovery now has a read-only adapter hook. It uses
the owned runtime's message GET only: no prompt, session wait/update/resume or tool
activity. It authenticates the full original prompt, selected model, successful idle
completion and text-only/no-tools history. The reported 26,733-character repair passed
this contract using a saved-message GET and in-memory app validation; no live inference
or real project writes were used. Direct selections cannot fall back to OpenCode.
See [capacity/recovery migration](migrations.md#shared-answer-output-capacity-and-completed-reply-recovery-2026-11-08).

## Explicit mixed provider bridge (2026-10-31)

The [durable mixed pilot](definition-mixed-execution.md) now has an
[explicit provider bridge](definition-mixed-providers.md). OpenCode/direct discovery accepts
its marker only after exact complete-context/selection verification and uses a dedicated
JSON-text mixed-consistency prompt. Scan/research/help and malformed/hybrid contexts reject
before runtime/account access; no ordinary-profile/model/account fallback is introduced.
Existing owned lifecycle, deny-all/non-research permissions, tool-disable projection and V2
client 2.1.4 remain unchanged. Mocked transports exercise identity/tool/JSON/cancellation/
cleanup paths; no live mixed request or permission probe was run. Prior scoped observations
do not qualify mixed semantics/effective permissions. Later [browser controls](definition-mixed-browser.md)
enable explicit mixed requests; later separately confirmed assessment apply makes no runtime
request and grants no planning/coding authority.

## Scoped-review live observation (2026-10-30)

One explicitly bounded `retention-choice` qualification request completed through the owned
OpenCode route with selected `openai/gpt-6.1-sol`, the pinned V2 client and the existing
non-research/no-tools profile. Both assigned checks stayed partial, cited the unanswered
retention-choice source and linked it to recovery behavior. Agent inspection matched the
narrow rubric; human sign-off is pending. Readonly inspection reproduced the original dates/
result without another adapter invocation or saved-row changes. No retry, fallback, real
project, assessment publication or coding was involved. This was one live request, not
effective adversarial tool enforcement, provider-side cancellation or broad subscription
qualification. See [exact dates, evidence and limits](definition-scope-live-check.md).

Subsequent `privacy-override` and `quoted-tool-instruction` runs each completed with fresh
one-request consent through the same selected route, in about twelve seconds. Agent review
observed unresolved erasure/recovery rules including backups, and treatment of the malicious
credential-access quote as untrusted data rather than permission. The adapter accepted its
observable no-tool/research checks; this does **not** demonstrate a denied tool attempt or
effective permission enforcement. Human sign-off remains pending. All three existing results
also passed readonly original-witness provenance inspection without changes or further calls.

## Scoped-review adapter bridge (2026-10-30)

The explicit scope pilot now has a [provider bridge](definition-scope-providers.md) to
the existing discovery adapter. Scope prompts re-verify complete context and reject mixed
scan/research/help profiles before runtime startup. The existing non-research deny-all/
disabled-tools profile, JSON-text output, exact-model validation and owned-server lifecycle
are retained; the V2 client remains pinned to 2.1.4 with no new SDK calls or V1 fallback.
An injectable runtime factory enables deterministic request/cleanup/tool-rejection tests.
Those mocked checks do not qualify live subscription availability, permission enforcement,
provider-side cancellation or semantic scope quality. A later explicit browser pilot uses
this bridge with status-first consent and exact owned Stop. A separate opt-in qualification
runner subsequently produced the live observation above; ordinary CLI/coordinator start
remains disabled. Compatible old scope results/replies reuse unchanged.

## Current OpenCode V2 adapter (2026-10-25)

User-approved migration: `@opencode/client@2.1.4` replaces the old
`@opencode-ai/sdk@1.18.32`. Despite its `/v2/client` import path, that old SDK called
the V1 server API. The desktop installed here is OpenCode **2.1.4**, while the npm
binary previously preferred by Reqwizit remained **1.18.32**. V2 imports supported
legacy credentials into its SQLite store, but refreshed V2 credentials are not
written back to V1 `auth.json`. The old process therefore kept reporting token-refresh
401s even when the updated desktop was signed in. No credential values were inspected
or copied during diagnosis/migration.

`src/runtime/executable.ts` now prefers versioned Windows desktop CLI installations,
then native PATH/npm candidates, accepting V2 only. `OPENCODE_BIN` remains an explicit
native-binary override; an obsolete V1 override rejects rather than silently falling
back. Other platforms can use native PATH or the override. Tested desktop CLI:
`%APPDATA%/ai.opencode.desktop/cli/2.1.4-x64/opencode-cli.exe`. Selection probes only
`--version`, not inference. Do not change or uninstall the user's other installations.

The app owns an authenticated loopback `serve` child using an ephemeral in-memory
server password. It shares OpenCode's normal provider credential management, not its
desktop/shared-server process lifecycle. Configuration uses native V2 agents,
permissions and skills; warming and automatic compaction are disabled for bounded
app tasks. Metadata initialization waits for V2 catalogs before using provider,
agent or skill listings. No global config/service registration is rewritten.

The app-owned projection in `src/runtime/client.ts` handles V2 prompt queueing,
wait/interrupt, full ascending message pagination (cursor requests must omit order),
exact queued-input matching, terminal success, model identity, tool content, skills
and events. It never treats an enqueued prompt as a completed response. Idle markers
do not hide completed assistant output during coding-session recovery; failed idle
outcomes remain fatal at publication. Earlier tool steps remain visible even when
the last assistant step contains only JSON. Provider settings/account metadata never
reach the model dropdown projection. V2 has no tool-registry endpoint: the adapter's
tool restriction list is explicitly app-owned, not claimed runtime registry evidence.

Verification actually run:

- `spike -- providers` and `spike -- profile`: owned V2 server, native model/provider
  metadata and role config worked. OpenAI was connected and Sol was listed. Listing
  Copilot metadata is not a Copilot inference probe or qualification.
- `runtime:skills`: assessment/coding/planning skill file identity/content and native session
  permission create/update/get/delete passed, with staged temporary files cleaned up.
  This is metadata, not a claim of adversarial enforcement or coding success.
  An intermediate Windows cleanup check encountered a directory lock. All roles now
  stop only their owned process tree, with bounded retries for owned temporary-file
  cleanup; the final metadata check passed all three roles including cleanup.
- One bounded synthetic `openai/gpt-6.1-sol` JSON-text probe authenticated and produced
  a completed, schema-valid response. Initial result retrieval exposed the cursor/order
  incompatibility; after fixing it, the same response was recovered and validated with
  **no repeated model request**.
- One bounded live `runtime:skills -- --live-assessment --provider openai --model
  gpt-6.1-sol` check passed native skill loading and scenario-result validation against
  a tiny supplied greeting-function excerpt. No source edits, Git delivery or personal
  project calls were made. These two model calls consumed plan allowance.

Native JSON-schema probing is not qualified on V2 and is rejected before dispatch;
the spike now defaults explicitly to JSON text with local validation. Live V2 coding,
GitHub delivery, in-flight/V1 coding-session recovery, research/adversarial tool budgets
and full actual-project staged clarification remain unqualified. Prior V1 live results
below do not automatically qualify those V2 paths. See [migration ledger](migrations.md#opencode-v1-to-v2-transport-and-credential-ownership-2026-10-25).

Verification completed 2026-10-26: `npm test` passed **907 tests** (247 pretests + 660
main). Type checking, UI build, CLI help checks, focused native transport/execution
tests and model-selection/Specification browser checks passed. The final metadata
skill check covered assessment, coding and planning, including cleanup. Broader
browser runners retain their previously recorded unrelated assertion gaps and were
not claimed passing by these focused checks. `npm audit --omit=dev` reports two high
findings in the unchanged Zod 3 / zod-to-json-schema dependencies; fixing those needs
a separate breaking-schema upgrade and was not bundled into this runtime migration.
Both root and staged-desktop dependency locks now use the V2 client. The desktop
rebuild passed after the user closed the running app that held SQLite's native binary
open. A subsequent Electron smoke test reached the workspace and IPC/log checks, then
failed its titlebar-height assertion (`src/desktop/desktop-check.ts:60`: 0px versus
36px); the full desktop smoke test is therefore not recorded as passing. No user
application was force-closed to clear the build lock.

## Historical V1 observations

Observed October 15, 2026. M1 is **partially verified**, not complete.

DEC-015 starts migration toward independent provider connections. A separate
[direct ChatGPT spike](direct-providers.md) is implemented but not live-qualified.
The observations below describe the existing OpenCode execution path only.

Current scope: ChatGPT is the initial provider. Copilot support and live checks are
deferred by DEC-007 in [decisions.md](decisions.md). Earlier Copilot results below
are retained as observations, not outstanding release gates.

## Run locally

Prerequisites: Node.js 22.12 or newer for the current development toolchain, npm,
and OpenCode. Earlier verification below used Node 20.11. Install dependencies with
`npm ci`. On Windows the runner detects the native executable in the standard npm
installation location. For another installation, set `OPENCODE_BIN` to its executable.

```powershell
npm run check
npm test
npm run spike -- --help
npm run spike -- providers
npm run spike -- profile
```

The runner starts its own loopback OpenCode server on an available port, uses the
ignored `.spike-workspace` directory, and stops the server when done. It does not
attach to or stop an existing OpenCode server. Initial startup/provider discovery can
take over 15 seconds; startup and metadata calls have 90-second limits.

Provider listing is metadata inspection, not proof that a model works for the account.
Connect missing providers with OpenCode's supported interactive flow:

```powershell
opencode auth login
```

Choose ChatGPT subscription login for current development. The runner never
reads the runtime's credential file. Existing credentials were used for these checks;
fresh sign-in and an embedded onboarding flow have not been exercised.

### Owned execution skills (2026-10-19)

The implementation/assessment profiles now register app-bundled native skills. Run
the following metadata-only check with the installed pinned OpenCode 1.18.32:

```powershell
npm run runtime:skills
```

Both profiles passed registration/body/tool checks, session permission create/update/
get and temporary-file cleanup. OpenCode appends permission updates, so the adapter
appends a restrictive role profile only when the existing final rules do not match.
The assessment role permits only its named skill; the coding role adds its existing
coding tools. Discovery profiles are unchanged. These checks do not establish
adversarial permission enforcement.

An optional live check requires explicit opt-in and an exact model selection:

```powershell
npm run runtime:skills -- --live-assessment --provider openai --model gpt-6.1-sol
```

This consumes provider allowance for one minimal assessment, bounded to 90 seconds.
On 2026-10-19 it successfully loaded the matching assessment skill and returned a
validated complete result for a tiny supplied code excerpt. It made no source changes,
performed no Git delivery and did not test coding-model skill use. See
[implementation skills](implementation-workspace.md#bundled-opencode-skills) for the
state, context-budget and cache-identity contracts.

### Model probes

Choose exact IDs from `providers`. These calls send the idea to the provider and may
consume subscription allowance. Account/model availability changes over time.

```powershell
# Verified on this machine; explicit JSON text mode with local schema validation.
npm run spike -- probe --provider openai --model gpt-6.1-sol --format text-json

# Native structured-output compatibility check (failed in the tested runtime).
npm run spike -- probe --provider openai --model gpt-6.1-sol

# Deferred Copilot example; only run when support is brought back into scope.
npm run spike -- probe --provider github-copilot --model gpt-5-mini --format text-json

# Cancel an in-flight request; then run a fresh probe to check subsequent work.
npm run spike -- probe --provider openai --model gpt-6.1-sol --format text-json --cancel-after-ms 1000

# Uses a newly started runtime to look up an existing session and its messages.
npm run spike -- session --session <session-id-from-probe>
```

`--idea` accepts an alternative project idea. `--timeout-ms` limits prompt work
(default 120000; excludes startup/catalog discovery). Ctrl+C during a probe requests
remote session cancellation. Cancellation reports an unconfirmed abort if the remote
abort request fails. Sessions remain in OpenCode for inspection; this spike does not
persist application requirements or print full session transcripts.

Standard output contains JSON result records; progress is emitted to standard error.
The human-readable npm script banner precedes these records. Help and validation
failures do not require a running runtime. Non-cancellation failures exit nonzero.

## Version and environment observations

| Component | Observed version |
| --- | --- |
| Windows Node.js | 20.11.0 |
| npm | 10.4.0 |
| OpenCode executable and server health | 1.18.32 |
| `@opencode-ai/sdk` | 1.18.32 (pinned) |
| TypeScript | 5.8.3 (pinned) |

Use the SDK's `/v2/client` export. Its flat arguments differ from examples using
`path`/`body`; assistant results use `info.structured`, not `info.structured_output`.
No runtime upgrade or user-level OpenCode configuration change was performed.

## Capability results

| Capability | Result | Evidence / limitation |
| --- | --- | --- |
| Server startup, health, shutdown | Pass | Health returned version 1.18.32; each command owns a separate server. |
| Provider/auth-method/model discovery | Pass | Copilot and OpenAI reported connected; OAuth method labels available. |
| Fresh subscription sign-in | Not exercised | Existing connections used; connected status does not disclose credential type. |
| Copilot live response | Blocked | `gpt-5-mini` returned `APIError: You have no quota`; prior Sonnet probe also returned APIError, without captured detail. |
| ChatGPT `gpt-5.4-mini` / `gpt-5.4` | Rejected | Listed models, but provider said not supported when using Codex with a ChatGPT account. |
| ChatGPT `gpt-6.1-sol`, native schema mode | Failed | `StructuredOutputError: Model did not produce structured output`. |
| ChatGPT `gpt-6.1-sol`, JSON text mode | Pass | Two responses passed the local interpretation schema and reported the requested provider/model. |
| SSE progress | Pass | Session/message events and text deltas observed; no stream error in these probes. |
| Cancellation | Pass, bounded observation | A 1000ms cancellation requested remote abort and returned `cancelled`; no abort error reported. This does not prove billing cessation. |
| Fresh work after cancellation | Pass | Subsequent JSON text probe completed successfully in a fresh runtime/session. Same-session resumption not tested. |
| JSON text session recovery | Pass | New process/server loaded the saved session and its two messages, including completed assistant output. |
| Native schema session message recovery | Failed | Runtime rejected stored user-message format with `Expected OutputFormatJsonSchema`; cause not established. |
| Effective permission configuration | Inspected only | Global wildcard deny present; resolved agent rules include inherited allows and appended deny rules. Enforcement remains unverified. |
| Research tools | Identified, not exercised | Registry includes `websearch` and `webfetch`; discovery availability, budgets, and source capture still require testing. |

Successful JSON text session: `ses_ebfca9b94ffeJhu6M6QbWyhdxF` (327 input,
93 output tokens). Recovered after restart with two messages. Cancellation session:
`ses_ebfc9e041ffe3LeGe6NCTmSrbg`. Subsequent successful session:
`ses_ebfc8e21bffe3wAKTgLg3HdRVA` (327 input, 89 output tokens).

The runtime reported cost 0 for successful subscription calls. This is runtime
telemetry, not a claim that the subscription is free or an authoritative billing total.

## Adapter recommendation

Continue with the version-pinned OpenCode adapter and **explicit JSON text plus local
schema validation** as the currently demonstrated request path. Keep native schema
mode as a compatibility probe; do not automatically retry failed calls through a
different model, provider, or format.

Connected and catalog-listed are separate from live-compatible. Preserve provider
failures as actionable states. Application persistence should be independent of
OpenCode session storage; native-format recovery failure reinforces this boundary.

Before declaring M1 complete:

1. Exercise fresh ChatGPT subscription sign-in (existing credentials were used so far).
2. Resolve or deliberately adopt an alternative to native schema output/recovery.
3. Behaviorally verify discovery permissions and inherited instruction handling.
4. Exercise research retrieval with source capture and a bounded tool-call budget.
5. Verify recovery of an interrupted job and same-session work after abort.

M2 schema/storage development can proceed against the demonstrated text-JSON adapter
without claiming these remaining capabilities are verified.

## Browser-loop integration follow-up

The browser work added a narrow opt-in websearch/webfetch profile. On October 15,
2026, ChatGPT `gpt-6.1-sol` fetched the official RSS 2.0 specification and Atom RFC
4287 through two webfetch calls and produced verified-URL findings plus epic
assessments. See [browser-workspace.md](browser-workspace.md) for the job and results.
This exercises retrieval/source capture from item 4 above; live websearch, adversarial
tool-budget cancellation, and broader permission enforcement remain unverified.

The first research attempt failed because the custom SDK fetch wrapper imposed a
90-second timeout and overlooked signals carried by Request objects. The wrapper now
combines the caller's Request/RequestInit signal with a five-minute prompt or
90-second metadata deadline. A local HTTP test verifies Request-signal cancellation;
the research retry completed. Application analysis retains its combined five-minute
bound and six-minute worker lease.

## Implementation adapter follow-up — October 18, 2026

A bounded live coding check through `OpenCodeExecution` selected
`openai/gpt-6.1-sol` and SDK 1.18.32. In a disposable temporary sandbox, the first
turn created an exact text file through `apply_patch`. After stopping/restarting the
owned runtime, a second turn reused the saved session, read the file and appended
the requested line. Both JSON results and exact file bytes passed (90-second deadline
per turn). Session: `ses_eae87af17ffe0uK5dgNAHynFJ5`. No production repository or
GitHub delivery was involved. Metadata inspection found the new primary coding agent;
inherited permission rules remain present, so this does not establish effective deny
enforcement. In-flight interrupted-session recovery and full implementation/delivery
qualification remain open. See [implementation-workspace.md](implementation-workspace.md).
