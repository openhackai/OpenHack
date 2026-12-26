const aliases: Record<string, string> = {
  tsx: "typescript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  vue: "xml", svelte: "xml", h: "c", hpp: "cpp", kts: "kotlin", gemfile: "ruby",
  procfile: "bash", toml: "ini", conf: "ini", config: "ini", gql: "graphql",
};

export function codeLanguage(path: string): string {
  const key = path.toLowerCase().split(/[/.]/).pop() ?? "";
  if (!/^[a-z0-9_+-]+$/.test(key)) return "";
  return Object.hasOwn(aliases, key) ? aliases[key]! : key;
}
