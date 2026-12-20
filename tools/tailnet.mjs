// This computer's own tailnet name and its owner's Tailscale login, read once when the dev server starts, for
// `npm run serve:tailnet` (README "Use it on your phone"). Without Tailscale, or outside that mode, both are null and
// the assistant answers loopback only.
import { execFileSync } from "node:child_process";

const BINARIES = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "tailscale"];

export function parseTailnet(status) {
  const host = String(status?.Self?.DNSName ?? "").replace(/\.$/, "") || null;
  const owner = status?.User?.[String(status?.Self?.UserID)]?.LoginName || null;
  return { host, owner };
}

export function readTailnet(run = (bin) => execFileSync(bin, ["status", "--json"],
  { timeout: 5000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) {
  for (const bin of BINARIES) {
    try { return parseTailnet(JSON.parse(run(bin))); } catch { /* not installed or not running */ }
  }
  return { host: null, owner: null };
}
