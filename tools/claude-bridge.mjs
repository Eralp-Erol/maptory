// Development only: the Assistant panel's link to Claude Code on this computer. The dev server runs the owner's own
// `claude` CLI, already signed in with their Claude subscription; maptory never reads or stores credentials.
// Claude runs with no built-in tools, no settings and no slash commands, in an empty folder, and must answer in the
// reply schema. Its only tools come from maptory-data-mcp.mjs: read-only queries over the workspace snapshot the
// page uploaded, plus an OpenStreetMap place lookup whose candidates are sent back with the reply. Only a page served by this dev server on loopback can call it: a custom header (so other sites
// would need a CORS preflight, which is never answered), a same-host Origin and a loopback peer address. Started
// with MAPTORY_TAILNET=1, it also answers the owner through Tailscale Serve on their own tailnet (see allowed()).
// Replies stream as Server-Sent Events: short status lines while Claude uses the data tools, then the reply.
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPLY_SCHEMA, SYSTEM_PROMPT, WEB_PROMPT, WEB_SCHEMA } from "../src/assistant-prompt.js";
import { download, DownloadError } from "./safe-download.mjs";
import { LOG_FILE, loggedCandidates } from "./geocode.mjs";

export const ROUTE = "/__maptory/claude";
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
const SESSION = /^[0-9a-f-]{36}$/i;
// The model menu's choices; anything else means the CLI default.
export const MODELS = ["opus", "sonnet", "haiku"];
// Claude Code keeps sessions per working folder, so past conversations can be resumed only from the same folder.
// It stays empty: the snapshot and lookups live in the private temporary folder.
export const WORK_DIR = join(homedir(), ".cache", "maptory-assistant", "work");
const MAX_MESSAGE = 512 * 1024, MAX_SNAPSHOT = 64 * 1024 * 1024;
const DATA_SERVER = fileURLToPath(new URL("./maptory-data-mcp.mjs", import.meta.url));
const STATUS = {
  mcp__maptory__list_sources: "Looking at the sources…",
  mcp__maptory__find_records: "Searching the records…",
  mcp__maptory__field_values: "Counting values…",
  mcp__maptory__get_record: "Reading the record…",
  mcp__maptory__unmapped_rows: "Looking at rows without a location…",
  mcp__maptory__table_rows: "Reading table rows…",
  mcp__maptory__column_profile: "Looking at the columns…",
  mcp__maptory__geocode: "Looking the place up in OpenStreetMap…",
  mcp__maptory__geocode_rows: "Looking the places up in OpenStreetMap…",
  WebSearch: "Searching the web…",
  WebFetch: "Reading the page…",
};

// tailnet ({ host, owner }, from tools/tailnet.mjs) is set only when the server was started for Tailscale Serve
// (MAPTORY_TAILNET=1). Serve proxies from this computer, so the peer is still loopback; it passes the Mac's own
// tailnet name as Host and the signed-in Tailscale user as Tailscale-User-Login. Only that exact name, over https,
// and only the owner's own login are accepted: other people on a shared tailnet get no assistant.
export function allowed(req, tailnet = null) {
  const host = req.headers.host ?? "";
  if (req.headers["x-maptory"] !== "1") return false;
  if (!LOOPBACK.includes(req.socket.remoteAddress)) return false;
  const origin = req.headers.origin;
  if (/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)) return !origin || origin === "http://" + host;
  if (!tailnet?.host || !tailnet.owner || host.replace(/:\d+$/, "") !== tailnet.host) return false;
  // No Origin means a same-origin GET: any cross-origin call carries one, since the custom header forces CORS.
  if (origin && origin !== "https://" + host) return false;
  return req.headers["tailscale-user-login"] === tailnet.owner;
}

// mode "web" (AS-10): only WebSearch and WebFetch, its own prompt and schema, and never the snapshot's data tools.
export function claudeArgs(session, snapshot, { model, mode } = {}) {
  const web = mode === "web";
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", web ? "WebSearch,WebFetch" : "", "--strict-mcp-config",
    "--disable-slash-commands", "--setting-sources", "", "--system-prompt", web ? WEB_PROMPT : SYSTEM_PROMPT,
    "--json-schema", JSON.stringify(web ? WEB_SCHEMA : REPLY_SCHEMA)];
  if (web) args.push("--allowedTools", "WebSearch,WebFetch");
  else if (snapshot) {
    const env = process.env.MAPTORY_GEOCODER_URL ? { env: { MAPTORY_GEOCODER_URL: process.env.MAPTORY_GEOCODER_URL } } : {};
    args.push("--mcp-config", JSON.stringify({ mcpServers: { maptory: { command: process.execPath, args: [DATA_SERVER, snapshot], ...env } } }),
      "--allowedTools", "mcp__maptory__*");
  }
  if (MODELS.includes(model)) args.push("--model", model);
  if (session) args.push("--resume", session);
  return args;
}

// The subscription is the point: an API key in the environment would bill the API account instead.
export function claudeEnv(env = process.env) {
  const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ...rest } = env;
  return rest;
}

// Web search may get the owner's earlier messages of the same conversation (their own words only), so a
// follow-up such as "do it" has its context.
export function webEarlier(earlier) {
  if (!Array.isArray(earlier)) return "";
  const lines = earlier.filter(item => typeof item === "string" && item.trim()).slice(-6)
    .map(item => "- " + item.trim().slice(0, 1000).replace(/\s+/g, " "));
  return lines.length ? "Earlier messages from the owner in this conversation, for context:\n" + lines.join("\n") : "";
}

// The reply's "message" so far, from the partial JSON of the StructuredOutput tool call as Claude writes it: the
// text of the "message" string up to where it has arrived (an unfinished escape waits for the next piece).
export function partialMessage(json) {
  const start = /^\s*\{\s*"message"\s*:\s*"/.exec(json) ?? /[{,]\s*"message"\s*:\s*"/.exec(json);
  if (!start) return "";
  let out = "";
  for (let i = start.index + start[0].length; i < json.length; i++) {
    const char = json[i];
    if (char === '"') break;
    if (char !== "\\") { out += char; continue; }
    const next = json[i + 1];
    if (next === undefined) break;
    if (next === "u") {
      const hex = json.slice(i + 2, i + 6);
      if (!/^[0-9a-f]{4}$/i.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
    } else {
      out += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[next] ?? next;
      i++;
    }
  }
  return out;
}

// Turns stream events into pieces of the reply text: emit("text", { text }) for new text, ("text-reset") when
// Claude starts the structured reply again (after a refused attempt).
export function replyStreamer(emit) {
  let json = null, sent = 0;
  return event => {
    if (event.type !== "stream_event") return;
    const { type, content_block: block, delta } = event.event ?? {};
    if (type === "content_block_start") {
      json = block?.type === "tool_use" && block.name === "StructuredOutput" ? "" : null;
      if (json === "" && sent) { sent = 0; emit("text-reset", {}); }
    } else if (type === "content_block_delta" && json !== null && delta?.type === "input_json_delta") {
      json += delta.partial_json ?? "";
      const text = partialMessage(json);
      if (text.length > sent) { emit("text", { text: text.slice(sent) }); sent = text.length; }
    } else if (type === "content_block_stop") json = null;
  };
}

export function parseReply(reply) {
  if (typeof reply === "string") reply = JSON.parse(reply);
  if (reply.is_error) throw Error(String(reply.result || "Claude could not reply.").slice(0, 400));
  let out = reply.structured_output;
  if (!out && typeof reply.result === "string") {
    try { out = JSON.parse(reply.result); } catch { out = { message: reply.result, actions: [] }; }
  }
  return {
    message: typeof out?.message === "string" ? out.message : "",
    actions: Array.isArray(out?.actions) ? out.actions : [],
    ...(Array.isArray(out?.datasets) && { datasets: out.datasets }),
    // A list copied from a page (web search only); the page checks it in src/web-table.js.
    ...(out?.table && typeof out.table === "object" && !Array.isArray(out.table) && { table: out.table }),
    session: typeof reply.session_id === "string" ? reply.session_id : null,
  };
}

// Status lines for the tools Claude calls in one stream-json event.
export function toolStatus(event) {
  if (event?.type !== "assistant") return [];
  return (event.message?.content ?? [])
    .filter(part => part.type === "tool_use" && part.name !== "StructuredOutput")
    .map(part => STATUS[part.name] ?? "Working…");
}

const missing = "Claude Code was not found on this computer. Install Claude Code and sign in with `claude auth login` in a terminal.";

// Whether Claude Code is signed in, from `claude auth status --json`. Only the yes or no leaves this function:
// the account's email, organisation and plan stay on this computer. null means it could not be told.
function signedIn(command) {
  return new Promise(ok => execFile(command, ["auth", "status", "--json"], { timeout: 10000, env: claudeEnv() }, (error, out) => {
    try {
      const { loggedIn } = JSON.parse(String(out));
      ok(typeof loggedIn === "boolean" ? loggedIn : null);
    } catch {
      ok(error?.code === "ENOENT" ? false : null);
    }
  }));
}

export function bridgeHandlers({ command = "claude", timeout = 360000, root, workDir = root ? join(root, "work") : WORK_DIR, downloadOptions = {}, tailnet = null } = {}) {
  let version = null, busy = false;
  // One private folder per server, made on first use, for the workspace snapshot and place lookups.
  let dir = root ?? null;
  const folder = () => {
    dir ??= mkdtempSync(join(tmpdir(), "maptory-claude-"));
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const work = () => (mkdirSync(workDir, { recursive: true, mode: 0o700 }), workDir), snapshotPath = () => join(folder(), "snapshot.json");
  const hasSnapshot = () => dir !== null && existsSync(join(dir, "snapshot.json"));
  const send = (res, code, body) => {
    if (res.writableEnded) return;
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  // A refused request's body is drained so the client reads the error instead of a reset connection.
  const refuse = (req, res, code = 403, error = "A local connection is required.") => { req.resume(); send(res, code, { error }); };
  function readBody(req, res, limit, done) {
    const chunks = [];
    let size = 0, tooLarge = false;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) { tooLarge = true; send(res, 413, { error: "The request is too large." }); req.destroy(); }
      else chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return;
      try { done(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { send(res, 400, { error: "Invalid request." }); }
    });
  }

  function status(req, res) {
    if (req.method !== "GET" || !allowed(req, tailnet)) return refuse(req, res);
    // Only a found CLI is cached, so installing Claude Code while the server runs needs no restart.
    version ??= new Promise(ok => execFile(command, ["--version"], { timeout: 10000, env: claudeEnv() },
      (error, out) => ok(error ? null : String(out).trim())));
    version.then(async found => {
      if (!found) {
        version = null;
        return send(res, 200, { ok: false, error: missing });
      }
      send(res, 200, { ok: true, version: found, signedIn: await signedIn(command) });
    });
  }

  function workspace(req, res) {
    if (!allowed(req, tailnet)) return refuse(req, res);
    if (req.method === "DELETE") {
      // The snapshot, the place lookups and their cache all hold the owner's data.
      if (dir) for (const name of ["snapshot.json", LOG_FILE, "geocode-cache.json"]) rmSync(join(dir, name), { force: true });
      return send(res, 200, { ok: true });
    }
    if (req.method !== "PUT") return refuse(req, res);
    if (busy) return refuse(req, res, 429, "The assistant is still replying to the previous message.");
    readBody(req, res, MAX_SNAPSHOT, project => {
      if (!project || !Array.isArray(project.sources)) return send(res, 400, { error: "Invalid workspace." });
      writeFileSync(snapshotPath(), JSON.stringify(project), { mode: 0o600 });
      send(res, 200, { ok: true, revision: project.revision ?? null });
    });
  }

  function chat(req, res) {
    if (req.method !== "POST" || !allowed(req, tailnet)) return refuse(req, res);
    if (busy) return refuse(req, res, 429, "The assistant is still replying to the previous message.");
    readBody(req, res, MAX_MESSAGE, body => {
      const message = String(body?.message ?? "").trim();
      if (!message) return send(res, 400, { error: "Write a message." });
      const session = typeof body.session === "string" && SESSION.test(body.session) ? body.session : null;
      const web = body.mode === "web";
      // Web search never carries the workspace brief, whatever the page sends.
      const context = !web && typeof body.context === "string" ? body.context.trim() : webEarlier(body.earlier);
      const prompt = context ? `${context}

---
User: ${message}` : message;
      busy = true;
      // Place candidates are logged per message; only those this message's lookups returned may become estimates.
      if (dir) rmSync(join(dir, LOG_FILE), { force: true });
      // The prompt goes through stdin, so a message that starts with "-" is never read as a CLI option.
      const child = spawn(command, claudeArgs(session, !web && hasSnapshot() ? snapshotPath() : null, { model: body.model, mode: web ? "web" : undefined }),
        { cwd: work(), env: claudeEnv(), stdio: ["pipe", "pipe", "pipe"] });
      let buffer = "", err = "", result = null, done = false;
      const emit = (event, data) => {
        if (res.writableEnded) return;
        if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const stream = replyStreamer(emit);
      const finish = (event, data, code = 502) => {
        if (done) return;
        done = true;
        busy = false;
        clearTimeout(timer);
        if (!res.headersSent && event === "error") return send(res, code, data);
        emit(event, data);
        res.end();
      };
      const timer = setTimeout(() => { child.kill("SIGTERM"); finish("error", { error: "Claude did not reply in time." }, 504); }, timeout);
      res.on("close", () => { if (!done) { child.kill("SIGTERM"); done = true; busy = false; clearTimeout(timer); } });
      const line = text => {
        if (!text.trim()) return;
        let event;
        try { event = JSON.parse(text); } catch { return; }
        if (event.type === "result") result = event;
        stream(event);
        for (const status of toolStatus(event)) emit("status", { text: status });
      };
      child.stdout.on("data", chunk => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          line(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      });
      child.stderr.on("data", chunk => { err += chunk; });
      child.stdin.on("error", () => {});
      child.on("error", () => finish("error", { error: missing }));
      child.on("close", () => {
        line(buffer);
        if (!result) return finish("error", { error: err.trim().slice(0, 400) || "Claude did not reply." });
        try { finish("reply", { ...parseReply(result), geocoded: dir ? loggedCandidates(dir) : [] }); }
        catch (error) { finish("error", { error: error.message }); }
      });
      child.stdin.end(prompt);
    });
  }

  // The owner clicked Add on a dataset from web search: fetch it with the guards in safe-download.mjs.
  function fetchDataset(req, res) {
    if (req.method !== "POST" || !allowed(req, tailnet)) return refuse(req, res);
    readBody(req, res, 8192, body => {
      download(String(body?.url ?? ""), downloadOptions).then(
        file => send(res, 200, file),
        error => send(res, error instanceof DownloadError ? 422 : 502, { error: error instanceof DownloadError ? error.message : "The file could not be downloaded." }));
    });
  }

  const cleanup = () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = root ?? null;
  };
  return { status, chat, workspace, download: fetchDataset, cleanup, folder };
}

export function claudeBridge(options) {
  let cleanup = () => {};
  return {
    name: "maptory-claude-bridge",
    apply: "serve",
    configureServer(server) {
      const handlers = bridgeHandlers(options);
      cleanup = handlers.cleanup;
      server.middlewares.use(ROUTE + "/status", handlers.status);
      server.middlewares.use(ROUTE + "/chat", handlers.chat);
      server.middlewares.use(ROUTE + "/snapshot", handlers.workspace);
      server.middlewares.use(ROUTE + "/download", handlers.download);
      // Snapshots hold the owner's data: remove them when the server stops or restarts after a config change.
      process.once("exit", () => cleanup());
    },
    closeBundle() {
      cleanup();
    },
  };
}
