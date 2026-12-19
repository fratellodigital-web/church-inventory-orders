// Settori delle chiese, allineati con Amministra (01, 02, 03, 04).
export const SETTORI = ["01", "02", "03", "04"] as const;
export type Settore = (typeof SETTORI)[number];

export function isSettore(value: string | null | undefined): value is Settore {
  return !!value && (SETTORI as readonly string[]).includes(value);
}

export function formatSettore(value: string | null | undefined) {
  return value ? `Settore ${value}` : "—";
}
