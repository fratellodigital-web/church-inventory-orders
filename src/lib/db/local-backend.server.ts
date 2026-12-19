// Backend su file locale, per sviluppo (DATA_BACKEND=local).
// Default: ./data/fondo-biblico-dati.json (la cartella data/ è nel .gitignore).
import fs from "node:fs/promises";
import path from "node:path";
import type { BackendSnapshot, StorageBackend } from "./backend.ts";

export class LocalFileBackend implements StorageBackend {
  readonly name: string;
  readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.name = `local:${this.filePath}`;
  }

  private async stat() {
    try {
      return await fs.stat(this.filePath);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  // La revisione è mtime+size: basta per accorgersi se il file è stato modificato a mano
  // mentre l'app era in esecuzione.
  async getRevision(): Promise<string | null> {
    const s = await this.stat();
    return s ? `${s.mtimeMs}:${s.size}` : null;
  }

  async read(): Promise<BackendSnapshot> {
    const revision = await this.getRevision();
    if (revision === null) return { content: null, revision: null };
    const content = await fs.readFile(this.filePath, "utf8");
    return { content, revision };
  }

  async write(content: string): Promise<string> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    // Scrittura atomica: file temporaneo + rename, così un crash non lascia un JSON a metà.
    const tmp = `${this.filePath}.tmp-${process.pid}`;
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, this.filePath);
    const rev = await this.getRevision();
    if (rev === null) throw new Error(`Scrittura fallita: ${this.filePath}`);
    return rev;
  }

  async backup(fileName: string, content: string): Promise<void> {
    const dir = path.join(path.dirname(this.filePath), "backup");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, fileName), content, "utf8");
  }
}
