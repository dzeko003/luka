import { apiUser, getOwnedCollecte, jsonError } from "@/lib/api";
import { fileSlug, rowsExport } from "@/lib/csv-export";
import { rowsWhere } from "@/lib/rows-query";

type Ctx = { params: Promise<{ id: string }> };

/** Export d'une collecte par son propriétaire, en CSV (Excel) ou en JSON. */
export async function GET(req: Request, { params }: Ctx) {
  const user = await apiUser();
  if (!user) return jsonError("Connexion requise", 401);
  const c = await getOwnedCollecte((await params).id, user.id);
  if (!c) return jsonError("Collecte introuvable", 404);

  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "json" ? "json" : "csv";
  const onlyValid = url.searchParams.get("valides") === "1";
  return rowsExport({
    where: rowsWhere(c.id, { status: onlyValid ? "valide" : null, excludeRejected: true }),
    columns: c.columns,
    format,
    filename: fileSlug(c.title),
    extras:
      format === "json"
        ? [
            { label: "Source", key: "_source", value: (r) => r.sourceUrl },
            { label: "Confiance", key: "_confiance", value: (r) => r.confidence },
            { label: "Statut", key: "_statut", value: (r) => r.status },
          ]
        : [
            { label: "Source", key: "_source", value: (r) => r.sourceUrl ?? r.sourceTitle ?? "" },
            { label: "Confiance", key: "_confiance", value: (r) => (r.confidence !== null ? Math.round(r.confidence * 100) + " %" : "") },
            { label: "Statut", key: "_statut", value: (r) => r.status },
          ],
  });
}
