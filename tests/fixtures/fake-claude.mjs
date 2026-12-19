#!/usr/bin/env node
import { appendFileSync } from "node:fs";
// Stands in for the claude CLI in bridge tests: streams stream-json events that echo what it was given.
const args = process.argv.slice(2);
if (args[0] === "auth" && args[1] === "status") {
  // The real command also prints the account's email and organisation; the bridge must pass on only loggedIn.
  const loggedIn = process.env.FAKE_CLAUDE_SIGNED_OUT !== "1";
  console.log(JSON.stringify({ loggedIn, authMethod: "claude.ai", email: "someone@example.com", orgName: "Example Org" }));
  process.exit(loggedIn ? 0 : 1);
}
if (args[0] === "--version") {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
const out = event => console.log(JSON.stringify(event));
let stdin = "";
process.stdin.on("data", chunk => { stdin += chunk; });
process.stdin.on("end", () => {
  out({ type: "system", subtype: "init" });
  if (stdin.includes("SLOW")) return setTimeout(() => {}, 60000);
  if (stdin.includes("FAIL")) return out({ type: "result", is_error: true, result: "Not logged in · Please run /login" });
  if (stdin.includes("GEOCODE")) {
    // Stand in for the MCP server's geocode tool: log one candidate next to the snapshot.
    const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
    const dir = config.mcpServers.maptory.args[1].replace(/\/snapshot\.json$/, "");
    appendFileSync(dir + "/geocoded.jsonl", JSON.stringify({ candidate: "node/1", lat: 41, lon: 29, query: "x" }) + "\n" + "{broken\n");
  }
  if (stdin.includes("TOOLS")) {
    out({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__maptory__list_sources", input: {} }] } });
    out({ type: "assistant", message: { content: [{ type: "text", text: "…" }, { type: "tool_use", name: "mcp__maptory__find_records", input: {} }] } });
    out({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: {} }] } });
  }
  const echo = { args, stdin, apiKey: process.env.ANTHROPIC_API_KEY ?? null, cwd: process.cwd() };
  out({
    type: "result", is_error: false, result: "", session_id: "11111111-2222-3333-4444-555555555555",
    structured_output: { message: JSON.stringify(echo), actions: [{ type: "view", search: "x" }] },
  });
});
