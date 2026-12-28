import { and, asc, gt, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ColumnDef } from "@/db/schema";

type Row = typeof schema.rows.$inferSelect;

/** Une cellule CSV, protégée contre l'injection de formules dans Excel (sauf les nombres, ex. latitude -4,27). */
export const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (typeof v !== "number" && !/^-?\d+([.,]\d+)?$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Nom de fichier tiré d'un titre (« Pharmacies de Brazzaville » → pharmacies-de-brazzaville). */
export const fileSlug = (title: string) =>
  title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "collecte";

/** Colonne ajoutée après celles de la collecte : libellé en CSV, clé en JSON, et sa valeur pour une ligne. */
export type ExtraColumn = { label: string; key: string; value: (r: Row) => unknown };

const CHUNK = 2000;

/**
 * Export en flux : les lignes sont lues et envoyées par paquets de 2 000, la mémoire du
 * serveur reste stable même pour des dizaines de milliers de lignes.
 */
export function rowsExport(opts: { where: SQL | undefined; columns: ColumnDef[]; extras: ExtraColumn[]; format: "csv" | "json"; filename: string }) {
  const { where, columns, extras, format } = opts;
  const csvLine = (r: Row) => [...columns.map((col) => r.data[col.name]), ...extras.map((x) => x.value(r))].map(csvCell).join(";");
  const jsonLine = (r: Row) => JSON.stringify({ ...r.data, ...Object.fromEntries(extras.map((x) => [x.key, x.value(r)])) });

  const encoder = new TextEncoder();
  let lastPosition = -1;
  let first = true;
  let done = false;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (done) return controller.close();
      if (first) {
        // BOM UTF-8 + séparateur « ; » : s'ouvre correctement dans Excel en français
        const head = format === "json" ? "[" : "﻿" + [...columns.map((col) => col.label), ...extras.map((x) => x.label)].map(csvCell).join(";");
        controller.enqueue(encoder.encode(head));
      }
      const rows = await db
        .select()
        .from(schema.rows)
        .where(and(where, gt(schema.rows.position, lastPosition)))
        .orderBy(asc(schema.rows.position))
        .limit(CHUNK);
      if (rows.length) lastPosition = rows.at(-1)!.position;
      const body =
        format === "json"
          ? rows.map((r, i) => (first && i === 0 ? "\n" : ",\n") + jsonLine(r)).join("")
          : rows.map((r) => "\r\n" + csvLine(r)).join("");
      first = false;
      if (rows.length < CHUNK) {
        done = true;
        controller.enqueue(encoder.encode(body + (format === "json" ? "\n]\n" : "\r\n")));
      } else controller.enqueue(encoder.encode(body));
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${opts.filename}.${format}"`,
    },
  });
}
