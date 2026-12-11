// Small inline icon set (Heroicons-style outlines, MIT). Inline SVG keeps the CSP strict.
import type { SVGProps } from "react";
type P = SVGProps<SVGSVGElement>;
const base = (d: string | string[]) =>
  function Icon(p: P) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="h-5 w-5" {...p}>
        {(Array.isArray(d) ? d : [d]).map((x, i) => <path key={i} d={x} />)}
      </svg>
    );
  };
export const IHome = base(["M3 10.5 12 3l9 7.5", "M5 9.5V21h5v-6h4v6h5V9.5"]);
export const IUpload = base(["M12 16V4", "m7 9 5-5 5 5", "M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"]);
export const ILibrary = base(["M4 5h16v14H4z", "m10 9 5 3-5 3V9Z"]);
export const ISparkles = base(["M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"]);
export const ICalendar = base(["M4 6h16v15H4z", "M4 10h16", "M8 3v4", "M16 3v4"]);
export const IClock = base(["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7v5l3 2"]);
export const IQueue = base(["M4 6h16", "M4 12h16", "M4 18h10"]);
export const ILink = base(["M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1", "M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"]);
export const IChart = base(["M4 20V10", "M10 20V4", "M16 20v-7", "M22 20H2"]);
export const ISettings = base(["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"]);
export const IBell = base(["M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.9 1.9 0 0 0 3.4 0"]);
export const IMenu = base(["M4 6h16", "M4 12h16", "M4 18h16"]);
export const IX = base(["M6 6l12 12", "M18 6 6 18"]);
export const ILogout = base(["M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3", "M10 17l5-5-5-5", "M15 12H3"]);
export const IStack = base(["M12 3 2 8l10 5 10-5-10-5Z", "m2 16 10 5 10-5", "m2 12 10 5 10-5"]);
export const IShield = base(["M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"]);
export const IPlay = base(["M7 4v16l13-8L7 4Z"]);
export const IPause = base(["M8 5v14", "M16 5v14"]);
export const IRefresh = base(["M20 11A8 8 0 0 0 6.3 6.3L4 8.6", "M4 4v4.6h4.6", "M4 13a8 8 0 0 0 13.7 4.7L20 15.4", "M20 20v-4.6h-4.6"]);
export const ITrash = base(["M4 7h16", "M10 11v6", "M14 11v6", "M5 7l1 13h12l1-13", "M9 7V4h6v3"]);
export const IFolder = base(["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"]);
export const ICheck = base(["m5 12 5 5 9-10"]);
export const IWarn = base(["M12 9v4", "M12 17h.01", "M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"]);
export const IExternal = base(["M14 4h6v6", "M20 4 10 14", "M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"]);
export const IChevronLeft = base(["m15 18-6-6 6-6"]);
export const IChevronRight = base(["m9 18 6-6-6-6"]);
export const IEdit = base(["M4 20h4L19 9l-4-4L4 16v4Z", "m13.5 6.5 4 4"]);
export const IPlus = base(["M12 5v14", "M5 12h14"]);
export const ISearch = base(["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "m21 21-4.3-4.3"]);
