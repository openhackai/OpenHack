import { createContext, useContext, useId, type SVGProps } from "react";
import { customRefId, isCustomRef, providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { Monitor, Plug } from "./nucleo-icons";
import { brandMarks } from "./provider-brand-marks";
import { endpointBrand, isLocalUrl } from "../provider-presets";

/** The saved custom endpoints, so any provider mark or label can resolve a preset by base URL. */
export type EndpointInfo = { id: string; name: string; baseUrl: string };
const EndpointsContext = createContext<readonly EndpointInfo[]>([]);
/** Makes the saved custom endpoints available to ProviderMark and providerName below. */
export const EndpointsProvider = EndpointsContext.Provider;
export const useEndpoints = () => useContext(EndpointsContext);

/**
 * Official provider marks. Claude and Codex match company/app
 * public/assets/editor-logos (sourced from svgl.app); OpenAI and Anthropic
 * are the published brand marks; Morph is morphllm.com/favicon.svg in its
 * brand green, and Silk Compute is silkcompute.com/favicon.svg in its brand
 * orange. A custom endpoint uses the plug glyph.
 */
type Props = SVGProps<SVGSVGElement> & { size?: number };

function Mark({
  size = 16,
  viewBox,
  d,
  title,
  children,
  ...props
}: Props & { viewBox: string; d: string; title: string }) {
  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={size}
      fill="currentColor"
      fillRule="evenodd"
      role="img"
      aria-label={title}
      {...props}
      style={{ flexShrink: 0, ...props.style }}
    >
      {children}
      <path d={d} />
    </svg>
  );
}

const OPENAI =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";
const ANTHROPIC =
  "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z";
const AGY =
  "M12 2a10 10 0 1 1-10 10 10 10 0 0 1 10-10m0 2a8 8 0 1 0-8 8 8 8 0 0 0 8-8ZM8 16a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z";
const CLAUDE =
  "m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z";
const CODEX =
  "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z";

const MORPH =
  "M6.667 22.038C6.687 23.677 8.022 25 9.666 25h2.383c1.545 0 2.72 1.387 2.466 2.911-.201 1.205-1.244 2.089-2.466 2.089h-2.008c-1.466 0-2.718-1.06-2.959-2.507L6.666 25v-2.962zm4.965-22.038c1.371 0 2.554.93 2.895 2.234l.113.531c.34 1.305 1.523 2.235 2.894 2.235h1.598c1.371 0 2.554-.93 2.894-2.234l.114-.531C22.48.93 23.663 0 25.034 0h1.591c1.466 0 2.718 1.06 2.959 2.507l.048.287c.218 1.309 1.27 2.319 2.587 2.484l1.82.227c1.501.188 2.627 1.464 2.627 2.977v13.037c0 1.513-1.126 2.789-2.627 2.976l-1.82.228c-1.316.165-2.369 1.175-2.587 2.484l-.048.287c-.241 1.447-1.493 2.507-2.959 2.507h-2.008c-1.222 0-2.265-.884-2.466-2.089-.254-1.524.921-2.911 2.466-2.911H27c1.657 0 3-1.343 3-3V8c0-1.657-1.343-3-3-3h-2.334c-1.657 0-3 1.343-3 3v9c0 1.657-1.343 3-3 3h-.666c-1.657 0-3-1.343-3-3V8c0-1.657-1.343-3-3-3H9.666C8.01 5 6.666 6.343 6.666 8v17l-4.038-.505C1.127 24.308 0 23.032 0 21.519V8.481c0-1.513 1.127-2.789 2.628-2.976l1.82-.228c1.316-.165 2.368-1.175 2.586-2.484l.048-.287C7.323 1.06 8.575 0 10.041 0h1.591z";
const SILKCOMPUTE =
  "M0 273.63C0 269.39 1.69 265.31 4.69 262.31L35.31 231.69C38.31 228.69 42.39 227 46.63 227L191 227C210.88 227 227 210.88 227 191L227 46.63C227 42.39 228.69 38.31 231.69 35.31L262.31 4.69C265.31 1.69 269.39 0 273.63 0L407.37 0C411.61 0 415.69 1.69 418.69 4.69L449.31 35.31C452.31 38.31 454 42.39 454 46.63L454 191C454 210.88 470.12 227 490 227L634.37 227C638.61 227 642.69 228.69 645.69 231.69L676.31 262.31C679.31 265.31 681 269.39 681 273.63L681 418C681 437.88 697.12 454 717 454L718 454C737.88 454 754 437.88 754 418L754 46.63C754 42.39 755.69 38.31 758.69 35.31L789.31 4.69C792.31 1.69 796.39 0 800.63 0L991.37 0C995.61 0 999.69 1.69 1002.69 4.69L1033.31 35.31C1036.31 38.31 1038 42.39 1038 46.63L1038 107.37C1038 111.61 1036.31 115.69 1033.31 118.69L1002.69 149.31C999.69 152.31 995.61 154 991.37 154L944 154C924.12 154 908 170.12 908 190L908 567.5C908 630.19 857.19 681 794.5 681L46.63 681C42.39 681 38.31 679.31 35.31 676.31L4.69 645.69C1.69 642.69 0 638.61 0 634.37ZM252 288C252 268.12 268.12 252 288 252L393 252C412.88 252 429 268.12 429 288L429 393C429 412.88 412.88 429 393 429L288 429C268.12 429 252 412.88 252 393Z";

/** Codex in its brand colors (lobehub "codex-color": #B1A7FF → #7A9DFF → #3941FF). */
function CodexMark(props: Props) {
  const gradient = useId();
  return (
    <Mark viewBox="0 0 24 24" d={CODEX} title="Codex" fill={`url(#${gradient})`} {...props}>
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="12" x2="12" y1="0" y2="24">
          <stop stopColor="#B1A7FF" />
          <stop offset=".5" stopColor="#7A9DFF" />
          <stop offset="1" stopColor="#3941FF" />
        </linearGradient>
      </defs>
    </Mark>
  );
}

const GEMINI =
  "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z";

/** Google Gemini in its brand colors (lobehub "gemini-color"). An agent findings can be pasted into, not a scan provider. */
export function GeminiMark({ size = 16, ...props }: Props) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label="Gemini" {...props} style={{ flexShrink: 0, ...props.style }}>
      <defs>
        <linearGradient id={`${id}green`} gradientUnits="userSpaceOnUse" x1="7" x2="11" y1="15.5" y2="12">
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}red`} gradientUnits="userSpaceOnUse" x1="8" x2="11.5" y1="5.5" y2="11">
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}yellow`} gradientUnits="userSpaceOnUse" x1="3.5" x2="17.5" y1="13.5" y2="12">
          <stop stopColor="#FABC12" />
          <stop offset=".46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={GEMINI} fill="#3186FF" />
      {["green", "red", "yellow"].map((name) => <path key={name} d={GEMINI} fill={`url(#${id}${name})`} />)}
    </svg>
  );
}

export function ProviderIcon({
  provider,
  ...props
}: Props & { provider: ProviderRef }) {
  if (isCustomRef(provider)) {
    const { size = 16, ...rest } = props;
    return <Plug size={size} role="img" aria-label="Custom endpoint" {...(rest as object)} />;
  }
  switch (provider) {
    case "openai":
      return <Mark viewBox="0 0 24 24" d={OPENAI} title="OpenAI" {...props} />;
    case "anthropic":
      return (
        <Mark viewBox="0 0 24 24" d={ANTHROPIC} title="Anthropic" {...props} />
      );
    case "codex":
      return <CodexMark {...props} />;
    case "morph":
      return <Mark viewBox="0 -3.333 36.666 36.666" d={MORPH} title="Morph" fill="#99D52A" {...props} />;
    case "silkcompute":
      return <Mark viewBox="0 -178.5 1038 1038" d={SILKCOMPUTE} title="Silk Compute" fill="#E46925" {...props} />;
    case "claude-code":
      return (
        <Mark
          viewBox="0 0 256 257"
          d={CLAUDE}
          title="Claude"
          fill="#D97757"
          {...props}
        />
      );
    case "agy":
      return (
        <Mark
          viewBox="0 0 24 24"
          d={AGY}
          title="Antigravity CLI"
          fill="#3186FF"
          {...props}
        />
      );
  }
}

/** A brand mark for an OpenAI-compatible provider preset (see provider-brand-marks.ts). */
export function BrandMark({ brand, size = 16, ...props }: Props & { brand: string }) {
  if (brand === "opencode") return (
    <svg viewBox="0 0 512 512" width={size} height={size} role="img" aria-label="OpenCode" {...props} style={{ flexShrink: 0, ...props.style }}>
      <image href="/opencode.svg" width="512" height="512" />
    </svg>
  );
  if (brand === "gemini") return (
    <svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label="Google Gemini" {...props} style={{ flexShrink: 0, ...props.style }}>
      <image href="/gemini.svg" width="24" height="24" />
    </svg>
  );
  const mark = brandMarks[brand];
  if (!mark) return <Plug size={size} aria-hidden="true" />;
  return (
    <svg viewBox={mark.viewBox ?? "0 0 24 24"} width={size} height={size} fill="currentColor" fillRule="evenodd" role="img" aria-label={mark.title} {...props} style={{ flexShrink: 0, ...props.style }}>
      {mark.paths.map((path, index) => (
        <path key={index} d={path.d} fill={path.fill} clipRule="evenodd" />
      ))}
    </svg>
  );
}

/** A saved custom endpoint's logo, or a computer or plug when it is not a known one. */
export function EndpointMark({ endpoint, ...props }: Props & { endpoint: { name?: string; baseUrl: string } }) {
  const brand = endpointBrand(endpoint);
  if (brand) return <BrandMark brand={brand} {...props} />;
  const { size = 16, ...rest } = props;
  return isLocalUrl(endpoint.baseUrl)
    ? <Monitor size={size} role="img" aria-label="Local LLM" {...(rest as object)} />
    : <Plug size={size} role="img" aria-label="Custom endpoint" {...(rest as object)} />;
}

/**
 * A provider's logo anywhere it is shown: a hosted preset (OpenRouter, OrcaRouter, …) saved as a
 * custom endpoint, or a known local server (Ollama, LM Studio, …), shows its brand mark; a base provider
 * shows its own mark; any other server on this machine shows a computer, and any other endpoint a plug. Pass the saved endpoints so a custom ref can be
 * matched to its preset by base URL — the same resolution the Settings provider list uses.
 */
export function ProviderMark({
  provider,
  endpoints,
  ...props
}: Props & { provider: ProviderRef; endpoints?: readonly { id: string; name?: string; baseUrl: string }[] }) {
  const fallback = useEndpoints();
  const list = endpoints ?? fallback;
  if (isCustomRef(provider)) {
    const endpoint = list.find((item) => item.id === customRefId(provider));
    if (endpoint) return <EndpointMark endpoint={endpoint} {...props} />;
  }
  return <ProviderIcon provider={provider} {...props} />;
}

/**
 * A provider's display name, resolving a preset custom endpoint to its saved name (OrcaRouter, …) the
 * same way ProviderMark resolves its logo. Pass endpoints, or rely on EndpointsProvider via context.
 */
export function useProviderName(provider: ProviderRef, endpoints?: readonly EndpointInfo[]): string {
  const fallback = useEndpoints();
  return providerLabel(provider, endpoints ?? fallback);
}
