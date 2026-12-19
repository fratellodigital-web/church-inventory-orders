// Settore (01–04) di ogni chiesa, per codice chiesa (igrejas.cidade).
// Stessa tabella della vecchia migration Supabase 20261214090000_igrejas_settori.sql (rimossa),
// così l'export non dipende dal fatto che quella migration sia stata eseguita.
import type { FondoData } from "./schema.ts";

type Settore = NonNullable<FondoData["igrejas"][number]["regiao"]>;

export const SETTORE_PER_CODICE: Readonly<Record<string, Settore>> = {
  "01-0001": "03", // SPOLTORE (PESCARA)
  "01-0002": "04", // BELVEDERE MARITTIMO
  "01-0003": "04", // BELVEDERE MARITTIMO - MALAFARINA
  "01-0007": "04", // CHORIO
  "01-0009": "04", // LIONI
  "01-0010": "04", // TRENTOLA DUCENTA (AVERSA)
  "01-0011": "04", // BARONISSI (SALERNO)
  "01-0012": "01", // ALTEDO (BOLOGNA)
  "01-0013": "01", // COLLECCHIO (PARMA)
  "01-0014": "01", // CODOGNO
  "01-0015": "03", // ROMA
  "01-0017": "02", // GENOVA
  "01-0018": "01", // SAN GIORGIO BIGARELLO (MANTOVA)
  "01-0019": "02", // SESTO SAN GIOVANNI (MILANO)
  "01-0020": "03", // CAMPOBASSO - PETRELLA TIFERNINA
  "01-0021": "02", // SPINETTA MARENGO (ALESSANDRIA)
  "01-0022": "02", // BEINETTE (MONDOVI)
  "01-0023": "02", // PIANEZZA (TORINO)
  "01-0025": "04", // MESSINA
  "01-0030": "01", // FIRENZE
  "01-0031": "02", // AOSTA
  "01-0035": "01", // DUEVILLE
  "01-0036": "01", // OPPEANO (VERONA)
  "01-0038": "04", // RAGUSA
  "01-0041": "04", // STATTE (TARANTO)
  "01-0042": "02", // BUSTO ARSIZIO
  "01-0045": "01", // PIACENZA
  "01-0048": "01", // TORRE BOLDONE (BERGAMO)
  "01-0049": "03", // ROSETO DEGLI ABRUZZI
  "01-0050": "01", // PORTOFERRAIO (ISOLA D'ELBA)
  "01-0051": "03", // TERAMO
  "01-0052": "02", // LODI
  "01-0055": "04", // CERENZIA
  "01-0058": "02", // BIELLA
  "01-0059": "01", // RONCADE
  "01-0060": "02", // INVERIGO
  "01-0061": "04", // PALERMO
  "01-0062": "04", // GUARDIA PIEMONTESE
  "01-0063": "01", // BARBERINO VAL D'ELSA (SIENA)
  "01-0064": "02", // BIANZONE (SONDRIO)
  "01-0065": "01", // TRIESTE
  "01-0066": "01", // FERRARA
  "01-0067": "03", // FROSINONE
  "01-0068": "01", // TRENTO
};

const SETTORI = new Set(["01", "02", "03", "04"]);

/**
 * Settore di una chiesa:
 * 1. Palermo (anche "Palermo costruzione", senza codice) è sempre 04.
 * 2. Se il valore attuale è già un settore valido, lo teniamo (es. corretto a mano nell'admin).
 * 3. Altrimenti dal codice chiesa.
 * 4. Altrimenti null (da sistemare nell'admin).
 */
export function settoreDaChiesa(ig: {
  nome: string;
  cidade: string | null;
  regiao: string | null;
}): Settore | null {
  if (/^\s*palermo\b/i.test(ig.nome)) return "04";
  if (ig.regiao && SETTORI.has(ig.regiao)) return ig.regiao as Settore;
  const codice = ig.cidade?.trim();
  if (codice && SETTORE_PER_CODICE[codice]) return SETTORE_PER_CODICE[codice];
  return null;
}
