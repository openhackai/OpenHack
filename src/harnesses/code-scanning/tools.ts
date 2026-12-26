import { z } from "zod";

const sourceString = z.string().max(12000);
const sourceOffset = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const sourceLine = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** One source of truth for direct-provider callbacks and typed CLI requests. */
export const scanToolArgumentSchemas = {
  graph_neighbors: z.object({path: sourceString, offset: sourceOffset}).strict(),
  list_files: z.object({contains: sourceString, offset: sourceOffset}).strict(),
  read_file: z.object({path: sourceString, start: sourceLine}).strict(),
  search: z.object({query: sourceString, pathContains: sourceString}).strict(),
} as const;
export type ScanToolName = keyof typeof scanToolArgumentSchemas;
export const scanToolCallSchema = z.discriminatedUnion("name", [
  z.object({name: z.literal("graph_neighbors"), args: scanToolArgumentSchemas.graph_neighbors}).strict(),
  z.object({name: z.literal("list_files"), args: scanToolArgumentSchemas.list_files}).strict(),
  z.object({name: z.literal("read_file"), args: scanToolArgumentSchemas.read_file}).strict(),
  z.object({name: z.literal("search"), args: scanToolArgumentSchemas.search}).strict(),
]);
export type ScanToolCall = z.infer<typeof scanToolCallSchema>;

function tool(name: ScanToolName, description: string) {
  const schema = z.toJSONSchema(scanToolArgumentSchemas[name]);
  // Preserve the existing provider-compatible primitive signatures. The complete
  // constraints are enforced locally and in the CLI's structured-output schema.
  const properties = Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, {type: typeof value === "object" ? value.type : undefined}]));
  return {name, description, parameters: {type: "object", properties, required: Object.keys(properties), additionalProperties: false}};
}
/** The only source-navigation capabilities exposed by scanner providers. */
export const scanTools = [
  tool("graph_neighbors", "Page through static imports and callers of a source file, with route-handler leads. Verify leads in source."),
  tool("list_files", "List source snapshot paths, 150 per page. Use empty contains for all."),
  tool("read_file", "Read up to 160 lines from an exact relative path, starting at a 1-based line."),
  tool("search", "Search a literal case-insensitive string. Empty pathContains searches all files."),
];

// Provider-side schemas do not replace validation at the execution boundary.
export function parseScanToolArguments(name: string, input: unknown): Record<string, unknown> {
  if (!Object.hasOwn(scanToolArgumentSchemas, name)) throw new Error("Invalid source tool request.");
  const result = scanToolArgumentSchemas[name as ScanToolName].safeParse(input);
  if (!result.success) throw new Error("Invalid source tool arguments.");
  return result.data;
}

/** A provider-facing tool: name, description and a strict object schema of required primitives. */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}
export interface ToolCall { name: string; args: Record<string, unknown> }
type ToolArgs = z.ZodObject<z.ZodRawShape>;
/**
 * The tools an agent may call, for every provider: definitions for the API
 * providers, a strict `{name, args}` union for the CLI response envelope, and
 * the full schemas enforced at the execution boundary.
 */
export interface ToolSet {
  definitions: ToolDefinition[];
  callSchema: z.ZodType<ToolCall>;
  argumentSchema(name: string): ToolArgs | undefined;
  parse(name: string, input: unknown): Record<string, unknown>;
}

/** The scan's read-only source tools, exactly as every provider has always sent them. */
export const scanToolSet: ToolSet = {
  definitions: scanTools as ToolDefinition[],
  callSchema: scanToolCallSchema as z.ZodType<ToolCall>,
  argumentSchema: name => Object.hasOwn(scanToolArgumentSchemas, name) ? scanToolArgumentSchemas[name as ScanToolName] as unknown as ToolArgs : undefined,
  parse: parseScanToolArguments,
};

/**
 * A tool set from strict Zod object schemas. Every argument must be required
 * (use "" or 0 for "none") so the same schema works with strict function
 * calling on OpenAI, Anthropic and Chat Completions endpoints and with the CLI
 * envelope. Providers see each field's type, enum and description; ranges and
 * lengths are enforced locally.
 */
export function createToolSet(specs: { name: string; description: string; args: ToolArgs }[]): ToolSet {
  if (!specs.length) throw new Error("A tool set needs at least one tool.");
  const byName = new Map(specs.map(spec => [spec.name, spec.args.strict()]));
  if (byName.size !== specs.length) throw new Error("Tool names must be unique.");
  const definitions = specs.map(spec => {
    const schema = z.toJSONSchema(spec.args) as { properties?: Record<string, Record<string, unknown>> };
    const properties = Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, {
      type: value.type,
      ...(Array.isArray(value.enum) ? { enum: value.enum } : {}),
      ...(typeof value.description === "string" ? { description: value.description } : {}),
    }]));
    return { name: spec.name, description: spec.description, parameters: { type: "object" as const, properties, required: Object.keys(properties), additionalProperties: false as const } };
  });
  const variants = specs.map(spec => z.object({ name: z.literal(spec.name), args: byName.get(spec.name)! }).strict());
  const callSchema = z.discriminatedUnion("name", variants as unknown as [typeof variants[number], ...typeof variants]) as unknown as z.ZodType<ToolCall>;
  return {
    definitions,
    callSchema,
    argumentSchema: name => byName.get(name),
    parse(name, input) {
      const schema = byName.get(name);
      if (!schema) throw new Error(`Unknown tool ${name}.`);
      const result = schema.safeParse(input);
      if (!result.success) throw new Error(`Invalid arguments for ${name}: ${result.error.issues.slice(0, 3).map(issue => `${issue.path.join(".") || "args"} ${issue.message}`).join("; ")}`);
      return result.data;
    },
  };
}
