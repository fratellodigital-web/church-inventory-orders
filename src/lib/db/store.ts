// Store dei dati del Fondo Biblico: un solo file JSON, tenuto in memoria.
//
// - Letture: dalla copia in memoria (caricata una volta, ricaricata se il file cambia fuori).
// - Scritture: TUTTE passano da `mutate()`, che le mette in fila una alla volta (catena di promise).
//   Così due ordini nello stesso momento non si sovrascrivono mai.
// - Prima di caricare il file aggiornato, controlla che la revisione remota sia ancora quella letta;
//   se qualcuno l'ha cambiata (es. modifica a mano su Drive), ricarica e riesegue la modifica.
//
// IMPORTANTE: la fila esiste solo dentro un processo. L'app deve girare in UNA sola istanza
// (server Node fisso, non serverless) — vedi etapa 6 del piano.
import type { StorageBackend } from "./backend.ts";
import {
  type DataFile,
  type FondoData,
  type HistoryEntry,
  InvalidDataFileError,
  emptyDataFile,
  parseDataFile,
  validateData,
} from "./schema.ts";

export type StoreOptions = {
  /** Quante voci di history tenere nel file (le più vecchie vengono scartate). */
  historyCap?: number;
  /** Tentativi massimi quando il file cambia fuori durante una modifica. */
  maxConflictRetries?: number;
  /** Orologio iniettabile per i test. */
  now?: () => Date;
  /** Backup giornaliero automatico (default: true). */
  dailyBackup?: boolean;
  /** Prefisso del nome dei backup. */
  backupPrefix?: string;
  logger?: Pick<Console, "warn" | "error">;
  /**
   * Ogni quanto (ms) una lettura controlla se il file è cambiato fuori dall'app (es. modifica a mano
   * su Drive). Tra un controllo e l'altro le letture sono servite dalla memoria. 0 = mai in lettura
   * (le scritture controllano sempre). Default 30 s.
   */
  refreshIntervalMs?: number;
  /** Contenuto del file quando non esiste ancora (default: file vuoto). */
  createInitial?: () => DataFile;
};

export type MutationContext = {
  /** Ora "congelata" della modifica, da usare per created_at / updated_at. */
  now: Date;
  nowIso: string;
  /** Prossimo numero PED-YYYY-00001 (incrementa il contatore). */
  nextPedidoNumero(): string;
  /** Prossimo numero SAI-YYYY-00001 (incrementa il contatore). */
  nextDocumentoNumero(): string;
  newId(): string;
};

export type MutateOptions = {
  /** Testo della voce di history, es. "Ordine PED-2026-00012 creato". */
  text: string;
  /** Chi ha fatto la modifica (es. "admin", nome del richiedente). */
  user?: string;
};

/** Errore lanciato dentro una modifica per rifiutarla (es. stock insufficiente). Non scrive niente. */
export class MutationRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MutationRejectedError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

function formatNumero(prefix: string, n: number, now: Date) {
  return `${prefix}-${now.getUTCFullYear()}-${String(n).padStart(5, "0")}`;
}

export class DataStore {
  private readonly backend: StorageBackend;
  private readonly historyCap: number;
  private readonly maxConflictRetries: number;
  private readonly now: () => Date;
  private readonly dailyBackup: boolean;
  private readonly backupPrefix: string;
  private readonly logger: Pick<Console, "warn" | "error">;

  private file: DataFile | null = null;
  private revision: string | null = null;
  private loading: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lastBackupDay: string | null = null;
  private readonly refreshIntervalMs: number;
  private readonly createInitial: () => DataFile;
  private lastCheckAt = 0;
  /** Ultimo errore di caricamento (file non valido): l'app continua con l'ultima versione buona. */
  lastLoadError: Error | null = null;

  constructor(backend: StorageBackend, opts: StoreOptions = {}) {
    this.backend = backend;
    this.historyCap = opts.historyCap ?? 500;
    this.maxConflictRetries = opts.maxConflictRetries ?? 3;
    this.now = opts.now ?? (() => new Date());
    this.dailyBackup = opts.dailyBackup ?? true;
    this.backupPrefix = opts.backupPrefix ?? "fondo-biblico-dati";
    this.logger = opts.logger ?? console;
    this.refreshIntervalMs = opts.refreshIntervalMs ?? 30_000;
    this.createInitial = opts.createInitial ?? emptyDataFile;
  }

  get backendName() {
    return this.backend.name;
  }

  /**
   * Carica (o ricarica) il file dal backend.
   * - File assente: ne crea uno vuoto.
   * - File non valido: se c'è già una versione buona in memoria la tiene (e registra l'errore);
   *   se non c'è, lancia InvalidDataFileError. Non sovrascrive MAI un file non valido.
   */
  private async loadFromBackend(): Promise<void> {
    this.lastCheckAt = Date.now();
    const snap = await this.backend.read();
    if (snap.content === null) {
      const fresh = this.createInitial();
      const content = JSON.stringify(fresh, null, 2);
      this.revision = await this.backend.write(content);
      this.file = fresh;
      this.lastLoadError = null;
      return;
    }
    try {
      this.file = parseDataFile(snap.content);
      this.revision = snap.revision;
      this.lastLoadError = null;
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      this.lastLoadError = err;
      if (this.file) {
        this.logger.error(
          `[db] ${this.backend.name}: file non valido, uso l'ultima versione buona.`,
          err.message,
        );
        // Teniamo la revisione vecchia: le scritture verranno rifiutate finché il file non è sistemato
        // (vedi ensureWritable), così non perdiamo né i dati buoni né la correzione manuale.
        return;
      }
      throw err;
    }
  }

  private async ensureLoaded(): Promise<DataFile> {
    if (this.file) return this.file;
    if (!this.loading) {
      this.loading = this.loadFromBackend().finally(() => {
        this.loading = null;
      });
    }
    await this.loading;
    if (!this.file) throw new Error("[db] caricamento fallito");
    return this.file;
  }

  /** Dati correnti, solo lettura. Non modificare l'oggetto restituito: usare `mutate()`. */
  async read(): Promise<Readonly<FondoData>> {
    await this.ensureLoaded();
    if (this.refreshIntervalMs > 0 && Date.now() - this.lastCheckAt > this.refreshIntervalMs) {
      try {
        await this.refresh();
      } catch (e) {
        // Drive irraggiungibile un attimo: continuiamo con la copia in memoria.
        this.logger.warn(
          `[db] controllo aggiornamenti fallito:`,
          e instanceof Error ? e.message : e,
        );
      }
    }
    return this.file!.data;
  }

  /** Copia completa del file (busta + history), per export/debug. */
  async snapshot(): Promise<DataFile> {
    return structuredClone(await this.ensureLoaded());
  }

  /** Ricarica se la revisione remota è cambiata. Usare quando serve vedere modifiche esterne. */
  async refresh(): Promise<void> {
    await this.enqueue(async () => {
      await this.ensureLoaded();
      this.lastCheckAt = Date.now();
      const remote = await this.backend.getRevision();
      if (remote !== this.revision) await this.loadFromBackend();
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    // La coda non si deve rompere se un task fallisce.
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Unica via per modificare i dati. `fn` riceve una bozza (copia) dei dati e la modifica;
   * se lancia, non si scrive niente. Le modifiche sono eseguite una alla volta.
   * `fn` può essere rieseguita in caso di conflitto: deve dipendere solo dalla bozza e dal contesto.
   */
  mutate<T>(opts: MutateOptions, fn: (draft: FondoData, ctx: MutationContext) => T): Promise<T> {
    return this.enqueue(() => this.runMutation(opts, fn));
  }

  private async runMutation<T>(
    opts: MutateOptions,
    fn: (draft: FondoData, ctx: MutationContext) => T,
  ): Promise<T> {
    await this.ensureLoaded();

    // Se il file è cambiato fuori dall'app dall'ultima lettura, ricarichiamo prima di modificare.
    const remoteBefore = await this.backend.getRevision();
    if (remoteBefore !== this.revision) await this.loadFromBackend();

    for (let attempt = 0; attempt <= this.maxConflictRetries; attempt++) {
      if (this.lastLoadError) {
        throw new InvalidDataFileError([
          `Il file su ${this.backend.name} non è valido; modifiche bloccate finché non viene corretto.`,
          this.lastLoadError.message,
        ]);
      }
      const base = this.file!;
      const now = this.now();
      const nowIso = now.toISOString();
      const draft = structuredClone(base.data);
      const ctx: MutationContext = {
        now,
        nowIso,
        nextPedidoNumero: () => formatNumero("PED", ++draft.contadores.pedido, now),
        nextDocumentoNumero: () => formatNumero("SAI", ++draft.contadores.documento, now),
        newId: () => crypto.randomUUID(),
      };

      const result = fn(draft, ctx);
      const data = validateData(draft);

      const entry: HistoryEntry = {
        id: `${now.getTime()}-${base.version + 1}`,
        at: nowIso,
        user: opts.user ?? "sistema",
        text: opts.text,
      };
      const history = [entry, ...base.history].slice(0, this.historyCap);
      const next: DataFile = { format: base.format, version: base.version + 1, data, history };
      const content = JSON.stringify(next, null, 2);

      // Ultimo controllo subito prima di scrivere: se nel frattempo il file è cambiato, riproviamo.
      const remoteNow = await this.backend.getRevision();
      if (remoteNow !== this.revision) {
        this.logger.warn(
          `[db] ${this.backend.name}: file cambiato durante "${opts.text}", ricarico e riprovo.`,
        );
        await this.loadFromBackend();
        continue;
      }

      this.revision = await this.backend.write(content);
      this.file = next;
      await this.maybeBackup(now, content);
      return result;
    }

    throw new ConflictError(
      `[db] "${opts.text}": il file continua a cambiare fuori dall'app, modifica annullata dopo ${this.maxConflictRetries + 1} tentativi.`,
    );
  }

  private async maybeBackup(now: Date, content: string) {
    if (!this.dailyBackup) return;
    const day = now.toISOString().slice(0, 10);
    if (this.lastBackupDay === day) return;
    try {
      await this.backend.backup(`${this.backupPrefix}-${day}.json`, content);
      this.lastBackupDay = day;
    } catch (e) {
      // Il backup non deve mai bloccare un ordine.
      this.logger.warn(`[db] backup ${day} fallito:`, e instanceof Error ? e.message : e);
    }
  }
}
