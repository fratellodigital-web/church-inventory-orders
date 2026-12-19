// Testes das operações (etapas 3 e 4): o mesmo comportamento das funções Supabase antigas,
// agora em uma modificação atômica. Rodar com: pnpm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { MemoryBackend } from "../../src/lib/db/backend.ts";
import { DataStore, MutationRejectedError } from "../../src/lib/db/store.ts";
import { emptyDataFile, parseDataFile } from "../../src/lib/db/schema.ts";
import * as op from "../../src/lib/db/operations.ts";
import * as q from "../../src/lib/db/queries.ts";

const T0 = "2026-12-01T10:00:00.000Z";
const IG = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const P2 = "33333333-3333-4333-8333-333333333333";
const silent = { warn: () => {}, error: () => {} };

function setup() {
  const f = emptyDataFile();
  f.data.igrejas.push({
    id: IG,
    nome: "PALERMO",
    cidade: "01-0061",
    regiao: "04",
    responsavel: null,
    telefone: null,
    ativo: true,
    saldo: 30,
    created_at: T0,
    updated_at: T0,
  });
  for (const [id, nome, estoque, preco] of [
    [P1, "Bibbia", 10, 12.5],
    [P2, "Innario", 3, 8],
  ] as const) {
    f.data.produtos.push({
      id,
      nome,
      codigo: null,
      descricao: null,
      categoria_id: null,
      unidade: "un",
      preco,
      estoque_fisico: estoque,
      estoque_disponivel: estoque,
      estoque_minimo: 0,
      foto_url: null,
      ativo: true,
      created_at: T0,
      updated_at: T0,
    });
  }
  f.data.adminConfig = { password: "admin", updated_at: T0 };
  const backend = new MemoryBackend(JSON.stringify(f));
  const store = new DataStore(backend, { logger: silent, dailyBackup: false });
  return { store, backend };
}

const prod = async (store: DataStore, id: string) =>
  (await store.read()).produtos.find((p) => p.id === id)!;

test("criarPedido reserva o estoque e recusa quando não há disponível", async () => {
  const { store, backend } = setup();
  const r = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarPedido(d, ctx, { igreja_id: IG, itens: [{ produto_id: P1, quantidade: 4 }] }),
  );
  assert.match(r.numero, /^PED-\d{4}-00001$/);
  assert.equal((await prod(store, P1)).estoque_disponivel, 6);
  assert.equal((await prod(store, P1)).estoque_fisico, 10);

  // Mesmo produto repetido no pedido: soma as quantidades antes de checar.
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.criarPedido(d, ctx, {
        igreja_id: IG,
        itens: [
          { produto_id: P1, quantidade: 4 },
          { produto_id: P1, quantidade: 4 },
        ],
      }),
    ),
    MutationRejectedError,
  );
  assert.equal((await prod(store, P1)).estoque_disponivel, 6, "recusa não muda nada");
  parseDataFile(backend.content!);
});

test("editarPedido ajusta as reservas pela diferença", async () => {
  const { store } = setup();
  const { id } = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarPedido(d, ctx, { igreja_id: IG, itens: [{ produto_id: P1, quantidade: 4 }] }),
  );
  await store.mutate({ text: "t" }, (d, ctx) =>
    op.editarPedido(d, ctx, {
      id,
      itens: [
        { produto_id: P1, quantidade: 1 },
        { produto_id: P2, quantidade: 2 },
      ],
    }),
  );
  assert.equal((await prod(store, P1)).estoque_disponivel, 9);
  assert.equal((await prod(store, P2)).estoque_disponivel, 1);
  const det = q.adminPedidoDettaglio(await store.read(), id)!;
  assert.equal(det.pedido_itens.length, 2);

  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.editarPedido(d, ctx, { id, itens: [{ produto_id: P2, quantidade: 5 }] }),
    ),
    /Magazzino insufficiente/,
  );
});

test("fluxo completo: aprovar → saldo → pagar → entregar", async () => {
  const { store } = setup();
  const { id } = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarPedido(d, ctx, { igreja_id: IG, itens: [{ produto_id: P1, quantidade: 4 }] }),
  );
  await store.mutate({ text: "t" }, (d, ctx) => op.aprovarPedido(d, ctx, { id }));
  // total = 4 × 12.5 = 50; saldo da igreja = 30
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) => op.aplicarSaldoPedido(d, ctx, { id, valor: 31 })),
    /Importo massimo applicabile: € 30.00/,
  );
  const s = await store.mutate({ text: "t" }, (d, ctx) =>
    op.aplicarSaldoPedido(d, ctx, { id, valor: 30 }),
  );
  assert.equal(s.rimanente, 20);
  assert.equal(s.saldo_igreja, 0);

  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.marcarPago(d, ctx, { id, pagar_bonifico_restante: false }),
    ),
    /Rimanente da pagare/,
  );
  const pago = await store.mutate({ text: "t" }, (d, ctx) =>
    op.marcarPago(d, ctx, { id, pagar_bonifico_restante: true }),
  );
  assert.match(pago.documento_numero, /^SAI-\d{4}-00001$/);

  const data = await store.read();
  const p = data.pedidos.find((x) => x.id === id)!;
  assert.equal(p.status, "pago");
  assert.equal(p.valor_pago_saldo, 30);
  assert.equal(p.valor_pago_bonifico, 20);
  assert.equal((await prod(store, P1)).estoque_fisico, 6);
  assert.equal(
    q.pedidoPublicoPorNumero(data, p.numero)!.documentos_saida[0].numero,
    pago.documento_numero,
  );

  await store.mutate({ text: "t" }, (d, ctx) => op.mudarStatus(d, ctx, { id, status: "entregue" }));
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) => op.cancelarPedido(d, ctx, { id })),
    /già consegnato/,
  );
});

test("cancelar devolve a reserva e o saldo usado", async () => {
  const { store } = setup();
  const { id } = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarPedido(d, ctx, { igreja_id: IG, itens: [{ produto_id: P1, quantidade: 2 }] }),
  );
  await store.mutate({ text: "t" }, (d, ctx) => op.aprovarPedido(d, ctx, { id }));
  await store.mutate({ text: "t" }, (d, ctx) => op.aplicarSaldoPedido(d, ctx, { id, valor: 10 }));
  await store.mutate({ text: "t" }, (d, ctx) => op.cancelarPedido(d, ctx, { id }));

  const data = await store.read();
  assert.equal((await prod(store, P1)).estoque_disponivel, 10);
  assert.equal(data.igrejas[0].saldo, 30);
  const p = data.pedidos[0];
  assert.equal(p.status, "cancelado");
  assert.equal(p.valor_pago_saldo, 0);
  assert.deepEqual(
    data.movimentacoesSaldo.map((m) => [m.tipo, m.valor]),
    [
      ["uso_pedido", -10],
      ["estorno", 10],
    ],
  );
});

test("depósito: criar, confirmar soma o saldo, não confirma duas vezes", async () => {
  const { store } = setup();
  const dep = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarDeposito(d, ctx, {
      igreja_id: IG,
      valor: 15.5,
      numero_transacao: " T-1 ",
      imagem_url: null,
      drive_file_id: null,
    }),
  );
  const r = await store.mutate({ text: "t" }, (d, ctx) =>
    op.confirmarDeposito(d, ctx, { id: dep.id, observacao_admin: null }),
  );
  assert.equal(r.saldo, 45.5);
  const data = await store.read();
  assert.equal(data.depositos[0].numero_transacao, "T-1");
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.rejeitarDeposito(d, ctx, { id: dep.id, observacao_admin: null }),
    ),
    /già elaborato/,
  );
});

test("produtos, categorias, igrejas, entrada de estoque e senha", async () => {
  const { store } = setup();
  const cat = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarCategoria(d, ctx, { nome: "Bibbie" }),
  );
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) => op.criarCategoria(d, ctx, { nome: "Bibbie" })),
    /già esistente/,
  );
  const { id } = await store.mutate({ text: "t" }, (d, ctx) =>
    op.salvarProduto(d, ctx, {
      id: null,
      payload: {
        nome: "Nuovo",
        codigo: null,
        descricao: null,
        categoria_id: cat.id,
        unidade: "un",
        preco: 5,
        estoque_minimo: 1,
        ativo: true,
      },
    }),
  );
  await store.mutate({ text: "t" }, (d, ctx) =>
    op.entradaEstoque(d, ctx, { produto_id: id, quantidade: 7, observacao: null }),
  );
  const data = await store.read();
  const novo = q.adminProdutos(data).find((p) => p.id === id)!;
  assert.equal(novo.estoque_fisico, 7);
  assert.equal(novo.estoque_disponivel, 7);
  assert.deepEqual(novo.categorias, { nome: "Bibbie" });

  const ig = await store.mutate({ text: "t" }, (d, ctx) =>
    op.salvarIgreja(d, ctx, {
      id: null,
      payload: {
        nome: "ROMA",
        cidade: "01-0015",
        regiao: "03",
        responsavel: null,
        telefone: null,
        ativo: true,
      },
    }),
  );
  assert.equal(q.igrejasAtivas(await store.read()).find((i) => i.id === ig.id)!.regiao, "03");

  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.cambiarPassword(d, ctx, { atual: "x", nova: "nuova" }),
    ),
    /Password attuale errata/,
  );
  await store.mutate({ text: "t" }, (d, ctx) =>
    op.cambiarPassword(d, ctx, { atual: "admin", nova: "nuova" }),
  );
  assert.equal((await store.read()).adminConfig!.password, "nuova");
});

test("depósito: data do bonifico (padrão hoje, informada, corrigida pelo admin, nunca no futuro)", async () => {
  const { store } = setup();
  const base = {
    igreja_id: IG,
    valor: 10,
    numero_transacao: "T-2",
    imagem_url: null,
    drive_file_id: null,
  };
  const semData = await store.mutate({ text: "t" }, (d, ctx) => op.criarDeposito(d, ctx, base));
  const comData = await store.mutate({ text: "t" }, (d, ctx) =>
    op.criarDeposito(d, ctx, { ...base, data_deposito: "2026-03-15" }),
  );
  let data = await store.read();
  const hoje = data.depositos.find((x) => x.id === semData.id)!.data_deposito;
  assert.match(hoje ?? "", /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(data.depositos.find((x) => x.id === comData.id)!.data_deposito, "2026-03-15");

  await store.mutate({ text: "t" }, (d, ctx) =>
    op.alterarDataDeposito(d, ctx, { id: semData.id, data_deposito: "2026-01-02" }),
  );
  data = await store.read();
  assert.equal(data.depositos.find((x) => x.id === semData.id)!.data_deposito, "2026-01-02");

  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.alterarDataDeposito(d, ctx, { id: semData.id, data_deposito: "2999-01-01" }),
    ),
    /futuro/,
  );
  await assert.rejects(
    store.mutate({ text: "t" }, (d, ctx) =>
      op.criarDeposito(d, ctx, { ...base, data_deposito: "2026-13-40" }),
    ),
    /non valida/,
  );
});
