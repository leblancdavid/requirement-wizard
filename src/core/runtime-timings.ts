import { z } from "zod";

const milliseconds = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Fixed names only: never derive diagnostic keys from URLs, tools or errors. */
export const runtimeTimingsSchema = z.object({
  startup: milliseconds.optional(), catalog: milliseconds.optional(), capacity: milliseconds.optional(),
  sessionCreate: milliseconds.optional(), progressConnect: milliseconds.optional(),
  agentSelection: milliseconds.optional(), modelSelection: milliseconds.optional(),
  permissionsRead: milliseconds.optional(), permissionsUpdate: milliseconds.optional(),
  promptSubmit: milliseconds.optional(), completionWait: milliseconds.optional(),
  replyRead: milliseconds.optional(), cleanup: milliseconds.optional(),
}).strict();
export type RuntimeTimings = z.infer<typeof runtimeTimingsSchema>;
