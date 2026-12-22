import type { SnapshotTokens } from "../web/snapshot.js";
import type { Submission } from "../core/model.js";

/** Keep the latest follow-up separate from the latest editable queue entry. */
export function indexAnswers(submissions: Iterable<Submission>) {
  const latest = new Map<string, Submission>(), queued = new Map<string, Submission>();
  const protectedIDs = new Set<string>();
  for (const item of submissions) {
    if (item.input.type !== "answer") continue;
    const id = item.input.questionID;
    latest.set(id, item);
    if (item.status === "queued" || item.status === "processing") queued.set(id, item);
    if (["queued", "processing", "saved", "needs-attention"].includes(item.status)) protectedIDs.add(id);
  }
  return { latest, queued, protectedIDs };
}

// Keep equal sections referentially stable across JSON polling responses. Do not
// compare only revisions: job/lease/workspace outcomes can change independently.
function equalJSON(before: unknown, after: unknown): boolean {
  if (Object.is(before, after)) return true;
  if (before === null || after === null || typeof before !== "object" || typeof after !== "object") return false;
  if (Array.isArray(before) !== Array.isArray(after)) return false;
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) return false;
    for (let i = 0; i < before.length; i++) if (!equalJSON(before[i], after[i])) return false;
    return true;
  }
  const left = before as Record<string, unknown>, right = after as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) if (!Object.hasOwn(right, key) || !equalJSON(left[key], right[key])) return false;
  return true;
}

/** Inputs are immutable JSON snapshots. Compare values without retaining a second
 * serialized copy of every live project, submission history and execution section.
 * Changed revisions/lengths short-circuit before reading large original bodies. */
export function shareSnapshot<T extends object>(previous: T | null, next: T): T {
  if (!previous) return next;
  const result = { ...next };
  let unchanged = Object.keys(previous).length === Object.keys(next).length;
  for (const key of Object.keys(next) as (keyof T)[]) {
    const before = previous[key], after = next[key];
    if (equalJSON(before, after)) result[key] = before;
    else unchanged = false;
  }
  return unchanged ? previous : result;
}

/** Missing wire sections are retained only when the server confirms their token.
 * Rebuild from the returned keys so removed optional fields never linger.
 */
export function mergeSnapshotSections<T extends object>(previous: { snapshot: T; tokens: SnapshotTokens } | null, sections: Partial<T>, tokens: SnapshotTokens): T {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(tokens)) {
    if (Object.hasOwn(sections, key)) result[key] = sections[key as keyof T];
    else if (previous && previous.tokens[key] === tokens[key] && Object.hasOwn(previous.snapshot, key)) result[key] = previous.snapshot[key as keyof T];
    else throw new Error("Incomplete workspace refresh. Reload this page to recover.");
  }
  return shareSnapshot(previous?.snapshot ?? null, result as T);
}

type VersionedSnapshot = { project: { id: string; revision: number }; execution: { version: number } };
type Baseline<T> = { snapshot: T; tokens: SnapshotTokens };
type RefreshTicket<T> = { sequence: number; projectID: string; baseline: Baseline<T> | null };

/** Each response is merged against the exact baseline sent with its request, not
 * whichever request happened to finish most recently. Late polls cannot undo saves.
 */
export class SnapshotRefresh<T extends VersionedSnapshot> {
  private requested = 0;
  private accepted = 0;
  private cached: Baseline<T> | null = null;
  begin(projectID: string): RefreshTicket<T> {
    return { sequence: ++this.requested, projectID, baseline: this.cached?.snapshot.project.id === projectID ? this.cached : null };
  }
  /** A durable mutation reply may update a small section without waiting for a
   * full refresh. Invalidate older polls and changed wire tokens together. */
  acknowledge(projectID: string, update: (snapshot: T) => T, changed: (keyof T & string)[]): T | null {
    if (this.cached?.snapshot.project.id !== projectID) return null;
    this.accepted = ++this.requested;
    const snapshot = update(this.cached.snapshot), tokens = { ...this.cached.tokens };
    for (const section of changed) delete tokens[section];
    this.cached = { snapshot, tokens };
    return snapshot;
  }
  complete(ticket: RefreshTicket<T>, sections: Partial<T>, tokens: SnapshotTokens | null, selectedID: string | null, aborted = false): T | null {
    if (aborted || selectedID !== ticket.projectID || ticket.sequence <= this.accepted) return null;
    let snapshot = tokens ? mergeSnapshotSections(ticket.baseline, sections, tokens) : shareSnapshot(ticket.baseline?.snapshot ?? null, sections as T);
    if (snapshot.project.id !== ticket.projectID) throw new Error("Workspace refresh returned a different project.");
    const previous = this.cached?.snapshot;
    if (previous?.project.id === ticket.projectID && (previous.project.revision > snapshot.project.revision || previous.project.revision === snapshot.project.revision && previous.execution.version > snapshot.execution.version)) return null;
    // Execution checkpoints replace the section, but equal settings/results/history
    // remain immutable. Preserve those identities for targeted UI memoization.
    if (previous?.project.id === ticket.projectID && previous.execution !== snapshot.execution) {
      snapshot = { ...snapshot, execution: shareSnapshot(previous.execution, snapshot.execution) };
    }
    this.accepted = ticket.sequence;
    this.cached = { snapshot, tokens: tokens ?? {} };
    return snapshot;
  }
}
