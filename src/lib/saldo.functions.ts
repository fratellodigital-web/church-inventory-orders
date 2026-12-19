// Public server functions for church saldo / deposits. Dati: file JSON (src/lib/db).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { roundMoney } from "./money";

function sanitizeDriveFilePart(value: string, maxLen = 60): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, maxLen) || "igreja"
  );
}

async function db() {
  const { getStore } = await import("./db/index.server");
  return getStore();
}

function formatDateYmd(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const obterSaldoIgreja = createServerFn({ method: "GET" })
  .inputValidator((d: { igreja_id: string }) => ({
    igreja_id: z.string().uuid().parse(d.igreja_id),
  }))
  .handler(async ({ data }) => {
    const { igrejaAtivaSaldo } = await import("./db/queries");
    const igreja = igrejaAtivaSaldo(await (await db()).read(), data.igreja_id);
    if (!igreja) throw new Error("Chiesa non valida");
    return igreja;
  });

export const listarDepositosIgreja = createServerFn({ method: "GET" })
  .inputValidator((d: { igreja_id: string }) => ({
    igreja_id: z.string().uuid().parse(d.igreja_id),
  }))
  .handler(async ({ data }) => {
    const { depositosDaIgreja } = await import("./db/queries");
    return depositosDaIgreja(await (await db()).read(), data.igreja_id);
  });

const criarDepositoSchema = z.object({
  igreja_id: z.string().uuid(),
  valor: z.number().positive().max(1_000_000),
  /** CRO / riferimento: non più richiesto (resta per i depositi vecchi). */
  numero_transacao: z.string().max(100).optional(),
  data_deposito: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  imagem: z.object({
    base64: z.string().min(1),
    contentType: z.string(),
    nome: z.string(),
  }),
});

export const criarDeposito = createServerFn({ method: "POST" })
  .inputValidator((d) => criarDepositoSchema.parse(d))
  .handler(async ({ data }) => {
    const store = await db();
    const igreja = (await store.read()).igrejas.find((i) => i.id === data.igreja_id);
    if (!igreja || !igreja.ativo) throw new Error("Chiesa non valida");

    const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];
    if (!allowed.includes(data.imagem.contentType)) {
      throw new Error("Formato immagine non supportato");
    }
    const bytes = Buffer.from(data.imagem.base64, "base64");
    if (bytes.byteLength > 5 * 1024 * 1024) throw new Error("Immagine più grande di 5 MB");

    const ext = (data.imagem.nome.split(".").pop() || "bin")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    const driveFileName = `${formatDateYmd()}_${sanitizeDriveFilePart(igreja.nome)}_deposito.${ext}`;

    const { uploadFile } = await import("./google-drive.server");
    const uploaded = await uploadFile({
      name: driveFileName,
      buffer: bytes,
      mimeType: data.imagem.contentType,
      subfolders: ["depositos", data.igreja_id],
    });

    const { criarDeposito: op } = await import("./db/operations");
    return store.mutate({ text: `Nuovo deposito (${igreja.nome})`, user: igreja.nome }, (d, ctx) =>
      op(d, ctx, {
        igreja_id: data.igreja_id,
        valor: roundMoney(data.valor),
        numero_transacao: data.numero_transacao ?? "",
        data_deposito: data.data_deposito ?? null,
        imagem_url: uploaded.viewUrl,
        drive_file_id: uploaded.fileId,
      }),
    );
  });
