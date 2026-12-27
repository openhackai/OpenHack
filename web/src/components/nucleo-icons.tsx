import type { SVGProps, ReactNode } from "react";

/**
 * Existing product controls reuse the exact OpenHack app icon geometry.
 * New local-only controls use the installed Nucleo UI library. The manifest
 * records each app export and its corresponding Desktop Nucleo source.
 */
export type IconProps = SVGProps<SVGSVGElement> & { size?: number };
function NucleoSvg({
  size = 16,
  children,
  ...props
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 18 18"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
      style={{ flexShrink: 0, ...props.style }}
    >
      {children}
    </svg>
  );
}

/** OpenHack app: components/ui/nucleo-icons.tsx#IconChevronRight */
export const ChevronRight = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="6.5 2.75 12.75 9 6.5 15.25" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconChevronLeft */
export const ArrowLeft = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="11.5 15.25 5.25 9 11.5 2.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconArrowUpRight */
export const ArrowUpRight = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="14.25" y1="3.75" x2="3.75" y2="14.25" />
    <polyline points="8.24 3.75 14.25 3.75 14.25 9.76" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconCheck */
export const Check = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="2.75 9.25 6.75 14.25 15.25 3.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconCopy */
export const Copy = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M2.25 6.75V13.25C2.25 14.355 3.145 15.25 4.25 15.25H11.75" />
    <path d="M7.25 12.25H13.75C14.855 12.25 15.75 11.355 15.75 10.25V4.75C15.75 3.645 14.855 2.75 13.75 2.75H7.25C6.145 2.75 5.25 3.645 5.25 4.75V10.25C5.25 11.355 6.145 12.25 7.25 12.25Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconRefresh */
export const RefreshCw = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M1.75 3.25L2.29 6.25C3.373 3.61 5.969 1.75 9 1.75C12.9367 1.75 16.1407 4.89165 16.2473 8.79895" />
    <path d="M16.25 14.75L15.71 11.75C14.627 14.39 12.031 16.25 8.99998 16.25C5.06328 16.25 1.85929 13.1083 1.75269 9.20093" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconFolder */
export const Folder = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M2.25,8.75V4.75c0-1.105,.895-2,2-2h1.951c.607,0,1.18,.275,1.56,.748l.603,.752h5.386c1.105,0,2,.895,2,2v2.844" />
    <path d="M4.25,6.75H13.75c1.105,0,2,.895,2,2v4.5c0,1.105-.895,2-2,2H4.25c-1.105,0-2-.895-2-2v-4.5c0-1.105,.895-2,2-2Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconPlay */
export const Play = (p: IconProps) => (
  <NucleoSvg strokeWidth={1.75} {...p}>
    <path d="M5.245,2.878l9.492,5.256c.685,.379,.685,1.353,0,1.732L5.245,15.122c-.669,.371-1.495-.108-1.495-.866V3.744c0-.758,.825-1.237,1.495-.866Z" />
  </NucleoSvg>
);

/** Nucleo UI: fill/18px/Sound & Music/media-play.svg */
export const PlayFill = (p: IconProps) => (
  <NucleoSvg {...p} fill="currentColor" stroke="none">
    <path d="M15.1,7.478L5.608,2.222c-.553-.306-1.206-.297-1.749,.023-.538,.317-.859,.877-.859,1.499V14.256c0,.622,.321,1.182,.859,1.499,.279,.164,.586,.247,.895,.247,.293,0,.586-.075,.854-.223l9.491-5.256c.556-.307,.901-.891,.901-1.522s-.345-1.215-.9-1.522Z" />
  </NucleoSvg>
);

export const Download = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9 2.75V11.25M5.75 8.25L9 11.5L12.25 8.25M2.75 11.75V13.25C2.75 14.355 3.645 15.25 4.75 15.25H13.25C14.355 15.25 15.25 14.355 15.25 13.25V11.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconMediaStopFill */
export const Square = (p: IconProps) => (
  <NucleoSvg {...p} stroke="none" fill="currentColor">
    <rect x="2" y="2" width="14" height="14" rx="2.75" ry="2.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconStatusNewDots */
export const Circle = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M4.987,2.961c.778-.518,1.662-.89,2.612-1.075" />
    <path d="M1.879,7.631c.185-.968,.562-1.867,1.091-2.657" />
    <path d="M4.987,15.039c.778,.518,1.662,.89,2.612,1.075" />
    <path d="M1.879,10.369c.185,.968,.562,1.867,1.091,2.657" />
    <path d="M10.401,1.886c.95,.185,1.834,.557,2.612,1.075" />
    <path d="M15.03,4.974c.529,.79,.906,1.689,1.091,2.657" />
    <path d="M10.401,16.114c.95-.185,1.834-.557,2.612-1.075" />
    <path d="M15.03,13.026c.529-.79,.906-1.689,1.091-2.657" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconXmark */
export const X = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="14" y1="4" x2="4" y2="14" />
    <line x1="4" y1="4" x2="14" y2="14" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconStatusWontFix */
export const XCircle = (p: IconProps) => (
  <NucleoSvg {...p}>
    <circle cx="9" cy="9" r="7.25" />
    <line x1="6.25" y1="6.25" x2="11.75" y2="11.75" />
    <line x1="11.75" y1="6.25" x2="6.25" y2="11.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconCircleCheck */
export const CheckCircle2 = (p: IconProps) => (
  <NucleoSvg {...p}>
    <circle cx="9" cy="9" r="7.25" />
    <polyline points="5.75 9.25 8 11.75 12.25 6.25" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconCircleWarning */
export const CircleAlert = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9 16.25C13.0041 16.25 16.25 13.004 16.25 9C16.25 4.996 13.0041 1.75 9 1.75C4.9959 1.75 1.75 4.996 1.75 9C1.75 13.004 4.9959 16.25 9 16.25Z" />
    <path d="M9 5.431V9.5" />
    <path
      d="M9 13.417C8.448 13.417 8 12.968 8 12.417C8 11.866 8.448 11.417 9 11.417C9.552 11.417 10 11.866 10 12.417C10 12.968 9.552 13.417 9 13.417Z"
      fill="currentColor"
      stroke="none"
    />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconStatusFalsePositive */
export const CircleSlash = (p: IconProps) => (
  <NucleoSvg {...p}>
    <circle cx="9" cy="9" r="7.25" />
    <line x1="4" y1="14" x2="14" y2="4" />
  </NucleoSvg>
);


/** OpenHack app: components/ui/nucleo-icons.tsx#IconSearch */
export const Search = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M15.75 15.75L11.639 11.639" />
    <path d="M7.75 13.25C10.787 13.25 13.25 10.787 13.25 7.75C13.25 4.713 10.787 2.25 7.75 2.25C4.713 2.25 2.25 4.713 2.25 7.75C2.25 10.787 4.713 13.25 7.75 13.25Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconStatusVerified */
export const ShieldCheck = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9.305,1.848l5.25,1.68c.414,.133,.695,.518,.695,.952v6.52c0,3.03-4.684,4.748-5.942,5.155-.203,.066-.413,.066-.616,0-1.258-.407-5.942-2.125-5.942-5.155V4.48c0-.435,.281-.82,.695-.952l5.25-1.68c.198-.063,.411-.063,.61,0Z" />
    <polyline points="6.497 9.75 8.106 11.25 11.503 6.75" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Files/floppy-disk.svg; local harness settings action. */
export function Save(props: IconProps) {
  return (
    <NucleoSvg viewBox="0 0 18 18" {...props}>
      <g className="nc-icon-wrapper">
        <path
          d="M10.75,2.25v3c0,.552-.448,1-1,1h-3.5c-.552,0-1-.448-1-1V2.25"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
          data-color="color-2"
        />
        <path
          d="M5.25,15.75v-5c0-.552,.448-1,1-1h5.5c.552,0,1,.448,1,1v5"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
          data-color="color-2"
        />
        <path
          d="M13.59,15.75H4.41c-1.193,0-2.16-.967-2.16-2.16V4.41c0-1.193,.967-2.16,2.16-2.16h7.426c.265,0,.52,.105,.707,.293l2.914,2.914c.188,.188,.293,.442,.293,.707v7.426c0,1.193-.967,2.16-2.16,2.16Z"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </g>
    </NucleoSvg>
  );
}

/** OpenHack app: components/ui/nucleo-icons.tsx#IconMonitor */
export const Monitor = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M5.75 15.75C6.508 15.511 7.628 15.25 9 15.25C9.795 15.25 10.941 15.338 12.25 15.75" />
    <path d="M9 12.75V15.25" />
    <path d="M14.25 2.75H3.75C2.64543 2.75 1.75 3.64543 1.75 4.75V10.75C1.75 11.8546 2.64543 12.75 3.75 12.75H14.25C15.3546 12.75 16.25 11.8546 16.25 10.75V4.75C16.25 3.64543 15.3546 2.75 14.25 2.75Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconMoon */
export const Moon = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M13,11.75c-3.452,0-6.25-2.798-6.25-6.25,0-1.352,.433-2.599,1.162-3.622-3.364,.628-5.912,3.575-5.912,7.122,0,4.004,3.246,7.25,7.25,7.25,3.372,0,6.198-2.306,7.009-5.424-.95,.583-2.063,.924-3.259,.924Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconSun */
export const Sun = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="9" y1="1.25" x2="9" y2="2.25" />
    <line x1="14.48" y1="3.52" x2="13.773" y2="4.227" />
    <line x1="16.75" y1="9" x2="15.75" y2="9" />
    <line x1="14.48" y1="14.48" x2="13.773" y2="13.773" />
    <line x1="9" y1="16.75" x2="9" y2="15.75" />
    <line x1="3.52" y1="14.48" x2="4.227" y2="13.773" />
    <line x1="1.25" y1="9" x2="2.25" y2="9" />
    <line x1="3.52" y1="3.52" x2="4.227" y2="4.227" />
    <circle cx="9" cy="9" r="4.25" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconSidebarToggle */
export const PanelLeftClose = (p: IconProps) => (
  <NucleoSvg {...p}>
    <g fill="none">
      <rect x="1.75" y="3.25" width="14.5" height="11.5" rx="2" ry="2" />
      <rect x="11.25" y="6.25" width="2" height="5.5" fill="currentColor" />
    </g>
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconSidebarToggle */
export const PanelLeftOpen = (p: IconProps) => (
  <NucleoSvg {...p}>
    <g fill="none">
      <rect x="1.75" y="3.25" width="14.5" height="11.5" rx="2" ry="2" />
      <rect x="11.25" y="6.25" width="2" height="5.5" fill="currentColor" />
    </g>
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconDashboard */
export const IconNavOverview = (p: IconProps) => (
  <NucleoSvg {...p}>
    <rect x="2.75" y="2.75" width="4.5" height="4.5" rx="1" />
    <rect x="10.75" y="2.75" width="4.5" height="4.5" rx="1" />
    <rect x="2.75" y="10.75" width="4.5" height="4.5" rx="1" />
    <rect x="10.75" y="10.75" width="4.5" height="4.5" rx="1" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconScans */
export const IconNavScans = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M15.75 15.75L11.639 11.639" />
    <path d="M9.599 2.568C9.021 2.362 8.399 2.25 7.75 2.25C4.713 2.25 2.25 4.713 2.25 7.75C2.25 10.787 4.713 13.25 7.75 13.25C10.787 13.25 13.25 10.787 13.25 7.75C13.25 7.719 13.25 7.688 13.249 7.658" />
    <path d="M6.75 5.75L9 8.25L13.25 2.75" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconVulnerabilities */
export const IconNavShield = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9.305 1.848L14.555 3.528C14.969 3.661 15.25 4.046 15.25 4.48V11C15.25 14.03 10.566 15.748 9.308 16.155C9.105 16.221 8.895 16.221 8.692 16.155C7.434 15.748 2.75 14.03 2.75 11V4.48C2.75 4.045 3.031 3.66 3.445 3.528L8.695 1.848C8.893 1.785 9.106 1.785 9.305 1.848Z" />
    <path d="M9 5.75V9" />
    <path fill="currentColor" stroke="none" d="M9 13C8.449 13 8 12.551 8 12C8 11.449 8.449 11 9 11C9.551 11 10 11.449 10 12C10 12.551 9.551 13 9 13Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconNavSettings */
export const IconNavSettings = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9 11.249C10.243 11.249 11.25 10.242 11.25 9C11.25 7.757 10.243 6.75 9 6.75C7.757 6.75 6.75 7.757 6.75 9C6.75 10.242 7.757 11.249 9 11.249Z" />
    <path d="M16.25 9.354V8.645C16.25 8.134 15.867 7.707 15.36 7.651L14.266 7.529L13.763 6.315L14.451 5.456C14.769 5.058 14.738 4.484 14.377 4.123L13.875 3.621C13.515 3.261 12.941 3.229 12.543 3.547L11.684 4.236L10.47 3.733L10.348 2.638C10.292 2.132 9.864 1.748 9.354 1.748H8.644C8.134 1.748 7.706 2.131 7.65 2.638L7.528 3.733L6.314 4.236L5.455 3.548C5.057 3.23 4.484 3.261 4.123 3.623L3.621 4.125C3.261 4.485 3.229 5.059 3.547 5.457L4.235 6.315L3.732 7.53L2.638 7.651C2.132 7.707 1.748 8.136 1.748 8.646V9.355C1.748 9.866 2.131 10.293 2.638 10.35L3.732 10.472L4.235 11.685L3.548 12.544C3.23 12.943 3.261 13.517 3.622 13.877L4.124 14.379C4.484 14.739 5.058 14.771 5.456 14.453L6.315 13.764L7.529 14.268L7.651 15.361C7.707 15.867 8.135 16.252 8.645 16.252H9.355C9.865 16.252 10.293 15.868 10.349 15.361L10.471 14.268L11.685 13.764L12.544 14.453C12.942 14.771 13.515 14.739 13.876 14.379L14.378 13.877C14.738 13.517 14.77 12.943 14.452 12.544L13.765 11.685L14.268 10.472L15.362 10.35C15.868 10.293 16.252 9.866 16.252 9.355L16.25 9.354Z" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconArrowRight */
export const ArrowRight = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="15.25" y1="9" x2="2.75" y2="9" />
    <polyline points="11 4.75 15.25 9 11 13.25" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconDots */
export const Dots = (p: IconProps) => (
  <NucleoSvg {...p}>
    <circle cx="9" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="3.75" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="14.25" cy="9" r="1.1" fill="currentColor" stroke="none" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconHome */
export const IconNavHome = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M3.145 5.95L8.395 1.96C8.753 1.688 9.248 1.688 9.605 1.96L14.855 5.95C15.104 6.139 15.25 6.434 15.25 6.746V14.25C15.25 15.355 14.355 16.25 13.25 16.25H4.75C3.645 16.25 2.75 15.355 2.75 14.25V6.746C2.75 6.433 2.896 6.139 3.145 5.95Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconClock */
export const Clock = (p: IconProps) => (
  <NucleoSvg {...p}>
    <circle cx="9" cy="9" r="7.25" />
    <polyline points="9 4.75 9 9 12.25 11.25" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconTrash */
export const Trash = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M13.6977 7.75L13.35 14.35C13.294 15.4201 12.416 16.25 11.353 16.25H6.64804C5.58404 16.25 4.70703 15.42 4.65103 14.35L4.30334 7.75" />
    <path d="M2.75 4.75H15.25" />
    <path d="M6.75 4.75V2.75C6.75 2.2 7.198 1.75 7.75 1.75H10.25C10.802 1.75 11.25 2.2 11.25 2.75V4.75" />
  </NucleoSvg>
);

/** OpenHack app: components/v2-pages/home/icons.tsx#ComposeIcon */
export const Compose = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M15.25,7.75v5.5c0,1.105-.895,2-2,2H4.75c-1.105,0-2-.895-2-2V4.75c0-1.105,.895-2,2-2h5.5" />
    <line x1="16" y1="2" x2="7.75" y2="10.25" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Communication/pen-writing.svg */
export const PenWriting = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M2.75 15.25C2.75 15.25 6.34901 14.682 7.29601 13.735C8.24301 12.788 14.623 6.40799 14.623 6.40799C15.46 5.57099 15.46 4.21399 14.623 3.37799C13.786 2.54099 12.429 2.54099 11.593 3.37799C11.593 3.37799 5.21301 9.75799 4.26601 10.705C3.31901 11.652 2.75101 15.251 2.75101 15.251L2.75 15.25Z" />
    <path d="M10 15.25H15.25" />
  </NucleoSvg>
);

/** OpenHack app: components/v2-pages/home/icons.tsx#ArrowUpIcon */
export const ArrowUp = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="9" y1="2.75" x2="9" y2="15.25" strokeWidth={1.75} />
    <polyline points="4.75 7 9 2.75 13.25 7" strokeWidth={1.75} />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Design & Development/plug.svg */
export const Plug = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="6.25" y1="4.75" x2="6.25" y2="1.75" />
    <line x1="11.75" y1="4.75" x2="11.75" y2="1.75" />
    <path d="M3.75,4.75H14.25c.552,0,1,.448,1,1v1.75c0,3.449-2.801,6.25-6.25,6.25h0c-3.449,0-6.25-2.801-6.25-6.25v-1.75c0-.552,.448-1,1-1Z" />
    <line x1="9" y1="16.25" x2="9" y2="13.75" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Files/notes.svg */
export const Notes = (p: IconProps) => (
  <NucleoSvg {...p}>
    <rect x="1.75" y="4.75" width="14.5" height="11" rx="2" ry="2" />
    <line x1="5" y1="11.75" x2="9.25" y2="11.75" />
    <line x1="5" y1="8.75" x2="13" y2="8.75" />
    <line x1="14.25" y1="1.75" x2="3.75" y2="1.75" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Files/page-2.svg */
export const Page2 = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="5.75" y1="11.25" x2="9" y2="11.25" />
    <line x1="5.75" y1="8.25" x2="12.25" y2="8.25" />
    <line x1="5.75" y1="5.25" x2="12.25" y2="5.25" />
    <rect x="2.75" y="1.75" width="12.5" height="14.5" rx="2" ry="2" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Files/file-content.svg */
export const FileContent = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="5.75" y1="6.75" x2="7.75" y2="6.75" />
    <line x1="5.75" y1="9.75" x2="12.25" y2="9.75" />
    <line x1="5.75" y1="12.75" x2="12.25" y2="12.75" />
    <path d="M2.75,14.25V3.75c0-1.105,.895-2,2-2h5.586c.265,0,.52,.105,.707,.293l3.914,3.914c.188,.188,.293,.442,.293,.707v7.586c0,1.105-.895,2-2,2H4.75c-1.105,0-2-.895-2-2Z" />
    <path d="M15.16,6.25h-3.41c-.552,0-1-.448-1-1V1.852" />
  </NucleoSvg>
);

/** OpenHack app: components/v2-pages/home/icons.tsx#DocumentIcon */
export const File = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M15.16,6.25h-3.41c-.552,0-1-.448-1-1V1.852" />
    <path d="M2.75,14.25V3.75c0-1.105,.895-2,2-2h5.586c.265,0,.52,.105,.707,.293l3.914,3.914c.188,.188,.293,.442,.293,.707v7.586c0,1.105-.895,2-2,2H4.75c-1.105,0-2-.895-2-2Z" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconGitHub (filled mark; the project picker icon, as in the app). */
export const GitHub = ({ size = 14, ...props }: IconProps) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" fill="currentColor" {...props} style={{ flexShrink: 0, ...props.style }}>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

/** Every project: the sidebar, Find and "All projects". */
export const IconNavProjects = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M2.665,5.086L8.534,1.995c.292-.154,.64-.154,.932,0l5.87,3.091c.534,.281,.534,1.046,0,1.327l-5.87,3.091c-.292,.154-.64,.154-.932,0L2.665,6.414c-.534-.281-.534-1.046,0-1.327Z" />
    <path d="M15.736,9c0,.261-.134,.523-.401,.664l-5.87,3.091c-.292,.154-.64,.154-.932,0l-5.87-3.091c-.267-.141-.401-.402-.401-.664" />
    <path d="M15.736,12.25c0,.261-.134,.523-.401,.664l-5.87,3.091c-.292,.154-.64,.154-.932,0l-5.87-3.091c-.267-.141-.401-.402-.401-.664" />
  </NucleoSvg>
);

/** A search or filter that found nothing. */
export const TriangleWarning = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M7.63796 3.48996L2.21295 12.89C1.60795 13.9399 2.36395 15.25 3.57495 15.25H14.425C15.636 15.25 16.392 13.9399 15.787 12.89L10.362 3.48996C9.75696 2.44996 8.24296 2.44996 7.63796 3.48996Z" />
    <path d="M9 6.75V9.75" />
    <path d="M9 13.5C8.448 13.5 8 13.05 8 12.5C8 11.95 8.448 11.5 9 11.5C9.552 11.5 10 11.9501 10 12.5C10 13.0499 9.552 13.5 9 13.5Z" fill="currentColor" stroke="none" />
  </NucleoSvg>
);

/** One project without a known repository host. */
export const IconProject = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M13.75,5.25c1.105,0,2,.895,2,2v5.5c0,1.105-.895,2-2,2H4.25c-1.105,0-2-.895-2-2V4.75c0-1.105,.895-2,2-2h1.825c.587,0,1.144,.258,1.524,.705l1.524,1.795h4.626Z" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconChevronDown */
export const ChevronDown = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="15.25 6.5 9 12.75 2.75 6.5" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Arrows/chevron-maximize-diagonal.svg */
export const Maximize = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="8.25 14.25 3.75 14.25 3.75 9.75" />
    <polyline points="9.75 3.75 14.25 3.75 14.25 8.25" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Arrows/chevron-minimize-diagonal.svg */
export const Minimize = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="14.75 7.75 10.25 7.75 10.25 3.25" />
    <polyline points="3.25 10.25 7.75 10.25 7.75 14.75" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconPlus */
export const Plus = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="9" y1="3.25" x2="9" y2="14.75" />
    <line x1="3.25" y1="9" x2="14.75" y2="9" />
  </NucleoSvg>
);

/** OpenHack app: components/ui/nucleo-icons.tsx#IconScMinus */
export const Minus = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="3.25" y1="9" x2="14.75" y2="9" />
  </NucleoSvg>
);

/** OpenHack app: components/v2/icons.tsx#IconAiPentesting (v2 sidebar Pentesting glyph) */
export const IconNavPentests = (p: IconProps) => (
  <NucleoSvg {...p}>
    <line x1="9" y1="4.25" x2="9" y2="1.75" />
    <line x1="13.75" y1="9" x2="16.25" y2="9" />
    <line x1="9" y1="13.75" x2="9" y2="16.25" />
    <line x1="4.25" y1="9" x2="1.75" y2="9" />
    <circle cx="9" cy="9" r="7.25" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Sport/target.svg — the Targets step in New pentest. */
export const Target = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M9 9L12.25 5.75" />
    <path d="M12.25 5.75L11.5 3.5L14 1L14.75 3.25L17 4L14.5 6.5L12.25 5.75Z" />
    <path d="M8.757 4.75677C6.5231 4.88277 4.75 6.7346 4.75 9C4.75 11.3469 6.653 13.25 9 13.25C11.2653 13.25 13.1171 11.477 13.2432 9.24323" />
    <path d="M9.06329 1.75031C9.04219 1.75011 9.0212 1.75 9 1.75C4.996 1.75 1.75 4.9961 1.75 9C1.75 13.0039 4.996 16.25 9 16.25C13.004 16.25 16.25 13.0039 16.25 9C16.25 8.9788 16.2499 8.95772 16.2497 8.93652" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Design & Development/code.svg — the Source code step. */
export const Code = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="6.5 13.75 1.75 9 6.5 4.25" />
    <polyline points="11.5 13.75 16.25 9 11.5 4.25" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Design & Development/code-2.svg */
export const Code2 = (p: IconProps) => (
  <NucleoSvg {...p}>
    <polyline points="5.25 12.5 1.75 9 5.25 5.5" />
    <polyline points="12.75 12.5 16.25 9 12.75 5.5" />
    <line x1="7.5" y1="15.25" x2="10.5" y2="2.75" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Security/key.svg — the Access step. */
export const Key = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M6.64636 12.3536C6.64636 12.9056 6.19866 13.3536 5.64636 13.3536C5.09406 13.3536 4.64636 12.9056 4.64636 12.3536C4.64636 11.8016 5.09406 11.3536 5.64636 11.3536C6.19866 11.3536 6.64636 11.8016 6.64636 12.3536Z" fill="currentColor" stroke="none" />
    <path d="M12.4216 2.75L7.27299 7.8984C6.9446 7.8112 6.6059 7.75 6.25 7.75C4.0408 7.75 2.25 9.5408 2.25 11.75C2.25 13.9592 4.0408 15.75 6.25 15.75C8.4592 15.75 10.25 13.959 10.25 11.75C10.25 11.394 10.1887 11.0554 10.1014 10.7271L12.25 8.5789V6.5074H14.321L15.25 5.5784V2.75H12.4216Z" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Technology & Devices/microchip.svg — the Model step. */
export const Microchip = (p: IconProps) => (
  <NucleoSvg {...p}>
    <rect x="3.75" y="3.75" width="10.5" height="10.5" rx="2" ry="2" />
    <rect x="6.75" y="6.75" width="4.5" height="4.5" transform="translate(0 18) rotate(-90)" />
    <line x1="9" y1="1.75" x2="9" y2="3.75" />
    <line x1="5.75" y1="1.75" x2="5.75" y2="3.75" />
    <line x1="12.25" y1="1.75" x2="12.25" y2="3.75" />
    <line x1="16.25" y1="9" x2="14.25" y2="9" />
    <line x1="16.25" y1="5.75" x2="14.25" y2="5.75" />
    <line x1="16.25" y1="12.25" x2="14.25" y2="12.25" />
    <line x1="9" y1="16.25" x2="9" y2="14.25" />
    <line x1="12.25" y1="16.25" x2="12.25" y2="14.25" />
    <line x1="5.75" y1="16.25" x2="5.75" y2="14.25" />
    <line x1="1.75" y1="9" x2="3.75" y2="9" />
    <line x1="1.75" y1="12.25" x2="3.75" y2="12.25" />
    <line x1="1.75" y1="5.75" x2="3.75" y2="5.75" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Security/lock.svg — the https:// option in New pentest. */
export const Lock = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M5.75,8.25v-3.25c0-1.795,1.455-3.25,3.25-3.25h0c1.795,0,3.25,1.455,3.25,3.25v3.25" />
    <line x1="9" y1="11.75" x2="9" y2="12.75" />
    <rect x="3.25" y="8.25" width="11.5" height="8" rx="2" ry="2" />
  </NucleoSvg>
);

/** OpenHack app: components/v2-pages/ai-pentesting/icons.tsx#IconGlobe */
export const Globe = (p: IconProps) => (
  <NucleoSvg {...p}>
    <ellipse cx="9" cy="9" rx="7.25" ry="3" />
    <ellipse cx="9" cy="9" rx="3" ry="7.25" />
    <circle cx="9" cy="9" r="7.25" />
  </NucleoSvg>
);

/** Nucleo UI: outline/18px/Business & Finance/globe-2.svg */
export const Globe2 = (p: IconProps) => (
  <NucleoSvg {...p}>
    <ellipse cx="9" cy="9" rx="3" ry="7.25" />
    <line x1="1.75" y1="9" x2="16.25" y2="9" />
    <circle cx="9" cy="9" r="7.25" />
  </NucleoSvg>
);

/** Nucleo UI: command-key.svg — the source editor "set as default" shortcut. */
export const CommandKey = (p: IconProps) => (
  <NucleoSvg {...p}>
    <rect x="6.75" y="6.75" width="4.5" height="4.5" />
    <path d="M4.75,2.75h0c1.104,0,2,.896,2,2v2h-2c-1.104,0-2-.896-2-2h0c0-1.104,.896-2,2-2Z" />
    <path d="M13.25,2.75h0c1.104,0,2,.896,2,2v2h-2c-1.104,0-2-.896-2-2h0c0-1.104,.896-2,2-2Z" transform="translate(18 -8.5) rotate(90)" />
    <path d="M13.25,11.25h0c1.104,0,2,.896,2,2v2h-2c-1.104,0-2-.896-2-2h0c0-1.104,.896-2,2-2Z" transform="translate(26.5 26.5) rotate(-180)" />
    <path d="M4.75,11.25h0c1.104,0,2,.896,2,2v2h-2c-1.104,0-2-.896-2-2h0c0-1.104,.896-2,2-2Z" transform="translate(-8.5 18) rotate(-90)" />
  </NucleoSvg>
);

/** Nucleo UI: return-key.svg — the source editor "open" shortcut. */
export const ReturnKey = (p: IconProps) => (
  <NucleoSvg {...p}>
    <path d="M2.75,9.75H13.25c1.105,0,2-.895,2-2V3.75" />
    <polyline points="7 5.5 2.75 9.75 7 14" />
  </NucleoSvg>
);
