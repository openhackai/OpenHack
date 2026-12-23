import { jsx as realJsx, jsxs as realJsxs, Fragment } from "../../../node_modules/react/jsx-runtime.js";
import { translateElement } from "./runtime";

export { Fragment };
export function jsx(type: unknown, props: Record<string, unknown>, key?: unknown) {
  return realJsx(type as never, translateElement(type, props), key as never);
}
export function jsxs(type: unknown, props: Record<string, unknown>, key?: unknown) {
  return realJsxs(type as never, translateElement(type, props), key as never);
}
