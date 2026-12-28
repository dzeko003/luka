import { ArrowRight, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DatasetLicence, DatasetList } from "@/components/dataset-list";
import { isTheme, THEMES, type Theme } from "@/lib/demandes-publiques";
import { searchFiches } from "@/lib/fiches";
import { type CatalogSort, publishedDatasets, publishedThemes } from "@/lib/jeux";

export const metadata: Metadata = {
  title: "Jeux de données sur le Congo",
  description:
    "Jeux de données ouverts sur le Congo-Brazzaville : santé, commerce, éducation, finance, institutions, recherche et statistiques. Téléchargement libre en CSV, sans compte.",
  alternates: { canonical: "/explorer" },
};

const int = (n: number) => n.toLocaleString("fr-FR");

export default async function Page({ searchParams }: PageProps<"/explorer">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const theme: Theme | undefined = isTheme(sp.theme) ? sp.theme : undefined;
  const sort: CatalogSort = sp.tri === "telecharges" ? "telecharges" : "recents";
  const [list, themes, all, fiches] = await Promise.all([
    publishedDatasets({ q, theme, sort }),
    publishedThemes(),
    publishedDatasets(),
    searchFiches({ page: 1 }),
  ]);
  const ficheCount = Object.values(fiches.counts).reduce((n, v) => n + (v ?? 0), 0);
  const totalRows = all.reduce((n, x) => n + x.rows, 0);
  const totalDownloads = all.reduce((n, x) => n + x.downloads, 0);

  // Adresse du catalogue avec un paramètre changé (les autres sont gardés)
  const href = (change: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const next = { q, theme, tri: sort === "recents" ? undefined : sort, ...change };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/explorer?${s}` : "/explorer";
  };

  return (
    <div className="border-b border-(--line)">
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-12 sm:px-10 sm:py-16 lg:px-14">
        <section className="rounded-2xl border border-(--line) bg-white px-6 py-8 sm:px-10 sm:py-10">
          <p className="text-[13px] font-semibold tracking-wide text-(--violet) uppercase">Données ouvertes · Congo</p>
          <h1 className="mt-3 max-w-[760px] text-[32px] leading-tight font-semibold tracking-tight sm:text-[44px]">Jeux de données</h1>
          <p className="mt-4 max-w-[680px] text-[16px] leading-relaxed text-(--grey)">
            Des listes prêtes à l&apos;emploi sur le Congo-Brazzaville, réunies par Luka à partir de sources ouvertes et relues par
            l&apos;équipe. Téléchargement libre en CSV, sans compte.
          </p>
          <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-2 text-[14px]">
            <div className="flex gap-1.5">
              <dt className="text-(--grey)">Jeux de données</dt>
              <dd className="font-semibold">{int(all.length)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-(--grey)">Lignes</dt>
              <dd className="font-semibold">{int(totalRows)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-(--grey)">Téléchargements</dt>
              <dd className="font-semibold">{int(totalDownloads)}</dd>
            </div>
          </dl>
        </section>

        <form action="/explorer" className="mt-10 flex max-w-[760px] gap-2" role="search">
          {theme && <input type="hidden" name="theme" value={theme} />}
          {sort !== "recents" && <input type="hidden" name="tri" value={sort} />}
          <label className="sr-only" htmlFor="q">
            Rechercher un jeu de données
          </label>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-(--grey)" aria-hidden />
            <input
              id="q"
              name="q"
              defaultValue={q}
              placeholder={`Chercher parmi ${int(all.length)} jeux de données : pharmacies, banques, manioc…`}
              className="h-12 w-full rounded-xl border border-[#e3e3e8] bg-white pr-4 pl-11 text-[15px] outline-none focus:border-(--violet)"
            />
          </div>
          <button type="submit" className="h-12 rounded-xl bg-(--ink) px-5 text-[15px] font-medium text-white hover:bg-(--purple)">
            Rechercher
          </button>
        </form>

        <nav className="mt-6 flex flex-wrap gap-2 text-[14px]" aria-label="Thèmes">
          <Chip href={href({ theme: undefined })} active={!theme}>
            Tous · {int(all.length)}
          </Chip>
          {(Object.keys(THEMES) as Theme[])
            .filter((t) => themes.get(t))
            .map((t) => (
              <Chip key={t} href={href({ theme: t })} active={theme === t}>
                {THEMES[t]} · {int(themes.get(t) ?? 0)}
              </Chip>
            ))}
        </nav>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[15px] font-medium">
            {list.length === 0 ? "Aucun jeu de données ne correspond." : `${int(list.length)} jeu${list.length > 1 ? "x" : ""} de données`}
            {q ? ` pour « ${q} »` : ""}
          </p>
          <nav className="flex gap-1 text-[14px]" aria-label="Trier">
            <Chip href={href({ tri: undefined })} active={sort === "recents"}>
              Les plus récents
            </Chip>
            <Chip href={href({ tri: "telecharges" })} active={sort === "telecharges"}>
              Les plus téléchargés
            </Chip>
          </nav>
        </div>
        <div className="mt-3">
          {list.length > 0 ? (
            <DatasetList list={list} />
          ) : (
            <p className="border-y border-(--line) py-10 text-center text-[15px] text-(--grey)">
              {all.length === 0 ? "Les premiers jeux de données arrivent bientôt." : "Essaie un autre mot, ou un autre thème."}
            </p>
          )}
        </div>

        <Link
          href="/explorer/fiches"
          className="mt-10 flex max-w-[760px] items-center justify-between gap-4 rounded-xl border border-(--line) bg-white px-5 py-4 hover:border-(--ink)"
        >
          <span>
            <span className="block text-[15px] font-medium">Parcourir les fiches une par une</span>
            <span className="mt-0.5 block text-[14px] text-(--grey)">
              {ficheCount ? `${int(ficheCount)} lieux` : "Lieux"}, organisations, chercheurs et publications de la base commune, avec leurs sources.
            </span>
          </span>
          <ArrowRight className="size-5 shrink-0 text-(--grey)" aria-hidden />
        </Link>

        <p className="mt-10 max-w-[680px] text-[14px] leading-relaxed text-(--grey)">
          Il te faut une autre liste ?{" "}
          <Link href="/inscription" className="text-(--violet) hover:underline">
            Crée un compte gratuit
          </Link>{" "}
          et lance ta propre collecte.
        </p>
        <div className="mt-6 border-t border-(--line) pt-4">
          <DatasetLicence />
        </div>
      </div>
    </div>
  );
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-full border px-3 py-1.5 ${active ? "border-(--ink) bg-(--ink) text-white" : "border-[#e3e3e8] bg-white hover:border-(--ink)"}`}
    >
      {children}
    </Link>
  );
}
