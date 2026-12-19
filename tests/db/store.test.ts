// Test della camada de dados (etapa 1). Rodar com: pnpm test
// Usa node:test + o suporte nativo a TypeScript do Node (>= 22.18 / 23.6), sem dependências extras.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { MemoryBackend } from "../../src/lib/db/backend.ts";
import { LocalFileBackend } from "../../src/lib/db/local-backend.server.ts";
import {
  ConflictError,
  DataStore,
  type MutationContext,
  MutationRejectedError,
} from "../../src/lib/db/store.ts";
import {
  type DataFile,
  type FondoData,
  InvalidDataFileError,
  emptyDataFile,
  parseDataFile,
} from "../../src/lib/db/schema.ts";

const T0 = "2026-12-19T10:00:00.000Z";
const IGREJA = "11111111-1111-1111-1111-111111111111";
const PRODUTO = "22222222-2222-2222-2222-222222222222";

const silent = { warn: () => {}, error: () => {} };

function seedFile(estoque = 15): DataFile {
  const f = emptyDataFile();
  f.data.igrejas.push({
    id: IGREJA,
    nome: "PALERMO",
    cidade: "01-0061",
    regiao: "04",
    responsavel: null,
    telefone: null,
    ativo: true,
    saldo: 0,
    created_at: T0,
    updated_at: T0,
  });
  f.data.produtos.push({
    id: PRODUTO,
    nome: "Bibbia",
    codigo: "B01",
    descricao: null,
    categoria_id: null,
    unidade: "un",
    preco: 10,
    estoque_fisico: estoque,
    estoque_disponivel: estoque,
    estoque_minimo: 0,
    foto_url: null,
    ativo: true,
    created_at: T0,
    updated_at: T0,
  });
  return f;
}

function json(f: DataFile) {
  return JSON.stringify(f, null, 2);
}

/** Simula "criar pedido": reserva 1 unidade e grava o pedido. Recusa se não há estoque. */
function criarPedido(d: FondoData, ctx: MutationContext, qtd = 1) {
  const prod = d.produtos.find((p) => p.id === PRODUTO)!;
  if (prod.estoque_disponivel < qtd) throw new MutationRejectedError("Esaurito");
  prod.estoque_disponivel -= qtd;
  prod.updated_at = ctx.nowIso;
  const pedidoId = ctx.newId();
  const numero = ctx.nextPedidoNumero();
  d.pedidos.push({
    id: pedidoId,
    numero,
    igreja_id: IGREJA,
    status: "pendente",
    solicitante_nome: null,
    observacao: null,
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
    itens: [
      {
        id: ctx.newId(),
        produto_id: PRODUTO,
        quantidade: qtd,
        snapshot_nome: prod.nome,
        snapshot_preco: prod.preco,
        snapshot_unidade: prod.unidade,
        created_at: ctx.nowIso,
      },
    ],
  });
  d.movimentacoesEstoque.push({
    id: ctx.newId(),
    produto_id: PRODUTO,
    pedido_id: pedidoId,
    tipo: "reserva",
    quantidade: qtd,
    observacao: null,
    created_at: ctx.nowIso,
  });
  return numero;
}

test("20 pedidos em paralelo no mesmo produto: nenhuma gravação se perde", async () => {
  const backend = new MemoryBackend(json(seedFile(15)), 2);
  const store = new DataStore(backend, { logger: silent });

  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      store.mutate({ text: `pedido ${i}`, user: "teste" }, (d, ctx) => criarPedido(d, ctx)),
    ),
  );

  const ok = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(ok.length, 15);
  assert.equal(rejected.length, 5);
  for (const r of rejected)
    assert.ok((r as PromiseRejectedResult).reason instanceof MutationRejectedError);

  // O que está no "Drive" é a verdade: tem que bater com a memória.
  const saved = parseDataFile(backend.content!);
  assert.equal(saved.data.produtos[0].estoque_disponivel, 0);
  assert.equal(saved.data.pedidos.length, 15);
  assert.equal(saved.data.movimentacoesEstoque.length, 15);
  assert.equal(saved.data.contadores.pedido, 15);
  assert.equal(new Set(saved.data.pedidos.map((p) => p.numero)).size, 15);
  assert.equal(saved.version, 15);
  assert.equal(saved.history.length, 15);
  // Recusas não gravam nada.
  assert.equal(backend.writes, 15);
});

test("números PED-YYYY-00001 sequenciais", async () => {
  const backend = new MemoryBackend(json(seedFile(5)));
  const store = new DataStore(backend, { logger: silent, now: () => new Date(T0) });
  const a = await store.mutate({ text: "a" }, (d, ctx) => criarPedido(d, ctx));
  const b = await store.mutate({ text: "b" }, (d, ctx) => criarPedido(d, ctx));
  assert.equal(a, "PED-2026-00001");
  assert.equal(b, "PED-2026-00002");
});

test("arquivo alterado fora do app antes da modificação: recarrega e aplica por cima", async () => {
  const backend = new MemoryBackend(json(seedFile(10)));
  const store = new DataStore(backend, { logger: silent });
  await store.read();

  // Alguém edita o JSON à mão no Drive: muda o nome do produto.
  const external = parseDataFile(backend.content!);
  external.data.produtos[0].nome = "Bibbia (editada à mão)";
  backend.externalWrite(json(external));

  await store.mutate({ text: "pedido" }, (d, ctx) => criarPedido(d, ctx));

  const saved = parseDataFile(backend.content!);
  assert.equal(saved.data.produtos[0].nome, "Bibbia (editada à mão)");
  assert.equal(saved.data.produtos[0].estoque_disponivel, 9);
  assert.equal(saved.data.pedidos.length, 1);
});

test("arquivo alterado DURANTE a modificação: recarrega, reexecuta e não perde a edição externa", async () => {
  class RacyBackend extends MemoryBackend {
    calls = 0;
    override async getRevision() {
      this.calls++;
      // 1ª chamada: checagem antes da modificação. 2ª: checagem logo antes de gravar → edição externa.
      if (this.calls === 2) {
        const f = parseDataFile(this.content!);
        f.data.produtos[0].preco = 99;
        this.externalWrite(json(f));
      }
      return super.getRevision();
    }
  }
  const backend = new RacyBackend(json(seedFile(10)));
  const store = new DataStore(backend, { logger: silent });

  let runs = 0;
  await store.mutate({ text: "pedido" }, (d, ctx) => {
    runs++;
    return criarPedido(d, ctx);
  });

  assert.equal(runs, 2, "a modificação deve ser reexecutada sobre o arquivo novo");
  const saved = parseDataFile(backend.content!);
  assert.equal(saved.data.produtos[0].preco, 99);
  assert.equal(saved.data.produtos[0].estoque_disponivel, 9);
  assert.equal(saved.data.pedidos[0].itens[0].snapshot_preco, 99);
});

test("conflito que nunca para: ConflictError e nada é gravado pelo app", async () => {
  class AlwaysChanging extends MemoryBackend {
    override async getRevision() {
      this.revisionCounter++;
      return super.getRevision();
    }
  }
  const backend = new AlwaysChanging(json(seedFile(10)));
  const store = new DataStore(backend, { logger: silent, maxConflictRetries: 2 });
  await assert.rejects(
    store.mutate({ text: "pedido" }, (d, ctx) => criarPedido(d, ctx)),
    ConflictError,
  );
  assert.equal(backend.writes, 0);
});

test("arquivo inválido na inicialização: recusa e NÃO sobrescreve", async () => {
  const bad = seedFile();
  (bad.data.igrejas[0] as { regiao: string }).regiao = "norte"; // setor fora de 01–04
  const original = json(bad);
  const backend = new MemoryBackend(original);
  const store = new DataStore(backend, { logger: silent });

  await assert.rejects(store.read(), InvalidDataFileError);
  await assert.rejects(
    store.mutate({ text: "x" }, () => {}),
    InvalidDataFileError,
  );
  assert.equal(backend.content, original);
  assert.equal(backend.writes, 0);
});

test("JSON quebrado na inicialização: recusa", async () => {
  const backend = new MemoryBackend("{ isto não é json");
  const store = new DataStore(backend, { logger: silent });
  await assert.rejects(store.read(), InvalidDataFileError);
  assert.equal(backend.writes, 0);
});

test("arquivo fica inválido depois: mantém a última versão boa e bloqueia gravações", async () => {
  const backend = new MemoryBackend(json(seedFile(10)));
  const store = new DataStore(backend, { logger: silent });
  await store.read();

  backend.externalWrite("{ quebrado");
  await store.refresh();

  const data = await store.read();
  assert.equal(data.produtos[0].estoque_disponivel, 10, "continua servindo a última versão boa");
  assert.ok(store.lastLoadError instanceof InvalidDataFileError);
  await assert.rejects(
    store.mutate({ text: "pedido" }, (d, ctx) => criarPedido(d, ctx)),
    InvalidDataFileError,
  );
  assert.equal(backend.content, "{ quebrado", "não sobrescreve a correção manual pela metade");

  // Corrigido o arquivo, volta a funcionar.
  backend.externalWrite(json(seedFile(3)));
  await store.mutate({ text: "pedido" }, (d, ctx) => criarPedido(d, ctx));
  assert.equal(parseDataFile(backend.content!).data.produtos[0].estoque_disponivel, 2);
  assert.equal(store.lastLoadError, null);
});

test("modificação que quebra a integridade é recusada e nada é gravado", async () => {
  const backend = new MemoryBackend(json(seedFile()));
  const store = new DataStore(backend, { logger: silent });
  const before = backend.content;
  await assert.rejects(
    store.mutate({ text: "x" }, (d) => {
      d.depositos.push({
        id: "dep-1",
        igreja_id: "igreja-que-nao-existe",
        valor: 50,
        numero_transacao: "T1",
        data_deposito: null,
        status: "pendente",
        imagem_url: null,
        drive_file_id: null,
        observacao_admin: null,
        confirmado_em: null,
        rejeitado_em: null,
        created_at: T0,
      });
    }),
    InvalidDataFileError,
  );
  await assert.rejects(
    store.mutate({ text: "estoque negativo" }, (d) => {
      d.produtos[0].estoque_disponivel = -1;
    }),
    InvalidDataFileError,
  );
  assert.equal(backend.content, before);
  assert.equal((await store.read()).depositos.length, 0);
});

test("erro dentro da modificação não trava a fila", async () => {
  const backend = new MemoryBackend(json(seedFile(5)));
  const store = new DataStore(backend, { logger: silent });
  await assert.rejects(
    store.mutate({ text: "falha" }, () => {
      throw new Error("boom");
    }),
  );
  await store.mutate({ text: "ok" }, (d, ctx) => criarPedido(d, ctx));
  assert.equal((await store.read()).pedidos.length, 1);
});

test("arquivo inexistente: cria um vazio", async () => {
  const backend = new MemoryBackend(null);
  const store = new DataStore(backend, { logger: silent });
  const data = await store.read();
  assert.equal(data.igrejas.length, 0);
  assert.ok(backend.content);
  assert.equal(parseDataFile(backend.content!).version, 0);
});

test("history limitada e backup diário", async () => {
  let now = new Date("2026-12-19T10:00:00Z");
  const backend = new MemoryBackend(json(seedFile(50)));
  const store = new DataStore(backend, { logger: silent, historyCap: 5, now: () => now });

  for (let i = 0; i < 8; i++)
    await store.mutate({ text: `p${i}`, user: "admin" }, (d, ctx) => criarPedido(d, ctx));
  now = new Date("2026-12-20T09:00:00Z");
  await store.mutate({ text: "dia seguinte" }, (d, ctx) => criarPedido(d, ctx));

  const saved = parseDataFile(backend.content!);
  assert.equal(saved.history.length, 5);
  assert.equal(saved.history[0].text, "dia seguinte");
  assert.deepEqual([...backend.backups.keys()].sort(), [
    "fondo-biblico-dati-2026-12-19.json",
    "fondo-biblico-dati-2026-12-20.json",
  ]);
});

test("backend local: grava, relê e faz backup", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fb-db-"));
  try {
    const file = path.join(dir, "fondo-biblico-dati.json");
    const store = new DataStore(new LocalFileBackend(file), { logger: silent });
    await store.read(); // cria o arquivo vazio
    await store.mutate({ text: "categoria" }, (d, ctx) => {
      d.categorias.push({ id: ctx.newId(), nome: "Bibbie", created_at: ctx.nowIso });
    });

    const again = new DataStore(new LocalFileBackend(file), { logger: silent });
    assert.equal((await again.read()).categorias[0].nome, "Bibbie");
    const backups = await fs.readdir(path.join(dir, "backup"));
    assert.equal(backups.length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
