// Admin server functions. Auth via signed cookie (admin-session.server).
// Dati: file JSON (src/lib/db), non più Supabase. Ogni modifica passa da db.mutate() (atomica).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

async function db() {
  const { getStore } = await import("./db/index.server");
  return getStore();
}

/** Verifica il cookie admin e restituisce lo store. */
async function admin() {
  const { isAdmin } = await import("./admin-session.server");
  if (!isAdmin()) throw new Error("Unauthorized");
  return db();
}

async function ops() {
  return import("./db/operations");
}

async function queries() {
  return import("./db/queries");
}

const ADMIN = "admin";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];

function checkImage(
  img: { base64: string; contentType: string; nome: string },
  defaultExt = "bin",
) {
  if (!IMAGE_TYPES.includes(img.contentType)) throw new Error("Formato immagine non supportato");
  const bytes = Buffer.from(img.base64, "base64");
  if (bytes.byteLength > 5 * 1024 * 1024) throw new Error("Immagine più grande di 5 MB");
  const ext = (img.nome.split(".").pop() || defaultExt).toLowerCase().replace(/[^a-z0-9]/g, "");
  return { bytes, ext };
}

// ============ AUTH ============
export const adminLogin = createServerFn({ method: "POST" })
  .inputValidator((d: { password: string }) => ({ password: String(d.password) }))
  .handler(async ({ data }) => {
    const cfg = (await (await db()).read()).adminConfig;
    if (!cfg || cfg.password !== data.password) throw new Error("Password errata");
    const { issueAdminCookie } = await import("./admin-session.server");
    issueAdminCookie();
    return { ok: true };
  });

export const adminLogout = createServerFn({ method: "POST" }).handler(async () => {
  const { clearAdminCookie } = await import("./admin-session.server");
  clearAdminCookie();
  return { ok: true };
});

export const adminCheck = createServerFn({ method: "GET" }).handler(async () => {
  const { isAdmin } = await import("./admin-session.server");
  return { isAdmin: isAdmin() };
});

export const adminChangePassword = createServerFn({ method: "POST" })
  .inputValidator((d: { atual: string; nova: string }) => ({
    atual: String(d.atual),
    nova: z.string().min(4).max(120).parse(d.nova),
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { cambiarPassword } = await ops();
    await store.mutate({ text: "Password admin cambiata", user: ADMIN }, (d, ctx) =>
      cambiarPassword(d, ctx, data),
    );
    return { ok: true };
  });

// ============ PEDIDOS ============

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

function formatComprovanteDate(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const adminListarPedidos = createServerFn({ method: "GET" })
  .inputValidator(
    (
      d:
        | {
            status?: string | null;
            igreja_id?: string | null;
            data_de?: string | null;
            data_ate?: string | null;
          }
        | undefined,
    ) => ({
      status: d?.status ?? null,
      igreja_id: d?.igreja_id ?? null,
      data_de: d?.data_de ?? null,
      data_ate: d?.data_ate ?? null,
    }),
  )
  .handler(async ({ data }) => {
    const store = await admin();
    const { adminPedidos } = await queries();
    return adminPedidos(await store.read(), data);
  });

export const adminGetPedido = createServerFn({ method: "GET" })
  .inputValidator((d: { id: string }) => ({ id: z.string().uuid().parse(d.id) }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { adminPedidoDettaglio } = await queries();
    return adminPedidoDettaglio(await store.read(), data.id);
  });

export const adminSalvarComprovante = createServerFn({ method: "POST" })
  .inputValidator(
    (d: {
      id: string;
      comprovante_numero?: string | null;
      imagem?: { base64: string; contentType: string; nome: string } | null;
    }) => ({
      id: z.string().uuid().parse(d.id),
      comprovante_numero: d.comprovante_numero
        ? z.string().max(100).parse(d.comprovante_numero)
        : null,
      imagem: d.imagem ?? null,
    }),
  )
  .handler(async ({ data }) => {
    const store = await admin();
    let upload: { comprovante_url: string; comprovante_drive_file_id: string } | null = null;

    if (data.imagem) {
      const { bytes, ext } = checkImage(data.imagem);
      const { nomeIgrejaDoPedido } = await queries();
      const igrejaNome = nomeIgrejaDoPedido(await store.read(), data.id) ?? "igreja";
      const driveFileName = `${formatComprovanteDate()}_${sanitizeDriveFilePart(igrejaNome)}_comprovante.${ext}`;

      const { uploadFile } = await import("./google-drive.server");
      const uploaded = await uploadFile({
        name: driveFileName,
        buffer: bytes,
        mimeType: data.imagem.contentType,
        subfolders: ["comprovantes", data.id],
      });
      upload = { comprovante_url: uploaded.viewUrl, comprovante_drive_file_id: uploaded.fileId };
    }

    const { salvarComprovante } = await ops();
    await store.mutate({ text: "Ricevuta salvata", user: ADMIN }, (d, ctx) =>
      salvarComprovante(d, ctx, {
        id: data.id,
        comprovante_numero: data.comprovante_numero,
        upload,
      }),
    );
    return {
      ok: true,
      comprovante_url: upload?.comprovante_url ?? null,
      comprovante_drive_file_id: upload?.comprovante_drive_file_id ?? null,
    };
  });

const editarPedidoSchema = z.object({
  id: z.string().uuid(),
  solicitante_nome: z.string().max(120).optional().nullable(),
  observacao: z.string().max(1000).optional().nullable(),
  itens: z
    .array(
      z.object({
        produto_id: z.string().uuid(),
        quantidade: z.number().int().positive().max(10000),
      }),
    )
    .min(1)
    .max(100),
});

export const adminEditarPedido = createServerFn({ method: "POST" })
  .inputValidator((d) => editarPedidoSchema.parse(d))
  .handler(async ({ data }) => {
    const store = await admin();
    const { editarPedido } = await ops();
    await store.mutate({ text: "Ordine modificato", user: ADMIN }, (d, ctx) =>
      editarPedido(d, ctx, data),
    );
    return { ok: true };
  });

export const adminAprovarPedido = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string }) => ({ id: z.string().uuid().parse(d.id) }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { aprovarPedido } = await ops();
    await store.mutate({ text: "Ordine approvato", user: ADMIN }, (d, ctx) =>
      aprovarPedido(d, ctx, data),
    );
    return { ok: true };
  });

export const adminMarcarPago = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; pagar_bonifico_restante?: boolean }) => ({
    id: z.string().uuid().parse(d.id),
    pagar_bonifico_restante: Boolean(d.pagar_bonifico_restante),
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { marcarPago, setDocumentoPdf } = await ops();

    // Stock fisico + documento di uscita + stato "pago" in una sola modifica.
    const doc = await store.mutate({ text: "Ordine pagato", user: ADMIN }, (d, ctx) =>
      marcarPago(d, ctx, data),
    );

    // PDF su Google Drive (fuori dalla modifica: è rete). Se fallisce, l'ordine resta pagato
    // e il PDF si genera su richiesta dall'API /api/public/documento/$numero.
    try {
      const { gerarDocumentoSaidaPDF } = await import("./pdf.server");
      const { uploadFile } = await import("./google-drive.server");
      const pdfBytes = await gerarDocumentoSaidaPDF(doc.documento_numero);
      const uploaded = await uploadFile({
        name: `${doc.documento_numero}.pdf`,
        buffer: Buffer.from(pdfBytes),
        mimeType: "application/pdf",
        subfolders: ["documentos"],
      });
      await store.mutate({ text: `PDF ${doc.documento_numero} salvato`, user: ADMIN }, (d, ctx) =>
        setDocumentoPdf(d, ctx, {
          documento_id: doc.documento_id,
          pdf_url: uploaded.contentUrl,
          drive_file_id: uploaded.fileId,
        }),
      );
    } catch (e) {
      console.error("[Drive] Falha ao salvar PDF do documento:", e);
    }

    return { documento_numero: doc.documento_numero };
  });

export const adminAplicarSaldoPedido = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; valor: number }) => ({
    id: z.string().uuid().parse(d.id),
    valor: z.number().positive().max(1_000_000).parse(d.valor),
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { aplicarSaldoPedido } = await ops();
    return store.mutate({ text: "Saldo applicato all'ordine", user: ADMIN }, (d, ctx) =>
      aplicarSaldoPedido(d, ctx, data),
    );
  });

export const adminMudarStatus = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; status: "em_separacao" | "entregue" }) => ({
    id: z.string().uuid().parse(d.id),
    status: z.enum(["em_separacao", "entregue"]).parse(d.status),
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { mudarStatus } = await ops();
    await store.mutate({ text: `Stato ordine: ${data.status}`, user: ADMIN }, (d, ctx) =>
      mudarStatus(d, ctx, data),
    );
    return { ok: true };
  });

export const adminCancelarPedido = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string }) => ({ id: z.string().uuid().parse(d.id) }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { cancelarPedido } = await ops();
    await store.mutate({ text: "Ordine annullato", user: ADMIN }, (d, ctx) =>
      cancelarPedido(d, ctx, data),
    );
    return { ok: true };
  });

// ============ PRODUTOS ============
export const adminListarProdutos = createServerFn({ method: "GET" }).handler(async () => {
  const store = await admin();
  const { adminProdutos } = await queries();
  return adminProdutos(await store.read());
});

export const adminListarCategorias = createServerFn({ method: "GET" }).handler(async () => {
  const store = await admin();
  const { adminCategorias } = await queries();
  return adminCategorias(await store.read());
});

export const adminSalvarProduto = createServerFn({ method: "POST" })
  .inputValidator(
    (d: {
      id?: string | null;
      nome: string;
      codigo?: string | null;
      descricao?: string | null;
      categoria_id?: string | null;
      unidade: string;
      preco?: number;
      foto_url?: string | null;
      imagem?: { base64: string; contentType: string; nome: string } | null;
      estoque_minimo?: number;
      ativo?: boolean;
    }) => ({
      id: d.id || null,
      nome: z.string().min(1).max(200).parse(d.nome),
      codigo: d.codigo || null,
      descricao: d.descricao || null,
      categoria_id: d.categoria_id || null,
      unidade: z.string().min(1).max(20).parse(d.unidade),
      preco: z
        .number()
        .min(0)
        .parse(Number(d.preco ?? 0)),
      foto_url: d.foto_url || null,
      imagem: d.imagem ?? null,
      estoque_minimo: Number(d.estoque_minimo ?? 0),
      ativo: d.ativo ?? true,
    }),
  )
  .handler(async ({ data }) => {
    const store = await admin();
    const { salvarProduto, setFotoProduto } = await ops();

    // Controlla l'immagine prima di salvare, così un file sbagliato non lascia un prodotto a metà.
    const img = data.imagem ? checkImage(data.imagem, "jpg") : null;

    const { id: produtoId } = await store.mutate(
      {
        text: data.id ? `Prodotto modificato: ${data.nome}` : `Nuovo prodotto: ${data.nome}`,
        user: ADMIN,
      },
      (d, ctx) =>
        salvarProduto(d, ctx, {
          id: data.id,
          payload: {
            nome: data.nome,
            codigo: data.codigo,
            descricao: data.descricao,
            categoria_id: data.categoria_id,
            unidade: data.unidade,
            preco: data.preco,
            estoque_minimo: data.estoque_minimo,
            ativo: data.ativo,
          },
        }),
    );

    if (img && data.imagem) {
      const { uploadFile } = await import("./google-drive.server");
      const uploaded = await uploadFile({
        name: `foto.${img.ext}`,
        buffer: img.bytes,
        mimeType: data.imagem.contentType,
        subfolders: ["produtos", produtoId],
      });
      await store.mutate({ text: `Foto prodotto: ${data.nome}`, user: ADMIN }, (d, ctx) =>
        setFotoProduto(d, ctx, { id: produtoId, foto_url: uploaded.viewUrl }),
      );
    }

    return { id: produtoId };
  });

export const adminCriarCategoria = createServerFn({ method: "POST" })
  .inputValidator((d: { nome: string }) => ({ nome: z.string().min(1).max(80).parse(d.nome) }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { criarCategoria } = await ops();
    return store.mutate({ text: `Nuova categoria: ${data.nome}`, user: ADMIN }, (d, ctx) =>
      criarCategoria(d, ctx, data),
    );
  });

// ============ IGREJAS ============
export const adminListarIgrejas = createServerFn({ method: "GET" }).handler(async () => {
  const store = await admin();
  const { adminIgrejas } = await queries();
  return adminIgrejas(await store.read());
});

export const adminSalvarIgreja = createServerFn({ method: "POST" })
  .inputValidator(
    (d: {
      id?: string | null;
      nome: string;
      cidade?: string | null;
      regiao?: string | null;
      responsavel?: string | null;
      telefone?: string | null;
      ativo?: boolean;
    }) => ({
      id: d.id || null,
      nome: z.string().min(1).max(200).parse(d.nome),
      cidade: d.cidade || null,
      regiao: d.regiao ? z.enum(["01", "02", "03", "04"]).parse(d.regiao) : null,
      responsavel: d.responsavel || null,
      telefone: d.telefone || null,
      ativo: d.ativo ?? true,
    }),
  )
  .handler(async ({ data }) => {
    const store = await admin();
    const { salvarIgreja } = await ops();
    const { id, ...payload } = data;
    return store.mutate(
      { text: id ? `Chiesa modificata: ${data.nome}` : `Nuova chiesa: ${data.nome}`, user: ADMIN },
      (d, ctx) => salvarIgreja(d, ctx, { id, payload }),
    );
  });

// ============ ESTOQUE ============
export const adminEntradaEstoque = createServerFn({ method: "POST" })
  .inputValidator((d: { produto_id: string; quantidade: number; observacao?: string | null }) => ({
    produto_id: z.string().uuid().parse(d.produto_id),
    quantidade: z.number().int().positive().max(100000).parse(d.quantidade),
    observacao: d.observacao || null,
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { entradaEstoque } = await ops();
    await store.mutate({ text: `Entrata magazzino (+${data.quantidade})`, user: ADMIN }, (d, ctx) =>
      entradaEstoque(d, ctx, data),
    );
    return { ok: true };
  });

export const adminListarMovimentacoes = createServerFn({ method: "GET" }).handler(async () => {
  const store = await admin();
  const { adminMovimentacoes } = await queries();
  return adminMovimentacoes(await store.read());
});

// ============ DEPOSITOS / SALDO ============
export const adminListarDepositos = createServerFn({ method: "GET" })
  .inputValidator((d: { status?: string | null } | undefined) => ({
    status: d?.status ?? null,
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { adminDepositos } = await queries();
    return adminDepositos(await store.read(), data.status);
  });

export const adminConfirmarDeposito = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; observacao_admin?: string | null }) => ({
    id: z.string().uuid().parse(d.id),
    observacao_admin: d.observacao_admin ? z.string().max(500).parse(d.observacao_admin) : null,
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { confirmarDeposito } = await ops();
    return store.mutate({ text: "Deposito confermato", user: ADMIN }, (d, ctx) =>
      confirmarDeposito(d, ctx, data),
    );
  });

export const adminAlterarDataDeposito = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; data_deposito: string }) => ({
    id: z.string().uuid().parse(d.id),
    data_deposito: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .parse(d.data_deposito),
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { alterarDataDeposito } = await ops();
    return store.mutate({ text: "Data del deposito modificata", user: ADMIN }, (d, ctx) =>
      alterarDataDeposito(d, ctx, data),
    );
  });

export const adminRejeitarDeposito = createServerFn({ method: "POST" })
  .inputValidator((d: { id: string; observacao_admin?: string | null }) => ({
    id: z.string().uuid().parse(d.id),
    observacao_admin: d.observacao_admin ? z.string().max(500).parse(d.observacao_admin) : null,
  }))
  .handler(async ({ data }) => {
    const store = await admin();
    const { rejeitarDeposito } = await ops();
    await store.mutate({ text: "Deposito rifiutato", user: ADMIN }, (d, ctx) =>
      rejeitarDeposito(d, ctx, data),
    );
    return { ok: true };
  });
