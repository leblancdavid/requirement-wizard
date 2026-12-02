import React from "react";

/** Non-blocking work notification; task actions remain in the workspace. */
export function ProjectStatus({ working, label, pending, stop, spinner, progress }: {
  working: boolean; label: string; pending: boolean;
  stop?: () => void;
  spinner?: React.ReactNode; progress?: React.ReactNode;
}) {
  if (!working) return null;
  return <section className="processing-status" aria-label="Current processing">
    <div className="round-status project-status">{spinner}<span className="status-copy" role="status" aria-live="polite"><strong>{label}</strong></span>{progress}</div>
    {stop && <button className="secondary" disabled={pending} onClick={stop}>Stop</button>}
  </section>;
}
