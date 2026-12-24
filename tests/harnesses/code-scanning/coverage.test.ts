import { reviewed, withReviews } from "./review-fixture";
import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inventory } from "../../../src/harnesses/code-scanning/project";
import { planSource, coverageSummary } from "../../../src/harnesses/code-scanning/coverage";
import { canonicalizeEvidence, confirmationGap, newReport, scan } from "../../../src/harnesses/code-scanning/scanner";
import { Store } from "../../../src/harnesses/code-scanning/store";
import { OpenAIClient, type AgentClient, type AgentOptions } from "../../../src/harnesses/code-scanning/openai";
import { normalizeSavedOutcome, shouldAutoResume } from "../../../src/harnesses/code-scanning/outcome";
const recon = { overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: [] };

test("confirmation requires actionable severity consensus", () => {
  const verdict = (severity: "critical" | "high" | "medium" | "low", value: "validated" | "rejected" | "uncertain" = "validated") => ({verdict:value, severity, reason:"Fixture"});
  expect(confirmationGap(verdict("high"), verdict("high"), verdict("high"))).toBeUndefined();
  expect(confirmationGap(verdict("high"), verdict("medium"), verdict("high"))).toContain("severity");
  expect(confirmationGap(verdict("low"), verdict("low"), verdict("low"))).toContain("low");
  expect(confirmationGap(verdict("high", "rejected"), verdict("high"), verdict("high"))).toContain("disagree");
});

test("evidence anchoring repairs only a unique exact source block", () => {
  const source = "first\n  const bounded = await response.text();\nif (bounded.length > limit) throw new Error();\nlast";
  const project = {root: "/fixture", files: new Map([["app.ts", source]]), bytes: source.length, skipped: 0, limited: false, omissions: [], readFiles: new Set<string>()};
  const candidate = {title: "Late size check", severity: "medium" as const, cwe: "CWE-400", file: "app.ts", line: 1, endLine: 2, summary: "fixture", evidence: "const bounded = await response.text();\nif (bounded.length > limit) throw new Error();", dataFlow: "fixture", impact: "fixture", remediation: "fixture"};
  expect(canonicalizeEvidence(candidate, project)).toMatchObject({line: 2, endLine: 3, evidence: "  const bounded = await response.text();\nif (bounded.length > limit) throw new Error();"});
  const ambiguous = {...candidate, evidence: "last", line: 1, endLine: 1};
  project.files.set("app.ts", `${source}\nlast`);
  expect(canonicalizeEvidence(ambiguous, project)).toEqual(ambiguous);
});

test("primary imports do not consume related-source excerpt slots", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-related-source-"));
  try {
    // The first assignment contains entry, primary, and the four filler files.
    const imports = ["b-primary", "z-one", "z-two", "z-three", "z-four"];
    const files = [...imports, "filler-a", "filler-b", "filler-c", "filler-d"];
    for (const file of files) {
      await writeFile(join(root, file + ".ts"), "export default " + JSON.stringify(file) + ";");
    }
    await writeFile(join(root, "a-entry.ts"), imports.map((file, i) =>
      `import dep${i} from "./${file}";`).join("\n"));

    const prompts: string[] = [];
    const client: AgentClient = { async run<T>(options: AgentOptions<T>) {
      if (options.prompt.includes("SOURCE a-entry.ts · lines") && options.prompt.includes("Bounded related-source context")) {
        prompts.push(options.prompt);
      }
      return options.schema.parse(withReviews(options.name === "Recon" ? recon : {findings: []}, options.prompt));
    }};
    const report = newReport(root, "test");
    await scan({report, store: new Store(root, join(root, ".openhack")), client, steps: 2, signal: AbortSignal.timeout(5000), onChange() {}});
    expect(report.state).toBe("complete");
    expect(prompts.length).toBeGreaterThan(0);
    for (const prompt of prompts) {
      expect(prompt).toContain("SOURCE b-primary.ts · lines");
      const excerpts = [...prompt.matchAll(/^RELATED TO a-entry\.ts: imports (.+)\n1: (.+)$/gm)];
      expect(excerpts.map(match => [match[1], match[2]])).toEqual([
        ["z-four.ts", 'export default "z-four";'],
        ["z-one.ts", 'export default "z-one";'],
        ["z-three.ts", 'export default "z-three";'],
      ]);
    }
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test("large repository includes manifests and assigns every source byte, including late files", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-coverage-"));
  try {
    const body = "// filler\n".repeat(850);
    await Promise.all(Array.from({length: 1147}, (_, i) => writeFile(join(root, `file-${String(i).padStart(4,"0")}.ts`), body)));
    await writeFile(join(root, "package.json"), '{"name":"large-fixture"}');
    const project = await inventory(root);
    expect(project.bytes).toBeGreaterThan(8_000_000); expect(project.limited).toBe(false);
    expect(project.files.size).toBe(1148); expect(project.files.has("package.json")).toBe(true);
    const plan = planSource(project), segments = plan.flat();
    expect(plan.length).toBeGreaterThan(6);
    for (const [path, source] of project.files) {
      const parts = segments.filter(s => s.path === path).sort((a,b)=>a.from-b.from);
      expect(parts[0]!.from).toBe(0); expect(parts.at(-1)!.to).toBe(source.length);
      for (let i=1;i<parts.length;i++) expect(parts[i]!.from).toBe(parts[i-1]!.to);
    }
    expect(plan[0]![0]!.path).toBe("package.json");
    const report = newReport(root,"test"), supplied = new Set<string>();
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      await o.beforeRequest?.();
      for (const match of o.prompt.matchAll(/^SOURCE (.+) · lines /gm)) supplied.add(match[1]!);
      o.onFinish?.("completed");
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:8,workers:4,signal:AbortSignal.timeout(15000),onChange(){}});
    expect(report.state).toBe("complete"); expect(supplied.size).toBe(1148);
    expect(supplied.has("file-1146.ts")).toBe(true); expect(report.readFiles.length).toBe(1148);
    expect(coverageSummary(report).completed).toBe(plan.length);
  } finally { await rm(root,{recursive:true,force:true}); }
}, 20000);

test("a structured result on the final round is complete", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-limit-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const limited = true;
    const transport = async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const output = limited && body.tools && !body.input.some((i:any)=>i.type === "function_call_output")
        ? [{type:"function_call",name:"list_files",arguments:'{"contains":"","offset":0}',call_id:"c"}]
        : [{type:"message",content:[{type:"output_text",text:JSON.stringify(withReviews(body.text.format.name === "Recon" ? recon : {findings:[]}, body.input[0].content))}]}];
      return Response.json({status:"completed",output});
    };
    const report=newReport(root,"test"),store=new Store(root, join(root, ".openhack")),client=new OpenAIClient("test","test","http://test.invalid",transport);
    await scan({report,store,client,steps:1,signal:new AbortController().signal,onChange(){}});
    expect(report.state).toBe("complete"); expect(coverageSummary(report).limited).toBe(0);
    expect(report.findings).toEqual([]);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("literal control characters in UTF-8 source do not hide files; minified bundles are excluded", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-source-"));
  try {
    await writeFile(join(root,"escape.ts"),"export const sanitize = (s) => s.replace(/\u0000/g, '');");
    await writeFile(join(root,"vendor.min.mjs"),"x".repeat(300000));
    await writeFile(join(root,"binary.ts"),Buffer.alloc(200,0));
    const p=await inventory(root);
    expect(p.files.has("escape.ts")).toBe(true); expect(p.files.has("vendor.min.mjs")).toBe(false);
    expect(p.omissions).toEqual([{path:"binary.ts",reason:"Binary source"}]);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("coordinator assigns focused recovery agents and stops when recovery makes no progress", async () => {
  for (const recover of [true,false]) {
    const root=await mkdtemp(join(tmpdir(),"openhack-recovery-"));
    try {
      await writeFile(join(root,"app.ts"),"export const safe = true;");
      const report=newReport(root,"test");
      const client:AgentClient={async run<T>(o:AgentOptions<T>){
        await o.beforeRequest?.(); o.onFinish?.("completed");
        if(o.name==="Recon")return o.schema.parse(recon);
        const reviews=reviewed(o.prompt).map(r=>({...r,status:recover && o.name.startsWith("Recover ")?"reviewed":"unreviewed",reason:"Need to trace a guard"}));
        return o.schema.parse({findings:[],reviews});
      }};
      await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
      const e=report.execution!;
      expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
      expect(e.tasks.filter(t=>t.role==="research").length).toBe(6);
      expect(report.state).toBe(recover?"complete":"partial");
      expect(coverageSummary(report).planned).toBe(3);
      expect(coverageSummary(report).completed).toBe(recover ? 3 : 0);
      expect(e.events.some(ev=>ev.actor==="coordinator" && ev.text.includes("recovery agents"))).toBe(true);
      if(recover)expect(e.tasks.filter(t=>t.recovered).length).toBe(3);
    } finally {await rm(root,{recursive:true,force:true});}
  }
});

test("a reviewed segment that describes an unfiled defect gets a recovery agent that files it", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-unfiled-"));
  try {
    await writeFile(join(root,"orders.ts"),"export async function GET(id: string) {\n  return db.order.findUnique({ where: { id } });\n}\n");
    const report=newReport(root,"test");
    const prompts: Record<string,string[]>={};
    const finding={title:"Any user can read any order",severity:"critical",cwe:"CWE-639",file:"orders.ts",line:2,endLine:2,
      evidence:"return db.order.findUnique({ where: { id } });",summary:"No ownership check",dataFlow:"id from URL to findUnique",impact:"Read any order",remediation:"Scope by owner"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      (prompts[o.name.split(" ")[0]!] ??= []).push(o.prompt);
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover "))return o.schema.parse({findings:[finding],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported"}))});
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"validated",severity:"critical",reason:"Fixture"});
      return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"unreported",reason:"GET returns any order by ID without an ownership check."}))});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    const recovery=e.tasks.filter(t=>t.recoveryOf);
    const parents=e.tasks.filter(t=>t.role==="research" && !t.recoveryOf);
    expect(recovery.length).toBe(parents.length);
    for(const t of recovery){
      expect(t.instruction).toContain("did not report it as a finding");
      expect(t.instruction).toContain("without an ownership check");
    }
    expect(parents.every(t=>t.recovered && t.state==="complete")).toBe(true);
    expect(e.events.some(ev=>ev.text.includes("1 described defect(s) were not filed"))).toBe(true);
    expect(report.findings.map(f=>[f.title,f.severity,f.validation])).toEqual([["Any user can read any order","critical","validated"]]);
    expect(report.state).toBe("complete");
    // Every agent that rates severity gets the same rubric; the proof-of-concept agent rates nothing.
    const graded=Object.entries(prompts).filter(([name])=>name!=="Recon" && name!=="Proof");
    expect(graded.map(([name])=>name)).toEqual(expect.arrayContaining(["Recover","Advocacy","Validation","Judgment"]));
    expect(graded.length).toBeGreaterThan(4);
    for(const [,list] of graded) expect(list.every(p=>p.includes("Severity rubric. critical:"))).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("recovery replaces a parent budget warning with the remaining source blocker", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-recovery-summary-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const report=newReport(root,"test");
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.();
      if(o.name==="Recon"){o.onFinish?.("completed");return o.schema.parse(recon);}
      const recovery=o.name.startsWith("Recover ");
      o.onFinish?.(recovery?"completed":"tool_limit");
      return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,status:"unreviewed",reason:"Required authorization module is absent"}))});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    expect(report.state).toBe("partial");
    expect(coverageSummary(report).limited).toBe(3);
    expect(report.error).toContain("3 agent(s) left source objectives unreviewed");
    expect(report.error).not.toContain("tool-round limit");
  } finally {await rm(root,{recursive:true,force:true});}
});

test("omitted review entries retry the same assignment instead of stopping the scan", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-retry-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover "))throw new Error("No recovery agent should be needed for an omitted review entry.");
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      return o.schema.parse({findings:[],reviews:attempt===1?[]:reviewed(o.prompt)});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf)).toEqual([]);
    expect(e.tasks.filter(t=>t.role==="research").every(t=>t.state==="complete")).toBe(true);
    expect(e.events.some(ev=>ev.actor!=="coordinator" && ev.text.includes("omitted or duplicated review entries") && ev.text.includes("retrying"))).toBe(true);
    expect(coverageSummary(report).completed).toBe(3);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("omitted review entries stop retrying and fall back to recovery", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-retry-limit-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const report=newReport(root,"test"); let researchCalls=0;
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      researchCalls++;
      return o.schema.parse({findings:[],reviews:[]});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("partial");
    expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
    // Three original assignments, each retried three times, then one recovery per assignment with the same bound.
    expect(researchCalls).toBe(3 * 4 * 2);
    expect(e.events.filter(ev=>ev.text.includes("retrying this assignment")).length).toBe(3 * 3 * 2);
    expect(coverageSummary(report).reasons.join(" ")).toContain("3 agent(s) left source objectives unreviewed");
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a partially omitted review response retries and completes every objective", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-partial-"));
  try {
    await writeFile(join(root,"a.ts"),"export const a = true;");
    await writeFile(join(root,"b.ts"),"export const b = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover "))throw new Error("No recovery agent should be needed.");
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      expect(reviews.length).toBe(2);
      return o.schema.parse({findings:[],reviews:attempt===1?reviews.slice(0,1):reviews});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf)).toEqual([]);
    expect(e.tasks.filter(t=>t.role==="research").every(t=>t.state==="complete" && t.reviews?.length===2)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("unknown or duplicate review keys are retried as omitted reviews", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-keys-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover "))throw new Error("No recovery agent should be needed.");
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      const first=o.name.startsWith("Access")?[{...reviews[0]!,key:"not-assigned.ts@0:1"}]
        :o.name.startsWith("Input")?[...reviews,...reviews]:[];
      return o.schema.parse({findings:[],reviews:attempt===1?first:reviews});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf)).toEqual([]);
    expect(e.events.filter(ev=>ev.text.includes("omitted or duplicated review entries")).length).toBe(3);
    expect(e.tasks.filter(t=>t.role==="research").every(t=>t.reviews?.length===1)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("retrying an omitted review response keeps findings reported in the first attempt", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-findings-"));
  try {
    await writeFile(join(root,"orders.ts"),"export async function GET(id: string) {\n  return db.order.findUnique({ where: { id } });\n}\n");
    const report=newReport(root,"test"), attempts=new Map<string,number>();
    const finding={title:"Unchecked order lookup",severity:"medium" as const,cwe:"CWE-639",file:"orders.ts",line:2,endLine:2,
      evidence:"return db.order.findUnique({ where: { id } });",summary:"No ownership check",dataFlow:"id to findUnique",impact:"Read an order",remediation:"Scope by owner"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"rejected",severity:"medium",reason:"Fixture"});
      if(o.name.startsWith("Recover "))throw new Error("No recovery agent should be needed.");
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      return o.schema.parse({findings:[finding],reviews:attempt===1?[]:reviewed(o.prompt).map(r=>({...r,defect:"reported"}))});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!, research=e.tasks.filter(t=>t.role==="research");
    expect(report.state).toBe("complete");
    expect(report.findings).toHaveLength(1);
    expect(research.length).toBe(3);
    for(const task of research){
      expect(task.state).toBe("complete");
      expect(task.findingIds).toHaveLength(1);
      expect(task.reviews).toHaveLength(1);
    }
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a defect described before an omitted review retry is carried into recovery", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-defect-"));
  try {
    await writeFile(join(root,"a.ts"),"export const a = true;");
    await writeFile(join(root,"b.ts"),"export const b = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>(), recoverPrompts:string[]=[];
    const earlierReason="The a.ts review described a missing authorization guard.";
    const finding={title:"Missing authorization guard",severity:"medium" as const,cwe:"CWE-862",file:"a.ts",line:1,endLine:1,
      evidence:"export const a = true;",summary:"No guard",dataFlow:"a.ts entry",impact:"Unauthorized access",remediation:"Add a guard"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover ")){
        recoverPrompts.push(o.prompt);
        return o.schema.parse({findings:[finding],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported"}))});
      }
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"rejected",severity:"medium",reason:"Fixture"});
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      expect(reviews.length).toBe(2);
      if(attempt===1)return o.schema.parse({findings:[],reviews:[{...reviews[0]!,defect:"unreported",reason:earlierReason}]});
      expect(o.prompt).toContain(earlierReason);
      return o.schema.parse({findings:[],reviews:reviews.map((r,i)=>({...r,defect:"none",outstanding:i===0?"unreported":"none"}))});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
    expect(recoverPrompts.length).toBe(3);
    for(const prompt of recoverPrompts)expect(prompt).toContain(earlierReason);
    expect(report.findings.map(f=>f.title)).toEqual(["Missing authorization guard"]);
    expect(e.events.some(ev=>ev.text.includes("1 described defect(s) were not filed"))).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("an earlier unreported defect is kept when a retry reports a different defect", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-different-defect-"));
  try {
    await writeFile(join(root,"a.ts"),"export const a = true;");
    await writeFile(join(root,"b.ts"),"export const b = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>(), recoverPrompts:string[]=[];
    const earlierReason="The a.ts review described a missing rate limit.";
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover ")){
        recoverPrompts.push(o.prompt);
        return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported"}))});
      }
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      expect(reviews.length).toBe(2);
      if(attempt===1)return o.schema.parse({findings:[],reviews:[{...reviews[0]!,defect:"unreported",reason:earlierReason}]});
      expect(o.prompt).toContain(earlierReason);
      return o.schema.parse({findings:[],reviews:reviews.map((r,i)=>({...r,defect:i===0?"reported":"none",outstanding:i===0?"unreported":"none",reason:i===0?"Reported a different defect in a.ts.":r.reason}))});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
    expect(recoverPrompts.length).toBe(3);
    for(const prompt of recoverPrompts)expect(prompt).toContain(earlierReason);
    expect(e.events.some(ev=>ev.text.includes("1 described defect(s) were not filed"))).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a normal retry can clear a carried defect once it reports it accounted for", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-accounted-retry-"));
  try {
    await writeFile(join(root,"a.ts"),"export const a = true;");
    await writeFile(join(root,"b.ts"),"export const b = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>(); let recoverCalls=0;
    const earlierReason="The a.ts review described a missing authorization guard.";
    const finding={title:"Missing authorization guard",severity:"medium" as const,cwe:"CWE-862",file:"a.ts",line:1,endLine:1,
      evidence:"export const a = true;",summary:"No guard",dataFlow:"a.ts entry",impact:"Unauthorized access",remediation:"Add a guard"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover ")){ recoverCalls++; return o.schema.parse({findings:[],reviews:reviewed(o.prompt)}); }
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"rejected",severity:"medium",reason:"Fixture"});
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      expect(reviews.length).toBe(2);
      if(attempt===1)return o.schema.parse({findings:[],reviews:[{...reviews[0]!,defect:"unreported",reason:earlierReason}]});
      expect(o.prompt).toContain(earlierReason);
      return o.schema.parse({findings:[finding],reviews:[
        {...reviews[0]!,defect:"reported",outstanding:"accounted",reason:"Filed the described defect."},
        {...reviews[1]!,defect:"none",outstanding:"none"},
      ]});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(recoverCalls).toBe(0);
    expect(e.tasks.filter(t=>t.recoveryOf)).toEqual([]);
    expect(e.tasks.filter(t=>t.role==="research").every(t=>t.state==="complete")).toBe(true);
    expect(report.findings.map(f=>f.title)).toEqual(["Missing authorization guard"]);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a resumed recovery can clear its earlier unreported defect by reporting it", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-resume-recovery-"));
  try {
    await writeFile(join(root,"orders.ts"),"export async function GET(id: string) {\n  return db.order.findUnique({ where: { id } });\n}\n");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    let recoveryReports=false;
    const finding={title:"Unchecked order lookup",severity:"medium" as const,cwe:"CWE-639",file:"orders.ts",line:2,endLine:2,
      evidence:"return db.order.findUnique({ where: { id } });",summary:"No ownership check",dataFlow:"id to findUnique",impact:"Read an order",remediation:"Scope by owner"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"rejected",severity:"medium",reason:"Fixture"});
      if(o.name.startsWith("Recover ")){
        if(recoveryReports)expect(o.prompt).toContain("Recovery described an unfiled defect.");
        return o.schema.parse(recoveryReports
          ?{findings:[finding],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported",outstanding:"accounted"}))}
          :{findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"unreported",reason:"Recovery described an unfiled defect."}))});
      }
      return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"unreported",reason:"Initial review described an unfiled defect."}))});
    }};
    const run=()=>scan({report,store,client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    await run();
    expect(report.state).toBe("partial");
    expect(report.execution!.tasks.filter(t=>t.recoveryOf && t.state==="limited").length).toBe(3);
    recoveryReports=true;
    await run();
    expect(report.state).toBe("complete");
    expect(report.execution!.tasks.filter(t=>t.recovered).length).toBe(3);
    expect(report.execution!.tasks.filter(t=>t.recoveryOf).every(t=>t.state==="complete" && t.reviews?.[0]?.defect==="reported")).toBe(true);
    expect(report.findings.map(f=>f.title)).toEqual(["Unchecked order lookup"]);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("duplicate review entries in a retry cannot hide an unreported defect", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-duplicate-retry-"));
  try {
    await writeFile(join(root,"a.ts"),"export const a = true;");
    await writeFile(join(root,"b.ts"),"export const b = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>(), recoverPrompts:string[]=[];
    const earlierReason="The duplicate a.ts review described a missing audit log.";
    const finding={title:"Missing audit log",severity:"medium" as const,cwe:"CWE-778",file:"a.ts",line:1,endLine:1,
      evidence:"export const a = true;",summary:"No audit log",dataFlow:"a.ts action",impact:"Missing audit trail",remediation:"Log the action"};
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover ")){
        recoverPrompts.push(o.prompt);
        return o.schema.parse({findings:[finding],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported"}))});
      }
      if(["Advocacy","Validation","Judgment"].includes(o.name))return o.schema.parse({verdict:"rejected",severity:"medium",reason:"Fixture"});
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      const reviews=reviewed(o.prompt);
      expect(reviews.length).toBe(2);
      if(attempt===1)return o.schema.parse({findings:[],reviews:[{...reviews[0]!,defect:"none",reason:"No defect found."}]});
      if(attempt===2)return o.schema.parse({findings:[],reviews:[
        {...reviews[0]!,defect:"unreported",reason:earlierReason},
        {...reviews[0]!,defect:"none",reason:"No defect found in the duplicate."},
        {...reviews[1]!,defect:"none"},
      ]});
      expect(o.prompt).toContain(earlierReason);
      return o.schema.parse({findings:[],reviews:[
        {...reviews[0]!,defect:"none",outstanding:"unreported"},
        {...reviews[1]!,defect:"none",outstanding:"none"},
      ]});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(e.events.filter(ev=>ev.text.includes("omitted or duplicated review entries")).length).toBeGreaterThan(0);
    expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
    expect(recoverPrompts.length).toBe(3);
    for(const prompt of recoverPrompts)expect(prompt).toContain(earlierReason);
    expect(report.state).toBe("complete");
    expect(report.findings.map(f=>f.title)).toEqual(["Missing audit log"]);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a resumed recovery cannot clear an earlier defect it did not account for", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-resume-other-defect-"));
  try {
    await writeFile(join(root,"orders.ts"),"export async function GET(id: string) {\n  return db.order.findUnique({ where: { id } });\n}\n");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    const earlierReason="Recovery described a missing rate limit.";
    let resumed=false, recoverPrompts=0;
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover ")){
        if(resumed){
          recoverPrompts++;
          expect(o.prompt).toContain(earlierReason);
          return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"reported",outstanding:"unreported",reason:"Reported a different defect."}))});
        }
        return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"unreported",reason:earlierReason}))});
      }
      return o.schema.parse({findings:[],reviews:reviewed(o.prompt).map(r=>({...r,defect:"unreported",reason:"Initial review described an unfiled defect."}))});
    }};
    const run=()=>scan({report,store,client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    await run();
    expect(report.state).toBe("partial");
    resumed=true;
    await run();
    expect(report.state).toBe("partial");
    expect(recoverPrompts).toBe(3);
    const recoveries=report.execution!.tasks.filter(t=>t.recoveryOf);
    expect(recoveries.every(t=>t.state==="limited" && t.reviews?.[0]?.defect==="unreported")).toBe(true);
    expect(recoveries.every(t=>t.reviews?.[0]?.reason.includes(earlierReason))).toBe(true);
    expect(report.execution!.tasks.filter(t=>t.recovered).length).toBe(0);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("recovery succeeds after an assignment exhausts its omitted-review retries", async () => {
  const root=await mkdtemp(join(tmpdir(),"openhack-review-recover-"));
  try {
    await writeFile(join(root,"app.ts"),"export const safe = true;");
    const report=newReport(root,"test"), attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      await o.beforeRequest?.(); o.onFinish?.("completed");
      if(o.name==="Recon")return o.schema.parse(recon);
      if(o.name.startsWith("Recover "))return o.schema.parse({findings:[],reviews:reviewed(o.prompt)});
      const attempt=(attempts.get(o.name)??0)+1; attempts.set(o.name,attempt);
      return o.schema.parse({findings:[],reviews:[]});
    }};
    await scan({report,store:new Store(root, join(root, ".openhack")),client,steps:2,workers:4,signal:AbortSignal.timeout(2000),onChange(){}});
    const e=report.execution!;
    expect(report.state).toBe("complete");
    expect(e.tasks.filter(t=>t.recoveryOf).length).toBe(3);
    expect(e.tasks.filter(t=>t.recovered).length).toBe(3);
    expect(e.tasks.filter(t=>t.role==="research" && !t.recoveryOf).every(t=>t.state==="complete" && t.recovered)).toBe(true);
    expect(coverageSummary(report).completed).toBe(3);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("an explicit model guardrail gets its own partial outcome without repeated automatic retries", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-model-guardrail-"));
  try {
    await writeFile(join(root, "app.ts"), "export const ready = true;\n");
    const report = newReport(root, "test");
    const client: AgentClient = {async run<T>(options: AgentOptions<T>) {
      await options.beforeRequest?.();
      options.onFinish?.("completed");
      if (options.name === "Recon") return options.schema.parse(recon);
      return options.schema.parse({findings: [], reviews: reviewed(options.prompt).map(review => ({
        ...review, status: "unreviewed", defect: "none",
        reason: "I cannot perform targeted vulnerability discovery against this application.",
      }))});
    }};
    await scan({report, store: new Store(root, join(root, ".openhack")), client,
      steps: 2, workers: 2, signal: AbortSignal.timeout(5000), onChange() {}});
    expect(report.state).toBe("partial");
    expect(report.phase).toBe("Model guardrail stopped source review");
    expect(coverageSummary(report).guardrail).toBeGreaterThan(0);
    expect(report.error).toContain("selected model declined");
    expect(report.error).not.toContain("I cannot perform");
    expect(shouldAutoResume(report)).toBe(false);
    expect(normalizeSavedOutcome({...report, phase: "Review stopped · incomplete coverage"}).phase)
      .toBe("Model guardrail stopped source review");
    for (const task of report.execution?.tasks ?? []) for (const review of task.reviews ?? []) {
      review.reason = "I cannot complete the security review because the tool-round limit was reached.";
    }
    expect(coverageSummary(report).guardrail).toBe(0);
    expect(shouldAutoResume(report)).toBe(true);
    for (const task of report.execution?.tasks ?? []) for (const review of task.reviews ?? []) {
      review.reason = "Security assessment not completed because files were unavailable.";
    }
    expect(coverageSummary(report).guardrail).toBe(0);
    for (const task of report.execution?.tasks ?? []) if (task.state === "limited") task.stopReason = "tool_limit";
    expect(coverageSummary(report).guardrail).toBe(0);
  } finally {await rm(root, {recursive: true, force: true});}
});

test("production entry points take priority over test files containing api/lib paths", async () => {
  const { sourcePriority } = await import("../../../src/harnesses/code-scanning/coverage");
  expect(sourcePriority("app/api/route.ts")).toBeLessThan(sourcePriority("__tests__/api/route.test.ts"));
  expect(sourcePriority("lib/auth.ts")).toBeLessThan(sourcePriority("docs/lib/auth.md"));
});

test("resume retains the saved source assignment plan", async () => {
  const root = await mkdtemp(join(tmpdir(),"openhack-fixed-plan-"));
  try {
    // Keep this fixture above the production packet bound so it still exercises
    // a failed second assignment after packet-size optimizations.
    for(let i=0;i<12;i++) await writeFile(join(root,`source-${i}.ts`),'// content\n'.repeat(1000));
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack")); let fail=true;
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      if(o.name.includes("2/") && fail)throw Error("retry fixture");
      return o.schema.parse(withReviews(o.name==="Recon"?recon:{findings:[]},o.prompt));
    }};
    const run=()=>scan({report,store,client,steps:2,workers:4,limits:{transientRetryDelayMs:0},signal:AbortSignal.timeout(2000),onChange(){}});
    await run();expect(report.state).toBe("partial");
    const first=report.execution!.tasks.find(t=>t.role==="research")!;
    first.segments!.reverse();const saved=JSON.stringify(first.segments);
    fail=false;await run();expect(report.state).toBe("complete");expect(JSON.stringify(first.segments)).toBe(saved);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a source review that fails a transient error is retried within the run and can still complete", async () => {
  const root = await mkdtemp(join(tmpdir(),"openhack-transient-"));
  try {
    for (let i=0;i<4;i++) await writeFile(join(root,`source-${i}.ts`),"export const safe = true;");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    const failures=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      // Each non-Recon task fails once with a non-rate-limit, non-deterministic error, then succeeds on retry.
      if(o.name!=="Recon"){ const n=failures.get(o.name)??0; if(n<1){failures.set(o.name,n+1); throw new Error("Subscription CLI request timed out.");}}
      return o.schema.parse(withReviews(o.name==="Recon"?recon:{findings:[]},o.prompt));
    }};
    await scan({report,store,client,steps:2,workers:4,limits:{transientRetryDelayMs:0},signal:AbortSignal.timeout(4000),onChange(){}});
    // Every review failed once but was re-queued and retried, so coverage is complete rather than partial.
    expect(report.state).toBe("complete");
    expect([...failures.values()].every(n=>n===1)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a review that keeps failing a retryable error is retried a bounded number of times, never an infinite loop", async () => {
  const root = await mkdtemp(join(tmpdir(),"openhack-transient-cap-"));
  try {
    for (let i=0;i<3;i++) await writeFile(join(root,`source-${i}.ts`),"export const safe = true;");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    const attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      if(o.name!=="Recon"){ attempts.set(o.name,(attempts.get(o.name)??0)+1); throw new Error("Subscription CLI request timed out."); }
      return o.schema.parse(withReviews(recon,o.prompt));
    }};
    await scan({report,store,client,steps:2,workers:4,limits:{transientRetryDelayMs:0},signal:AbortSignal.timeout(4000),onChange(){}});
    // Every review failed, so the scan ends failed; the point here is the retry count is bounded.
    expect(report.state).toBe("failed");
    // One initial try plus at most two retries: a persistent failure is bounded, never an infinite loop.
    expect(attempts.size).toBeGreaterThan(0);
    expect([...attempts.values()].every(n=>n<=3)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("an isolation or native-tool failure is never retried and fails the scan at once", async () => {
  const root = await mkdtemp(join(tmpdir(),"openhack-noretry-"));
  try {
    for (let i=0;i<2;i++) await writeFile(join(root,`source-${i}.ts`),"export const safe = true;");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    const attempts=new Map<string,number>();
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      if(o.name!=="Recon"){ attempts.set(o.name,(attempts.get(o.name)??0)+1); throw new Error("OpenCode attempted a native tool action. The scan was stopped."); }
      return o.schema.parse(withReviews(recon,o.prompt));
    }};
    await scan({report,store,client,steps:2,workers:4,limits:{transientRetryDelayMs:0},signal:AbortSignal.timeout(4000),onChange(){}});
    // A deterministic security stop is not retried: each such task runs exactly once.
    expect([...attempts.values()].every(n=>n===1)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});

test("a rate-limited review honors the provider's Retry-After and retries beyond the transient cap", async () => {
  const root = await mkdtemp(join(tmpdir(),"openhack-retryafter-"));
  try {
    for (let i=0;i<2;i++) await writeFile(join(root,`source-${i}.ts`),"export const safe = true;");
    const report=newReport(root,"test"), store=new Store(root, join(root, ".openhack"));
    const attempts=new Map<string,number>();
    // A rate-limit error carrying a tiny Retry-After (10ms): succeeds on the 5th try — past the transient cap of 2,
    // proving rate-limit retries are more patient and that the carried wait is accepted.
    class FakeRateLimit extends Error { retryAfterMs=10; constructor(){super("Provider rate limit or in-flight budget exceeded.");} }
    const client:AgentClient={async run<T>(o:AgentOptions<T>){
      if(o.name!=="Recon"){ const n=(attempts.get(o.name)??0)+1; attempts.set(o.name,n); if(n<5) throw new FakeRateLimit(); }
      return o.schema.parse(withReviews(o.name==="Recon"?recon:{findings:[]},o.prompt));
    }};
    await scan({report,store,client,steps:2,workers:4,signal:AbortSignal.timeout(8000),onChange(){}});
    expect(report.state).toBe("complete");
    // Each review was retried past the transient limit (5 tries), which only the rate-limit path allows.
    expect([...attempts.values()].some(n=>n>=5)).toBe(true);
  } finally {await rm(root,{recursive:true,force:true});}
});
