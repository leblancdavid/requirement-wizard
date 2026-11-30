import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, lstatSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIdentificationSchema, type BuildIdentification } from "../core/build-identification.js";

const unavailable = (mode: BuildIdentification["mode"]): BuildIdentification =>
  ({ format: 1, mode, status: "unavailable", version: null, commit: null, dirty: null, fingerprint: null });

/** Called once per source process, or once during desktop packaging. No provider,
 * database, network or project-workspace access. Git output is never exported. */
export function collectBuildIdentification(root: string): BuildIdentification {
  const value = unavailable("source");
  try {
    const version: unknown = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
    if (typeof version === "string" && buildIdentificationSchema.safeParse({ ...value, version }).success) value.version = version;
    const git = (args: string[]) => execFileSync("git", ["-C", root, ...args],
      { encoding: "utf8", timeout: 5000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const commit = git(["rev-parse", "HEAD"]).trim();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) value.commit = commit;
    const paths = [...new Set(git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
      "src", "scripts", "package.json", "package-lock.json", "tsconfig*.json", "vite.config.ts"])
      .split("\0").filter(path => path && !/(?:\.test\.[cm]?[jt]s|(?:^|\/)[^/]*-check\.ts)$/.test(path)))].sort();
    if (!paths.length || paths.length > 10000) return value;
    const hash = createHash("sha256").update("reqwizit-build-v1\0"); let bytes = 0;
    const realRoot = realpathSync(root);
    for (const path of paths) {
      const local = resolve(root, path), inside = relative(root, local);
      if (isAbsolute(inside) || inside === ".." || inside.startsWith("../") || inside.startsWith("..\\")) return value;
      const stat = lstatSync(local);
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || bytes + stat.size > 64 * 1024 * 1024) return value;
      const realInside = relative(realRoot, realpathSync(local));
      if (isAbsolute(realInside) || realInside === ".." || realInside.startsWith("../") || realInside.startsWith("..\\")) return value;
      const data = readFileSync(local); bytes += data.length;
      if (bytes > 64 * 1024 * 1024) return value;
      hash.update(JSON.stringify([path, data.length])).update("\0").update(data).update("\0");
    }
    value.dirty = !!git(["status", "--porcelain", "--untracked-files=normal"]).trim();
    value.fingerprint = hash.digest("hex"); value.status = "identified";
    return buildIdentificationSchema.parse(value);
  } catch { return value; } // Missing Git/deleted source: unknown, not a failed task.
}

export function packagedBuildIdentification(path: string): BuildIdentification {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 16384) return unavailable("packaged");
    const value = buildIdentificationSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    return { ...value, mode: "packaged" };
  } catch { return unavailable("packaged"); } // Never infer a packaged build from the user's current Git checkout.
}

let cached: BuildIdentification | undefined;
export function applicationBuildIdentification(): BuildIdentification {
  cached ??= import.meta.url.endsWith(".ts")
    ? collectBuildIdentification(fileURLToPath(new URL("../../", import.meta.url)))
    : packagedBuildIdentification(fileURLToPath(new URL("../../build-identification.json", import.meta.url)));
  return { ...cached };
}
