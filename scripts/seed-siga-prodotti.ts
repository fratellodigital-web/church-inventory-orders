// Registra nel file dati i prodotti del "Resumo Movimentação de Estoque" (SIGA, DG-TERAMO)
// che mancano nell'app. Non tocca le giacenze dei prodotti esistenti.
// Idempotente: salta i prodotti il cui codice esiste già.
//
//   pnpm db:seed-siga            (usa DATA_BACKEND del .env: drive o local)
//   DATA_BACKEND=local pnpm db:seed-siga
//
// Da rieseguire dopo l'export finale da Supabase (db:export --drive --force).
import { getStore } from "../src/lib/db/index.server.ts";

const NUOVI = [
  { codigo: "HC13-102", nome: "INNARIO DI CANTO PICCOLO", preco: 6, categoria: "Livros" },
  { codigo: "HC13-105", nome: "INNARIO DI CANTO GRANDE", preco: 7, categoria: "Livros" },
  { codigo: "VB-A", nome: "VELO CON BORSA PER ADULTI", preco: 6, categoria: "Materiais" },
];

const MTS = { codigo: "MTS-13", nome: "MTS - METODO DI TEORIA E SOLFEGGIO" };

const store = getStore();
const result = await store.mutate(
  {
    text: "Prodotti registrati dal riepilogo SIGA (senza modificare le giacenze)",
    user: "seed-siga",
  },
  (d, ctx) => {
    const fatti: string[] = [];
    for (const n of NUOVI) {
      if (d.produtos.some((p) => p.codigo === n.codigo)) {
        fatti.push(`${n.codigo}: già presente, saltato`);
        continue;
      }
      const cat = d.categorias.find((c) => c.nome === n.categoria);
      if (!cat) throw new Error(`Categoria "${n.categoria}" non trovata`);
      d.produtos.push({
        id: ctx.newId(),
        nome: n.nome,
        codigo: n.codigo,
        descricao: null,
        categoria_id: cat.id,
        unidade: "PC",
        preco: n.preco,
        estoque_fisico: 0,
        estoque_disponivel: 0,
        estoque_minimo: 0,
        foto_url: null,
        ativo: true,
        created_at: ctx.nowIso,
        updated_at: ctx.nowIso,
      });
      fatti.push(`${n.codigo}: creato (${n.categoria}, ${n.preco} €, giacenza 0)`);
    }
    if (!d.produtos.some((p) => p.codigo === MTS.codigo)) {
      const mts = d.produtos.find((p) => p.codigo == null && p.nome.trim().toUpperCase() === "MTS");
      if (mts) {
        mts.codigo = MTS.codigo;
        mts.nome = MTS.nome;
        mts.updated_at = ctx.nowIso;
        fatti.push(
          `MTS: codice ${MTS.codigo} e nome completo (resta inattivo, giacenza e prezzo invariati)`,
        );
      } else fatti.push("MTS: prodotto non trovato, saltato");
    } else fatti.push(`${MTS.codigo}: già presente, saltato`);
    return fatti;
  },
);
for (const r of result) console.log(r);
