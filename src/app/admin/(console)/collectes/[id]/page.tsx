import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, count, eq, sql } from "drizzle-orm";
import { dateTime, int, STATUS } from "@/components/admin/format";
import { Badge, field, panel } from "@/components/admin/ui";
import { db, schema } from "@/db";
import { requireConsoleAdmin } from "@/lib/auth";
import { ROW_STATUSES, rowsWhere } from "@/lib/rows-query";

export const metadata: Metadata = { title: "Résultats d'une collecte" };

const PAGE_SIZE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROW_LABELS: Record<string, { label: string; tone: "neutral" | "success" | "danger" }> = {
  a_verifier: { label: "À vérifier", tone: "neutral" },
  valide: { label: "Validée", tone: "success" },
  rejete: { label: "Rejetée", tone: "danger" },
};

/** Tous les résultats d'une collecte, tous utilisateurs confondus, pour juger de la qualité des réponses. Lecture seule. */
export default async function Page({ params, searchParams }: PageProps<"/admin/collectes/[id]">) {
  await requireConsoleAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const status = typeof sp.statut === "string" && (ROW_STATUSES as readonly string[]).includes(sp.statut) ? sp.statut : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);

  const c = schema.collectes;
  const [x] = await db
    .select({
      id: c.id,
      title: c.title,
      request: c.request,
      kind: c.kind,
      columns: c.columns,
      status: c.status,
      shareData: c.shareData,
      createdAt: c.createdAt,
      userId: schema.user.id,
      userEmail: schema.user.email,
    })
    .from(c)
    .innerJoin(schema.user, eq(schema.user.id, c.userId))
    .where(eq(c.id, id));
  if (!x) notFound();

  const where = rowsWhere(x.id, { status: status || null, q });
  const [[{ total }], byStatus, rows] = await Promise.all([
    db.select({ total: count() }).from(schema.rows).where(where),
    db
      .select({ status: schema.rows.status, n: sql<number>`count(*)`.mapWith(Number) })
      .from(schema.rows)
      .where(eq(schema.rows.collecteId, x.id))
      .groupBy(schema.rows.status),
    db
      .select()
      .from(schema.rows)
      .where(where)
      .orderBy(asc(schema.rows.position))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
  ]);
  const counts = Object.fromEntries(byStatus.map((s) => [s.status, s.n])) as Record<string, number>;
  const all = byStatus.reduce((n, s) => n + s.n, 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const s = STATUS[x.status] ?? { label: x.status, tone: "neutral" as const };

  const href = (change: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const next = { statut: status, q, page: undefined as number | undefined, ...change };
    for (const [k, v] of Object.entries(next)) if (v !== undefined && v !== "" && !(k === "page" && v === 1)) p.set(k, String(v));
    const qs = p.toString();
    return `/admin/collectes/${x.id}${qs ? `?${qs}` : ""}`;
  };
  const chip = (active: boolean) =>
    `rounded-md border px-2.5 py-1 text-[12.5px] ${active ? "border-text bg-text text-bg" : "border-border-strong bg-surface hover:bg-surface-2"}`;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <Link href="/admin/collectes" className="inline-flex items-center gap-1.5 text-[12.5px] text-muted hover:text-text">
        <ArrowLeft className="size-3.5" /> Toutes les collectes
      </Link>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{x.title}</h1>
          <Badge tone={s.tone}>{s.label}</Badge>
          {x.kind === "enrichissement" && <Badge>Fichier complété</Badge>}
          <Badge tone={x.shareData ? "success" : "neutral"}>{x.shareData ? "Partagée avec la base" : "Non partagée"}</Badge>
        </div>
        <p className="text-[12.5px] text-muted">
          {dateTime.format(x.createdAt)} ·{" "}
          <Link href={`/admin/utilisateurs/${x.userId}`} className="underline underline-offset-2 hover:text-text">
            {x.userEmail}
          </Link>
        </p>
        <p className={`${panel} px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap`}>{x.request}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={href({ statut: undefined })} className={chip(!status)}>
          Toutes · {int(all)}
        </Link>
        {ROW_STATUSES.map((st) => (
          <Link key={st} href={href({ statut: st })} className={chip(status === st)}>
            {ROW_LABELS[st].label} · {int(counts[st] ?? 0)}
          </Link>
        ))}
        <form action={`/admin/collectes/${x.id}`} className="ml-auto w-full max-w-[280px]">
          {status && <input type="hidden" name="statut" value={status} />}
          <input name="q" defaultValue={q} placeholder="Chercher dans les lignes…" aria-label="Chercher dans les lignes" className={`${field} h-8 text-[13px]`} />
        </form>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-border px-4 py-10 text-center text-[13px] text-muted">
          {all === 0 ? "Cette collecte n'a encore aucune ligne." : "Aucune ligne ne correspond."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-surface-2 text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">#</th>
                {x.columns.map((col) => (
                  <th key={col.name} className="px-3 py-2 font-medium whitespace-nowrap" title={col.description}>
                    {col.label}
                  </th>
                ))}
                <th className="px-3 py-2 font-medium">Statut</th>
                <th className="px-3 py-2 font-medium">Confiance</th>
                <th className="px-3 py-2 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r, i) => {
                const st = ROW_LABELS[r.status] ?? { label: r.status, tone: "neutral" as const };
                return (
                  <tr key={r.id} className="align-top hover:bg-surface-2/60">
                    <td className="px-3 py-2 text-muted tabular-nums">{(page - 1) * PAGE_SIZE + i + 1}</td>
                    {x.columns.map((col) => {
                      const v = r.data[col.name];
                      return (
                        <td key={col.name} className="max-w-[320px] px-3 py-2 break-words">
                          {v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : typeof v === "boolean" ? (v ? "Oui" : "Non") : String(v)}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                    <td className="px-3 py-2 text-muted tabular-nums">{r.confidence === null ? "—" : `${Math.round(r.confidence * 100)} %`}</td>
                    <td className="max-w-[220px] px-3 py-2">
                      {r.sourceUrl && /^https?:\/\//i.test(r.sourceUrl) ? (
                        <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-text">
                          <span className="truncate">{r.sourceTitle || r.sourceUrl.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0]}</span>
                          <ExternalLink className="size-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-muted">{r.sourceTitle || "—"}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between text-[13px]" aria-label="Pages">
          {page > 1 ? (
            <Link href={href({ page: page - 1 })} className="inline-flex items-center gap-1 hover:underline">
              <ChevronLeft className="size-4" /> Précédente
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {page} sur {int(pages)} · {int(total)} lignes
          </span>
          {page < pages ? (
            <Link href={href({ page: page + 1 })} className="inline-flex items-center gap-1 hover:underline">
              Suivante <ChevronRight className="size-4" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
