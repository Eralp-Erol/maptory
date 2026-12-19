// Deterministic, provider-neutral development workflow. No model or network calls.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = p => readFileSync(join(root,p),"utf8");
const queue = JSON.parse(read("docs/dev/queue.json"));
const state = read("docs/dev/STATE.md");
const states = new Set(["ready","queued","in_progress","blocked","done"]);
const fail = msg => { throw Error(msg); };
function check() {
  if(queue.version!==1 || !Array.isArray(queue.tasks) || !queue.tasks.length) fail("Invalid queue");
  const ids=new Set();
  for(const t of queue.tasks){
    if(typeof t.id!=="string" || ids.has(t.id) || !states.has(t.status) ||
       typeof t.title!=="string" || !Array.isArray(t.dependsOn) ||
       !Array.isArray(t.read) || !Array.isArray(t.acceptance) || !t.acceptance.length ||
       !Array.isArray(t.browser) || t.browser.some(p=>typeof p!=="string" || !p.startsWith("tests/browser/") || !/^[a-zA-Z0-9_.-]+[.]spec[.]js$/.test(p.slice("tests/browser/".length)))) fail("Invalid task: "+t.id);
    for(const dependency of t.dependsOn) if(!ids.has(dependency)) fail("Dependencies must precede task "+t.id);
    ids.add(t.id);
  }
  const active=queue.tasks.find(t=>t.id===queue.activeTask);
  if(queue.activeTask===null) {
    if(queue.tasks.some(t=>t.status!=="done")) fail("No active task but unfinished work remains");
  } else {
    if(!active || !["ready","in_progress","blocked"].includes(active.status)) fail("Invalid active task");
    if(active.dependsOn.some(id=>queue.tasks.find(t=>t.id===id).status!=="done")) fail("Active task dependencies unfinished");
    if(!state.includes(active.id)) fail("STATE.md must name the active task");
  }
  if(queue.tasks.some(t=>["ready","in_progress","blocked"].includes(t.status)&&t.id!==queue.activeTask)) fail("Only one active task allowed");
  if(state.split("\n").length>121) fail("STATE.md exceeds 120 lines; compact it");
  return active;
}
function git(args) {
  const r=spawnSync("git",args,{cwd:root,encoding:"utf8",maxBuffer:1024*1024});
  return r.status===0?r.stdout.trim():"(unavailable)";
}
function run(bin,args) {
  const r=spawnSync(bin,args,{cwd:root,stdio:"inherit"});
  if(r.error) throw r.error;
  if(r.status!==0) process.exit(r.status ?? 1);
}
try {
  const task=check();
  const mode=process.argv[2]??"context";
  if(mode==="check") console.log("Agent handoff valid; active:",task?.id??"none");
  else if(mode==="context"){
    console.log("Branch:",git(["branch","--show-current"]),"HEAD:",git(["rev-parse","--short","HEAD"]));
    console.log("Tracked changes:",git(["status","--short","--untracked-files=no"])||"clean");
    console.log("\n"+state.trim()+"\n\n## Active task\n"+JSON.stringify(task??null,null,2));
  } else if(mode==="verify"){
    const scope=process.argv[3]??"quick";
    if(!["quick","focused","full"].includes(scope)) fail("Use quick, focused, or full");
    if(scope==="focused" && !task) fail("No active task");
    const npm=process.platform==="win32"?"npm.cmd":"npm";
    run(npm,["test"]);
    run(npm,["run","build"]);
    if(scope==="full") run(npm,["run","test:e2e","--","--reporter=list"]);
    if(scope==="focused" && task.browser.length) run(npm,["run","test:e2e","--","--reporter=list",...task.browser]);
    console.log("Verification complete:",scope);
  } else fail("Use context, check, or verify");
} catch(e){console.error(e.message);process.exitCode=1;}
