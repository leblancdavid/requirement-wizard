/** Shared explanations for operations that require a stable specification. */
export const executionBlockReason = "Assessment or implementation is running. Wait for it to finish, or use Stop in the bottom status panel. Your saved responses are kept.";
export const discoveryBlockReason = "Discovery or a folder scan has active work. Wait for it to finish, or use Stop in the bottom status panel.";

export class OperationConflictError extends Error {}
