declare module "*/node_modules/react/jsx-runtime.js" {
  import type * as React from "react";
  export const Fragment: React.Fragment;
  export function jsx(type: React.ElementType, props: unknown, key?: React.Key): React.ReactElement;
  export function jsxs(type: React.ElementType, props: unknown, key?: React.Key): React.ReactElement;
}

declare module "*/node_modules/react/jsx-dev-runtime.js" {
  import type * as React from "react";
  export const Fragment: React.Fragment;
  export function jsxDEV(
    type: React.ElementType,
    props: unknown,
    key?: React.Key,
    isStaticChildren?: boolean,
    source?: unknown,
    self?: unknown,
  ): React.ReactElement;
}
