// Etapa 2 — Export di TUTTI i dati da Supabase verso il file dati JSON (fondo-biblico-dati.json).
//
// Su Supabase fa SOLO letture (select). Non scrive, non cancella niente.
//
// Uso (dalla cartella del progetto, con SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY nel .env):
//   pnpm db:export --dry-run          → legge e controlla, mostra i conteggi, non scrive niente
//   pnpm db:export                    → scrive ./data/fondo-biblico-dati.json
//   pnpm db:export --out percorso.json
//   pnpm db:export --drive            → scrive fondo-biblico-dati.json nella cartella Drive (GOOGLE_DRIVE_FOLDER_ID)
//   --force                           → sovrascrive un file già esistente (prima ne fa una copia di sicurezza)
import fs from "node:fs/promises";
import path from "node:path";

import {
  SUPABASE_TABLES,
  type SupabaseRows,
  convertSupabaseRows,
} from "../src/lib/db/import-supabase.ts";
import { InvalidDataFileError, parseDataFile } from "../src/lib/db/schema.ts";

const DATA_FILE_NAME = "fondo-biblico-dati.json";
const PAGE = 1000;

type Args = { drive: boolean; force: boolean; dryRun: boolean; out: string };

function parseArgs(argv: string[]): Args {
  const args: Args = { drive: false, force: false, dryRun: false, out: `./data/${DATA_FILE_NAME}` };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") continue;
    else if (a === "--drive") args.drive = true;
    else if (a === "--force") args.force = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--out") args.out = argv[++i] ?? args.out;
    else {
      console.error(`Opzione sconosciuta: ${a}`);
      process.exit(2);
    }
  }
  if (args.drive && argv.includes("--out")) {
    console.error("Usa --drive oppure --out, non tutti e due.");
    process.exit(2);
  }
  return args;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

type Conn = { url: string; key: string };

// Lettura diretta dall'API REST di Supabase (PostgREST), senza il pacchetto @supabase/supabase-js,
// così lo script funziona anche dopo che il pacchetto è stato tolto dal progetto. Solo GET.
async function fetchAll(conn: Conn, table: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const u = new URL(`/rest/v1/${table}`, conn.url);
    u.searchParams.set("select", "*");
    u.searchParams.set("order", "id.asc");
    u.searchParams.set("offset", String(from));
    u.searchParams.set("limit", String(PAGE));
    const res = await fetch(u, {
      method: "GET",
      headers: {
        apikey: conn.key,
        Authorization: `Bearer ${conn.key}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      throw new Error(`Lettura ${table} fallita: HTTP ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as Record<string, unknown>[];
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const url = process.env.SUPABASE_URL?.trim();
  // Chiave segreta: SUPABASE_SERVICE_ROLE_KEY (vecchio nome) o SUPABASE_SECRET_KEY (sb_secret_...).
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY)?.trim();
  if (!url || !key) {
    console.error(
      "Mancano SUPABASE_URL e/o SUPABASE_SECRET_KEY (o SUPABASE_SERVICE_ROLE_KEY) nel .env.",
    );
    process.exit(1);
  }

  console.log(`Lettura da Supabase: ${new URL(url).host}`);
  const conn: Conn = { url, key };

  const rows = {} as SupabaseRows;
  for (const t of SUPABASE_TABLES) {
    rows[t] = await fetchAll(conn, t);
  }

  const { file, report } = convertSupabaseRows(rows);

  console.log("\nTabella                 Supabase   File JSON");
  console.log("----------------------  --------   ---------");
  let mismatch = false;
  for (const c of report.counts) {
    const flag = c.origine === c.destinazione ? "" : "   <-- diverso";
    if (flag) mismatch = true;
    console.log(
      `${c.tabella.padEnd(22)}  ${String(c.origine).padStart(8)}   ${String(c.destinazione).padStart(9)}${flag}`,
    );
  }

  const s = report.settori;
  console.log(
    `\nSettori: 01=${s["01"]}  02=${s["02"]}  03=${s["03"]}  04=${s["04"]}  senza settore=${s.senza}`,
  );
  if (report.chieseSenzaSettore.length > 0) {
    console.log("Chiese senza settore (da sistemare nell'admin):");
    for (const c of report.chieseSenzaSettore) console.log(`  - ${c}`);
  }
  console.log(
    `Contatori: ultimo ordine ${file.data.contadores.pedido}, ultimo documento ${file.data.contadores.documento}`,
  );
  for (const a of report.avvisi) console.warn(`ATTENZIONE: ${a}`);

  // Validazione completa (zod + integrità) esattamente come la fa l'app quando carica il file.
  const content = JSON.stringify(file, null, 2);
  try {
    parseDataFile(content);
  } catch (e) {
    if (e instanceof InvalidDataFileError) {
      console.error(
        `\nIl file generato NON è valido (${e.problems.length} problemi). Niente è stato scritto.`,
      );
      for (const p of e.problems.slice(0, 50)) console.error(`  - ${p}`);
      if (e.problems.length > 50) console.error(`  ... e altri ${e.problems.length - 50}`);
      process.exit(1);
    }
    throw e;
  }
  console.log("\nValidazione: OK");
  if (mismatch) console.warn("ATTENZIONE: alcuni conteggi sono diversi (vedi sopra).");

  if (args.dryRun) {
    console.log("--dry-run: nessun file scritto.");
    return;
  }

  if (args.drive) {
    const { DriveBackend } = await import("../src/lib/db/drive-backend.server.ts");
    const fileName = process.env.DATA_FILE_NAME?.trim() || DATA_FILE_NAME;
    const backend = new DriveBackend(fileName);
    const existing = await backend.read();
    if (existing.content !== null) {
      if (!args.force) {
        console.error(
          `\nSu Drive esiste già ${fileName}. Non lo sovrascrivo. Usa --force se vuoi davvero sostituirlo.`,
        );
        process.exit(1);
      }
      const backupName = `${fileName.replace(/\.json$/, "")}-prima-di-import-${stamp()}.json`;
      await backend.backup(backupName, existing.content);
      console.log(`Copia di sicurezza del file attuale: backup/${backupName}`);
    }
    await backend.write(content);
    console.log(`\nScritto su Drive: ${fileName}`);
    return;
  }

  const out = path.resolve(args.out);
  const exists = await fs
    .stat(out)
    .then(() => true)
    .catch(() => false);
  if (exists) {
    if (!args.force) {
      console.error(
        `\nEsiste già ${out}. Non lo sovrascrivo. Usa --force se vuoi davvero sostituirlo.`,
      );
      process.exit(1);
    }
    const bak = `${out}.bak-${stamp()}`;
    await fs.copyFile(out, bak);
    console.log(`Copia di sicurezza del file attuale: ${bak}`);
  }
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, content, "utf8");
  console.log(`\nScritto: ${out}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
