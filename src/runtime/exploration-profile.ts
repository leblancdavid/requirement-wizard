/** Lightweight deny-by-default profile; no HTTP server, schemas or project reads. */
export const explorationToolNames = ["reqwizit_spec_list", "reqwizit_spec_search", "reqwizit_spec_read"];
export const explorationPermissions = () => [
  { permission: "*", pattern: "*", action: "deny" as const },
  ...explorationToolNames.map(permission => ({ permission, pattern: "*", action: "allow" as const })),
  { permission: "external_directory", pattern: "*", action: "deny" as const },
];
export function explorationPermissionsCurrent(permissions: { permission: string; pattern: string; action: string }[]) {
  const expected = explorationPermissions();
  let start = -1;
  for (let index = 0; index <= permissions.length - expected.length; index++)
    if (expected.every((rule, offset) => {
      const saved = permissions[index + offset];
      return saved?.permission === rule.permission && saved.pattern === rule.pattern && saved.action === rule.action;
    })) start = index;
  // Later built-in denials are safe; later grants may override our profile.
  return start >= 0 && permissions.slice(start + expected.length).every(rule => rule.action === "deny");
}
