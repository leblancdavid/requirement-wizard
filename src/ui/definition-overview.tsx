import React, { useEffect, useRef, useState } from "react";
import { coverageCellLabels, type definitionProgress } from "../core/definition-progress.js";
import { dimensionLabels, dimensions } from "../core/epics.js";
import type { Project } from "../core/model.js";
import { DefinitionAssessment } from "./definition-assessment.js";
import { Pagination, usePagination } from "./pagination.js";
import { ActionButton } from "./action-button.js";

export type DefinitionProgressView = ReturnType<typeof definitionProgress>;

export function DefinitionOverview({ view }: { view: DefinitionProgressView }) {
  const { questions, requirements, assessments, responses } = view;
  return <section className="progress-overview" aria-label="Definition overview">
    <h2>Project definition <strong>{view.state}</strong></h2>
    <p>Progress toward a clearly specified product, separate from building and delivering it. These facts update as your saved work changes.</p>
    <dl className="definition-facts">
      <div><dt>Answers recorded</dt><dd>{questions.answered} <small>of {questions.total} active questions · {questions.unanswered} unanswered</small></dd></div>
      <div><dt>Requirement decisions</dt><dd>{requirements.settled} <small>of {requirements.total} settled · {requirements.remaining} need review</small></dd></div>
      <div><dt>Current assessments</dt><dd>{assessments.current} <small>of {assessments.total} areas · {assessments.outdated} need recheck · {assessments.unassessed} not assessed</small></dd></div>
    </dl>
    {responses.unfinished > 0 && <p role="status">{responses.unfinished} saved responses await follow-up{responses.needsAttention ? `; ${responses.needsAttention} need attention` : ""}. Process or resolve them before refreshing definition coverage.</p>}
    {assessments.outdated > 0 ? <p>Your saved work is retained. Definition coverage has not yet been rechecked against all changed information. Refresh definition coverage checks pending areas and reuses current assessments.</p>
      : assessments.unassessed > 0 ? <p>Answers and requirement decisions are tracked above, but some areas have not been assessed. Discovering questions does not by itself assess definition coverage.</p>
      : <p>{assessments.criticalGaps} current critical gaps flagged. No unanswered questions or a high score does not guarantee that nothing is missing.</p>}
  </section>;
}

export function DefinitionCoverageGrid({ view, project, refresh, disabled, disabledReason }: {
  view: DefinitionProgressView; project: Project; refresh?: (trigger: HTMLButtonElement, epicID: string) => void;
  disabled?: boolean; disabledReason?: string;
}) {
  const paging = usePagination(view.areas.map(a => a.epicID), `definition-grid:${project.id}`, undefined, 10);
  const [selection, setSelection] = useState<{ epicID: string; dimension: string }>();
  const selected = view.areas.find(a => a.epicID === selection?.epicID);
  const cell = selected?.cells.find(c => c.dimension === selection?.dimension);
  const inspector = useRef<HTMLElement>(null);
  useEffect(() => { if (selection) inspector.current?.focus({ preventScroll: true }); }, [selection]);
  return <section className="definition-grid" aria-label="Definition coverage by topic">
    <h3>Where definition needs work</h3>
    <p>Each cell reflects saved evidence, not the number of questions asked. Select a topic to inspect it. Needs recheck retains the earlier finding; Blocked means a review could not finish.</p>
    <Pagination paging={paging} label="Definition areas" />
    <div className="definition-grid-scroll" tabIndex={0} role="region" aria-label="Scrollable definition topic table">
      <table>
        <caption>Epic-by-topic coverage · scroll horizontally for all nine topics</caption>
        <thead><tr><th scope="col">Area</th>{dimensions.map(d => <th key={d} scope="col">{dimensionLabels[d]}</th>)}</tr></thead>
        <tbody>{view.areas.slice(paging.start, paging.end).map(area => <tr key={area.epicID}>
          <th scope="row">{area.title}</th>
          {area.cells.map(check => <td key={check.dimension}><button type="button" className={`coverage-cell coverage-${check.state}`}
            aria-label={`${area.title}: ${check.label} — ${coverageCellLabels[check.state]}`}
            aria-pressed={selection?.epicID === area.epicID && selection.dimension === check.dimension}
            onClick={() => setSelection({ epicID: area.epicID, dimension: check.dimension })}>
            {coverageCellLabels[check.state]}
          </button></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {paging.pages > 1 && <Pagination paging={paging} label="Definition areas bottom" />}
    {selected && cell && <section ref={inspector} tabIndex={-1} className="definition-topic-inspector" aria-label="Selected definition topic">
      <h4>{selected.title} · {cell.label}</h4>
      <p><strong>{coverageCellLabels[cell.state]}</strong>{selected.assessed && ["outdated", "blocked"].includes(cell.state) ? ` · Saved finding: ${coverageCellLabels[cell.status]}` : ""}</p>
      {selected.blocked && <p>The latest review could not finish. This is not automatically a missing product decision. See Logs for the cause.</p>}
      <p>{cell.explanation}</p>
      <DefinitionAssessment area={selected} project={project} />
      {refresh && (!selected.assessed || selected.stale || selected.blocked) && <ActionButton className="secondary" disabled={disabled} reason={disabledReason}
        tooltip="Check this area using your connected account. Reuses compatible saved work; does not change requirements or start coding."
        onClick={event => refresh(event.currentTarget, selected.epicID)}>Check this area</ActionButton>}
    </section>}
  </section>;
}
