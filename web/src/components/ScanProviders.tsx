import { createContext, useContext } from "react";
import type { Report } from "../../../src/shared/contracts";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { ProviderMark, useEndpoints } from "./provider-icons";

type Task = NonNullable<Report["execution"]>["tasks"][number];

const ScansContext = createContext<readonly Report[]>([]);
/** Makes the loaded scans available to a finding, which only knows its scan's id. */
export const ScansProvider = ScansContext.Provider;
export const useScan = (id: string) => useContext(ScansContext).find((scan) => scan.id === id);

/** A task records its actual model when it starts. Older reports without that
 * record can use the scan model unless a fallback makes attribution ambiguous. */
export function taskModel(scan: Report, task: Task) {
  if (task.provider && task.model) return {provider: task.provider as ProviderRef, model: task.model};
  if (scan.fallbackUsed) return null;
  const choice = scan.roleModels?.[task.role];
  return choice ?? {provider: (scan.provider ?? "openai") as ProviderRef, model: scan.model};
}

/** Every provider a scan used: its main one, each role's own, a used fallback, and what its tasks recorded. */
export function scanProviders(scan: Report): ProviderRef[] {
  return [...new Set([
    (scan.provider ?? "openai") as ProviderRef,
    ...Object.values(scan.roleModels ?? {}).flatMap((choice) => choice ? [choice.provider] : []),
    ...(scan.fallbackUsed && scan.fallback ? [scan.fallback.provider as ProviderRef] : []),
    ...(scan.execution?.tasks ?? []).flatMap((task) => task.provider ? [task.provider as ProviderRef] : []),
  ])];
}

/** The logos of every provider a scan used: grouped into one mark, or side by side in a row. */
export function ScanProviders({ scan, row = false }: { scan: Report; row?: boolean }) {
  const endpoints = useEndpoints();
  const providers = scanProviders(scan);
  return (
    <span className={row ? "logo-row" : "scan-provider-stack"} role="img" data-count={row ? undefined : providers.length > 3 ? "many" : providers.length} aria-label={providers.map((provider) => providerLabel(provider, endpoints)).join(", ")}>
      {providers.map((provider) => (
        <span className={row ? "logo-item" : "scan-provider-mark"} key={provider} title={providerLabel(provider, endpoints)}>
          <ProviderMark provider={provider} endpoints={endpoints} size={13} aria-hidden="true" />
        </span>
      ))}
    </span>
  );
}
