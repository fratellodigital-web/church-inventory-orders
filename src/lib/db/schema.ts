// Formato del file dati del Fondo Biblico (fondo-biblico-dati.json).
// Stessa busta del file di Amministra: { format, version, data, history }.
// I campi delle entità sono gli stessi delle tabelle Supabase (src/integrations/supabase/types.ts),
// così la conversione dei dati e la riscrittura delle query restano 1:1.
import { z } from "zod";

export const FORMAT = 1 as const;

export const PEDIDO_STATUS = [
  "pendente",
  "aprovado",
  "pago",
  "em_separacao",
  "entregue",
  "cancelado",
] as const;
export const MOVIMENTACAO_TIPO = [
  "entrada",
  "saida",
  "reserva",
  "estorno_reserva",
  "ajuste",
] as const;
export const DEPOSITO_STATUS = ["pendente", "confirmado", "rejeitado"] as const;
export const MOVIMENTACAO_SALDO_TIPO = ["deposito", "uso_pedido", "estorno", "ajuste"] as const;
export const SETTORI_DB = ["01", "02", "03", "04"] as const;

const id = z.string().min(1);
const timestamp = z.string().min(1);
const textOrNull = z.string().nullable();
const intNonNeg = z.number().int().nonnegative();
const money = z.number().finite();
const moneyNonNeg = z.number().finite().nonnegative();
/** Data di calendario AAAA-MM-GG. */
export const DATA_YMD = /^\d{4}-\d{2}-\d{2}$/;

export const igrejaSchema = z.object({
  id,
  nome: z.string().min(1),
  cidade: textOrNull,
  regiao: z.enum(SETTORI_DB).nullable(),
  responsavel: textOrNull,
  telefone: textOrNull,
  ativo: z.boolean(),
  saldo: moneyNonNeg,
  created_at: timestamp,
  updated_at: timestamp,
});

export const categoriaSchema = z.object({
  id,
  nome: z.string().min(1),
  created_at: timestamp,
});

export const produtoSchema = z.object({
  id,
  nome: z.string().min(1),
  codigo: textOrNull,
  descricao: textOrNull,
  categoria_id: z.string().nullable(),
  unidade: z.string().min(1),
  preco: moneyNonNeg,
  estoque_fisico: intNonNeg,
  estoque_disponivel: intNonNeg,
  estoque_minimo: intNonNeg,
  foto_url: textOrNull,
  ativo: z.boolean(),
  created_at: timestamp,
  updated_at: timestamp,
});

/** Riga di pedido_itens, annidata nel pedido (pedido_id è implicito). */
export const pedidoItemSchema = z.object({
  id,
  produto_id: id,
  quantidade: z.number().int().positive(),
  snapshot_nome: z.string(),
  snapshot_preco: money.nullable(),
  snapshot_unidade: z.string(),
  created_at: timestamp,
});

export const pedidoSchema = z.object({
  id,
  numero: z.string().min(1),
  igreja_id: id,
  status: z.enum(PEDIDO_STATUS),
  solicitante_nome: textOrNull,
  observacao: textOrNull,
  comprovante_url: textOrNull,
  comprovante_numero: textOrNull,
  comprovante_drive_file_id: textOrNull,
  valor_pago_saldo: moneyNonNeg,
  valor_pago_bonifico: moneyNonNeg,
  aprovado_em: textOrNull,
  pago_em: textOrNull,
  entregue_em: textOrNull,
  cancelado_em: textOrNull,
  created_at: timestamp,
  updated_at: timestamp,
  itens: z.array(pedidoItemSchema),
});

export const movimentacaoEstoqueSchema = z.object({
  id,
  produto_id: id,
  pedido_id: z.string().nullable(),
  tipo: z.enum(MOVIMENTACAO_TIPO),
  quantidade: z.number().int(),
  observacao: textOrNull,
  created_at: timestamp,
});

export const depositoSchema = z.object({
  id,
  igreja_id: id,
  valor: z.number().finite().positive(),
  numero_transacao: z.string(),
  /** Giorno del bonifico (AAAA-MM-GG). null nei depositi vecchi: si usa created_at. */
  data_deposito: z.string().regex(DATA_YMD).nullable().default(null),
  status: z.enum(DEPOSITO_STATUS),
  imagem_url: textOrNull,
  drive_file_id: textOrNull,
  observacao_admin: textOrNull,
  confirmado_em: textOrNull,
  rejeitado_em: textOrNull,
  created_at: timestamp,
});

export const movimentacaoSaldoSchema = z.object({
  id,
  igreja_id: id,
  tipo: z.enum(MOVIMENTACAO_SALDO_TIPO),
  valor: money,
  deposito_id: z.string().nullable(),
  pedido_id: z.string().nullable(),
  descricao: textOrNull,
  created_at: timestamp,
});

export const documentoSaidaSchema = z.object({
  id,
  numero: z.string().min(1),
  pedido_id: id,
  pdf_url: textOrNull,
  drive_file_id: textOrNull,
  created_at: timestamp,
});

/** Contatori globali come le sequence Postgres (pedido_numero_seq, documento_numero_seq). */
export const contadoresSchema = z.object({
  pedido: intNonNeg,
  documento: intNonNeg,
});

export const adminConfigSchema = z.object({
  password: z.string(),
  updated_at: timestamp,
});

export const dataSchema = z.object({
  igrejas: z.array(igrejaSchema),
  categorias: z.array(categoriaSchema),
  produtos: z.array(produtoSchema),
  pedidos: z.array(pedidoSchema),
  movimentacoesEstoque: z.array(movimentacaoEstoqueSchema),
  depositos: z.array(depositoSchema),
  movimentacoesSaldo: z.array(movimentacaoSaldoSchema),
  documentosSaida: z.array(documentoSaidaSchema),
  contadores: contadoresSchema,
  adminConfig: adminConfigSchema.nullable(),
});

export const historyEntrySchema = z.object({
  id: z.string(),
  at: timestamp,
  user: z.string(),
  text: z.string(),
});

export const dataFileSchema = z.object({
  format: z.literal(FORMAT),
  version: intNonNeg,
  data: dataSchema,
  history: z.array(historyEntrySchema),
});

export type Igreja = z.infer<typeof igrejaSchema>;
export type Categoria = z.infer<typeof categoriaSchema>;
export type Produto = z.infer<typeof produtoSchema>;
export type PedidoItem = z.infer<typeof pedidoItemSchema>;
export type Pedido = z.infer<typeof pedidoSchema>;
export type PedidoStatus = Pedido["status"];
export type MovimentacaoEstoque = z.infer<typeof movimentacaoEstoqueSchema>;
export type Deposito = z.infer<typeof depositoSchema>;
export type MovimentacaoSaldo = z.infer<typeof movimentacaoSaldoSchema>;
export type DocumentoSaida = z.infer<typeof documentoSaidaSchema>;
export type AdminConfig = z.infer<typeof adminConfigSchema>;
export type FondoData = z.infer<typeof dataSchema>;
export type HistoryEntry = z.infer<typeof historyEntrySchema>;
export type DataFile = z.infer<typeof dataFileSchema>;

export function emptyData(): FondoData {
  return {
    igrejas: [],
    categorias: [],
    produtos: [],
    pedidos: [],
    movimentacoesEstoque: [],
    depositos: [],
    movimentacoesSaldo: [],
    documentosSaida: [],
    contadores: { pedido: 0, documento: 0 },
    adminConfig: null,
  };
}

export function emptyDataFile(): DataFile {
  return { format: FORMAT, version: 0, data: emptyData(), history: [] };
}

/**
 * Vincoli che in Postgres erano UNIQUE / FOREIGN KEY.
 * Restituisce l'elenco dei problemi (vuoto = tutto ok).
 */
export function checkIntegrity(d: FondoData): string[] {
  const problems: string[] = [];

  const uniqueBy = <T>(list: T[], key: (x: T) => string, label: string) => {
    const seen = new Set<string>();
    for (const x of list) {
      const k = key(x);
      if (seen.has(k)) problems.push(`${label} duplicato: ${k}`);
      seen.add(k);
    }
    return seen;
  };

  const igrejaIds = uniqueBy(d.igrejas, (x) => x.id, "igrejas.id");
  const categoriaIds = uniqueBy(d.categorias, (x) => x.id, "categorias.id");
  uniqueBy(d.categorias, (x) => x.nome, "categorias.nome");
  const produtoIds = uniqueBy(d.produtos, (x) => x.id, "produtos.id");
  const pedidoIds = uniqueBy(d.pedidos, (x) => x.id, "pedidos.id");
  uniqueBy(d.pedidos, (x) => x.numero, "pedidos.numero");
  uniqueBy(
    d.pedidos.flatMap((p) => p.itens),
    (x) => x.id,
    "pedido_itens.id",
  );
  uniqueBy(d.movimentacoesEstoque, (x) => x.id, "movimentacoes_estoque.id");
  const depositoIds = uniqueBy(d.depositos, (x) => x.id, "depositos.id");
  uniqueBy(d.movimentacoesSaldo, (x) => x.id, "movimentacoes_saldo.id");
  uniqueBy(d.documentosSaida, (x) => x.id, "documentos_saida.id");
  uniqueBy(d.documentosSaida, (x) => x.numero, "documentos_saida.numero");
  uniqueBy(d.documentosSaida, (x) => x.pedido_id, "documentos_saida.pedido_id");

  const fk = (ok: boolean, msg: string) => {
    if (!ok) problems.push(msg);
  };

  for (const p of d.produtos) {
    fk(
      p.categoria_id === null || categoriaIds.has(p.categoria_id),
      `produto ${p.id}: categoria ${p.categoria_id} inesistente`,
    );
  }
  for (const p of d.pedidos) {
    fk(igrejaIds.has(p.igreja_id), `pedido ${p.numero}: igreja ${p.igreja_id} inesistente`);
    for (const it of p.itens) {
      fk(produtoIds.has(it.produto_id), `pedido ${p.numero}: produto ${it.produto_id} inesistente`);
    }
  }
  for (const m of d.movimentacoesEstoque) {
    fk(
      produtoIds.has(m.produto_id),
      `movimentacao_estoque ${m.id}: produto ${m.produto_id} inesistente`,
    );
    fk(
      m.pedido_id === null || pedidoIds.has(m.pedido_id),
      `movimentacao_estoque ${m.id}: pedido ${m.pedido_id} inesistente`,
    );
  }
  for (const dep of d.depositos) {
    fk(igrejaIds.has(dep.igreja_id), `deposito ${dep.id}: igreja ${dep.igreja_id} inesistente`);
  }
  for (const m of d.movimentacoesSaldo) {
    fk(igrejaIds.has(m.igreja_id), `movimentacao_saldo ${m.id}: igreja ${m.igreja_id} inesistente`);
    fk(
      m.deposito_id === null || depositoIds.has(m.deposito_id),
      `movimentacao_saldo ${m.id}: deposito ${m.deposito_id} inesistente`,
    );
    fk(
      m.pedido_id === null || pedidoIds.has(m.pedido_id),
      `movimentacao_saldo ${m.id}: pedido ${m.pedido_id} inesistente`,
    );
  }
  for (const doc of d.documentosSaida) {
    fk(
      pedidoIds.has(doc.pedido_id),
      `documento_saida ${doc.numero}: pedido ${doc.pedido_id} inesistente`,
    );
  }

  return problems;
}

export class InvalidDataFileError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`File dati non valido:\n- ${problems.slice(0, 20).join("\n- ")}`);
    this.name = "InvalidDataFileError";
    this.problems = problems;
  }
}

/** Analizza e valida il testo del file. Lancia InvalidDataFileError se non è valido. */
export function parseDataFile(text: string): DataFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new InvalidDataFileError([
      `JSON non valido: ${e instanceof Error ? e.message : String(e)}`,
    ]);
  }
  const res = dataFileSchema.safeParse(raw);
  if (!res.success) {
    throw new InvalidDataFileError(
      res.error.issues.map((i) => `${i.path.join(".") || "(radice)"}: ${i.message}`),
    );
  }
  const problems = checkIntegrity(res.data.data);
  if (problems.length > 0) throw new InvalidDataFileError(problems);
  return res.data;
}

/** Valida i dati dopo una modifica. Lancia InvalidDataFileError se non sono validi. */
export function validateData(d: FondoData): FondoData {
  const res = dataSchema.safeParse(d);
  if (!res.success) {
    throw new InvalidDataFileError(
      res.error.issues.map((i) => `${i.path.join(".") || "(radice)"}: ${i.message}`),
    );
  }
  const problems = checkIntegrity(res.data);
  if (problems.length > 0) throw new InvalidDataFileError(problems);
  return res.data;
}
