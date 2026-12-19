// Testes da conversão Supabase → JSON (etapa 2). Rodar com: pnpm test
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  convertSupabaseRows,
  numeroProgressivo,
  type SupabaseRows,
} from "../../src/lib/db/import-supabase.ts";
import { parseDataFile } from "../../src/lib/db/schema.ts";
import { settoreDaChiesa } from "../../src/lib/db/settori-map.ts";

const T = "2026-06-06 13:28:53.123+00";

function igreja(id: string, nome: string, cidade: string | null, regiao: string | null) {
  return {
    id,
    nome,
    cidade,
    regiao,
    responsavel: null,
    telefone: null,
    ativo: true,
    saldo: "12.50",
    created_at: T,
    updated_at: T,
  };
}

function baseRows(): SupabaseRows {
  return {
    igrejas: [
      igreja("ig-pal", "PALERMO", "01-0061", "Palermo"),
      igreja("ig-palc", "Palermo costruzione", null, null),
      igreja("ig-rom", "ROMA", "01-0015", "Roma"),
      igreja("ig-gen", "GENOVA", "01-0017", "02"),
      igreja("ig-nuova", "CHIESA NUOVA", "09-9999", "Qualcosa"),
    ],
    categorias: [{ id: "cat-1", nome: "Bibbie", created_at: T }],
    produtos: [
      {
        id: "prod-1",
        nome: "Bibbia",
        codigo: "B1",
        descricao: null,
        categoria_id: "cat-1",
        unidade: "un",
        preco: "10.00",
        estoque_fisico: 5,
        estoque_disponivel: 0,
        estoque_minimo: 1,
        foto_url: null,
        ativo: true,
        created_at: T,
        updated_at: T,
      },
    ],
    pedidos: [
      {
        id: "ped-1",
        numero: "PED-2026-00041",
        igreja_id: "ig-pal",
        status: "pendente",
        solicitante_nome: "Mario",
        observacao: null,
        comprovante_url: null,
        comprovante_numero: null,
        comprovante_drive_file_id: null,
        valor_pago_saldo: "0",
        valor_pago_bonifico: "20.00",
        aprovado_em: null,
        pago_em: null,
        entregue_em: null,
        cancelado_em: null,
        created_at: T,
        updated_at: T,
      },
      {
        id: "ped-2",
        numero: "PED-2026-00007",
        igreja_id: "ig-rom",
        status: "entregue",
        solicitante_nome: null,
        observacao: null,
        comprovante_url: null,
        comprovante_numero: null,
        comprovante_drive_file_id: null,
        valor_pago_saldo: 0,
        valor_pago_bonifico: 0,
        aprovado_em: T,
        pago_em: T,
        entregue_em: T,
        cancelado_em: null,
        created_at: T,
        updated_at: T,
      },
    ],
    pedido_itens: [
      {
        id: "it-1",
        pedido_id: "ped-1",
        produto_id: "prod-1",
        quantidade: 2,
        snapshot_nome: "Bibbia",
        snapshot_preco: "10.00",
        snapshot_unidade: "un",
        created_at: T,
      },
      {
        id: "it-orfano",
        pedido_id: "ped-inesistente",
        produto_id: "prod-1",
        quantidade: 1,
        snapshot_nome: "Bibbia",
        snapshot_preco: null,
        snapshot_unidade: "un",
        created_at: T,
      },
    ],
    movimentacoes_estoque: [
      {
        id: "mov-1",
        produto_id: "prod-1",
        pedido_id: "ped-1",
        tipo: "reserva",
        quantidade: 2,
        observacao: null,
        created_at: T,
      },
    ],
    depositos: [],
    movimentacoes_saldo: [],
    documentos_saida: [
      {
        id: "doc-1",
        numero: "SAI-2026-00003",
        pedido_id: "ped-2",
        pdf_url: null,
        drive_file_id: null,
        created_at: T,
      },
    ],
    admin_config: [{ id: 1, password: "segreta", updated_at: T }],
  };
}

test("conversão completa gera um arquivo válido", () => {
  const { file, report } = convertSupabaseRows(baseRows(), {
    now: new Date("2026-12-19T12:00:00Z"),
  });
  // Passa pela mesma validação que o app faz ao carregar.
  parseDataFile(JSON.stringify(file));

  const byTable = Object.fromEntries(report.counts.map((c) => [c.tabella, c]));
  assert.equal(byTable.igrejas.destinazione, 5);
  assert.equal(byTable.pedidos.destinazione, 2);
  assert.equal(byTable.pedido_itens.origine, 2);
  assert.equal(byTable.pedido_itens.destinazione, 1, "item órfão é descartado");
  assert.ok(report.avvisi.some((a) => a.includes("ped-inesistente")));
  assert.equal(file.version, 1);
  assert.equal(file.history.length, 1);
});

test("itens aninhados no pedido, sem pedido_id", () => {
  const { file } = convertSupabaseRows(baseRows());
  const p1 = file.data.pedidos.find((p) => p.id === "ped-1")!;
  assert.equal(p1.itens.length, 1);
  assert.equal(p1.itens[0].id, "it-1");
  assert.equal("pedido_id" in p1.itens[0], false);
  assert.equal(file.data.pedidos.find((p) => p.id === "ped-2")!.itens.length, 0);
});

test("NUMERIC em texto vira número e timestamps viram ISO", () => {
  const { file } = convertSupabaseRows(baseRows());
  assert.equal(file.data.produtos[0].preco, 10);
  assert.equal(file.data.igrejas[0].saldo, 12.5);
  assert.equal(file.data.pedidos.find((p) => p.id === "ped-1")!.valor_pago_bonifico, 20);
  assert.equal(file.data.produtos[0].created_at, "2026-06-06T13:28:53.123Z");
});

test("setores: Palermo sempre 04, código da igreja, valor válido mantido, desconhecido null", () => {
  const { file, report } = convertSupabaseRows(baseRows());
  const reg = Object.fromEntries(file.data.igrejas.map((i) => [i.id, i.regiao]));
  assert.equal(reg["ig-pal"], "04");
  assert.equal(reg["ig-palc"], "04", "Palermo costruzione, sem código");
  assert.equal(reg["ig-rom"], "03", "pelo código 01-0015");
  assert.equal(reg["ig-gen"], "02", "já era um setor válido");
  assert.equal(reg["ig-nuova"], null);
  assert.deepEqual(report.settori, { "01": 0, "02": 1, "03": 1, "04": 2, senza: 1 });
  assert.deepEqual(report.chieseSenzaSettore, ["CHIESA NUOVA (09-9999)"]);
});

test("Palermo vai para 04 mesmo se estava em outro setor", () => {
  assert.equal(settoreDaChiesa({ nome: "PALERMO", cidade: "01-0061", regiao: "01" }), "04");
  assert.equal(settoreDaChiesa({ nome: "Palermo Costruzione", cidade: "", regiao: null }), "04");
  assert.equal(settoreDaChiesa({ nome: "MONREALE (PALERMO)", cidade: null, regiao: null }), null);
});

test("contadores partem do maior número já usado", () => {
  const { file } = convertSupabaseRows(baseRows());
  assert.deepEqual(file.data.contadores, { pedido: 41, documento: 3 });
  assert.equal(numeroProgressivo("PED-2026-00042"), 42);
  assert.equal(numeroProgressivo("qualquer"), 0);
});

test("admin_config vira adminConfig; vazio gera aviso", () => {
  assert.equal(convertSupabaseRows(baseRows()).file.data.adminConfig?.password, "segreta");
  const rows = baseRows();
  rows.admin_config = [];
  const { file, report } = convertSupabaseRows(rows);
  assert.equal(file.data.adminConfig, null);
  assert.ok(report.avvisi.some((a) => a.includes("admin_config")));
});

test("banco vazio gera arquivo vazio válido", () => {
  const empty = Object.fromEntries(
    Object.keys(baseRows()).map((k) => [k, []]),
  ) as unknown as SupabaseRows;
  const { file } = convertSupabaseRows(empty);
  parseDataFile(JSON.stringify(file));
  assert.deepEqual(file.data.contadores, { pedido: 0, documento: 0 });
});
