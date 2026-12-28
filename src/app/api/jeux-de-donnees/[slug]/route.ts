import { jsonError } from "@/lib/api";
import { fileSlug, rowsExport } from "@/lib/csv-export";
import { countDownload, publishedDataset } from "@/lib/jeux";
import { rowsWhere } from "@/lib/rows-query";

type Ctx = { params: Promise<{ slug: string }> };

/** Téléchargement libre d'un jeu de données publié, en CSV (Excel) ou en JSON. Les lignes écartées à la relecture n'y sont pas. */
export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,90}$/.test(slug)) return jsonError("Jeu de données introuvable", 404);
  const x = await publishedDataset(slug);
  if (!x) return jsonError("Jeu de données introuvable", 404);
  const format = new URL(req.url).searchParams.get("format") === "json" ? "json" : "csv";
  countDownload(slug);
  return rowsExport({
    where: rowsWhere(x.collecte.id, { status: null, excludeRejected: true }),
    columns: x.collecte.columns,
    format,
    filename: fileSlug(x.collecte.title),
    extras: [
      { label: "Source", key: "_source", value: (r) => r.sourceUrl ?? r.sourceTitle ?? "" },
      { label: "Confiance", key: "_confiance", value: (r) => (r.confidence !== null ? Math.round(r.confidence * 100) + " %" : "") },
    ],
  });
}
