import { ArrowLeft, ChevronLeft, ChevronRight, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ficheHref, OSM_ATTRIBUTION, PAGE_SIZE, searchFiches, typeLabel } from "@/lib/fiches";
import { ENTITY_LABELS, ENTITY_TYPES, type EntityType, isEntityType } from "@/lib/kb-fields";

export const metadata: Metadata = {
  title: "Les fiches de la base Luka",
  description:
    "Lieux, organisations, chercheurs et publications du Congo, réunis par Luka à partir de sources ouvertes et de contributions vérifiées. Consultation libre, sans compte.",
  alternates: { canonical: "/explorer/fiches" },
};

const int = (n: number) => n.toLocaleString("fr-FR");

export default async function Page({ searchParams }: PageProps<"/explorer/fiches">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const type = isEntityType(sp.type) ? sp.type : undefined;
  const city = typeof sp.ville === "string" ? sp.ville.trim().slice(0, 80) : "";
  const page = Number(typeof sp.page === "string" ? sp.page : 1) || 1;
  const { rows, total, counts, cities } = await searchFiches({ q, type, city: city || undefined, page });
  const all = Object.values(counts).reduce((n, v) => n + (v ?? 0), 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Adresse de la page avec un paramètre changé (les autres sont gardés)
  const href = (change: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const next = { q, type, ville: city, page: undefined as number | undefined, ...change };
    for (const [k, v] of Object.entries(next)) if (v !== undefined && v !== "" && !(k === "page" && v === 1)) p.set(k, String(v));
    const s = p.toString();
    return s ? `/explorer/fiches?${s}` : "/explorer/fiches";
  };

  return (
    <div className="border-b border-(--line)">
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-12 sm:px-10 sm:py-16 lg:px-14">
        <Link href="/explorer" className="inline-flex items-center gap-1.5 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Jeux de données
        </Link>
        <p className="mt-6 text-[13px] font-semibold tracking-wide text-(--violet) uppercase">Base commune · accès libre</p>
        <h1 className="mt-3 max-w-[760px] text-[32px] leading-tight font-semibold tracking-tight sm:text-[44px]">Les fiches de la base Luka</h1>
        <p className="mt-4 max-w-[680px] text-[16px] leading-relaxed text-(--grey)">
          {int(all)} fiches sur des lieux, organisations, chercheurs et publications, réunies à partir de sources ouvertes (OpenStreetMap,
          OpenAlex, Wikidata) et de contributions vérifiées. Chaque fiche indique ses sources.
        </p>

        <form action="/explorer/fiches" className="mt-8 flex max-w-[760px] gap-2" role="search">
          {type && <input type="hidden" name="type" value={type} />}
          {city && <input type="hidden" name="ville" value={city} />}
          <label className="sr-only" htmlFor="q">
            Rechercher
          </label>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-(--grey)" aria-hidden />
            <input
              id="q"
              name="q"
              defaultValue={q}
              placeholder="Une pharmacie, une université, un chercheur, un sujet…"
              className="h-12 w-full rounded-xl border border-[#e3e3e8] bg-white pr-4 pl-11 text-[15px] outline-none focus:border-(--violet)"
            />
          </div>
          <button type="submit" className="h-12 rounded-xl bg-(--ink) px-5 text-[15px] font-medium text-white hover:bg-(--purple)">
            Rechercher
          </button>
        </form>

        <nav className="mt-6 flex flex-wrap gap-2 text-[14px]" aria-label="Types de fiches">
          <Chip href={href({ type: undefined })} active={!type}>
            Tout · {int(all)}
          </Chip>
          {ENTITY_TYPES.filter((t) => counts[t]).map((t) => (
            <Chip key={t} href={href({ type: t })} active={type === t}>
              {ENTITY_LABELS[t].many} · {int(counts[t] ?? 0)}
            </Chip>
          ))}
        </nav>
        {cities.length > 0 && (
          <nav className="mt-3 flex flex-wrap items-center gap-2 text-[13px]" aria-label="Villes">
            <span className="text-(--grey)">Villes :</span>
            {city && (
              <Chip href={href({ ville: undefined })} active={false}>
                Toutes
              </Chip>
            )}
            {cities.map((c) => (
              <Chip key={c.city} href={href({ ville: c.city })} active={city.toLowerCase() === c.city.toLowerCase()}>
                {c.city} · {int(c.n)}
              </Chip>
            ))}
          </nav>
        )}

        <p className="mt-8 text-[14px] text-(--grey)">
          {total === 0 ? "Aucune fiche ne correspond." : `${int(total)} fiche${total > 1 ? "s" : ""}${q ? ` pour « ${q} »` : ""}`}
        </p>
        <ul className="mt-3 divide-y divide-(--line) border-y border-(--line)">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={ficheHref(r)} className="flex flex-col gap-1 py-4 hover:bg-white sm:flex-row sm:items-center sm:justify-between sm:px-3">
                <span>
                  <span className="text-[16px] font-medium">{r.name}</span>
                  <span className="mt-0.5 block text-[14px] text-(--grey)">{[r.category, r.city].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 text-[13px] text-(--grey)">{typeLabel(r.type as EntityType)}</span>
              </Link>
            </li>
          ))}
        </ul>

        {pages > 1 && (
          <nav className="mt-6 flex items-center justify-between text-[14px]" aria-label="Pages">
            {page > 1 ? (
              <Link href={href({ page: page - 1 })} className="inline-flex items-center gap-1 hover:text-(--violet)">
                <ChevronLeft className="size-4" aria-hidden /> Précédente
              </Link>
            ) : (
              <span />
            )}
            <span className="text-(--grey)">
              Page {page} sur {int(pages)}
            </span>
            {page < pages ? (
              <Link href={href({ page: page + 1 })} className="inline-flex items-center gap-1 hover:text-(--violet)">
                Suivante <ChevronRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}

        <p className="mt-10 max-w-[680px] text-[14px] leading-relaxed text-(--grey)">
          Il manque quelque chose ?{" "}
          <Link href="/inscription" className="text-(--violet) hover:underline">
            Crée un compte gratuit
          </Link>{" "}
          pour lancer une collecte : ce que tu valides enrichit la base pour tout le monde.
        </p>
        <p className="mt-6 max-w-[680px] border-t border-(--line) pt-4 text-[13px] leading-relaxed text-(--grey)">
          Sources ouvertes :{" "}
          <a href={OSM_ATTRIBUTION.href} target="_blank" rel="noopener" className="text-(--violet) hover:underline">
            {OSM_ATTRIBUTION.text}
          </a>{" "}
          (licence ODbL),{" "}
          <a href="https://www.wikidata.org" target="_blank" rel="noopener" className="text-(--violet) hover:underline">
            Wikidata
          </a>{" "}
          (CC0) et{" "}
          <a href="https://openalex.org" target="_blank" rel="noopener" className="text-(--violet) hover:underline">
            OpenAlex
          </a>{" "}
          (CC0). Chaque fiche indique ses propres sources.
        </p>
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
