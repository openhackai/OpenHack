import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { CodexClient } from "../../src/providers/subscription";
import { inspectEvent, type CodexFailureDiagnostic } from "../../src/providers/cli-protocol";
import { runCli } from "../../src/providers/cli-process";

// Codex rust-v0.179.0 emits ErrorNotification as {type:"error",message},
// and terminal failures as {type:"turn.failed",error:{message}}.
// https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs
const schema = z.object({answer:z.string()});
const event = (value:unknown) => JSON.stringify(value);
const error = (message:string) => event({type:"error",message});
const failed = (message:string) => event({type:"turn.failed",error:{message}});
const completed = event({type:"turn.completed",usage:{input_tokens:1,output_tokens:1,cached_input_tokens:0}});
const answer = (value:unknown) => event({type:"item.completed",item:{type:"agent_message",text:JSON.stringify({response:{kind:"result",result:value}})}});
const quote = (s:string) => `'${s.replaceAll("'", "'\\''")}'`;
const print = (s:string) => `printf '%s' ${quote(s)}\n`;
const line = (s:string) => print(s + "\n");

async function fixture<T>(body:(dir:string)=>string, run:(client:CodexClient, dir:string, calls:number[])=>Promise<T>):Promise<T> {
  const dir=await mkdtemp(join(tmpdir(),"codex-v0179-"));
  const calls:number[]=[];
  try {
    await writeFile(join(dir,"codex"), `#!/bin/sh\nif [ "$2" = login ]; then printf '%s\\n' 'Logged in using ChatGPT'; exit 0; fi\n${body(dir)}`, {mode:0o700});
    const client=new CodexClient("fixture",undefined,{timeoutMs:3000,runner:async request=>{
      if (!request.args.includes("status")) calls.push(1);
      return runCli({...request,env:{...request.env,PATH:`${dir}:/usr/bin:/bin`}});
    }});
    return await run(client,dir,calls);
  } finally {await rm(dir,{recursive:true,force:true});}
}
function run(client:CodexClient, signal:AbortSignal=new AbortController().signal) {
  return client.run({name:"fixture",prompt:"synthetic prompt",schema,signal,steps:0,allowTools:false,onTool(){},onEvent(){},onUsage(){}});
}

describe("Codex 0.179.0 nonterminal JSONL errors",()=>{
  test("split reconnect warning and multiple errors may precede a valid completed turn",async()=>{
    await fixture(()=>{
      const first=error("Reconnecting... 2/5 (unexpected status 503 Service Unavailable)");
      return print(first.slice(0,12))+"/bin/sleep 0.08\n"+print(first.slice(12)+"\n")+line(error("retrying"))+line(answer({answer:"ok"}))+line(completed);
    },async(client,_dir,calls)=>{
      expect(await run(client)).toEqual({answer:"ok"});
      expect(calls).toEqual([1]);
    });
  });
  test("error followed by clean EOF without completion fails closed",async()=>{
    await fixture(()=>line(error("transient private-token")),async(client,_dir,calls)=>{
      const e=await run(client).catch(e=>e);
      expect(e.message).toContain("without completing");
      expect(e.message).not.toContain("private-token");
      expect(calls).toEqual([1]);
    });
  });
  test("terminal turn.failed immediately terminates the subprocess",async()=>{
    await fixture(dir=>line(error("reconnecting"))+line(failed("sensitive-token"))+`/bin/sleep 2\nprintf x > ${quote(join(dir,"must-not-exist"))}\n`,async(client,dir)=>{
      const start=Date.now();
      const e=await run(client).catch(e=>e);
      expect(e.message).toContain("Codex could not complete");
      expect(e.message).not.toContain("sensitive-token");
      expect(Date.now()-start).toBeLessThan(1800);
      await new Promise(resolve=>setTimeout(resolve,120));
      expect(await access(join(dir,"must-not-exist")).then(()=>true,()=>false)).toBe(false);
    });
  });
  test("a terminal failure without a trailing newline still fails",async()=>{
    await fixture(()=>print(failed("secret-final")),async(client)=>{
      const e=await run(client).catch(e=>e);
      expect(e.message).toContain("Codex could not complete");
      expect(e.message).not.toContain("secret-final");
    });
  });
  test("native tool actions and invalid structured result still fail after warning",async()=>{
    for (const [tail,expected] of [
      [line(event({type:"item.started",item:{type:"command_execution",command:"private-command"}})),"native tool"],
      [line(answer({answer:3}))+line(completed),"invalid scanner output"],
    ]) await fixture(()=>line(error("reconnecting"))+tail,async(client)=>{
      const e=await run(client).catch(e=>e);
      expect(e.message).toContain(expected);
      expect(e.message).not.toContain("private-command");
    });
  });
  test("a post-completion error cannot turn a stale answer into success",async()=>{
    await fixture(()=>line(answer({answer:"ok"}))+line(completed)+print(error("late failure")),async(client)=>{
      await expect(run(client)).rejects.toThrow("without completing");
    });
  });
  test("nonzero exit, startup failure, timeout, and cancellation remain failures",async()=>{
    await fixture(()=>line(error("secret-value"))+"exit 7\n",async(client)=>{
      const e=await run(client).catch(e=>e); expect(e.message).toContain("exited before completing"); expect(e.message).not.toContain("secret-value");
    });
    const absent=await mkdtemp(join(tmpdir(),"codex-absent-"));
    try {await expect(runCli({command:"codex",args:[],cwd:absent,env:{PATH:absent},signal:new AbortController().signal})).rejects.toThrow("could not start");}
    finally {await rm(absent,{recursive:true,force:true});}
    const dir=await mkdtemp(join(tmpdir(),"codex-timeout-"));
    try {
      await writeFile(join(dir,"codex"),"#!/bin/sh\nexec /bin/sleep 10\n",{mode:0o700});
      await expect(runCli({command:"codex",args:[],cwd:dir,env:{PATH:dir},signal:new AbortController().signal,timeoutMs:100})).rejects.toThrow("timed out");
      const controller=new AbortController(); setTimeout(()=>controller.abort(),100);
      await expect(runCli({command:"codex",args:[],cwd:dir,env:{PATH:dir},signal:controller.signal})).rejects.toThrow("cancelled");
    } finally {await rm(dir,{recursive:true,force:true});}
  });
  test("combined output cap remains enforced",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"codex-cap-"));
    try {
      await writeFile(join(dir,"codex"),"#!/bin/sh\n" + JSON.stringify(Bun.which("python3")) + " -c 'import sys; sys.stdout.write(\"x\"*(9*1024*1024))'\n",{mode:0o700});
      await expect(runCli({command:"codex",args:[],cwd:dir,env:{PATH:dir},signal:new AbortController().signal,timeoutMs:5000})).rejects.toThrow("output exceeded");
    } finally {await rm(dir,{recursive:true,force:true});}
  });
});

describe("fixed and heuristic-only diagnostic metadata",()=>{
  function get(value:unknown) {let d:CodexFailureDiagnostic|undefined; try{inspectEvent("codex",event(value),v=>{d=v;});}catch{} return d;}
  test("labels 401, 503, usage and rate limit with provenance",()=>{
    for (const [message,kind] of [
      ["unexpected status 401 Unauthorized","authentication_hint"],
      ["Reconnecting... 2/5 (unexpected status 503 Service Unavailable)","server_error_hint"],
      ["You've hit your usage limit. Try later.","usage_limit_hint"],
      ["Rate limit exceeded.","rate_limit_hint"],
      ["You exceeded your current quota, try later.","quota_hint"],
    ] as const) expect(get({type:"error",message})).toEqual({event:"error",errorClass:kind,classificationSource:"message_heuristic"});
  });
  test("ignores embedded source, prompt, token and arbitrary digits; only failure events produce diagnostics",()=>{
    const secret="private-token-prompt-source";
    for(const message of [`${secret} unexpected status 401`, `prompt: unexpected status 503 ${secret}`, `source line 429 ${secret}`]) {
      const d=get({type:"error",message,token:secret,request_id:secret});
      expect(d).toEqual({event:"error",errorClass:"unknown",classificationSource:"unknown"});
      expect(JSON.stringify(d)).not.toContain(secret);
    }
    expect(get({type:"item.completed",item:{type:"error",message:"unexpected status 401"}})).toBeUndefined();
  });
});
