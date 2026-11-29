import net from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { authFetchURLAllowed } from "./auth-network.js";

/** Narrow provider transport, not an OS sandbox. One Responses POST can be
 * admitted per explicit generate; retries cannot obtain another HTTP allowance. */
export function installDiscoveryNetworkPolicy() {
  const request = globalThis.fetch, connect = net.Socket.prototype.connect, listen = net.Server.prototype.listen;
  let armed = false, blocked = false, readOnly = false;
  const deny = (): never => { blocked = true; throw new Error("network-blocked"); };
  globalThis.fetch = async (input, init) => {
    if (readOnly) deny();
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (url.username || url.password || url.hash || url.search) deny();
    if (url.origin === "https://api.openai.com" && url.pathname === "/v1/responses" && method === "POST") {
      if (!armed) deny();
      armed = false;
    } else if (!(authFetchURLAllowed(url) || url.origin === "https://api.openai.com" && url.pathname === "/v1/models" && method === "GET")) deny();
    return request(input, { ...init, redirect: "error" });
  };
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    if (readOnly) return deny();
    const options = args[0] as { host?: string; hostname?: string; port?: number | string } | undefined;
    if (!options || typeof options !== "object" || !["auth.openai.com", "api.openai.com"].includes(options.host ?? options.hostname ?? "")
      || Number(options.port) !== 443) return deny();
    return Reflect.apply(connect, this, args);
  } as typeof connect;
  net.Server.prototype.listen = function () { return deny(); } as typeof listen;
  syncBuiltinESMExports();
  return {
    readOnly() { readOnly = true; armed = false; },
    arm() { if (armed || blocked || readOnly) throw new Error("network-blocked"); armed = true; },
    disarm() { armed = false; },
    assertAllowed() { if (blocked) throw new Error("network-blocked"); },
  };
}
