import assert from "node:assert/strict";
import { ClientError } from "@opencode/client";
import test from "node:test";
import type {ContextPack} from "../core/context.js";
import {ProjectStore} from "../storage/store.js";
import {assertJointInputAdmission,needsJointInputAdmission,JointInputCapacityError} from "./input-capacity.js";
import { verificationPromptBytes, verificationFits, needsVerificationAdmission } from "./input-capacity.js";
import {OpenCodeDiscovery,discoveryPrompt} from "./discovery.js";
import {ConnectedDiscovery} from "../providers/discovery.js";
import { captureRuntimeTimings } from "./timings.js";
import type { RuntimeTimings } from "../core/runtime-timings.js";

const selected={providerID:"openai",modelID:"fixture"};
const model={providerID:"openai",id:"fixture",modelID:"fixture",enabled:true,limit:{context:628000,input:500000,output:128000}};
test("saved-answer admission requires exact catalog identity and accounts for UTF-8, schema and reserved output", () => {
  const { project, context } = fixture("界".repeat(40000));
  delete context.manifest.answerGroupStage;
  delete context.answerGroupInputCapacity;
  delete context.answerGroupPagingAdvice;
  context.manifest.budget = 160000;
  context.manifest.submissionStage = { policy: "exact-submission-batches-v1", phase: "check", step: 1, planKey: "a".repeat(64) };
  const body = JSON.stringify(context.data), prompt = "schema:" + body;
  assert.ok(needsVerificationAdmission(context));
  assert.equal(verificationFits(project, context, prompt, 400000), false);
  context.verificationCapacity = { modelID: "fixture" };
  assert.ok(verificationFits(project, context, prompt, Buffer.byteLength(prompt)));
  assert.equal(verificationFits(project, context, prompt, Buffer.byteLength(prompt) - 1), false);
  assert.equal(verificationFits(project, context, "missing evidence", 400000), false);
  assert.equal(verificationFits(project, context, prompt, prompt.length), false);
  assert.equal(verificationPromptBytes(selected, [model]), 341632);
  for (const data of [[], undefined, [model, model], [{ ...model, enabled: false }], [{ ...model, modelID: "different" }],
    [{ ...model, limit: { context: 100000, input: 500000, output: 50000 } }]])
    assert.equal(verificationPromptBytes(selected, data), 0);
  assert.equal(verificationPromptBytes({ ...selected, connectionID: "direct" }, [model]), 0);
  context.manifest.submissionStage.phase = "read";
  assert.equal(verificationFits(project, context, prompt, 400000), false);
});
function fixture(text="x".repeat(120000)){
 const store=new ProjectStore(":memory:"),project=store.create("Capacity fixture","Exact original evidence",selected);store.close();
 const data={text},context:ContextPack={data,manifest:{revision:project.revision,focusEpicID:"project",characters:JSON.stringify(data).length,budget:200000,includedIDs:[],omittedIDs:[],epicIDs:["project"],partial:true,
  answerGroupStage:{policy:"exact-answer-group-v1",planKey:"a".repeat(64),step:0,phase:"read"}},
  answerGroupPagingAdvice:{scheduledIDs:[],format:11,number:1,total:1},answerGroupInputCapacity:{format:1,characters:200000,normalCharacters:96000,model:{providerID:"openai",modelID:"fixture"}}};
 return {project,context,prompt:discoveryPrompt(project,context,false)};
}
test("joint admission measures the whole app prompt, reserves full advertised output and runtime headroom, and never calls bytes tokens",()=>{
 const f=fixture(),result=assertJointInputAdmission(f.project,f.context,f.prompt,[{...model,headers:{authorization:"never-project"}}])!;
 assert.equal(result.promptBytes,Buffer.byteLength(f.prompt,"utf8"));assert.equal(result.outputReserve,128000);assert.equal(result.runtimeHeadroom,32768);
 assert.equal(result.inputBudget,400000);assert.equal(result.contextBudget,502400);assert.ok(!JSON.stringify(result).includes("never-project"));
 assert.ok(result.promptBytes>f.context.manifest.characters,"Schema/instructions outside the evidence count are included");
});
test("Unicode bytes and large prompt/schema overhead can reject an otherwise fitting evidence character count",()=>{
 const unicode=fixture("界".repeat(120000));assert.ok(unicode.context.manifest.characters<200000);
 assert.throws(()=>assertJointInputAdmission(unicode.project,unicode.context,unicode.prompt,[model]),JointInputCapacityError);
 const f=fixture();assert.throws(()=>assertJointInputAdmission(f.project,f.context,"z".repeat(300000)+f.prompt,[model]),/complete prompt/);
 assert.throws(()=>assertJointInputAdmission(f.project,f.context,"tiny replacement",[model]),/complete exact evidence/);
});
test("unknown/disabled/mismatched/inconsistent capacities and smaller input/context budgets fail closed",()=>{
 const f=fixture();
 for(const models of [undefined,[],[model,model],[{...model,enabled:false}],[{...model,modelID:"other"}],[{...model,providerID:"other"}],
  [{...model,limit:{context:Number.MAX_SAFE_INTEGER+1,output:128000}}],
  [{...model,limit:{context:628000,output:128000,input:0}}],[{...model,limit:{context:128000,output:128000}}],
  [{...model,limit:{context:628000,output:128000,input:700000}}],[{...model,limit:{context:628000,output:128000,input:100000}}],
  [{...model,limit:{context:250000,output:128000}}]])assert.throws(()=>assertJointInputAdmission(f.project,f.context,f.prompt,models),JointInputCapacityError);
 assert.ok(assertJointInputAdmission(f.project,f.context,f.prompt,[{...model,limit:{context:628000,output:128000}}]));
});
test("malformed joint profiles, direct selections and forged character counts cannot bypass admission; ordinary packets retain existing behavior",()=>{
 const f=fixture();for(const change of [(c:ContextPack)=>delete c.answerGroupInputCapacity,(c:ContextPack)=>{c.manifest.characters=12;},
   (c:ContextPack)=>{c.answerGroupPagingAdvice!.format=9;},(c:ContextPack)=>{c.answerGroupPagingAdvice!.format=13;c.manifest.answerGroupStage!.phase="read";},
   (c:ContextPack)=>{c.manifest.budget=256000;},(c:ContextPack)=>{c.answerGroupLookupInspection={phase:"plan",recordID:null,recordIDs:[]};}]){
   const context=structuredClone(f.context);change(context);assert.throws(()=>assertJointInputAdmission(f.project,context,f.prompt,[model]),JointInputCapacityError);
  }
 const direct=structuredClone(f.project);direct.model.connectionID="direct";assert.throws(()=>assertJointInputAdmission(direct,f.context,f.prompt,[model]),JointInputCapacityError);
 const ordinary=structuredClone(f.context);ordinary.data={text:"small"};ordinary.manifest.characters=JSON.stringify(ordinary.data).length;ordinary.manifest.budget=96000;delete ordinary.answerGroupInputCapacity;ordinary.answerGroupPagingAdvice!.format=9;
 assert.equal(needsJointInputAdmission(ordinary),false);assert.equal(assertJointInputAdmission(f.project,ordinary,"ordinary",undefined),undefined);
});
test("complete repair admission requires its explicit v2 profile and rejects missing/mixed profiles and the 200k hard stop",()=>{
 const f=fixture();delete f.context.answerGroupPagingAdvice;f.context.manifest.answerGroupStage!.phase="repair";
 f.context.answerGroupInputCapacity!.repairFormat=2;f.prompt=discoveryPrompt(f.project,f.context,false);
 assert.ok(assertJointInputAdmission(f.project,f.context,f.prompt,[model]));
 for(const change of [(c:ContextPack)=>{delete c.answerGroupInputCapacity!.repairFormat;},
   (c:ContextPack)=>{c.manifest.answerGroupStage!.phase="check";},
   (c:ContextPack)=>{c.answerGroupPagingAdvice={scheduledIDs:[],format:11,number:1,total:1};},
   (c:ContextPack)=>{c.data={text:"z".repeat(200001)};c.manifest.characters=JSON.stringify(c.data).length;}]){
   const context=structuredClone(f.context);change(context);assert.throws(()=>assertJointInputAdmission(f.project,context,discoveryPrompt(f.project,context,false),[model]),JointInputCapacityError);
 }
 assert.throws(()=>assertJointInputAdmission(f.project,f.context,f.prompt,[]),JointInputCapacityError);
 assert.throws(()=>assertJointInputAdmission(f.project,f.context,f.prompt,[{...model,limit:{context:128000,input:100000,output:32000}}]),JointInputCapacityError);
});
for(const phase of ["read","check","group-check","repair"] as const)for(const accepted of [false,true])test(`OpenCode ${accepted?"admits":"rejects"} fresh ${phase} capacity before any session/prompt creation and closes only its owned runtime`,async()=>{
  const f=fixture(),calls:string[]=[];
  if(phase==="repair"){delete f.context.answerGroupPagingAdvice;f.context.manifest.answerGroupStage!.phase="repair";f.context.answerGroupInputCapacity!.repairFormat=2;}
   if(phase==="check"){f.context.answerGroupPagingAdvice!.format=12;f.context.manifest.answerGroupStage!.phase="check";}
   if(phase==="group-check"){f.context.answerGroupPagingAdvice!.format=13;f.context.manifest.answerGroupStage!.phase="check";}
 const bootstrap=async()=>({directory:"fixture",close:async()=>{calls.push("close");},client:{
  provider:{list:async()=>({data:{connected:["openai"],all:[{id:"openai",models:{fixture:{name:"Fixture"}}}]}})},
  native:{model:{list:async()=>{calls.push("capacity");return {data:accepted?[model]:[]};}}},
  session:{create:async()=>{calls.push("create");return {data:{id:"session"}};},prompt:async()=>{calls.push("prompt");return {data:{info:{providerID:"openai",modelID:"fixture"},parts:[{type:"text",text:"{}"}]}};}},
  event:{subscribe:async()=>({stream:(async function*(){})()})}
 }}) as never;
 const adapter=new OpenCodeDiscovery("fixture",bootstrap),options={context:f.context,signal:AbortSignal.timeout(5000),research:false,onSession:()=>{},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}};
  let timings: RuntimeTimings | undefined;
  const run = () => captureRuntimeTimings(() => adapter.analyze(f.project, options), value => { timings = value; });
  if(accepted){assert.deepEqual(await run(),{});assert.deepEqual(calls,["capacity","create","prompt","close"]);}
  else{await assert.rejects(run(),JointInputCapacityError);assert.deepEqual(calls,["capacity","close"]);}
  assert.deepEqual(Object.keys(timings!).sort(), (accepted
    ? ["startup", "catalog", "capacity", "sessionCreate", "progressConnect", "cleanup"] : ["startup", "catalog", "capacity", "cleanup"]).sort());
  assert.ok(Object.values(timings!).every(ms => Number.isFinite(ms) && ms >= 0));
});
test("direct large requests reject before account/credential access and cannot fall back to OpenCode",()=>{
 const f=fixture();f.project.model.connectionID="direct";
 const adapter=new ConnectedDiscovery({withAccount(){assert.fail("No account access");}}as never,{async analyze(){assert.fail("No fallback");}});
 assert.throws(()=>adapter.analyze(f.project,{context:f.context,signal:AbortSignal.timeout(1000),research:false,onSession:()=>{},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}}),JointInputCapacityError);
});
test("cancellation during fresh capacity lookup cannot create a session or dispatch a prompt",async()=>{
 const f=fixture(),controller=new AbortController(),calls:string[]=[];
 const bootstrap=async()=>({directory:"fixture",close:async()=>{calls.push("close");},client:{
  provider:{list:async()=>({data:{connected:["openai"],all:[{id:"openai",models:{fixture:{name:"Fixture"}}}]}})},
  native:{model:{list:async()=>{calls.push("capacity");controller.abort(new Error("Capacity lookup cancelled"));return {data:[model]};}}},
  session:{create:async()=>{assert.fail("No session creation after cancellation");}}
 }}) as never;
 await assert.rejects(new OpenCodeDiscovery("fixture",bootstrap).analyze(f.project,{context:f.context,signal:controller.signal,research:false,onSession:()=>{},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}}),/Capacity lookup cancelled/);
 assert.deepEqual(calls,["capacity","close"]);
});

test("ordinary verification reuses a selection for one minute, creates fresh sessions and backs off on failure", async t => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { project, context } = fixture("ordinary");
  delete context.manifest.answerGroupStage;
  delete context.answerGroupInputCapacity;
  delete context.answerGroupPagingAdvice;
  context.manifest.budget = 96000;
  context.manifest.submissionStage = { policy: "exact-submission-batches-v1", phase: "check", step: 1, planKey: "a".repeat(64) };
  let catalogs = 0, sessions = 0;
  const runtime = new OpenCodeDiscovery("fixture", async () => ({
    directory: "fixture", close: async () => {}, client: {
      provider: { list: async () => {
        catalogs++;
        return { data: { connected: ["openai"], all: [{ id: "openai", models: { fixture: {} } }] } };
      } },
      native: { server: { info: async () => ({}) } },
      session: { create: async () => ({ data: { id: `session-${++sessions}` } }),
        prompt: async () => ({ data: { info: selected, parts: [{ type: "text", text: sessions === 4 ? "malformed" : "{}" }] } }) },
      event: { subscribe: async () => ({ stream: (async function* () {})() }) },
    },
  }) as never, 300000);
  const run = () => runtime.analyze(project, { context, signal: AbortSignal.timeout(5000), research: false,
    onSession() {}, onTelemetry() {}, onResearch() {}, onProgress() {} });
  try {
    await run(); t.mock.timers.tick(59000); await run();
    assert.equal(catalogs, 1); assert.equal(sessions, 2);
    t.mock.timers.tick(1001); await run(); assert.equal(catalogs, 2);
    await assert.rejects(run(), /not JSON/);
    assert.equal(runtime.parallelVerification, false);
    t.mock.timers.tick(300000); assert.equal(runtime.parallelVerification, true);
  } finally { await runtime.close(); }
});

test("reused owned servers still admit every large request, create fresh denied sessions and retire malformed replies", async () => {
 const f=fixture(); let starts=0,closes=0,capacity=0,sessions=0,prompts=0;
 const bootstrap=async()=>{starts++;return {directory:"fixture",close:async()=>{closes++;},client:{
  provider:{list:async()=>({data:{connected:["openai"],all:[{id:"openai",models:{fixture:{name:"Fixture"}}}]}})},
  native:{server:{info:async()=>({})},model:{list:async()=>{capacity++;return {data:[model]};}}},
  session:{create:async(input:any)=>{assert.deepEqual(input.permission,[{permission:"*",pattern:"*",action:"deny"}]);return {data:{id:`session-${++sessions}`}};},
   prompt:async(input:any)=>{assert.equal(input.sessionID,`session-${++prompts}`);return {data:{info:{providerID:"openai",modelID:"fixture"},parts:[{type:"text",text:prompts===3?"not JSON":"{}"}]}};}},
  event:{subscribe:async()=>({stream:(async function*(){})()})}
 }} as never;};
 const adapter=new OpenCodeDiscovery("fixture",bootstrap,10000),options={context:f.context,signal:AbortSignal.timeout(10000),research:false,onSession:()=>{},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}};
 try {
  await adapter.analyze(f.project,options);await adapter.analyze(f.project,options);
  assert.equal(starts,1);assert.equal(closes,0);assert.equal(capacity,2);assert.equal(sessions,2);
  await assert.rejects(adapter.analyze(f.project,options),/not JSON/);
  assert.equal(closes,1);assert.equal(capacity,3);assert.equal(prompts,3,"Malformed output is not retried");
 } finally {await adapter.close();}
 assert.equal(closes,1);
});

for (const where of ["catalog", "prompt"] as const) test(`owned discovery transport failure at ${where} never replays a prompt; only catalog metadata can reconnect once`, async () => {
 const f=fixture(); let starts=0,closes=0,prompts=0;
  const bootstrap=async()=>{const number=++starts;let closed=false;return {directory:"fixture",processStatus:()=>({state:closed?"closing":"running",exitCode:null}),close:async()=>{closed=true;closes++;},client:{
  provider:{list:async()=>{if(number===1&&where==="catalog")throw new ClientError("Transport",{detail:"fetch failed"});return {data:{connected:["openai"],all:[{id:"openai",models:{fixture:{name:"Fixture"}}}]}};}},
  native:{server:{info:async()=>({})},model:{list:async()=>({data:[model]})}},
  session:{create:async()=>({data:{id:`session-${number}`}}),prompt:async()=>{prompts++;if(number===1)throw new ClientError("Transport",{detail:"fetch failed"});return {data:{info:{providerID:"openai",modelID:"fixture"},parts:[{type:"text",text:"{}"}]}};}},
  event:{subscribe:async()=>({stream:(async function*(){})()})}
 }} as never;};
 const adapter=new OpenCodeDiscovery("fixture",bootstrap,10000),options={context:f.context,signal:AbortSignal.timeout(10000),research:false,onSession:()=>{},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}};
 try {
   if(where==="catalog") {
    assert.deepEqual(await adapter.analyze(f.project,options),{});
    assert.equal(starts,2);assert.equal(closes,1);assert.equal(prompts,1,"The failed catalog lookup sent no prompt");
   } else {
     await assert.rejects(adapter.analyze(f.project,options),error=>{
      assert.ok(error instanceof Error);assert.match(error.message,/may have been accepted/);
      assert.match(error.message,/owned server: running/);assert.doesNotMatch(error.message,/owned server: closing/);
      return true;
     });
    assert.equal(starts,1);assert.equal(closes,1);assert.equal(prompts,1);
   }
  assert.deepEqual(await adapter.analyze(f.project,options),{});
   assert.equal(starts,2);assert.equal(prompts,2,"Only an explicit new call can send another prompt");
 } finally {await adapter.close();}
 assert.equal(closes,2);
});

for (const outcome of ["persistent", "rejected", "missing", "cancelled", "cancelled-cleanup", "replacement-startup"] as const)
test(`catalog reconnection is bounded, cancellation-safe and metadata-only: ${outcome}`, async () => {
 const f=fixture(),controller=new AbortController();let starts=0,closes=0,lookups=0;
 const bootstrap=async(selected?:string,workspace?:string,_signal?:AbortSignal,research=false)=>{
  assert.equal(selected,"openai/fixture");assert.equal(workspace,"fixture");assert.equal(research,false);
  const number=++starts;
  if(number===2&&outcome==="replacement-startup")throw new Error("Owned startup failed");
  return {directory:"fixture",close:async()=>{closes++;if(outcome==="cancelled-cleanup")controller.abort(new Error("Stopped during cleanup"));},client:{
   provider:{list:async()=>{
    lookups++;
    if(outcome==="cancelled")controller.abort(new Error("Stopped during catalog"));
    if(outcome==="rejected")throw new Error("Catalog rejected");
    if(outcome==="missing")return {data:undefined};
    throw new ClientError("Transport",{detail:"private URL/token must not enter diagnostics"});
   }},
   session:{create:async()=>{assert.fail("Catalog recovery must never create a session on failure");},prompt:async()=>{assert.fail("No model prompt on catalog failure");}},
  }} as never;
 };
 const adapter=new OpenCodeDiscovery("fixture",bootstrap,10000);
 try {
  await assert.rejects(adapter.analyze(f.project,{context:f.context,signal:controller.signal,research:false,onSession:()=>{assert.fail("No session");},onTelemetry:()=>{},onResearch:()=>{},onProgress:()=>{}}),error=>{
   assert.ok(error instanceof Error);assert.ok(!error.message.includes("private URL/token"));
   if(outcome==="persistent")assert.match(error.message,/model catalog.*No model prompt was sent/);
   return true;
  });
  const reconnect=outcome==="persistent"||outcome==="replacement-startup";
  assert.equal(starts,reconnect?2:1);assert.equal(lookups,outcome==="persistent"?2:1);
  assert.equal(closes,outcome==="persistent"?2:1);
 }finally{await adapter.close();}
 assert.equal(closes,outcome==="persistent"?2:1,"Only owned processes are closed, exactly once");
});
