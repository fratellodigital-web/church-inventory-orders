// Public-facing server functions (used by solicitante).
// Dati: file JSON (src/lib/db), non più Supabase.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export type IgrejaPublica = {
  id: string;
  nome: string;
  cidade: string | null;
  regiao: string | null;
};

async function db() {
  const { getStore } = await import("./db/index.server");
  return getStore();
}

export const listarIgrejas = createServerFn({ method: "GET" }).handler(
  async (): Promise<IgrejaPublica[]> => {
    const { igrejasAtivas } = await import("./db/queries");
    return igrejasAtivas(await (await db()).read());
  },
);

export const listarProdutos = createServerFn({ method: "GET" }).handler(async () => {
  const { produtosAtivos } = await import("./db/queries");
  return produtosAtivos(await (await db()).read());
});

const criarPedidoSchema = z.object({
  igreja_id: z.string().uuid(),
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

export const criarPedido = createServerFn({ method: "POST" })
  .inputValidator((d) => criarPedidoSchema.parse(d))
  .handler(async ({ data }) => {
    const { criarPedido: op } = await import("./db/operations");
    // Controllo stock + creazione ordine + riserva in UNA modifica: due ordini nello stesso momento
    // non possono riservare la stessa unità.
    return (await db()).mutate(
      { text: "Nuovo ordine", user: data.solicitante_nome || "solicitante" },
      (d, ctx) => op(d, ctx, data),
    );
  });

export const listarPedidosIgreja = createServerFn({ method: "GET" })
  .inputValidator((d: { igreja_id: string }) => ({
    igreja_id: z.string().uuid().parse(d.igreja_id),
  }))
  .handler(async ({ data }) => {
    const { pedidosDaIgreja } = await import("./db/queries");
    return pedidosDaIgreja(await (await db()).read(), data.igreja_id);
  });

export const buscarPedido = createServerFn({ method: "GET" })
  .inputValidator((d: { numero: string }) => ({ numero: String(d.numero) }))
  .handler(async ({ data }) => {
    const { pedidoMostraPreco } = await import("./pedido-status");
    const { rimanentePedido } = await import("./money");
    const { pedidoPublicoPorNumero } = await import("./db/queries");
    const pedido = pedidoPublicoPorNumero(await (await db()).read(), data.numero);
    if (!pedido) return null;

    const valor_pago_saldo = Number(pedido.valor_pago_saldo ?? 0);
    const valor_pago_bonifico = Number(pedido.valor_pago_bonifico ?? 0);

    if (!pedidoMostraPreco(pedido.status)) {
      return {
        ...pedido,
        total_valor: null,
        valor_pago_saldo,
        valor_pago_bonifico,
        rimanente: null,
      };
    }

    const total_valor = pedido.pedido_itens.reduce(
      (s, it) => s + Number(it.snapshot_preco ?? 0) * it.quantidade,
      0,
    );
    const rimanente = rimanentePedido({
      total: total_valor,
      valor_pago_saldo,
      valor_pago_bonifico,
    });
    return {
      ...pedido,
      total_valor,
      valor_pago_saldo,
      valor_pago_bonifico,
      rimanente,
    };
  });
