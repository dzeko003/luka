import { and, asc, count, ne } from "drizzle-orm";
import { ArrowLeft, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { DatasetLicence } from "@/components/dataset-list";
import { db, schema } from "@/db";
import { publishedDataset } from "@/lib/jeux";
import { rowsWhere } from "@/lib/rows-query";

const PREVIEW = 20;
const load = cache(async (slug: string) => (/^[a-z0-9-]{1,90}$/.test(slug) ? publishedDataset(slug) : null));
const int = (n: number) => n.toLocaleString("fr-FR");
const dateFr = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

export async function generateMetadata({ params }: PageProps<"/explorer/jeux-de-donnees/[slug]">): Promise<Metadata> {
  const x = await load((await params).slug);
  if (!x) return { title: "Jeu de données introuvable", robots: { index: false } };
  return {
    title: `${x.collecte.title} (CSV)`,
    description: `${x.collecte.title} : liste à télécharger librement en CSV, réunie par Luka. ${x.d.request}`,
    alternates: { canonical: `/explorer/jeux-de-donnees/${x.d.slug}` },
  };
}

export default async function Page({ params }: PageProps<"/explorer/jeux-de-donnees/[slug]">) {
  const x = await load((await params).slug);
  if (!x) notFound();
  const c = x.collecte;
  const where = and(rowsWhere(c.id, { status: null }), ne(schema.rows.status, "rejete"));
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(schema.rows).where(where),
    db.select().from(schema.rows).where(where).orderBy(asc(schema.rows.position)).limit(PREVIEW),
  ]);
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
        <Link href="/explorer/jeux-de-donnees" className="inline-flex items-center gap-1.5 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Tous les jeux de données
        </Link>
        <h1 className="mt-6 max-w-[860px] text-[30px] leading-tight font-semibold tracking-tight sm:text-[40px]">{c.title}</h1>
        <p className="mt-3 text-[15px] text-(--grey)">
          {int(total)} ligne{total > 1 ? "s" : ""} · {c.columns.length} colonnes · publié le {dateFr(x.d.publishedAt!)}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <a href={`/api/jeux-de-donnees/${x.d.slug}`} className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--ink) px-5 text-[15px] font-medium text-white hover:bg-(--purple)">
            <Download className="size-4" aria-hidden /> Télécharger en CSV
          </a>
          <a
            href={`/api/jeux-de-donnees/${x.d.slug}?format=json`}
            className="inline-flex h-12 items-center rounded-xl border border-[#e3e3e8] bg-white px-5 text-[15px] font-medium hover:border-(--ink)"
          >
            JSON
          </a>
        </div>

        <h2 className="mt-10 text-[18px] font-semibold">Aperçu{total > PREVIEW ? ` des ${PREVIEW} premières lignes` : ""}</h2>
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
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.sourceUrl ? cell(r.sourceUrl) : show(r.sourceTitle)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="mt-10 text-[18px] font-semibold">Ce que contient le fichier</h2>
        <ul className="mt-3 max-w-[760px] space-y-1.5 text-[14px]">
          {c.columns.map((col) => (
            <li key={col.name}>
              <span className="font-medium">{col.label}</span>
              {col.description && <span className="text-(--grey)"> : {col.description}</span>}
            </li>
          ))}
          <li>
            <span className="font-medium">Source</span>
            <span className="text-(--grey)"> : la page ou la base d&apos;où vient la ligne.</span>
          </li>
          <li>
            <span className="font-medium">Confiance</span>
            <span className="text-(--grey)"> : la fiabilité estimée de la ligne, en pourcentage.</span>
          </li>
        </ul>
        <p className="mt-6 max-w-[760px] text-[14px] text-(--grey)">Demande d&apos;origine : « {x.d.request} »</p>
        <div className="mt-8 border-t border-(--line) pt-4">
          <DatasetLicence />
        </div>
      </div>
    </div>
  );
}
