import { ArrowLeft, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";
import { Contact } from "@/components/legal-page";
import { ficheHref, type FicheField, getFiche, idOfSlug, isOldFiche, isUrl, OSM_ATTRIBUTION, safeDecode, siteUrl, sourceName, typeLabel } from "@/lib/fiches";
import type { EntityType } from "@/lib/kb-fields";

// Une seule lecture de la base par affichage, partagée par les métadonnées et la page
const load = cache(async (slug: string) => {
  const id = idOfSlug(slug);
  return id ? getFiche(id) : null;
});

const dateFr = (d: Date | string) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const monthFr = (d: Date | string) => new Date(d).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const dayShort = (d: Date | string) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const valueOf = (fields: FicheField[], key: string) => fields.find((f) => f.key === key)?.value;

function summary(f: NonNullable<Awaited<ReturnType<typeof getFiche>>>) {
  const x = f.entity;
  const kind = typeLabel(x.type as EntityType).toLowerCase();
  const where = x.city ? ` à ${x.city}` : "";
  const desc = valueOf(f.fields, "description") ?? valueOf(f.fields, "resume");
  const base = `${x.name} : ${x.category ? `${x.category}, ` : ""}${kind}${where}.`;
  return `${base} ${desc ? String(desc).slice(0, 150) : "Informations et sources réunies par Luka."}`.trim();
}

export async function generateMetadata({ params }: PageProps<"/fiches/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const f = await load(slug);
  if (!f) return { title: "Fiche introuvable", robots: { index: false } };
  const x = f.entity;
  return {
    title: [x.name, x.city].filter(Boolean).join(", "),
    description: summary(f),
    alternates: { canonical: ficheHref(x) },
    openGraph: { title: x.name, description: summary(f), type: "article", url: ficheHref(x) },
  };
}

/** Données structurées (schema.org) : aident les moteurs de recherche à comprendre la fiche. */
function jsonLd(f: NonNullable<Awaited<ReturnType<typeof getFiche>>>) {
  const x = f.entity;
  const v = (k: string) => valueOf(f.fields, k);
  const url = `${siteUrl()}${ficheHref(x)}`;
  const sameAs = [v("site_web"), v("wikidata") && `https://www.wikidata.org/wiki/${v("wikidata")}`, v("orcid") && `https://orcid.org/${v("orcid")}`, v("page_profil")]
    .filter((s): s is string => typeof s === "string" && /^https?:\/\//.test(s));
  const authors = f.links.find((g) => g.title === "Auteurs")?.items.map((a) => ({ "@type": "Person", name: a.name })) ?? [];
  switch (x.type) {
    case "lieu":
      return {
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        name: x.name,
        url,
        telephone: v("telephone"),
        email: v("email"),
        address: { "@type": "PostalAddress", streetAddress: v("adresse") ?? v("rue"), addressLocality: x.city, addressCountry: "CG" },
        geo: v("latitude") && v("longitude") ? { "@type": "GeoCoordinates", latitude: v("latitude"), longitude: v("longitude") } : undefined,
        sameAs,
      };
    case "organisation":
      return { "@context": "https://schema.org", "@type": "Organization", name: x.name, url, alternateName: v("sigle"), description: v("description"), sameAs };
    case "personne":
      return { "@context": "https://schema.org", "@type": "Person", name: x.name, url, jobTitle: v("fonction"), affiliation: v("affiliation"), sameAs };
    default:
      return {
        "@context": "https://schema.org",
        "@type": "ScholarlyArticle",
        headline: x.name,
        url,
        datePublished: v("date") ?? v("annee"),
        author: authors,
        isPartOf: v("revue"),
        identifier: v("doi"),
        abstract: v("resume"),
      };
  }
}

export default async function Page({ params }: PageProps<"/fiches/[slug]">) {
  const { slug } = await params;
  const f = await load(slug);
  if (!f) notFound();
  const x = f.entity;
  // Nom changé depuis : on redirige vers l'adresse à jour
  const canonical = ficheHref(x);
  if (`/fiches/${safeDecode(slug)}` !== canonical) permanentRedirect(canonical);
  const shown = f.fields.filter((fl) => !["nom", "latitude", "longitude"].includes(fl.key));
  const lat = valueOf(f.fields, "latitude");
  const lon = valueOf(f.fields, "longitude");

  return (
    <div className="border-b border-(--line)">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(f)).replace(/</g, "\\u003c") }} />
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-10 sm:px-10 sm:py-14 lg:px-14">
        <Link href="/explorer/fiches" className="inline-flex items-center gap-1 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Toutes les fiches
        </Link>
        <p className="mt-6 text-[13px] font-semibold tracking-wide text-(--violet) uppercase">
          {[typeLabel(x.type as EntityType), x.category].filter(Boolean).join(" · ")}
        </p>
        <h1 className="mt-2 max-w-[900px] text-[30px] leading-tight font-semibold tracking-tight sm:text-[40px]">{x.name}</h1>
        {x.city && <p className="mt-2 text-[16px] text-(--grey)">{x.city}</p>}

        <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-10">
            {shown.length > 0 && (
              <section>
                <h2 className="text-[13px] font-semibold tracking-wide text-(--grey) uppercase">Informations</h2>
                {isOldFiche(x.verifiedAt) && (
                  <p className="mt-3 rounded-xl bg-[#fff7e6] px-4 py-3 text-[14px] leading-relaxed text-[#8a5a00]">
                    Information ancienne : cette fiche n&apos;a pas été vérifiée depuis {monthFr(x.verifiedAt)}, elle a pu changer.{" "}
                    <Link href={`${canonical}/corriger`} rel="nofollow" className="font-medium underline underline-offset-2">
                      Tu peux la corriger.
                    </Link>
                  </p>
                )}
                <dl className="mt-3 divide-y divide-(--line) border-y border-(--line)">
                  {shown.map((fl) => (
                    <div key={fl.key} className="grid gap-1 py-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6">
                      <dt className="text-[14px] text-(--grey)">{fl.label}</dt>
                      <dd className="text-[15px] break-words whitespace-pre-line">
                        {isUrl(fl.value) ? (
                          <a href={String(fl.value)} rel="nofollow noopener" target="_blank" className="inline-flex items-center gap-1 text-(--violet) hover:underline">
                            {String(fl.value).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                            <ExternalLink className="size-3.5" aria-hidden />
                          </a>
                        ) : (
                          String(fl.value)
                        )}
                        {fl.at && (
                          <span className="mt-0.5 block text-[12.5px] text-(--grey)">
                            vu le {dayShort(fl.at)} · {sourceName(fl.src)}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {f.links.map((g) => (
              <section key={g.title}>
                <h2 className="text-[13px] font-semibold tracking-wide text-(--grey) uppercase">
                  {g.title} · {g.items.length}
                </h2>
                <ul className="mt-3 divide-y divide-(--line) border-y border-(--line)">
                  {g.items.map((o) => (
                    <li key={o.id}>
                      <Link href={ficheHref(o)} className="block py-3 hover:text-(--violet)">
                        <span className="text-[15px]">{o.name}</span>
                        {(o.category || o.city) && <span className="ml-2 text-[13px] text-(--grey)">{[o.category, o.city].filter(Boolean).join(" · ")}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <aside className="space-y-8 text-[14px] lg:sticky lg:top-28 lg:self-start">
            {lat !== undefined && lon !== undefined && (
              <a
                href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 text-(--violet) hover:underline"
              >
                Voir sur la carte <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
            <div>
              <h2 className="text-[13px] font-semibold tracking-wide text-(--grey) uppercase">Sources</h2>
              <ul className="mt-3 space-y-2">
                {f.sources.map((s) => (
                  <li key={`${s.name}|${s.url ?? ""}`}>
                    {s.url && isUrl(s.url) ? (
                      <a href={s.url} rel="nofollow noopener" target="_blank" className="text-(--violet) hover:underline">
                        {s.name}
                      </a>
                    ) : (
                      s.name
                    )}
                  </li>
                ))}
              </ul>
              {f.fromOsm && (
                <p className="mt-2 text-[13px] text-(--grey)">
                  Données{" "}
                  <a href={OSM_ATTRIBUTION.href} target="_blank" rel="noopener" className="text-(--violet) hover:underline">
                    {OSM_ATTRIBUTION.text}
                  </a>
                  , sous licence ODbL.
                </p>
              )}
              <p className="mt-3 text-(--grey)">
                Confirmée {x.confirmations} fois · vérifiée en {monthFr(x.verifiedAt)}
              </p>
              <p className="mt-1 text-[12.5px] text-(--grey)">Modifiée le {dateFr(x.updatedAt)}</p>
            </div>
            <div className="rounded-xl border border-(--line) bg-white p-4 leading-relaxed text-(--grey)">
              <p>Une information est fausse ou manque ? Cette fiche te concerne et tu souhaites la retirer ?</p>
              <Link
                href={`${canonical}/corriger`}
                rel="nofollow"
                className="mt-3 inline-flex h-10 items-center rounded-xl bg-(--ink) px-4 text-[14px] font-medium text-white hover:bg-(--purple)"
              >
                Proposer une correction
              </Link>
              <p className="mt-3 text-[13px]">
                Sans compte, écris-nous à <Contact /> en indiquant l&apos;adresse de cette page.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
