// Punto di accesso unico ai dati (solo server).
//
//   DATA_BACKEND=drive (default)  → file `fondo-biblico-dati.json` nella cartella GOOGLE_DRIVE_FOLDER_ID
//   DATA_BACKEND=local            → file locale, default ./data/fondo-biblico-dati.json (DATA_FILE per cambiarlo)
//
// Uso:
//   const db = getStore();
//   const { produtos } = await db.read();
//   await db.mutate({ text: "Prodotto aggiornato", user: "admin" }, (d, ctx) => { ... });
import type { StorageBackend } from "./backend.ts";
import { DriveBackend } from "./drive-backend.server.ts";
import { LocalFileBackend } from "./local-backend.server.ts";
import { DataStore } from "./store.ts";
import { emptyDataFile } from "./schema.ts";

export const DATA_FILE_NAME = "fondo-biblico-dati.json";

export function createBackendFromEnv(env: NodeJS.ProcessEnv = process.env): StorageBackend {
  const kind = (env.DATA_BACKEND ?? "drive").trim().toLowerCase();
  if (kind === "local") {
    return new LocalFileBackend(env.DATA_FILE?.trim() || `./data/${DATA_FILE_NAME}`);
  }
  if (kind === "drive") {
    return new DriveBackend(env.DATA_FILE_NAME?.trim() || DATA_FILE_NAME);
  }
  throw new Error(`DATA_BACKEND non valido: "${kind}" (usa "drive" o "local").`);
}

// Singleton per processo, su globalThis. In sviluppo, se il codice del db viene ricaricato (HMR),
// la classe DataStore cambia: allora si ricrea il singleton, altrimenti resterebbe in memoria
// il vecchio schema, che scarta in silenzio i campi nuovi (es. data_deposito) quando salva.
const KEY = Symbol.for("fondo-biblico.data-store");
type GlobalWithStore = typeof globalThis & { [KEY]?: DataStore };

export function getStore(): DataStore {
  const g = globalThis as GlobalWithStore;
  if (!(g[KEY] instanceof DataStore)) {
    const local = (process.env.DATA_BACKEND ?? "drive").trim().toLowerCase() === "local";
    g[KEY] = new DataStore(createBackendFromEnv(), {
      // In locale, al primo avvio, un file vuoto con password admin "admin" (come il vecchio seed.sql).
      // Su Drive il file si crea con `pnpm db:export --drive`.
      createInitial: local
        ? () => {
            const f = emptyDataFile();
            f.data.adminConfig = { password: "admin", updated_at: new Date().toISOString() };
            return f;
          }
        : undefined,
    });
  }
  return g[KEY]!;
}

export { DataStore, MutationRejectedError, ConflictError } from "./store.ts";
export type { MutationContext, MutateOptions } from "./store.ts";
export * from "./schema.ts";
