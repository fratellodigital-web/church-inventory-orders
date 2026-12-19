# Desenvolvimento local

O app não usa mais banco de dados: todos os dados ficam em **um arquivo JSON**
(`fondo-biblico-dati.json`, mesmo formato do Amministra). O código fica em [`src/lib/db`](../src/lib/db).

- **Local:** o arquivo fica em `./data/fondo-biblico-dati.json` (pasta no `.gitignore`).
- **Produção:** o arquivo fica no Google Drive, na pasta `GOOGLE_DRIVE_FOLDER_ID`.

Não precisa de Docker, OrbStack nem Supabase.

## Subir o app

1. Copie `.env.example` para `.env` e deixe `DATA_BACKEND="local"`.
2. Rode:

```bash
pnpm install
pnpm dev:app
```

- App: http://localhost:5173
- Admin: senha **`admin`**

No primeiro acesso o app cria `./data/fondo-biblico-dati.json` vazio (só com a senha do admin).
Para recomeçar do zero, apague esse arquivo.

## Testar com os dados reais

Com `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` no `.env` (só leitura no Supabase):

```bash
pnpm db:export --dry-run   # confere e mostra os totais, não grava nada
pnpm db:export             # grava ./data/fondo-biblico-dati.json
```

Se o arquivo já existir, use `--force` (antes ele faz uma cópia `.bak-…`).

## Testes

```bash
pnpm test
```

## Como os dados são gravados

- Toda alteração passa por `getStore().mutate(...)`, uma de cada vez, e é gravada inteira de uma vez
  (pedido + estoque + movimentações juntos, ou nada).
- Antes de gravar, o app confere se o arquivo foi mudado por fora (ex.: editado à mão no Drive);
  se foi, recarrega e refaz a alteração por cima.
- Arquivo inválido (JSON quebrado, campo errado): o app não sobrescreve; continua com a última versão boa
  e bloqueia gravações até o arquivo ser corrigido.
- Cada alteração entra no `history` do arquivo; há um backup por dia em `backup/`.
- **Importante:** a fila de gravação vale dentro de um processo. Em produção o app deve rodar em
  **uma única instância** (servidor Node fixo, não serverless).

## Arquivo no Drive

Com `DATA_BACKEND="drive"` e as credenciais do Google no `.env`, o app usa o arquivo do Drive
(veja `GOOGLE_DRIVE_SETUP.md`). Para criar o arquivo lá a partir do Supabase: `pnpm db:export --drive`.
Evite editar o JSON à mão no Drive com o app no ar.

## Problemas comuns

| Sintoma | O que fazer |
|---------|-------------|
| `File dati non valido` | O JSON tem erro; a mensagem diz o campo. Corrija o arquivo (ou restaure um backup). |
| Login admin não funciona em local | Apague `./data/fondo-biblico-dati.json` para recriar com a senha `admin`. |
| `Manca ADMIN_SESSION_SECRET` | Em produção, configure a variável `ADMIN_SESSION_SECRET`. |
| Upload de imagem/PDF falha em local | Normal sem credenciais do Google; o resto funciona. |
