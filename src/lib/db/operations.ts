// Tutte le modifiche ai dati, come funzioni pure sulla bozza di `db.mutate()`.
// Ognuna sostituisce le query Supabase corrispondenti, con la differenza che qui tutto avviene
// in UNA modifica atomica: o passa tutto (ordine + stock + movimenti) o non si scrive niente.
//
// Regola: le funzioni possono essere rieseguite (conflitto su Drive), quindi devono dipendere solo
// da `d`, `ctx` e dall'input — niente rete, niente Date.now(), niente stato esterno.
import { roundMoney, rimanentePedido, totalPedidoFromItens } from "../money.ts";
import type { MutationContext } from "./store.ts";
import { MutationRejectedError } from "./store.ts";
import { DATA_YMD } from "./schema.ts";
import type { FondoData, Pedido, Produto } from "./schema.ts";

type Ctx = MutationContext;

function fail(msg: string): never {
  throw new MutationRejectedError(msg);
}

function findPedido(d: FondoData, id: string): Pedido {
  return d.pedidos.find((p) => p.id === id) ?? fail("Ordine non trovato");
}

function findIgreja(d: FondoData, id: string) {
  return d.igrejas.find((i) => i.id === id) ?? fail("Chiesa non trovata");
}

function movEstoque(
  d: FondoData,
  ctx: Ctx,
  m: {
    produto_id: string;
    tipo: FondoData["movimentacoesEstoque"][number]["tipo"];
    quantidade: number;
    pedido_id?: string | null;
    observacao?: string | null;
  },
) {
  d.movimentacoesEstoque.push({
    id: ctx.newId(),
    produto_id: m.produto_id,
    pedido_id: m.pedido_id ?? null,
    tipo: m.tipo,
    quantidade: m.quantidade,
    observacao: m.observacao ?? null,
    created_at: ctx.nowIso,
  });
}

function movSaldo(
  d: FondoData,
  ctx: Ctx,
  m: {
    igreja_id: string;
    tipo: FondoData["movimentacoesSaldo"][number]["tipo"];
    valor: number;
    pedido_id?: string | null;
    deposito_id?: string | null;
    descricao?: string | null;
  },
) {
  d.movimentacoesSaldo.push({
    id: ctx.newId(),
    igreja_id: m.igreja_id,
    tipo: m.tipo,
    valor: m.valor,
    deposito_id: m.deposito_id ?? null,
    pedido_id: m.pedido_id ?? null,
    descricao: m.descricao ?? null,
    created_at: ctx.nowIso,
  });
}

function touch(row: { updated_at: string }, ctx: Ctx) {
  row.updated_at = ctx.nowIso;
}

/** Somma le quantità per prodotto (se lo stesso prodotto compare due volte nell'ordine). */
function quantitaPerProduto(itens: { produto_id: string; quantidade: number }[]) {
  const m = new Map<string, number>();
  for (const i of itens) m.set(i.produto_id, (m.get(i.produto_id) ?? 0) + i.quantidade);
  return m;
}

// ============================================================================
// PUBBLICO
// ============================================================================

export type CriarPedidoInput = {
  igreja_id: string;
  solicitante_nome?: string | null;
  observacao?: string | null;
  itens: { produto_id: string; quantidade: number }[];
};

/** Crea l'ordine e riserva lo stock (estoque_disponivel) nella stessa modifica. */
export function criarPedido(d: FondoData, ctx: Ctx, input: CriarPedidoInput) {
  const igreja = d.igrejas.find((i) => i.id === input.igreja_id);
  if (!igreja || !igreja.ativo) fail("Chiesa non valida");

  const prodMap = new Map(d.produtos.map((p) => [p.id, p]));
  for (const [produto_id, qtd] of quantitaPerProduto(input.itens)) {
    const p = prodMap.get(produto_id);
    if (!p || !p.ativo) fail("Prodotto non disponibile");
    if (p.estoque_disponivel < qtd) {
      fail(`Magazzino insufficiente per "${p.nome}" (disponibile: ${p.estoque_disponivel})`);
    }
  }

  const id = ctx.newId();
  const numero = ctx.nextPedidoNumero();
  d.pedidos.push({
    id,
    numero,
    igreja_id: input.igreja_id,
    status: "pendente",
    solicitante_nome: input.solicitante_nome || null,
    observacao: input.observacao || null,
    comprovante_url: null,
    comprovante_numero: null,
    comprovante_drive_file_id: null,
    valor_pago_saldo: 0,
    valor_pago_bonifico: 0,
    aprovado_em: null,
    pago_em: null,
    entregue_em: null,
    cancelado_em: null,
    created_at: ctx.nowIso,
    updated_at: ctx.nowIso,
    itens: input.itens.map((i) => {
      const p = prodMap.get(i.produto_id)!;
      return {
        id: ctx.newId(),
        produto_id: i.produto_id,
        quantidade: i.quantidade,
        snapshot_nome: p.nome,
        snapshot_preco: null,
        snapshot_unidade: p.unidade,
        created_at: ctx.nowIso,
      };
    }),
  });

  for (const i of input.itens) {
    const p = prodMap.get(i.produto_id)!;
    p.estoque_disponivel -= i.quantidade;
    touch(p, ctx);
    movEstoque(d, ctx, {
      produto_id: i.produto_id,
      tipo: "reserva",
      quantidade: i.quantidade,
      pedido_id: id,
      observacao: `Reserva pelo pedido ${numero}`,
    });
  }

  return { id, numero };
}

export type CriarDepositoInput = {
  igreja_id: string;
  valor: number;
  numero_transacao: string;
  imagem_url: string | null;
  drive_file_id: string | null;
  /** Giorno del bonifico (AAAA-MM-GG). Se assente: oggi. */
  data_deposito?: string | null;
};

/** Oggi in Italia, AAAA-MM-GG. */
function oggiYmd(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(now);
}

function checkDataDeposito(data: string, ctx: Ctx): string {
  if (!DATA_YMD.test(data) || Number.isNaN(Date.parse(`${data}T00:00:00Z`))) {
    fail("Data del deposito non valida");
  }
  if (data > oggiYmd(ctx.now)) fail("La data del deposito non può essere nel futuro");
  return data;
}

export function criarDeposito(d: FondoData, ctx: Ctx, input: CriarDepositoInput) {
  const igreja = d.igrejas.find((i) => i.id === input.igreja_id);
  if (!igreja || !igreja.ativo) fail("Chiesa non valida");
  const id = ctx.newId();
  d.depositos.push({
    id,
    igreja_id: input.igreja_id,
    valor: roundMoney(input.valor),
    numero_transacao: input.numero_transacao.trim(),
    data_deposito: input.data_deposito
      ? checkDataDeposito(input.data_deposito, ctx)
      : oggiYmd(ctx.now),
    status: "pendente",
    imagem_url: input.imagem_url,
    drive_file_id: input.drive_file_id,
    observacao_admin: null,
    confirmado_em: null,
    rejeitado_em: null,
    created_at: ctx.nowIso,
  });
  return { id, status: "pendente" as const };
}

// ============================================================================
// ADMIN — AUTH
// ============================================================================

export function cambiarPassword(d: FondoData, ctx: Ctx, input: { atual: string; nova: string }) {
  if (!d.adminConfig || d.adminConfig.password !== input.atual) fail("Password attuale errata");
  d.adminConfig = { password: input.nova, updated_at: ctx.nowIso };
}

// ============================================================================
// ADMIN — PEDIDOS
// ============================================================================

export function salvarComprovante(
  d: FondoData,
  ctx: Ctx,
  input: {
    id: string;
    comprovante_numero: string | null;
    /** Solo se è stata caricata una nuova immagine. */
    upload?: { comprovante_url: string; comprovante_drive_file_id: string } | null;
  },
) {
  const p = findPedido(d, input.id);
  p.comprovante_numero = input.comprovante_numero;
  if (input.upload) {
    p.comprovante_url = input.upload.comprovante_url;
    p.comprovante_drive_file_id = input.upload.comprovante_drive_file_id;
  }
  touch(p, ctx);
}

export type EditarPedidoInput = {
  id: string;
  solicitante_nome?: string | null;
  observacao?: string | null;
  itens: { produto_id: string; quantidade: number }[];
};

/** Modifica un ordine in attesa: aggiusta le riserve di stock per differenza. */
export function editarPedido(d: FondoData, ctx: Ctx, input: EditarPedidoInput) {
  const pedido = findPedido(d, input.id);
  if (pedido.status !== "pendente") fail("È possibile modificare solo gli ordini in attesa");

  const oldMap = quantitaPerProduto(pedido.itens);
  const newMap = quantitaPerProduto(input.itens);
  const pm = new Map(d.produtos.map((p) => [p.id, p]));
  const allIds = [...new Set([...oldMap.keys(), ...newMap.keys()])];

  // Prima tutti i controlli, poi le modifiche (se un controllo fallisce non cambia niente).
  for (const produto_id of allIds) {
    const delta = (newMap.get(produto_id) ?? 0) - (oldMap.get(produto_id) ?? 0);
    const p = pm.get(produto_id);
    if ((newMap.get(produto_id) ?? 0) > 0 && (!p || !p.ativo) && delta !== 0)
      fail("Prodotto non disponibile");
    if (!p && newMap.has(produto_id)) fail("Prodotto non disponibile");
    if (delta > 0 && p && p.estoque_disponivel < delta) {
      fail(`Magazzino insufficiente per "${p.nome}" (disponibile: ${p.estoque_disponivel})`);
    }
  }

  for (const produto_id of allIds) {
    const delta = (newMap.get(produto_id) ?? 0) - (oldMap.get(produto_id) ?? 0);
    const p = pm.get(produto_id);
    if (delta === 0 || !p) continue;
    p.estoque_disponivel -= delta;
    touch(p, ctx);
    movEstoque(d, ctx, {
      produto_id,
      tipo: delta > 0 ? "reserva" : "estorno_reserva",
      quantidade: Math.abs(delta),
      pedido_id: pedido.id,
      observacao: `Ajuste reserva pedido ${pedido.numero}`,
    });
  }

  // Righe: una per prodotto, riusando la riga esistente quando c'era già.
  const nuoveRighe: Pedido["itens"] = [];
  for (const [produto_id, quantidade] of newMap) {
    const p = pm.get(produto_id)!;
    const existing = pedido.itens.find((i) => i.produto_id === produto_id);
    if (existing) {
      nuoveRighe.push({
        ...existing,
        quantidade,
        snapshot_nome: p.nome,
        snapshot_unidade: p.unidade,
      });
    } else {
      nuoveRighe.push({
        id: ctx.newId(),
        produto_id,
        quantidade,
        snapshot_nome: p.nome,
        snapshot_preco: null,
        snapshot_unidade: p.unidade,
        created_at: ctx.nowIso,
      });
    }
  }
  pedido.itens = nuoveRighe;
  pedido.solicitante_nome = input.solicitante_nome || null;
  pedido.observacao = input.observacao || null;
  touch(pedido, ctx);
}

/** Approva: fissa il prezzo corrente di ogni prodotto nelle righe dell'ordine. */
export function aprovarPedido(d: FondoData, ctx: Ctx, input: { id: string }) {
  const pedido = findPedido(d, input.id);
  if (pedido.status !== "pendente") fail("L'ordine non è in attesa");
  const pm = new Map(d.produtos.map((p) => [p.id, p]));
  for (const it of pedido.itens) {
    const p = pm.get(it.produto_id) ?? fail("Prodotto non trovato");
    it.snapshot_preco = p.preco;
  }
  pedido.status = "aprovado";
  pedido.aprovado_em = ctx.nowIso;
  touch(pedido, ctx);
}

/**
 * Segna come pagato: scarica lo stock fisico, crea il documento di uscita e aggiorna l'ordine.
 * Il PDF si genera dopo, fuori dalla modifica (vedi setDocumentoPdf).
 */
export function marcarPago(
  d: FondoData,
  ctx: Ctx,
  input: { id: string; pagar_bonifico_restante: boolean },
) {
  const pedido = findPedido(d, input.id);
  if (pedido.status !== "aprovado") fail("L'ordine non è approvato");

  const total = totalPedidoFromItens(pedido.itens);
  let valorPagoBonifico = pedido.valor_pago_bonifico;
  const rimanente = rimanentePedido({
    total,
    valor_pago_saldo: pedido.valor_pago_saldo,
    valor_pago_bonifico: valorPagoBonifico,
  });
  if (rimanente > 0) {
    if (!input.pagar_bonifico_restante) {
      fail("Rimanente da pagare. Apri il dettaglio per applicare il saldo o conferma il bonifico.");
    }
    valorPagoBonifico = roundMoney(valorPagoBonifico + rimanente);
  }

  const pm = new Map(d.produtos.map((p) => [p.id, p]));
  for (const [produto_id, qtd] of quantitaPerProduto(pedido.itens)) {
    const p = pm.get(produto_id);
    if (!p || p.estoque_fisico < qtd)
      fail(`Magazzino fisico insufficiente per "${p?.nome || "prodotto"}"`);
  }
  for (const it of pedido.itens) {
    const p = pm.get(it.produto_id)!;
    p.estoque_fisico -= it.quantidade;
    touch(p, ctx);
    movEstoque(d, ctx, {
      produto_id: it.produto_id,
      tipo: "saida",
      quantidade: it.quantidade,
      pedido_id: pedido.id,
      observacao: `Saída pelo pedido ${pedido.numero}`,
    });
  }

  if (d.documentosSaida.some((doc) => doc.pedido_id === pedido.id))
    fail("Documento di uscita già esistente");
  const doc = {
    id: ctx.newId(),
    numero: ctx.nextDocumentoNumero(),
    pedido_id: pedido.id,
    pdf_url: null,
    drive_file_id: null,
    created_at: ctx.nowIso,
  };
  d.documentosSaida.push(doc);

  pedido.status = "pago";
  pedido.pago_em = ctx.nowIso;
  pedido.valor_pago_bonifico = valorPagoBonifico;
  touch(pedido, ctx);

  return { documento_id: doc.id, documento_numero: doc.numero };
}

export function setDocumentoPdf(
  d: FondoData,
  _ctx: Ctx,
  input: { documento_id: string; pdf_url: string; drive_file_id: string },
) {
  const doc =
    d.documentosSaida.find((x) => x.id === input.documento_id) ?? fail("Documento non trovato");
  doc.pdf_url = input.pdf_url;
  doc.drive_file_id = input.drive_file_id;
}

export function aplicarSaldoPedido(d: FondoData, ctx: Ctx, input: { id: string; valor: number }) {
  const pedido = findPedido(d, input.id);
  if (pedido.status !== "aprovado") fail("L'ordine non è approvato");
  const igreja = findIgreja(d, pedido.igreja_id);

  const total = totalPedidoFromItens(pedido.itens);
  const rimanente = rimanentePedido({
    total,
    valor_pago_saldo: pedido.valor_pago_saldo,
    valor_pago_bonifico: pedido.valor_pago_bonifico,
  });
  if (rimanente <= 0) fail("Nessun importo rimanente");

  const valor = roundMoney(input.valor);
  const maxAplicavel = roundMoney(Math.min(igreja.saldo, rimanente));
  if (valor > maxAplicavel) fail(`Importo massimo applicabile: € ${maxAplicavel.toFixed(2)}`);

  igreja.saldo = roundMoney(igreja.saldo - valor);
  touch(igreja, ctx);
  pedido.valor_pago_saldo = roundMoney(pedido.valor_pago_saldo + valor);
  touch(pedido, ctx);
  movSaldo(d, ctx, {
    igreja_id: igreja.id,
    tipo: "uso_pedido",
    valor: -valor,
    pedido_id: pedido.id,
    descricao: `Uso saldo ordine ${pedido.numero}`,
  });

  return {
    ok: true,
    valor_aplicado: valor,
    valor_pago_saldo: pedido.valor_pago_saldo,
    rimanente: rimanentePedido({
      total,
      valor_pago_saldo: pedido.valor_pago_saldo,
      valor_pago_bonifico: pedido.valor_pago_bonifico,
    }),
    saldo_igreja: igreja.saldo,
  };
}

export function mudarStatus(
  d: FondoData,
  ctx: Ctx,
  input: { id: string; status: "em_separacao" | "entregue" },
) {
  const pedido = findPedido(d, input.id);
  pedido.status = input.status;
  if (input.status === "entregue") pedido.entregue_em = ctx.nowIso;
  touch(pedido, ctx);
}

export function cancelarPedido(d: FondoData, ctx: Ctx, input: { id: string }) {
  const pedido = findPedido(d, input.id);
  if (pedido.status === "cancelado") fail("Già annullato");
  if (pedido.status === "entregue") fail("Ordine già consegnato, non può essere annullato");

  // Se era ancora in attesa o approvato, libera la riserva.
  if (pedido.status === "pendente" || pedido.status === "aprovado") {
    const pm = new Map(d.produtos.map((p) => [p.id, p]));
    for (const it of pedido.itens) {
      const p = pm.get(it.produto_id);
      if (!p) continue;
      p.estoque_disponivel += it.quantidade;
      touch(p, ctx);
      movEstoque(d, ctx, {
        produto_id: it.produto_id,
        tipo: "estorno_reserva",
        quantidade: it.quantidade,
        pedido_id: pedido.id,
        observacao: `Cancelamento do pedido ${pedido.numero}`,
      });
    }
  }

  // Restituisce il saldo usato nell'ordine.
  const valorSaldo = pedido.valor_pago_saldo;
  if (valorSaldo > 0) {
    const igreja = d.igrejas.find((i) => i.id === pedido.igreja_id);
    if (igreja) {
      igreja.saldo = roundMoney(igreja.saldo + valorSaldo);
      touch(igreja, ctx);
      movSaldo(d, ctx, {
        igreja_id: igreja.id,
        tipo: "estorno",
        valor: valorSaldo,
        pedido_id: pedido.id,
        descricao: `Estorno saldo ordine ${pedido.numero}`,
      });
    }
  }

  pedido.status = "cancelado";
  pedido.cancelado_em = ctx.nowIso;
  pedido.valor_pago_saldo = 0;
  pedido.valor_pago_bonifico = 0;
  touch(pedido, ctx);
}

// ============================================================================
// ADMIN — PRODUTOS / CATEGORIAS
// ============================================================================

export type ProdutoPayload = {
  nome: string;
  codigo: string | null;
  descricao: string | null;
  categoria_id: string | null;
  unidade: string;
  preco: number;
  estoque_minimo: number;
  ativo: boolean;
};

export function salvarProduto(
  d: FondoData,
  ctx: Ctx,
  input: { id: string | null; payload: ProdutoPayload },
) {
  const { payload } = input;
  if (payload.categoria_id && !d.categorias.some((c) => c.id === payload.categoria_id)) {
    fail("Categoria non trovata");
  }
  if (input.id) {
    const p = d.produtos.find((x) => x.id === input.id) ?? fail("Prodotto non trovato");
    Object.assign(p, payload);
    touch(p, ctx);
    return { id: p.id };
  }
  const novo: Produto = {
    id: ctx.newId(),
    ...payload,
    estoque_fisico: 0,
    estoque_disponivel: 0,
    foto_url: null,
    created_at: ctx.nowIso,
    updated_at: ctx.nowIso,
  };
  d.produtos.push(novo);
  return { id: novo.id };
}

export function setFotoProduto(d: FondoData, ctx: Ctx, input: { id: string; foto_url: string }) {
  const p = d.produtos.find((x) => x.id === input.id) ?? fail("Prodotto non trovato");
  p.foto_url = input.foto_url;
  touch(p, ctx);
}

export function criarCategoria(d: FondoData, ctx: Ctx, input: { nome: string }) {
  if (d.categorias.some((c) => c.nome === input.nome))
    fail(`Categoria "${input.nome}" già esistente`);
  const c = { id: ctx.newId(), nome: input.nome, created_at: ctx.nowIso };
  d.categorias.push(c);
  return { id: c.id, nome: c.nome };
}

// ============================================================================
// ADMIN — IGREJAS
// ============================================================================

export type IgrejaPayload = {
  nome: string;
  cidade: string | null;
  regiao: "01" | "02" | "03" | "04" | null;
  responsavel: string | null;
  telefone: string | null;
  ativo: boolean;
};

export function salvarIgreja(
  d: FondoData,
  ctx: Ctx,
  input: { id: string | null; payload: IgrejaPayload },
) {
  if (input.id) {
    const ig = findIgreja(d, input.id);
    Object.assign(ig, input.payload);
    touch(ig, ctx);
    return { id: ig.id };
  }
  const id = ctx.newId();
  d.igrejas.push({
    id,
    ...input.payload,
    saldo: 0,
    created_at: ctx.nowIso,
    updated_at: ctx.nowIso,
  });
  return { id };
}

// ============================================================================
// ADMIN — ESTOQUE
// ============================================================================

export function entradaEstoque(
  d: FondoData,
  ctx: Ctx,
  input: { produto_id: string; quantidade: number; observacao: string | null },
) {
  const p = d.produtos.find((x) => x.id === input.produto_id) ?? fail("Prodotto non trovato");
  p.estoque_fisico += input.quantidade;
  p.estoque_disponivel += input.quantidade;
  touch(p, ctx);
  movEstoque(d, ctx, {
    produto_id: p.id,
    tipo: "entrada",
    quantidade: input.quantidade,
    observacao: input.observacao,
  });
}

// ============================================================================
// ADMIN — DEPOSITOS
// ============================================================================

export function confirmarDeposito(
  d: FondoData,
  ctx: Ctx,
  input: { id: string; observacao_admin: string | null },
) {
  const dep = d.depositos.find((x) => x.id === input.id) ?? fail("Deposito non trovato");
  if (dep.status !== "pendente") fail("Deposito già elaborato");
  const igreja = findIgreja(d, dep.igreja_id);

  const valor = roundMoney(dep.valor);
  dep.status = "confirmado";
  dep.confirmado_em = ctx.nowIso;
  dep.observacao_admin = input.observacao_admin;
  igreja.saldo = roundMoney(igreja.saldo + valor);
  touch(igreja, ctx);
  movSaldo(d, ctx, {
    igreja_id: igreja.id,
    tipo: "deposito",
    valor,
    deposito_id: dep.id,
    descricao: "Deposito confermato",
  });
  return { ok: true, saldo: igreja.saldo };
}

/** L'admin corregge il giorno del bonifico (anche per depositi già confermati). */
export function alterarDataDeposito(
  d: FondoData,
  ctx: Ctx,
  input: { id: string; data_deposito: string },
) {
  const dep = d.depositos.find((x) => x.id === input.id) ?? fail("Deposito non trovato");
  dep.data_deposito = checkDataDeposito(input.data_deposito, ctx);
  return { id: dep.id, data_deposito: dep.data_deposito };
}

export function rejeitarDeposito(
  d: FondoData,
  ctx: Ctx,
  input: { id: string; observacao_admin: string | null },
) {
  const dep = d.depositos.find((x) => x.id === input.id) ?? fail("Deposito non trovato");
  if (dep.status !== "pendente") fail("Deposito già elaborato");
  dep.status = "rejeitado";
  dep.rejeitado_em = ctx.nowIso;
  dep.observacao_admin = input.observacao_admin;
}
