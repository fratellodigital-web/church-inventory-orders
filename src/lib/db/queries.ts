// Letture: restituiscono gli stessi oggetti (stessi nomi dei campi e delle relazioni annidate)
// che restituivano le select Supabase, così le pagine non cambiano.
//   igrejas(nome)        → igrejas: { nome } | null
//   pedido_itens(...)    → pedido_itens: [...]
//   documentos_saida(..) → documentos_saida: [...]
import type { FondoData, Pedido } from "./schema.ts";

type Data = Readonly<FondoData>;

const byNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, "it");
const byCreatedDesc = (a: { created_at: string }, b: { created_at: string }) =>
  a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;

function index<T extends { id: string }>(list: readonly T[]) {
  return new Map(list.map((x) => [x.id, x]));
}

// ============================================================================
// PUBBLICO
// ============================================================================

export function igrejasAtivas(d: Data) {
  return d.igrejas
    .filter((i) => i.ativo)
    .sort(byNome)
    .map((i) => ({ id: i.id, nome: i.nome, cidade: i.cidade, regiao: i.regiao }));
}

export function produtosAtivos(d: Data) {
  const cats = index(d.categorias);
  return d.produtos
    .filter((p) => p.ativo)
    .sort(byNome)
    .map((p) => ({
      id: p.id,
      codigo: p.codigo,
      nome: p.nome,
      descricao: p.descricao,
      unidade: p.unidade,
      preco: p.preco,
      foto_url: p.foto_url,
      estoque_disponivel: p.estoque_disponivel,
      categoria: p.categoria_id ? (cats.get(p.categoria_id)?.nome ?? null) : null,
    }));
}

export function pedidosDaIgreja(d: Data, igreja_id: string) {
  return d.pedidos
    .filter((p) => p.igreja_id === igreja_id)
    .sort(byCreatedDesc)
    .slice(0, 100)
    .map((p) => ({
      id: p.id,
      numero: p.numero,
      status: p.status,
      created_at: p.created_at,
      pago_em: p.pago_em,
      entregue_em: p.entregue_em,
      total_itens: p.itens.reduce((s, i) => s + i.quantidade, 0),
    }));
}

/** Ordine per numero, per la pagina pubblica /pedido/$numero (senza prezzi: li aggiunge la server fn). */
export function pedidoPublicoPorNumero(d: Data, numero: string) {
  const p = d.pedidos.find((x) => x.numero === numero);
  if (!p) return null;
  const ig = d.igrejas.find((i) => i.id === p.igreja_id);
  return {
    id: p.id,
    numero: p.numero,
    status: p.status,
    observacao: p.observacao,
    solicitante_nome: p.solicitante_nome,
    created_at: p.created_at,
    pago_em: p.pago_em,
    entregue_em: p.entregue_em,
    valor_pago_saldo: p.valor_pago_saldo,
    valor_pago_bonifico: p.valor_pago_bonifico,
    igrejas: ig ? { nome: ig.nome, cidade: ig.cidade } : null,
    pedido_itens: p.itens.map((i) => ({
      quantidade: i.quantidade,
      snapshot_nome: i.snapshot_nome,
      snapshot_unidade: i.snapshot_unidade,
      snapshot_preco: i.snapshot_preco,
    })),
    documentos_saida: d.documentosSaida
      .filter((doc) => doc.pedido_id === p.id)
      .map((doc) => ({ numero: doc.numero })),
  };
}

export function igrejaAtivaSaldo(d: Data, igreja_id: string) {
  const ig = d.igrejas.find((i) => i.id === igreja_id && i.ativo);
  return ig ? { id: ig.id, nome: ig.nome, saldo: ig.saldo } : null;
}

export function depositosDaIgreja(d: Data, igreja_id: string) {
  return d.depositos
    .filter((x) => x.igreja_id === igreja_id)
    .sort(byCreatedDesc)
    .slice(0, 100)
    .map((x) => ({
      id: x.id,
      valor: x.valor,
      numero_transacao: x.numero_transacao,
      data_deposito: x.data_deposito,
      imagem_url: x.imagem_url,
      status: x.status,
      observacao_admin: x.observacao_admin,
      created_at: x.created_at,
      confirmado_em: x.confirmado_em,
      rejeitado_em: x.rejeitado_em,
    }));
}

// ============================================================================
// ADMIN
// ============================================================================

export type FiltroPedidos = {
  status: string | null;
  igreja_id: string | null;
  data_de: string | null;
  data_ate: string | null;
};

function toTime(s: string) {
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? null : t;
}

export function adminPedidos(d: Data, f: FiltroPedidos) {
  const igs = index(d.igrejas);
  const de = f.data_de ? toTime(f.data_de) : null;
  const ate = f.data_ate ? toTime(f.data_ate) : null;
  return d.pedidos
    .filter((p) => {
      if (f.status && p.status !== f.status) return false;
      if (f.igreja_id && p.igreja_id !== f.igreja_id) return false;
      const t = new Date(p.created_at).getTime();
      if (de !== null && t < de) return false;
      if (ate !== null && t > ate) return false;
      return true;
    })
    .sort(byCreatedDesc)
    .slice(0, 200)
    .map((p) => {
      const ig = igs.get(p.igreja_id);
      return {
        id: p.id,
        numero: p.numero,
        status: p.status,
        created_at: p.created_at,
        pago_em: p.pago_em,
        igreja_id: p.igreja_id,
        igrejas: ig ? { nome: ig.nome } : null,
      };
    });
}

export function adminPedidoDettaglio(d: Data, id: string) {
  const p = d.pedidos.find((x) => x.id === id);
  if (!p) return null;
  const ig = d.igrejas.find((i) => i.id === p.igreja_id);
  return {
    id: p.id,
    numero: p.numero,
    status: p.status,
    observacao: p.observacao,
    solicitante_nome: p.solicitante_nome,
    created_at: p.created_at,
    aprovado_em: p.aprovado_em,
    pago_em: p.pago_em,
    entregue_em: p.entregue_em,
    comprovante_url: p.comprovante_url,
    comprovante_drive_file_id: p.comprovante_drive_file_id,
    comprovante_numero: p.comprovante_numero,
    valor_pago_saldo: p.valor_pago_saldo,
    valor_pago_bonifico: p.valor_pago_bonifico,
    igrejas: ig
      ? {
          nome: ig.nome,
          cidade: ig.cidade,
          responsavel: ig.responsavel,
          telefone: ig.telefone,
          saldo: ig.saldo,
        }
      : null,
    pedido_itens: p.itens.map((i) => ({
      id: i.id,
      produto_id: i.produto_id,
      quantidade: i.quantidade,
      snapshot_nome: i.snapshot_nome,
      snapshot_unidade: i.snapshot_unidade,
      snapshot_preco: i.snapshot_preco,
    })),
    documentos_saida: d.documentosSaida
      .filter((doc) => doc.pedido_id === p.id)
      .map((doc) => ({ numero: doc.numero, created_at: doc.created_at })),
  };
}

export function nomeIgrejaDoPedido(d: Data, pedido_id: string): string | null {
  const p = d.pedidos.find((x) => x.id === pedido_id);
  return p ? (d.igrejas.find((i) => i.id === p.igreja_id)?.nome ?? null) : null;
}

export function adminProdutos(d: Data) {
  const cats = index(d.categorias);
  return [...d.produtos].sort(byNome).map((p) => {
    const c = p.categoria_id ? cats.get(p.categoria_id) : undefined;
    return {
      id: p.id,
      codigo: p.codigo,
      nome: p.nome,
      descricao: p.descricao,
      unidade: p.unidade,
      preco: p.preco,
      foto_url: p.foto_url,
      categoria_id: p.categoria_id,
      estoque_fisico: p.estoque_fisico,
      estoque_disponivel: p.estoque_disponivel,
      estoque_minimo: p.estoque_minimo,
      ativo: p.ativo,
      categorias: c ? { nome: c.nome } : null,
    };
  });
}

export function adminCategorias(d: Data) {
  return [...d.categorias].sort(byNome).map((c) => ({ id: c.id, nome: c.nome }));
}

export function adminIgrejas(d: Data) {
  return [...d.igrejas].sort(byNome).map((i) => ({ ...i }));
}

export function adminMovimentacoes(d: Data) {
  const prods = index(d.produtos);
  const peds = index(d.pedidos);
  return [...d.movimentacoesEstoque]
    .sort(byCreatedDesc)
    .slice(0, 200)
    .map((m) => {
      const prod = prods.get(m.produto_id);
      const ped: Pedido | undefined = m.pedido_id ? peds.get(m.pedido_id) : undefined;
      return {
        id: m.id,
        tipo: m.tipo,
        quantidade: m.quantidade,
        observacao: m.observacao,
        created_at: m.created_at,
        produtos: prod ? { nome: prod.nome } : null,
        pedidos: ped ? { numero: ped.numero } : null,
      };
    });
}

export function adminDepositos(d: Data, status: string | null) {
  const igs = index(d.igrejas);
  return d.depositos
    .filter((x) => !status || x.status === status)
    .sort(byCreatedDesc)
    .slice(0, 200)
    .map((x) => {
      const ig = igs.get(x.igreja_id);
      return {
        id: x.id,
        valor: x.valor,
        numero_transacao: x.numero_transacao,
        data_deposito: x.data_deposito,
        imagem_url: x.imagem_url,
        drive_file_id: x.drive_file_id,
        status: x.status,
        observacao_admin: x.observacao_admin,
        created_at: x.created_at,
        confirmado_em: x.confirmado_em,
        rejeitado_em: x.rejeitado_em,
        igrejas: ig ? { id: ig.id, nome: ig.nome, cidade: ig.cidade } : null,
      };
    });
}

/** Dati per il PDF del documento di uscita. */
export function documentoSaidaCompleto(d: Data, numero: string) {
  const doc = d.documentosSaida.find((x) => x.numero === numero);
  if (!doc) return null;
  const p = d.pedidos.find((x) => x.id === doc.pedido_id);
  if (!p) return null;
  const ig = d.igrejas.find((i) => i.id === p.igreja_id);
  return {
    numero: doc.numero,
    created_at: doc.created_at,
    drive_file_id: doc.drive_file_id,
    pedidos: {
      numero: p.numero,
      observacao: p.observacao,
      solicitante_nome: p.solicitante_nome,
      igrejas: ig
        ? { nome: ig.nome, cidade: ig.cidade, responsavel: ig.responsavel, telefone: ig.telefone }
        : null,
      pedido_itens: p.itens.map((i) => ({
        quantidade: i.quantidade,
        snapshot_nome: i.snapshot_nome,
        snapshot_unidade: i.snapshot_unidade,
      })),
    },
  };
}

export function comprovanteDoPedido(d: Data, pedido_id: string) {
  const p = d.pedidos.find((x) => x.id === pedido_id);
  return p
    ? { comprovante_url: p.comprovante_url, comprovante_drive_file_id: p.comprovante_drive_file_id }
    : null;
}
