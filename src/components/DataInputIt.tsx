import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

/** AAAA-MM-GG → GG/MM/AAAA ("" se vuoto). */
function ymdToIt(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** GG/MM/AAAA → AAAA-MM-GG, o null se la data non esiste. */
function itToYmd(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [, g, mm, y] = m;
  const d = new Date(Date.UTC(Number(y), Number(mm) - 1, Number(g)));
  if (
    d.getUTCFullYear() !== Number(y) ||
    d.getUTCMonth() !== Number(mm) - 1 ||
    d.getUTCDate() !== Number(g)
  ) {
    return null;
  }
  return `${y}-${mm}-${g}`;
}

/** Inserisce le barre mentre si digita: "1912" → "19/12". */
function maschera(raw: string): string {
  const cifre = raw.replace(/\D/g, "").slice(0, 8);
  if (cifre.length <= 2) return cifre;
  if (cifre.length <= 4) return `${cifre.slice(0, 2)}/${cifre.slice(2)}`;
  return `${cifre.slice(0, 2)}/${cifre.slice(2, 4)}/${cifre.slice(4)}`;
}

type Props = {
  id?: string;
  /** Data in formato AAAA-MM-GG; "" se il testo non è una data completa e valida. */
  value: string;
  onChange: (ymd: string) => void;
  required?: boolean;
  className?: string;
  "aria-label"?: string;
};

/** Campo data in formato italiano GG/MM/AAAA, uguale su tutti i browser. */
export function DataInputIt({ id, value, onChange, required, className, ...rest }: Props) {
  const [testo, setTesto] = useState(() => ymdToIt(value));

  // Se il valore cambia da fuori (es. reset del modulo), aggiorna il testo.
  useEffect(() => {
    if (value && itToYmd(testo) !== value) setTesto(ymdToIt(value));
    if (!value && itToYmd(testo)) setTesto("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const completo = testo.length === 10;
  const invalido = completo && itToYmd(testo) === null;

  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="gg/mm/aaaa"
      maxLength={10}
      required={required}
      pattern="\d{2}/\d{2}/\d{4}"
      title="Data nel formato gg/mm/aaaa"
      aria-invalid={invalido || undefined}
      className={className}
      value={testo}
      onChange={(e) => {
        const t = maschera(e.target.value);
        setTesto(t);
        onChange(itToYmd(t) ?? "");
      }}
      {...rest}
    />
  );
}
