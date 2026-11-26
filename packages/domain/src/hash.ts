import { createHash } from "node:crypto";

/** sha256 hex. Native OpenSSL: ~1-2 GB/s, i.e. ~0.1 ms for a 100 KB PDF, versus seconds and
 *  real money for the LLM call it lets us skip. Pure computation, so it belongs in domain. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
