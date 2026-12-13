import { access, readFile, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { EditorInventory, FindingRecord, SourceEditor } from "../shared/contracts";

const exec = promisify(execFile);
type Style = "goto" | "position" | "line" | "plus";
interface Adapter { id: string; name: string; command: string; bundle?: string; bin?: string; style: Style; desktop?: string[] }
const adapters: Adapter[] = [
  { id: "cursor", name: "Cursor", command: "cursor", bundle: "com.todesktop.230313mzl4w4u92", bin: "Resources/app/bin/cursor", style: "goto" },
  { id: "zed", name: "Zed", command: "zed", bundle: "dev.zed.Zed", bin: "MacOS/cli", desktop: ["dev.zed.Zed"], style: "position" },
  { id: "vscode", name: "Visual Studio Code", command: "code", bundle: "com.microsoft.VSCode", bin: "Resources/app/bin/code", desktop: ["com.visualstudio.code"], style: "goto" },
  { id: "codium", name: "VSCodium", command: "codium", bundle: "com.vscodium", bin: "Resources/app/bin/codium", desktop: ["com.vscodium.codium"], style: "goto" },
  { id: "windsurf", name: "Windsurf", command: "windsurf", bundle: "com.exafunction.windsurf", bin: "Resources/app/bin/windsurf", style: "goto" },
  { id: "sublime", name: "Sublime Text", command: "subl", bundle: "com.sublimetext.4", bin: "SharedSupport/bin/subl", desktop: ["sublime_text", "com.sublimetext.three"], style: "position" },
  { id: "xcode", name: "Xcode", command: "xed", bundle: "com.apple.dt.Xcode", bin: "Developer/usr/bin/xed", style: "line" },
  { id: "idea", name: "IntelliJ IDEA", command: "idea", bundle: "com.jetbrains.intellij", bin: "MacOS/idea", desktop: ["jetbrains-idea", "com.jetbrains.IntelliJ-IDEA-Ultimate"], style: "line" },
  { id: "webstorm", name: "WebStorm", command: "webstorm", bundle: "com.jetbrains.WebStorm", bin: "MacOS/webstorm", desktop: ["jetbrains-webstorm", "com.jetbrains.WebStorm"], style: "line" },
  { id: "pycharm", name: "PyCharm", command: "pycharm", bundle: "com.jetbrains.pycharm", bin: "MacOS/pycharm", desktop: ["jetbrains-pycharm", "com.jetbrains.PyCharm-Professional"], style: "line" },
  { id: "kate", name: "Kate", command: "kate", desktop: ["org.kde.kate"], style: "line" },
  { id: "gedit", name: "gedit", command: "gedit", desktop: ["org.gnome.gedit"], style: "plus" },
];
type Installed = SourceEditor & { executable: string; prefix: string[]; adapter: Adapter; desktopId?: string };
type MacApp = { path: string; icon: string };

// Launch Services resolves bundle IDs even when an app was renamed or moved.
const macQuery = `ObjC.import("AppKit");
function run(ids) {
  const workspace = $.NSWorkspace.sharedWorkspace, apps = {};
  for (const id of ids) {
    const url = workspace.URLForApplicationWithBundleIdentifier(id);
    if (!url || !ObjC.unwrap(url.path)) continue;
    const path = ObjC.unwrap(url.path), image = workspace.iconForFile(path);
    const thumb = $.NSImage.alloc.initWithSize($.NSMakeSize(40,40));
    thumb.lockFocus;
    image.drawInRectFromRectOperationFraction($.NSMakeRect(0,0,40,40), $.NSZeroRect, 2, 1);
    thumb.unlockFocus;
    const png = $.NSBitmapImageRep.imageRepWithData(thumb.TIFFRepresentation).representationUsingTypeProperties(4,$.NSDictionary.dictionary);
    apps[id] = {path, icon:"data:image/png;base64," + ObjC.unwrap(png.base64EncodedStringWithOptions(0))};
  }
  let preferred;
  try {
    const type = $.NSClassFromString("UTType").typeWithIdentifier("public.plain-text");
    const url = workspace.URLForApplicationToOpenContentType(type);
    if (ObjC.unwrap(url.path)) preferred = ObjC.unwrap($.NSBundle.bundleWithURL(url).bundleIdentifier);
  } catch {}
  return JSON.stringify({apps, preferred});
}`;

function which(command: string) {
  // Relative PATH entries depend on the project from which the dashboard started.
  const path = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
  return Bun.which(command, { PATH: path }) ?? undefined;
}

async function executable(path: string) {
  try { await access(path, constants.X_OK); return (await stat(path)).isFile(); }
  catch { return false; }
}

async function installedIcon(file: string) {
  try {
    const mime = file.endsWith(".svg") ? "image/svg+xml" : file.endsWith(".png") ? "image/png" : undefined;
    if (!mime || (await stat(file)).size > 256 * 1024) return;
    return `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
  } catch { return; }
}

async function linuxDesktop(adapter: Adapter, dirs: string[]) {
  for (const dir of dirs) {
    for (const id of [...(adapter.desktop ?? []), adapter.id, adapter.command]) {
      const entry = await readFile(join(dir, "applications", id + ".desktop"), "utf8").catch(() => "");
      if (!entry) continue;
      const fields = entry.split(/^\[Desktop Entry\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
      const name = /^Icon=(.+)$/m.exec(fields)?.[1]?.trim();
      let icon = name && isAbsolute(name) ? await installedIcon(name) : undefined;
      if (!icon && name && /^[\w.-]+$/.test(name)) {
        for (const data of dirs) {
          for (const size of ["48x48","64x64","128x128","scalable","256x256"]) {
            icon = await installedIcon(join(data, "icons/hicolor", size, "apps", name + (size === "scalable" ? ".svg" : ".png")));
            if (icon) break;
          }
          icon ??= await installedIcon(join(data, "pixmaps", name + ".png"));
          if (icon) break;
        }
      }
      const flatpak = /^X-Flatpak=([\w.-]+)$/m.exec(fields)?.[1];
      const native = /^Exec=(?:"([^"]+)"|(\/[^\s]+))/m.exec(fields);
      return { id, icon, flatpak, binary: native?.[1] ?? native?.[2] };
    }
  }
}

async function discover() {
  let apps: Record<string, MacApp> = {}, preferred: string | undefined;
  const linux = process.platform === "linux";
  const dirs = [process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"),
    ...(process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share").split(":"),
    join(homedir(), ".local/share/flatpak/exports/share"), "/var/lib/flatpak/exports/share"].filter(isAbsolute);
  if (process.platform === "darwin") {
    try {
      const result = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", macQuery, ...adapters.flatMap(a => a.bundle ?? [])], { timeout: 4000, maxBuffer: 2 ** 20 });
      ({ apps, preferred } = JSON.parse(result.stdout));
    } catch { /* CLI detection still works without Launch Services. */ }
  } else if (linux) {
    const mime = which("xdg-mime");
    if (mime) preferred = await exec(mime, ["query","default","text/plain"], { timeout: 1500 })
      .then(result => result.stdout.trim().replace(/\.desktop$/, "")).catch(() => undefined);
  }
  const installed: Installed[] = [];
  for (const adapter of adapters) {
    const app = adapter.bundle ? apps[adapter.bundle] : undefined;
    const desktop = linux ? await linuxDesktop(adapter, dirs) : undefined;
    let binary = app && adapter.bin ? join(app.path, "Contents", adapter.bin) : undefined;
    if (!binary || !await executable(binary)) binary = adapter.id === "xcode" ? undefined : which(adapter.command);
    let prefix: string[] = [];
    if (!binary && desktop?.flatpak && desktop.flatpak === desktop.id) {
      binary = which("flatpak");
      prefix = ["run", desktop.flatpak];
    } else if (!binary && desktop?.binary && isAbsolute(desktop.binary)
      && [adapter.command, adapter.id, ...(adapter.desktop ?? [])].includes(basename(desktop.binary))
      && await executable(desktop.binary)) {
      binary = desktop.binary;
    }
    if (!binary || (process.platform === "win32" && /\.(cmd|bat)$/i.test(binary))) continue;
    installed.push({ id: adapter.id, name: adapter.name, icon: app?.icon ?? desktop?.icon, executable: binary, prefix, adapter, desktopId: desktop?.id });
  }
  installed.sort((a,b) => a.name.localeCompare(b.name));
  const configured = [process.env.VISUAL, process.env.EDITOR].flatMap(value => {
    if (!value) return [];
    const name = basename(value.trim().split(/\s+/)[0]!).toLowerCase();
    return installed.filter(app => app.adapter.command === name || app.id === name);
  });
  const automatic = configured[0] ?? installed.find(app => preferred && (app.adapter.bundle === preferred || app.desktopId === preferred)) ?? installed[0];
  return { installed, inventory: { editors: installed.map(({id,name,icon}) => ({id,name,icon})), automatic: automatic?.id ?? null } satisfies EditorInventory };
}

let cached: { until: number; result: ReturnType<typeof discover> } | undefined;
function catalog() {
  if (!cached || Date.now() >= cached.until) cached = { until: Date.now() + 30000, result: discover() };
  return cached.result;
}
export async function sourceEditors() { return (await catalog()).inventory; }

export function lineArguments(style: Style, file: string, line: number): string[] {
  if (style === "goto") return ["--goto", `${file}:${line}:1`];
  if (style === "line") return ["--line", String(line), file];
  if (style === "plus") return [`+${line}`, file];
  return [`${file}:${line}`];
}

export async function openFindingSource(finding: FindingRecord, selected?: string) {
  const { installed, inventory } = await catalog();
  const editor = installed.find(app => app.id === (selected ?? inventory.automatic));
  if (!editor) throw new Error("No matching source editor is available. Check Source editor in Settings.");
  const root = await realpath(finding.root);
  const file = await realpath(resolve(root, finding.file)).catch(() => undefined);
  const rel = file && relative(root, file);
  if (!file || !rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || !(await stat(file)).isFile()) {
    throw new Error("The cited file is no longer available inside the scanned project.");
  }
  const binary = await realpath(editor.executable);
  const binRel = relative(root, binary);
  if (binRel && !isAbsolute(binRel) && binRel !== ".." && !binRel.startsWith(".." + sep)) {
    throw new Error("The detected editor launcher is inside the scanned project. Choose another editor in Settings.");
  }
  const child = spawn(editor.executable, [...editor.prefix, ...lineArguments(editor.adapter.style, file, finding.line)], {
    cwd: homedir(), stdio: "ignore", detached: true, shell: false,
  });
  await new Promise<void>((ok, fail) => {
    child.once("error", () => fail(new Error("The editor could not start.")));
    child.once("spawn", () => {
      // CLI launchers exit after handing off. GUI binaries can stay open indefinitely.
      const timer = setTimeout(() => { child.unref(); ok(); }, 350);
      child.once("exit", code => { clearTimeout(timer); if (code === 0) ok(); else fail(new Error("The editor could not open this file.")); });
    });
  });
}
