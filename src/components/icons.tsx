/** Íconos de trazo simples (sin dependencias). */
type P = { size?: number };
const base = (size = 22) => ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true });
export const Back = ({ size }: P) => <svg {...base(size)}><path d="M15 5l-7 7 7 7" /></svg>;
export const Close = ({ size }: P) => <svg {...base(size)}><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const Download = ({ size }: P) => <svg {...base(size)}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;
export const Upload = ({ size }: P) => <svg {...base(size)}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;
export const Plus = ({ size }: P) => <svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>;
export const User = ({ size }: P) => <svg {...base(size)}><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>;
export const Grid = ({ size }: P) => <svg {...base(size)}><path d="M4 13h6V4H4zM14 20h6v-9h-6zM14 4v4h6V4zM4 20h6v-3H4z" /></svg>;
export const ListIcon = ({ size }: P) => <svg {...base(size)}><path d="M4 6h16M4 12h16M4 18h10" /></svg>;
export const Trend = ({ size }: P) => <svg {...base(size)}><path d="M3 17l6-6 4 4 8-8" /></svg>;
export const Swap = ({ size }: P) => <svg {...base(size)}><path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" /></svg>;
export const Clock = ({ size }: P) => <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const Alert = ({ size }: P) => <svg {...base(size)}><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></svg>;
export const Check = ({ size }: P) => <svg {...base(size)}><path d="M5 12l5 5L20 7" /></svg>;
export const Bell = ({ size }: P) => <svg {...base(size)}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
export const Share = ({ size }: P) => <svg {...base(size)}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></svg>;
export const Lock = ({ size }: P) => <svg {...base(size)}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>;
export const Logo = ({ size = 28 }: P) => (
  <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <path d="M3 20 L10 13 L15 17 L25 6" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M19 6 H25 V12" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
