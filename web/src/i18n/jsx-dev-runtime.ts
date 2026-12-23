import { jsxDEV as realJsxDEV, Fragment } from "../../../node_modules/react/jsx-dev-runtime.js";
import { translateElement } from "./runtime";

export { Fragment };
export function jsxDEV(type: unknown, props: Record<string, unknown>, key?: unknown, isStaticChildren?: boolean, source?: unknown, self?: unknown) {
  return realJsxDEV(type as never, translateElement(type, props), key as never, isStaticChildren as never, source as never, self as never);
}
