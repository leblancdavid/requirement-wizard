# Embedded SDK discovery pilot

Status, 2026-11-28: **developer-only, not a replacement application route**.
The existing isolated Node 26.4.0 / SDK 2.4.2 helper now has a separate
`discovery-no-tools-v2` capability (IPC v4). Metadata IPC v1 and authentication
IPC v2 still reject prompts. Browser, terminal and desktop project selections
are unchanged; no credentials are copied from desktop or direct-provider stores.

## Live end-to-end pair passed (2026-11-28)

After renewed user approval, a new bounded run completed with **two dispatches**,
one observed request per path and no inference retries. Earlier failed-attempt
artifacts/journals were retained, not reset or replayed. Results are in
`%LOCALAPPDATA%\Temp\opencode\reqwizit-live-comparison-Sm9Vde\comparison.json`.

| Measurement | Owned HTTP / Codex WebSocket | Embedded SDK / token-sharing HTTP |
| --- | ---: | ---: |
| Synthetic generation elapsed | 2,107.9 ms | 4,471.8 ms |
| Recorded startup interval | 664.4 ms | 29,127.6 ms |
| JSON contract validated | yes | yes |
| Observed provider requests | 1 | 1 |

Both paths selected `openai/gpt-6.1-terra-fast`, variant `medium`. Sanitized wire
receipts independently show underlying model `gpt-6.1-terra`,
`service_tier: priority`, reasoning effort `medium`, and **identical complete
instructions/input hashes**. No tools were accepted. This qualifies Fast/effort
for these two particular requests, not normal application jobs or every account.

The SDK helper was then closed and reopened with inference consent false and
outbound networking disabled. Recovery returned **exactly the same text and
message key** in 17.3 ms of read time, with **zero additional model calls**.
That read time excludes recovery-helper startup. This is completed-result recovery,
not qualification of crash-during-inference recovery or same-session resumption.

Limitations: one tiny synthetic pair, SDK first; different existing credentials,
provider routes and transports. Startup intervals have different boundaries:
HTTP's stops after `startRuntime` (before guard/provider/model admission), while
SDK's includes its initial model-list initialization. They are not normalized
end-to-end startup costs. SDK was slower in the recorded generation interval,
but this is not evidence that embedding is intrinsically slower. It provides
**no demonstrated SDK speed advantage** and no production latency/yield result.
No additional probes were run.

Decision for optimization: retain normal owned-HTTP routing and developer-only
SDK status. Preserve action-scoped process reuse. Prioritize the saved-answer
collection request count, repeated discovery planning and indispensable linked
originals over a backend switch. Keep the portable-save OOM a separate unresolved
correctness issue. Native sessions/paid journals use their existing formats;
no app migration, credential copying or account/route switch was needed.

## Dispatch cursor and terminal cleanup fixes (2026-11-28)

The pre-dispatch rejection is fixed without inference. The installed native
`message.list` handler returns `cursor.next` for **every nonempty page**, including
the final setup-only page. The previous check wrongly treated that anchor as
proof of extra history.

Preparation and the immediate pre-claim recheck now share a bounded validator:
request three records per page, accept at most the exact agent/model setup pair,
and follow anchors until an empty terminal page (at most three reads even for
one-record pages). Duplicate setup records, changed models/variants, intervening
prompts, repeated cursors and empty pages with further cursors still fail closed.
No full-history scan, inference, journal write or attempt reset is needed for
this validation. Normal native setup takes two reads at preparation and two at
dispatch, instead of one incorrect read at dispatch.

Discovery negative replies now mark transport cleanup terminal before rejecting
pending work. Idempotent `close()` joins confirmed owned-process cleanup rather
than sending another close request to the exiting worker. Only confirmed process
exit releases its lease; cleanup failures still propagate. Metadata/auth profiles
retain their existing nonterminal-rejection behavior. Closed-protocol phase codes
now distinguish binding, permissions, history and claim checks. The comparison
retains those sanitized codes, never native error messages.

Checks actually run:

- Type check and all **83 embedded-helper tests** passed. Regression tests cover
  native terminal anchors, hidden history, stale post-prepare history, bounded
  page counts, one-shot dispatch, and terminal-rejection cleanup for both an
  exiting and a still-running synthetic child. One recovery fixture was corrected
  to explicitly record its simulated accepted-but-unacknowledged prompt.
- Helper rebuild and relocated metadata-only package check passed; the build
  continues to emit the documented host-Node engine warnings.
- Real different-route **zero-inference preflight passed**, now including the
  same bounded history validator during preparation. Artifacts:
  `%LOCALAPPDATA%\Temp\opencode\reqwizit-live-comparison-hfeEpR`.
- Read-only recovery of the original `Zd0ntD` session still correctly rejects
  the undispatched attempt, then repeated concurrent closes complete cleanly
  with exit code zero. No outbound recovery networking or model call is allowed.

No persisted formats, journal identities, dispatch claims, native credentials or
completed evidence changed. Prior attempts remain immutable and reopened sessions
remain unable to dispatch. **No new model calls were made.** Live generation,
completed-result recovery and timing comparison still require the explicitly
bounded live comparison; these fixes do not qualify them.

## Approved end-to-end attempt: SDK dispatch blocked (2026-11-28)

The user approved testing the existing different routes as-is. The explicit
`--end-to-end` option admits exactly Codex/WebSocket for the owned HTTP runtime,
without changing either account or route; controlled mode retains its original
route assertion. A WebSocket handshake/send guard validates the admitted session,
exact Codex endpoint, no tools, bounded frame and one `response.create` frame.
It publishes only sanitized model/effort/tier/input-hash metadata. SDK mode
continues to reject WebSocket dispatch. Existing routes cannot silently fall back
after a published request receipt.

Zero-inference preflight passed. The subsequent live attempt stopped at
`sdk-generation`; HTTP generation was not reached and no retries were made.
Artifacts: `%LOCALAPPDATA%\Temp\opencode\reqwizit-live-comparison-Zd0ntD`.
The conservative harness counter records **one generate invocation**, not proof
of a provider request. Bounded read-only inspection of that exact saved session
found only agent/model switch records, **no user prompt**, and **no durable
dispatch claim**. Thus the evidence locates failure before the controller's paid
dispatch barrier; the exact rejecting check is not yet identified.

A separate inference-disabled, outbound-network-disabled recovery attempt rejected
the session (`scope; recovery`), correctly providing no completed result. Helper
shutdown then surfaced an additional `Embedded helper stopped` rejection, also
unresolved. No inference was repeated. There are no usable timings, validated live
outputs, effective Fast/effort receipts or successful completed-result recovery
from this attempt. Do not reset the conservative attempt counter or describe
the run as a passed comparison.

Verification: helper build/type check, 23 discovery tests (including exact-session
WebSocket admission and duplicate-frame rejection), and end-to-end metadata
preflight passed. Build emitted dependency engine warnings under the host Node 22;
the staged helper still uses its private Node 26.4.0.
No persisted application format, migration, normal routing or account selection
changed; new guard behavior is limited to the developer comparison.

## Comparison redo: guard active, subscription routes differ (2026-11-28)

The redo fixes HTTP guard admission without submitting a prompt:

- Stage the guard as a documented local V2 plugin **directory**, with a named
  ESM package and `exports["."] = "./index.js"`, rather than a bare `.mjs` target.
- Initialize only the new disposable repository, then call canonical
  `worktree.refresh` for its project ID. Native `plugin.list` is an inventory
  read; it does not itself activate the supervisor. Refresh explicitly awaits
  canonical plugin activation and the following registry read now reports
  `reqwizit-discovery-guards` **active**. No user repository is initialized,
  refreshed, changed or used as the comparison worktree.
- `--preflight-only` is a zero-inference mode. It cannot reach either submission
  branch, even if the paid-consent flag is also present. It retains sanitized
  guard/route status in the disposable artifact folder.

The next admission check correctly stopped the run: **after plugin activation**,
the current installed OpenCode connection resolves to the **ChatGPT Codex
backend with WebSocket transport**. The isolated SDK profile is deliberately
the **OpenAI token-sharing API with HTTP transport**. Before activation the
provider metadata had appeared to be the default OpenAI API route, which was
not evidence of the effective subscription transport.

**Zero model calls submitted; the two-call allowance is still unused.** No
account was switched, no credential was read/copied, and the route assertion was
not weakened to produce a misleading controlled benchmark. Comparing these
existing routes as-is would measure two integration/auth/transport stacks, not
the isolated benefit of embedding OpenCode. Align the explicitly selected
subscription route, or obtain consent to a clearly labelled end-to-end comparison.
Live inference, Fast/effort and saved-result recovery remain unqualified.

Type checking and 22 discovery/recovery/preflight tests pass, including activation
before inventory, failure-closed admission and non-overwriting local package staging.

## SDK 2.4.2 upgrade and comparison attempt (2026-11-28)

The isolated staging graph is now pinned to **SDK 2.4.2**; its own generated
client/plugin/core dependencies advance with it. The application's root HTTP
client remains **2.1.4**. The private Node runtime remains **26.4.0**. Dependency
staging/declared-engine auditing passes (412 installed packages versus the earlier
387); warnings from running npm under the development Node 22 do not mean the
helper itself uses Node 22. The private runtime is checked separately.

### Preservation and initialization

- An ordered, atomic reader fence admits known 2.1.4 state and changes only
  `helper-state.json.sdkVersion` to 2.4.2 **under the existing lease and after ACL
  validation, before opening the native SDK database**. UUID, workspace, profile,
  credentials, native sessions and recovery journal identities remain in place.
  Old SDK workers reject the updated marker instead of opening a newer native
  store. Future markers fail closed. No credential copying, reset or new sign-in.
- A real disposable **2.1.4 native metadata session** survives two opens with 2.4.2,
  stable UUID/evidence, and rejected downgrade. The original SDK owns any native
  SQLite migrations; this check does not qualify every native record type.
- The actual signed-in auth store reopens with the same opaque connection and
  `needsAuth: false`. One initial auth-status command failed without detailed
  diagnostics; subsequent explicit metadata reopens passed. Its first failure's
  cause is unconfirmed, not recorded as a clean uninterrupted upgrade.
- Discovery needed the same initial native `model.list` admission as the auth
  worker before exposing its IPC ready state. Without it, metadata returned no
  providers and preparation could fail during account selection. With that boundary,
  the SDK lists enabled **Terra 6.1 Fast**, including the `medium` variant.
- Native pre-prompt agent/model switch messages are recognized only in the bounded
  preparation prefix (no user/assistant/tool work), with exact selected values.
  Switches after the original user input still reject recovery.

### Comparison guard and outcome

`npm run pilot:sdk-compare -- --help` documents the explicit developer command.
It uses a small synthetic three-question JSON task, pins Terra 6.1 Fast / medium,
requires separate two-call consent, retains handles/results in a disposable local
folder, and never automatically retries inference. HTTP admission runs before any
SDK inference so an unsafe comparison does not spend the first paid call.

The shared plugin fixes the no-tools system envelope, disables title inference
and retries, and rejects unadmitted/duplicate native provider requests. SDK
admission follows the durable claim; this also fences the SDK's native suspended-
session startup behavior. HTTP admission uses an exact-session local claim and
an exclusive request-receipt file. Only safe outbound model/tier/effort fields and
a complete model-input hash are observed; no headers, credentials or input bodies
are exported in receipts. Successful results would need the same wire receipt and
matching validated JSON before being reported as a comparison.

**Comparison remains blocked; zero of the two approved model submissions were used.**
The owned HTTP server's configuration inspection sees the comparison plugin, but
its public plugin registry does not report the guard active. A local project
plugin entry did not establish admission either. These were metadata-only failures,
not paid retries. The underlying plugin activation/client-version cause is not
established. The script stops at `http-guard-admission`; neither SDK generation
nor live saved-result recovery nor HTTP generation runs.

No latency, effective Fast/effort or live inference/recovery claim follows.
Normal project routing and the root HTTP client are unchanged. Resolve and
requalify HTTP guard admission before using the remaining two-call allowance.

Checks for this upgrade: **76 helper tests and 22 HTTP runtime tests passed**,
along with type checking, desktop TypeScript emission, pinned helper staging/
engine auditing, the relocated recovery-only owner-Worker check, the real native
2.1.4 → 2.4.2 metadata upgrade/reopen/downgrade check, comparison help and diff
checks. No UI changes or browser suite were involved.

## Approved Terra/Fast comparison preflight (2026-11-28)

The user approved identical-input HTTP versus SDK qualification, capped at **two
model calls total**, plus zero-inference SDK saved-result recovery. **Blocked before
inference; zero of the two calls were used.**

- The owned HTTP CLI resolved to **OpenCode 2.4.2**, not the historical 2.1.4
  installation used during migration. A fresh disposable control location's
  native metadata catalog listed enabled `openai/gpt-6.1-terra-fast` and
  `openai/gpt-6.1-terra`.
- The separate authorized SDK store reopened with one OAuth connection and no
  `needs_auth` advisory. Its pinned **SDK 2.1.4** discovery catalog listed only
  `gpt-5.6-terra` and `gpt-5.6-terra-fast` in the Terra family. Health reported
  zero sessions/prompts. Connection metadata is not proof of live model access.
- Inspecting the staged SDK's ChatGPT provider implementation confirmed its fixed
  model whitelist excludes Terra 6.1. No token inspection, credential copying,
  fabricated model alias, fallback to Terra 5.6, reauthorization or inference was
  performed. Both owned processes closed.
- Added a bounded discovery-only catalog RPC, projecting IDs/enabled flags/variant
  IDs only (at most 100 models, 40 variants each; overflow rejects rather than
  truncates). Recovery-only workers reject catalog access. Metadata/auth protocols
  remain unchanged. The SDK tool-advertisement guard was corrected to the pinned
  plugin API's `context` hook; there is no `tools` hook in its declared session API.
- Helper staging, type checking, all 73 helper tests (18 discovery/recovery tests)
  and diff checks passed for this preflight follow-up.

Next prerequisite: approve upgrading/requalifying the isolated SDK integration
against the installed V2 version, preserving the existing auth store and recovery
evidence. Do not silently widen its model whitelist or downgrade the test model.
No HTTP-versus-SDK latency, effective Fast/effort, live inference or completed-result
recovery conclusion follows from this preflight.

## Implemented boundary

- An explicitly selected OpenAI model, optional catalog variant and store-scoped
  SDK connection handle are required. Exactly one OAuth account must be present.
  There is no provider/model/account fallback.
- SDK credential-storage consent is required; generation additionally requires
  inference consent. Recovery explicitly disables inference. The
  helper reuses an **existing** `chatgpt-auth-v1` store with its exclusive lease
  and owner-only protection. It does not initialize/adopt a credential directory.
- Preparation creates a fresh deny-all session with a dedicated agent.
  SDK hooks remove advertised tools, disable retries and supply a static title.
  The network policy permits auth refresh/catalog endpoints and one explicitly
  armed Responses POST per generation, with redirects disabled and no listeners.
  This is an application policy, not an OS sandbox or live permission proof.
- Requests/replies are schema checked and limited to 2 MiB serialized UTF-8.
  Prompts are limited to 500,000 characters, replies to 128,000; at most 64
  sessions/generations per helper and 1,600 history messages per result. History reads
  reject repeated cursors. Actual model/variant, exact queued prompt, successful
  terminal outcome and absence of tool/file output are checked before returning.
- Cancellation/timeouts terminate only the owned helper; its credential lease
  is released only after confirmed process exit. Uncertain acceptance is never
  described as “no model request,” and there is no inference replay.
- The adapter rejects research, scans, direct-provider selections and special
  large-input admission profiles. Existing service-side JSON/reference/revision
  validation remains required.

## Durable dispatch and read-only recovery

1. `prepare` validates the explicit account/model, creates the denied session and
   fsyncs its immutable provenance record in the protected SDK store.
2. The adapter calls and awaits the owner's `onSession` callback. The application
   service commits its job/session association here. Callback failure or cancellation
   cannot proceed to inference.
3. `generate` accepts only a session prepared by **that live helper**, matching the
   exact prompt digest, model/variant, workspace, store, account digest and contract.
   It requires an empty native history and fsyncs an exclusive dispatch claim
   before submitting the prompt. Existing claims cannot be overwritten.
4. After uncertain acceptance, a reopened helper can only recover that identity,
   never dispatch it again. Even a missing claim after an interrupted write cannot
   authorize inference on reopen. Undispatched preparation is not completed work.
5. `recover` requires a recovery-only helper: all outbound fetch/socket connections
   are disabled before SDK import, inference consent is false and `prepare`/`generate`
   are rejected. It reads bounded native messages without waiting, account activation,
   model lookup, interruption or prompting. Exact original text, native agent/model,
   one successful terminal outcome and absence of intervening input/tools are required.
   It returns stable prompt/message digests; normal service validation still applies.

`discovery-recovery-v1/` stores at most two small immutable JSON files per prepared/
dispatched session (each capped at 4 KiB). Only digests and routing/provenance metadata
are stored, not another copy of human input, replies or credentials. Reads address
one hashed session directly, without scanning earlier attempts. A 128-session
fixture with 500,000-character prompts asserts preparation records total under
128 KiB; repeated recovery creates no additional files. This adds two fsynced writes
per dispatched attempt; its live latency cost has not been measured.

Partial, mismatched or future journal files fail closed and are retained. Exclusive
store leases are unchanged: recovery cannot steal an interrupted owner's lease.
There is no automatic inference retry, refund, claim deletion or data reset.

The optional synthetic smoke command is:

```powershell
npm run build:embedded-helper
npm run pilot:sdk-discovery -- --help
# Offline relocated package/owner-Worker recovery guards (no signed-in account):
node scripts/check-embedded-helper-package.mjs --bundle dist/embedded-helper --discovery-guards
```

Help lists required explicit account/model/store/workspace and consent flags.
Running without arguments or with `--help` makes no model calls. The smoke uses
an in-memory disposable Reqwizit project; it is **not** a production continuation
or HTTP comparison command. Do not use production records to qualify it.

## Compatibility

Bundle manifest format 4 replaces the developer discovery wire contract with IPC 4,
alongside the unchanged metadata/auth entrypoints. Formats 1–3 remain readable for
metadata/auth as originally supported; recoverable discovery rejects them without
downgrade. Old SDK sessions/databases remain intact, but missing preparation/dispatch
provenance cannot be manufactured to authorize automatic recovery. The existing auth state
format 2, SQLite project schema, portable continuation formats, model selections,
paid receipts and fingerprints are unchanged. Building stages a new bundle and
retains previous bundles rather than overwriting unfamiliar output.

## Checks actually run for recovery follow-up

- Type checking; helper build/staging.
- 72 helper/protocol/network/auth/app tests, including 17 discovery/recovery tests.
- 149 existing HTTP runtime/shared-answer tests. No model inference.
- Desktop TypeScript emission.
- Relocated format-4 package in an owner Worker: recovery-only startup, empty native
  SDK session rejection, local preparation/dispatch denial, exclusive lease and
  evidence/state-preserving reopen passed with zero prompts. This is not a real
  completed-model-result or in-flight provider recovery check.
- CLI help, with no helper startup or inference.

## Not yet qualified

Live inference, refresh during inference, effective Fast/effort settings, live
adversarial permission enforcement, packaged inference cancellation and latency
are unverified. SDK session handles deliberately use a separate namespace.
Pre-prompt identity and completed-reply recovery safeguards are implemented and
deterministically tested, including accepted-but-unacknowledged submission. A real
provider interruption/completed-result recovery has **not** been exercised.
The adapter exposes the existing service's completed-answer-group recovery hook;
this does not add automatic recovery to every discovery/processing route. The pilot
is still not registered as an application route. Existing HTTP recovery is unchanged.

Before rollout: qualify those boundaries against a bounded live call, then obtain an
explicit bounded live-call scope and compare identical inputs, model, variant
and effective settings through HTTP and SDK. Neither successful initialization
nor deterministic fixtures establishes subscription compatibility or speed gains.
