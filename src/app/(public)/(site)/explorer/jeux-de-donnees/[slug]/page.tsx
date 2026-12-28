import { and, asc, ne } from "drizzle-orm";
import { ArrowLeft, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { dateShort, DatasetLicence, ThemeIcon } from "@/components/dataset-list";
import { db, schema } from "@/db";
import { isTheme, THEMES } from "@/lib/demandes-publiques";
import { columnFill, publishedDataset, sourceBreakdown } from "@/lib/jeux";
import { rowsWhere } from "@/lib/rows-query";

const PREVIEW = 20;
const load = cache(async (slug: string) => (/^[a-z0-9-]{1,90}$/.test(slug) ? publishedDataset(slug) : null));
const int = (n: number) => n.toLocaleString("fr-FR");
const TYPES: Record<string, string> = { texte: "Texte", nombre: "Nombre", url: "Lien", date: "Date", booleen: "Oui / non" };

export async function generateMetadata({ params }: PageProps<"/explorer/jeux-de-donnees/[slug]">): Promise<Metadata> {
  const x = await load((await params).slug);
  if (!x) return { title: "Jeu de données introuvable", robots: { index: false } };
  const summary = (x.d.description ?? x.d.request).split("\n\n")[0].slice(0, 160);
  return {
    title: `${x.collecte.title} : jeu de données (CSV)`,
    description: summary,
    alternates: { canonical: `/explorer/jeux-de-donnees/${x.d.slug}` },
    openGraph: { title: x.collecte.title, description: summary, type: "article", url: `/explorer/jeux-de-donnees/${x.d.slug}` },
  };
}

export default async function Page({ params }: PageProps<"/explorer/jeux-de-donnees/[slug]">) {
  const x = await load((await params).slug);
  if (!x) notFound();
  const c = x.collecte;
  const where = and(rowsWhere(c.id, { status: null }), ne(schema.rows.status, "rejete"));
  const [{ total, fill }, sources, rows] = await Promise.all([
    columnFill(c.id, c.columns),
    sourceBreakdown(c.id),
    db.select().from(schema.rows).where(where).orderBy(asc(schema.rows.position)).limit(PREVIEW),
  ]);
  const updated = c.finishedAt ?? x.d.publishedAt!;

  const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "boolean" ? (v ? "Oui" : "Non") : String(v));
  // Un lien s'affiche sous le nom de son site, pour garder l'aperçu lisible
  const host = (u: string) => {
    try {
      return new URL(u).hostname.replace(/^www\./, "");
    } catch {
      return u;
    }
  };
  const cell = (v: unknown) =>
    typeof v === "string" && /^https?:\/\//.test(v) ? (
      <a href={v} target="_blank" rel="noopener nofollow" className="text-(--violet) hover:underline">
        {host(v)}
      </a>
    ) : (
      show(v)
    );

  return (
    <div className="border-b border-(--line)">
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-12 sm:px-10 sm:py-16 lg:px-14">
        <Link href="/explorer" className="inline-flex items-center gap-1.5 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Jeux de données
        </Link>

        <header className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-start">
          <ThemeIcon theme={x.d.theme} size="lg" />
          <div className="min-w-0 flex-1">
            {isTheme(x.d.theme) && (
              <Link href={`/explorer?theme=${x.d.theme}`} className="text-[13px] font-semibold tracking-wide text-(--violet) uppercase hover:underline">
                {THEMES[x.d.theme]}
              </Link>
            )}
            <h1 className="mt-1 max-w-[860px] text-[30px] leading-tight font-semibold tracking-tight sm:text-[40px]">{c.title}</h1>
            <p className="mt-2 text-[15px] text-(--grey)">
              {int(total)} ligne{total > 1 ? "s" : ""} · {c.columns.length} colonnes · mis à jour le {dateShort(updated)} · {int(x.d.downloads)}{" "}
              téléchargement{x.d.downloads > 1 ? "s" : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <a
              href={`/api/jeux-de-donnees/${x.d.slug}`}
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--ink) px-5 text-[15px] font-medium text-white hover:bg-(--purple)"
            >
              <Download className="size-4" aria-hidden /> Télécharger en CSV
            </a>
            <a
              href={`/api/jeux-de-donnees/${x.d.slug}?format=json`}
              className="inline-flex h-12 items-center rounded-xl border border-[#e3e3e8] bg-white px-5 text-[15px] font-medium hover:border-(--ink)"
            >
              JSON
            </a>
          </div>
        </header>

        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-10">
            <section aria-labelledby="apropos">
              <h2 id="apropos" className="text-[20px] font-semibold">
                À propos de ce jeu de données
              </h2>
              <div className="mt-3 max-w-[760px] space-y-3 text-[15px] leading-relaxed">
                {(x.d.description ?? x.d.request).split("\n\n").map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </section>

            <section aria-labelledby="colonnes">
              <h2 id="colonnes" className="text-[20px] font-semibold">
                Colonnes
              </h2>
              <div className="mt-3 overflow-x-auto rounded-xl border border-(--line) bg-white">
                <table className="w-full text-left text-[14px]">
                  <thead className="bg-[#f6f6f8] text-[13px] text-(--grey)">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Colonne
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Type
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Description
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Remplie
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-(--line)">
                    {c.columns.map((col, i) => (
                      <tr key={col.name} className="align-top">
                        <td className="px-4 py-2.5 font-medium whitespace-nowrap">{col.label}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-(--grey)">{TYPES[col.type] ?? col.type}</td>
                        <td className="px-4 py-2.5 text-(--grey)">{col.description || "—"}</td>
                        <td className="px-4 py-2.5">
                          <span className="flex items-center gap-2">
                            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[#ececf1]" aria-hidden>
                              <span className="block h-full rounded-full bg-(--violet)" style={{ width: `${Math.round(fill[i] * 100)}%` }} />
                            </span>
                            <span className="tabular-nums">{Math.round(fill[i] * 100)} %</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[13px] text-(--grey)">
                Le fichier ajoute deux colonnes : <strong className="font-medium">Source</strong> (d&apos;où vient la ligne) et{" "}
                <strong className="font-medium">Confiance</strong> (sa fiabilité estimée).
              </p>
            </section>

            <section aria-labelledby="apercu">
              <h2 id="apercu" className="text-[20px] font-semibold">
                Aperçu{total > PREVIEW ? ` des ${PREVIEW} premières lignes` : ""}
              </h2>
              <div className="mt-3 overflow-x-auto rounded-xl border border-(--line) bg-white">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-[#f6f6f8] text-(--grey)">
                    <tr>
                      {c.columns.map((col) => (
                        <th key={col.name} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                      <th scope="col" className="px-3 py-2 font-medium">
                        Source
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-(--line)">
                    {rows.map((r) => (
                      <tr key={r.id} className="align-top">
                        {c.columns.map((col) => (
                          <td key={col.name} className="max-w-[280px] px-3 py-2 break-words">
                            {cell(r.data[col.name])}
                          </td>
                        ))}
                        <td className="px-3 py-2 whitespace-nowrap">{r.sourceUrl ? cell(r.sourceUrl) : show(r.sourceTitle)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <aside className="space-y-6 lg:sticky lg:top-28 lg:self-start">
            <dl className="divide-y divide-(--line) rounded-xl border border-(--line) bg-white text-[14px]">
              {[
                ["Lignes", int(total)],
                ["Colonnes", int(c.columns.length)],
                ["Formats", "CSV (Excel), JSON"],
                ["Mis à jour", dateShort(updated)],
                ["Publié", dateShort(x.d.publishedAt!)],
                ["Téléchargements", int(x.d.downloads)],
                ["Licence", "Libre, avec citation des sources"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 px-4 py-2.5">
                  <dt className="text-(--grey)">{k}</dt>
                  <dd className="text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
            {sources.length > 0 && (
              <div className="rounded-xl border border-(--line) bg-white px-4 py-3">
                <h2 className="text-[14px] font-semibold">Sources</h2>
                <ul className="mt-2 space-y-1.5 text-[14px]">
                  {sources.map((s) => (
                    <li key={s.name} className="flex justify-between gap-4">
                      <span>{s.name}</span>
                      <span className="text-(--grey) tabular-nums">
                        {int(s.n)} ligne{s.n > 1 ? "s" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-[13px] leading-relaxed text-(--grey)">Demande d&apos;origine : « {x.d.request} »</p>
          </aside>
        </div>

        <div className="mt-12 border-t border-(--line) pt-4">
          <DatasetLicence />
        </div>
      </div>
    </div>
  );
}
