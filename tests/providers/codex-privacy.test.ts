import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { inspectEvent } from "../../src/providers/cli-protocol";
import { runCli } from "../../src/providers/cli-process";
import { CodexClient, probeSubscriptionLogin } from "../../src/providers/subscription";

async function capture(fn:(lines:string[])=>Promise<void>) {
  const previous=process.env.OPENHACK_CODEX_DIAGNOSTICS, original=console.error, lines:string[]=[];
  process.env.OPENHACK_CODEX_DIAGNOSTICS="1";
  console.error=(...args:unknown[])=>{lines.push(args.map(String).join(" "));};
  try {await fn(lines);} finally {console.error=original; if(previous===undefined) delete process.env.OPENHACK_CODEX_DIAGNOSTICS; else process.env.OPENHACK_CODEX_DIAGNOSTICS=previous;}
}
const options=()=>({name:"test",prompt:"private-prompt",schema:z.object({answer:z.string()}),signal:new AbortController().signal,steps:0,onTool(){},onEvent(){},onUsage(){}});

test("fake status fields and numeric canaries never escape even in recognized messages",()=>{
  for(const type of ["error","turn.failed"] as const) for(const message of ["unexpected status 345 private-token", "unexpected status 456 private-token", "unexpected status 567 private-token", "unexpected status 429 Too Many Requests", "You've hit your usage limit. private-token-345"]) {
    const values:unknown[]=[];
    try {inspectEvent("codex",JSON.stringify({type,message,error:{message,status:345,status_code:456,http_status:567,code:"private-token",request_id:"private-token",prompt:"private-token",source:"private-token",target:"private-token"},status:345,status_code:456,http_status:567,code:"rate_limit_exceeded",request_id:"private-token"}),d=>values.push(d));} catch {}
    const text=JSON.stringify(values);
    for(const secret of ["private-token","345","456","567","429"]) expect(text).not.toContain(secret);
    expect(values).toHaveLength(1);
    expect(values[0]).toEqual({event:type,errorClass:message.startsWith("You've hit")?"usage_limit_hint":"unknown",classificationSource:message.startsWith("You've hit")?"message_heuristic":"unknown"});
  }
});

test("buffered fake errors are capped per invocation and all fields remain private",async()=>{
  await capture(async lines=>{
    const dir=await mkdtemp(join(tmpdir(),"codex-log-cap-"));
    try {
      const events=Array.from({length:12},(_,i)=>JSON.stringify({type:"error",message:`unexpected status ${[345,456,567][i%3]} private-token`,status:345,status_code:456,http_status:567,request_id:"private-token",prompt:"private-token",source:"private-token",target:"private-token"}));
      events.push(JSON.stringify({type:"turn.failed",error:{message:"private-token",status:345},secret:"private-token"}));
      const script=`#!/bin/sh\nif [ "$2" = login ]; then printf '%s\\n' 'Logged in using ChatGPT'; exit 0; fi\nprintf '%s\\n' '${events.join("\n")}'\nexec /bin/sleep 10\n`;
      await writeFile(join(dir,"codex"),script,{mode:0o700});
      const client=new CodexClient("test",undefined,{runner:request=>runCli({...request,env:{...request.env,PATH:`${dir}:/usr/bin:/bin`}})});
      await expect(client.run(options())).rejects.toThrow("Codex could not complete");
      expect(lines).toHaveLength(4);
      await expect(client.run(options())).rejects.toThrow("Codex could not complete");
      expect(lines).toHaveLength(8); // Each new CLI invocation gets its own cap.
      for(const line of lines) expect(line).toBe('openhack.codex.failure {"event":"error","errorClass":"unknown","classificationSource":"unknown"}');
      for(const secret of ["private-token","private-prompt","345","456","567"]) expect(lines.join(" ")).not.toContain(secret);
    } finally {await rm(dir,{recursive:true,force:true});}
  });
});

test("local startup, timeout, output cap, and exit diagnostics have only fixed stages",async()=>{
  await capture(async lines=>{
    const dir=await mkdtemp(join(tmpdir(),"codex-stage-"));
    try {
      const probe=async(timeoutMs:number)=>probeSubscriptionLogin("codex",{runner:request=>runCli({...request,cwd:dir,env:{PATH:dir},timeoutMs})});
      await probe(200);
      await writeFile(join(dir,"codex"),"#!/bin/sh\nexec /bin/sleep 10\n",{mode:0o700}); await probe(100);
      await writeFile(join(dir,"codex"),"#!/bin/sh\n" + JSON.stringify(Bun.which("python3")) + " -c 'import sys; sys.stderr.write(\"private-token-345\"*(1024*1024))'\n",{mode:0o700}); await probe(5000);
      const client=new CodexClient("test",undefined,{runner:async request=>request.args.includes("status") ? {stdout:"Logged in using ChatGPT",stderr:"",exitCode:0} : {stdout:"",stderr:"private-token-456",exitCode:567}});
      await expect(client.run(options())).rejects.toThrow("exited before completing");
      expect(lines).toEqual(['openhack.codex.failure {"stage":"startup"}','openhack.codex.failure {"stage":"timeout"}','openhack.codex.failure {"stage":"output_limit"}','openhack.codex.failure {"stage":"exit_nonzero"}']);
      for(const secret of ["private-token","345","456","567"]) expect(lines.join(" ")).not.toContain(secret);
    } finally {await rm(dir,{recursive:true,force:true});}
  });
});
