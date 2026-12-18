/**
 * Card colours of the planner (approved mockups: 3 px accent on the left, light tint, dark text). Literal class names
 * so Tailwind keeps them. The status / kind is always written too, never shown by colour alone.
 */
const PALETTE: Record<string, { card: string; accent: string; dot: string }> = {
  blue: { card: 'bg-blue-50 text-blue-950 dark:bg-blue-950/60 dark:text-blue-100', accent: 'border-l-blue-600', dot: 'bg-blue-600' },
  emerald: { card: 'bg-emerald-50 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-100', accent: 'border-l-emerald-600', dot: 'bg-emerald-600' },
  amber: { card: 'bg-amber-50 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100', accent: 'border-l-amber-500', dot: 'bg-amber-500' },
  violet: { card: 'bg-violet-50 text-violet-950 dark:bg-violet-950/60 dark:text-violet-100', accent: 'border-l-violet-600', dot: 'bg-violet-600' },
  rose: { card: 'bg-rose-50 text-rose-950 dark:bg-rose-950/60 dark:text-rose-100', accent: 'border-l-rose-600', dot: 'bg-rose-600' },
  cyan: { card: 'bg-cyan-50 text-cyan-950 dark:bg-cyan-950/60 dark:text-cyan-100', accent: 'border-l-cyan-600', dot: 'bg-cyan-600' },
  lime: { card: 'bg-lime-50 text-lime-950 dark:bg-lime-950/60 dark:text-lime-100', accent: 'border-l-lime-600', dot: 'bg-lime-600' },
  fuchsia: { card: 'bg-fuchsia-50 text-fuchsia-950 dark:bg-fuchsia-950/60 dark:text-fuchsia-100', accent: 'border-l-fuchsia-600', dot: 'bg-fuchsia-600' },
  orange: { card: 'bg-orange-50 text-orange-950 dark:bg-orange-950/60 dark:text-orange-100', accent: 'border-l-orange-500', dot: 'bg-orange-500' },
  teal: { card: 'bg-teal-50 text-teal-950 dark:bg-teal-950/60 dark:text-teal-100', accent: 'border-l-teal-600', dot: 'bg-teal-600' },
  indigo: { card: 'bg-indigo-50 text-indigo-950 dark:bg-indigo-950/60 dark:text-indigo-100', accent: 'border-l-indigo-600', dot: 'bg-indigo-600' },
  sky: { card: 'bg-sky-50 text-sky-950 dark:bg-sky-950/60 dark:text-sky-100', accent: 'border-l-sky-600', dot: 'bg-sky-600' },
  red: { card: 'bg-red-50 text-red-950 dark:bg-red-950/60 dark:text-red-100', accent: 'border-l-red-600', dot: 'bg-red-600' },
  slate: { card: 'bg-slate-100 text-slate-900 dark:bg-slate-800/70 dark:text-slate-100', accent: 'border-l-slate-500', dot: 'bg-slate-500' },
};

export function paletteOf(color: string | null | undefined) {
  return PALETTE[color ?? ''] ?? PALETTE.slate;
}

export const PALETTE_NAMES = Object.keys(PALETTE);
