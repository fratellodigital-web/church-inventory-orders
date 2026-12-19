// Backend Google Drive: il file dati sta nella cartella GOOGLE_DRIVE_FOLDER_ID (stessa service account
// dei comprovanti). Il file è privato: nessun link pubblico.
import {
  createPrivateFile,
  downloadFile,
  findPrivateFile,
  getFileVersion,
  updateFileContent,
} from "../google-drive.server.ts";
import type { BackendSnapshot, StorageBackend } from "./backend.ts";

export class DriveBackend implements StorageBackend {
  readonly name: string;
  private readonly fileName: string;
  private readonly backupFolder: string;
  private fileId: string | null = null;

  constructor(fileName: string, backupFolder = "backup") {
    this.fileName = fileName;
    this.backupFolder = backupFolder;
    this.name = `drive:${fileName}`;
  }

  private async locate(): Promise<string | null> {
    if (this.fileId) return this.fileId;
    const found = await findPrivateFile(this.fileName);
    this.fileId = found?.fileId ?? null;
    return this.fileId;
  }

  async getRevision(): Promise<string | null> {
    const id = await this.locate();
    return id ? await getFileVersion(id) : null;
  }

  async read(): Promise<BackendSnapshot> {
    const id = await this.locate();
    if (!id) return { content: null, revision: null };
    // Versione letta PRIMA del contenuto: se il file cambia nel mezzo, il controllo prima
    // della scrittura vedrà una versione diversa e ricaricherà (mai il contrario).
    const revision = await getFileVersion(id);
    const content = (await downloadFile(id)).toString("utf8");
    return { content, revision };
  }

  async write(content: string): Promise<string> {
    const id = await this.locate();
    if (!id) {
      const created = await createPrivateFile({ name: this.fileName, content });
      this.fileId = created.fileId;
      return created.version;
    }
    return await updateFileContent(id, content);
  }

  async backup(fileName: string, content: string): Promise<void> {
    const existing = await findPrivateFile(fileName, [this.backupFolder]);
    if (existing) {
      await updateFileContent(existing.fileId, content);
    } else {
      await createPrivateFile({ name: fileName, content, subfolders: [this.backupFolder] });
    }
  }
}
