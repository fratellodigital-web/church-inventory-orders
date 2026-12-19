// Dove vive fisicamente il file dati. Lo store non sa se è Drive, un file locale o la memoria.

export type BackendSnapshot = {
  /** Contenuto del file, o null se il file non esiste ancora. */
  content: string | null;
  /** Token di revisione del backend (su Drive: il campo `version` del file). null se il file non esiste. */
  revision: string | null;
};

export interface StorageBackend {
  /** Nome leggibile, per log ed errori. */
  readonly name: string;
  read(): Promise<BackendSnapshot>;
  /** Solo la revisione corrente, senza scaricare il contenuto (più economico). */
  getRevision(): Promise<string | null>;
  /** Scrive il contenuto (crea il file se manca) e restituisce la nuova revisione. */
  write(content: string): Promise<string>;
  /** Salva una copia di backup con questo nome (es. fondo-biblico-dati-2026-12-19.json). */
  backup(fileName: string, content: string): Promise<void>;
}

/** Backend in memoria, per i test. `externalWrite` simula una modifica fatta da un altro processo. */
export class MemoryBackend implements StorageBackend {
  readonly name = "memory";
  content: string | null;
  revisionCounter = 0;
  backups = new Map<string, string>();
  reads = 0;
  writes = 0;
  /** Ritardo artificiale (ms) su ogni operazione, per far emergere le race condition. */
  latencyMs: number;

  constructor(initial: string | null = null, latencyMs = 0) {
    this.content = initial;
    if (initial !== null) this.revisionCounter = 1;
    this.latencyMs = latencyMs;
  }

  private async tick() {
    if (this.latencyMs > 0) await new Promise((r) => setTimeout(r, this.latencyMs));
  }

  private rev(): string | null {
    return this.content === null ? null : String(this.revisionCounter);
  }

  async read(): Promise<BackendSnapshot> {
    await this.tick();
    this.reads++;
    return { content: this.content, revision: this.rev() };
  }

  async getRevision(): Promise<string | null> {
    await this.tick();
    return this.rev();
  }

  async write(content: string): Promise<string> {
    await this.tick();
    this.writes++;
    this.content = content;
    this.revisionCounter++;
    return String(this.revisionCounter);
  }

  async backup(fileName: string, content: string): Promise<void> {
    this.backups.set(fileName, content);
  }

  externalWrite(content: string) {
    this.content = content;
    this.revisionCounter++;
  }
}
