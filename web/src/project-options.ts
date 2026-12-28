/** Roots identify projects; labels distinguish equal folder names. */
export function projectOptions(records: readonly { root: string; project: string }[]) {
  const projects = [...new Map(records.map(record => [record.root, record.project])).entries()];
  return projects.map(([root, name]) => ({
    value: root,
    label: projects.some(([otherRoot, otherName]) => otherRoot !== root && otherName === name)
      ? `${name} (${root})` : name,
  })).sort((a, b) => a.label.localeCompare(b.label));
}

/** A short, stable tag for a folder path (FNV-1a). */
function pathTag(root: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < root.length; i++) hash = Math.imul(hash ^ root.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36).padStart(7, "0");
}

/**
 * Each project's name in the URL, by root: its folder name. When several folders share a name, the one
 * scanned first keeps it and the others add a tag, so a new project never changes an existing link.
 */
export function projectSlugs(records: readonly { root: string; project: string; startedAt: string }[]) {
  const first = new Map<string, { root: string; project: string; startedAt: string }>();
  for (const record of records) {
    const known = first.get(record.root);
    if (!known || record.startedAt < known.startedAt) first.set(record.root, record);
  }
  const slugs = new Map<string, string>(), taken = new Set<string>();
  for (const { root, project } of [...first.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.root.localeCompare(b.root))) {
    const name = project.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+|-+$/g, "") || "project";
    const slug = taken.has(name) ? `${name}-${pathTag(root)}` : name;
    taken.add(slug);
    slugs.set(root, slug);
  }
  return slugs;
}

export type ScanProject = { slug: string; name: string; root: string };

/** Global scan links have no root. Project links must match both the scan and its folder. */
export function scanForRoute<T extends { id: string; root: string }>(scans: readonly T[], id?: string, root?: string) {
  return scans.find(scan => scan.id === id && (root === undefined || scan.root === root));
}

export type ProjectTab = "overview" | "scans" | "settings";
/** "#/projects/<name>", its Scans and Settings, and one scan or finding inside it. */
export function projectHash(slug: string, tab: ProjectTab = "overview", scanId?: string, findingKey?: string) {
  const parts = ["projects", slug, ...(tab === "overview" ? [] : [tab]), ...(scanId ? [scanId] : []), ...(scanId && findingKey ? [findingKey] : [])];
  return `#/${parts.map(encodeURIComponent).join("/")}`;
}
