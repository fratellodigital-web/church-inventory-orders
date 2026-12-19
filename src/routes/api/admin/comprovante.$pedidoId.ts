import { createFileRoute } from "@tanstack/react-router";
import { extractDriveFileId } from "@/lib/google-drive.server";

export const Route = createFileRoute("/api/admin/comprovante/$pedidoId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { isAdmin } = await import("@/lib/admin-session.server");
        if (!isAdmin()) {
          return new Response("Unauthorized", { status: 401 });
        }

        const pedidoId = String(params.pedidoId);
        try {
          const { getStore } = await import("@/lib/db/index.server");
          const { comprovanteDoPedido } = await import("@/lib/db/queries");
          const pedido = comprovanteDoPedido(await getStore().read(), pedidoId);

          if (!pedido?.comprovante_url && !pedido?.comprovante_drive_file_id) {
            return new Response("Ricevuta non trovata", { status: 404 });
          }

          const fileId =
            pedido.comprovante_drive_file_id ??
            (pedido.comprovante_url ? extractDriveFileId(pedido.comprovante_url) : null);

          // Arquivo no Google Drive — proxy via service account (preview em <img>).
          if (fileId) {
            const { downloadFileWithMeta } = await import("@/lib/google-drive.server");
            const { buffer, mimeType } = await downloadFileWithMeta(fileId);
            return new Response(new Uint8Array(buffer), {
              status: 200,
              headers: {
                "Content-Type": mimeType,
                "Cache-Control": "private, max-age=300",
              },
            });
          }

          // URL legada (ex.: Supabase Storage) — redireciona.
          if (pedido.comprovante_url) {
            return Response.redirect(pedido.comprovante_url, 302);
          }

          return new Response("Ricevuta non trovata", { status: 404 });
        } catch (e) {
          return new Response((e as Error).message || "Errore", { status: 500 });
        }
      },
    },
  },
});
