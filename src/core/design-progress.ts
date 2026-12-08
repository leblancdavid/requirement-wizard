/** Small read-only projection of the latest durable Design grant. Search activity
 * is never converted into definition/coverage credit. */
export type DesignProgressSummary = {
  projectID: string; requestID: string; revision: number; active: boolean;
  status: "running" | "interrupted" | "finished" | "failed";
  publishedQuestions: number | null;
  collection?: { startedAt: string; reviewsStarted: number; draftedQuestions: number; questionTarget: number;
    pendingAtStart: number; stopReason?: string };
};
