// Conversione delle righe Supabase → file dati (etapa 2). Funzione pura: nessun accesso a rete o disco,
// così si può testare. Lo script scripts/export-supabase-to-json.ts fa la lettura e la scrittura.
import { FORMAT, type DataFile, type FondoData, type HistoryEntry } from "./schema.ts";
import { settoreDaChiesa } from "./settori-map.ts";

type Row = Record<string, unknown>;

export type SupabaseRows = {
  igrejas: Row[];
  categorias: Row[];
  produtos: Row[];
  pedidos: Row[];
  pedido_itens: Row[];
  movimentacoes_estoque: Row[];
  depositos: Row[];
  movimentacoes_saldo: Row[];
  documentos_saida: Row[];
  admin_config: Row[];
};

export const SUPABASE_TABLES: (keyof SupabaseRows)[] = [
  "igrejas",
  "categorias",
  "produtos",
  "pedidos",
  "pedido_itens",
  "movimentacoes_estoque",
  "depositos",
  "movimentacoes_saldo",
  "documentos_saida",
  "admin_config",
];

export type ConversionReport = {
  counts: { tabella: string; origine: number; destinazione: number }[];
  avvisi: string[];
  settori: { "01": number; "02": number; "03": number; "04": number; senza: number };
  chieseSenzaSettore: string[];
};

const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
/** PostgREST può restituire NUMERIC come stringa: normalizziamo sempre a number. */
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
/** Timestamp in ISO 8601 (Postgres a volte usa lo spazio al posto della T). */
const ts = (v: unknown): string => {
  const s = str(v);
  if (!s) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
};
const tsOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : ts(v));

/** Numero progressivo da "PED-2026-00042" → 42 (0 se non riconosciuto). */
export function numeroProgressivo(numero: string): number {
  const m = /-(\d+)$/.exec(numero);
  return m ? Number(m[1]) : 0;
}

const byCreated = (a: { created_at: string }, b: { created_at: string }) =>
  a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;

export function convertSupabaseRows(
  rows: SupabaseRows,
  opts: { now?: Date; user?: string } = {},
): { file: DataFile; report: ConversionReport } {
  const now = opts.now ?? new Date();
  const avvisi: string[] = [];

  const igrejas: FondoData["igrejas"] = rows.igrejas.map((r) => {
    const nome = str(r.nome);
    const cidade = strOrNull(r.cidade);
    const regiaoOriginale = strOrNull(r.regiao);
    const regiao = settoreDaChiesa({ nome, cidade, regiao: regiaoOriginale });
    return {
      id: str(r.id),
      nome,
      cidade,
      regiao,
      responsavel: strOrNull(r.responsavel),
      telefone: strOrNull(r.telefone),
      ativo: bool(r.ativo, true),
      saldo: num(r.saldo),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at ?? r.created_at),
    };
  });

  const categorias: FondoData["categorias"] = rows.categorias.map((r) => ({
    id: str(r.id),
    nome: str(r.nome),
    created_at: ts(r.created_at),
  }));

  const produtos: FondoData["produtos"] = rows.produtos.map((r) => ({
    id: str(r.id),
    nome: str(r.nome),
    codigo: strOrNull(r.codigo),
    descricao: strOrNull(r.descricao),
    categoria_id: strOrNull(r.categoria_id),
    unidade: str(r.unidade) || "un",
    preco: num(r.preco),
    estoque_fisico: num(r.estoque_fisico),
    estoque_disponivel: num(r.estoque_disponivel),
    estoque_minimo: num(r.estoque_minimo),
    foto_url: strOrNull(r.foto_url),
    ativo: bool(r.ativo, true),
    created_at: ts(r.created_at),
    updated_at: ts(r.updated_at ?? r.created_at),
  }));

  // pedido_itens annidati nel loro pedido.
  const itensPorPedido = new Map<string, FondoData["pedidos"][number]["itens"]>();
  for (const r of rows.pedido_itens) {
    const pedidoId = str(r.pedido_id);
    const list = itensPorPedido.get(pedidoId) ?? [];
    list.push({
      id: str(r.id),
      produto_id: str(r.produto_id),
      quantidade: num(r.quantidade),
      snapshot_nome: str(r.snapshot_nome),
      snapshot_preco: numOrNull(r.snapshot_preco),
      snapshot_unidade: str(r.snapshot_unidade),
      created_at: ts(r.created_at),
    });
    itensPorPedido.set(pedidoId, list);
  }

  const pedidos: FondoData["pedidos"] = rows.pedidos.map((r) => {
    const id = str(r.id);
    const itens = (itensPorPedido.get(id) ?? []).sort(byCreated);
    itensPorPedido.delete(id);
    return {
      id,
      numero: str(r.numero),
      igreja_id: str(r.igreja_id),
      status: str(r.status) as FondoData["pedidos"][number]["status"],
      solicitante_nome: strOrNull(r.solicitante_nome),
      observacao: strOrNull(r.observacao),
      comprovante_url: strOrNull(r.comprovante_url),
      comprovante_numero: strOrNull(r.comprovante_numero),
      comprovante_drive_file_id: strOrNull(r.comprovante_drive_file_id),
      valor_pago_saldo: num(r.valor_pago_saldo),
      valor_pago_bonifico: num(r.valor_pago_bonifico),
      aprovado_em: tsOrNull(r.aprovado_em),
      pago_em: tsOrNull(r.pago_em),
      entregue_em: tsOrNull(r.entregue_em),
      cancelado_em: tsOrNull(r.cancelado_em),
      created_at: ts(r.created_at),
      updated_at: ts(r.updated_at ?? r.created_at),
      itens,
    };
  });
  let itensOrfani = 0;
  for (const [pedidoId, list] of itensPorPedido) {
    itensOrfani += list.length;
    avvisi.push(
      `${list.length} item/s di pedido_itens con pedido_id ${pedidoId} inesistente: scartati.`,
    );
  }

  const movimentacoesEstoque: FondoData["movimentacoesEstoque"] = rows.movimentacoes_estoque.map(
    (r) => ({
      id: str(r.id),
      produto_id: str(r.produto_id),
      pedido_id: strOrNull(r.pedido_id),
      tipo: str(r.tipo) as FondoData["movimentacoesEstoque"][number]["tipo"],
      quantidade: num(r.quantidade),
      observacao: strOrNull(r.observacao),
      created_at: ts(r.created_at),
    }),
  );

  const depositos: FondoData["depositos"] = rows.depositos.map((r) => ({
    id: str(r.id),
    igreja_id: str(r.igreja_id),
    valor: num(r.valor),
    numero_transacao: str(r.numero_transacao),
    data_deposito: null,
    status: str(r.status) as FondoData["depositos"][number]["status"],
    imagem_url: strOrNull(r.imagem_url),
    drive_file_id: strOrNull(r.drive_file_id),
    observacao_admin: strOrNull(r.observacao_admin),
    confirmado_em: tsOrNull(r.confirmado_em),
    rejeitado_em: tsOrNull(r.rejeitado_em),
    created_at: ts(r.created_at),
  }));

  const movimentacoesSaldo: FondoData["movimentacoesSaldo"] = rows.movimentacoes_saldo.map((r) => ({
    id: str(r.id),
    igreja_id: str(r.igreja_id),
    tipo: str(r.tipo) as FondoData["movimentacoesSaldo"][number]["tipo"],
    valor: num(r.valor),
    deposito_id: strOrNull(r.deposito_id),
    pedido_id: strOrNull(r.pedido_id),
    descricao: strOrNull(r.descricao),
    created_at: ts(r.created_at),
  }));

  const documentosSaida: FondoData["documentosSaida"] = rows.documentos_saida.map((r) => ({
    id: str(r.id),
    numero: str(r.numero),
    pedido_id: str(r.pedido_id),
    pdf_url: strOrNull(r.pdf_url),
    drive_file_id: strOrNull(r.drive_file_id),
    created_at: ts(r.created_at),
  }));

  // Le sequence Postgres non sono leggibili via API: ripartiamo dal numero più alto già usato.
  const contadores = {
    pedido: Math.max(0, ...pedidos.map((p) => numeroProgressivo(p.numero))),
    documento: Math.max(0, ...documentosSaida.map((d) => numeroProgressivo(d.numero))),
  };

  const adminRow = rows.admin_config.find((r) => num(r.id) === 1) ?? rows.admin_config[0];
  const adminConfig = adminRow
    ? { password: str(adminRow.password), updated_at: ts(adminRow.updated_at ?? now.toISOString()) }
    : null;
  if (!adminConfig) avvisi.push("admin_config vuota: nessuna password admin nel file.");

  const data: FondoData = {
    igrejas: igrejas.sort(byCreated),
    categorias: categorias.sort(byCreated),
    produtos: produtos.sort(byCreated),
    pedidos: pedidos.sort(byCreated),
    movimentacoesEstoque: movimentacoesEstoque.sort(byCreated),
    depositos: depositos.sort(byCreated),
    movimentacoesSaldo: movimentacoesSaldo.sort(byCreated),
    documentosSaida: documentosSaida.sort(byCreated),
    contadores,
    adminConfig,
  };

  const settori = { "01": 0, "02": 0, "03": 0, "04": 0, senza: 0 };
  const chieseSenzaSettore: string[] = [];
  for (const ig of igrejas) {
    if (ig.regiao) settori[ig.regiao]++;
    else {
      settori.senza++;
      chieseSenzaSettore.push(`${ig.nome}${ig.cidade ? ` (${ig.cidade})` : ""}`);
    }
  }

  const counts = [
    { tabella: "igrejas", origine: rows.igrejas.length, destinazione: data.igrejas.length },
    {
      tabella: "categorias",
      origine: rows.categorias.length,
      destinazione: data.categorias.length,
    },
    { tabella: "produtos", origine: rows.produtos.length, destinazione: data.produtos.length },
    { tabella: "pedidos", origine: rows.pedidos.length, destinazione: data.pedidos.length },
    {
      tabella: "pedido_itens",
      origine: rows.pedido_itens.length,
      destinazione: data.pedidos.reduce((n, p) => n + p.itens.length, 0),
    },
    {
      tabella: "movimentacoes_estoque",
      origine: rows.movimentacoes_estoque.length,
      destinazione: data.movimentacoesEstoque.length,
    },
    { tabella: "depositos", origine: rows.depositos.length, destinazione: data.depositos.length },
    {
      tabella: "movimentacoes_saldo",
      origine: rows.movimentacoes_saldo.length,
      destinazione: data.movimentacoesSaldo.length,
    },
    {
      tabella: "documentos_saida",
      origine: rows.documentos_saida.length,
      destinazione: data.documentosSaida.length,
    },
    {
      tabella: "admin_config",
      origine: rows.admin_config.length,
      destinazione: adminConfig ? 1 : 0,
    },
  ];
  if (itensOrfani > 0) avvisi.push(`Totale item orfani scartati: ${itensOrfani}.`);

  const entry: HistoryEntry = {
    id: `${now.getTime()}-import`,
    at: now.toISOString(),
    user: opts.user ?? "export-supabase",
    text: `File dei dati creato da Supabase (${data.igrejas.length} chiese, ${data.produtos.length} prodotti, ${data.pedidos.length} ordini)`,
  };

  return {
    file: { format: FORMAT, version: 1, data, history: [entry] },
    report: { counts, avvisi, settori, chieseSenzaSettore },
  };
}
