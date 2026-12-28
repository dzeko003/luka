import { Download } from "lucide-react";
import Link from "next/link";

export type PublicDataset = { slug: string; title: string; rows: number; publishedAt: Date };

const int = (n: number) => n.toLocaleString("fr-FR");
const dateFr = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** Jeux de données publiés : titre, nombre de lignes, date, et téléchargement direct en CSV. */
export function DatasetList({ list }: { list: PublicDataset[] }) {
  return (
    <ul className="divide-y divide-(--line) border-y border-(--line)">
      {list.map((x) => (
        <li key={x.slug} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-3">
          <Link href={`/explorer/jeux-de-donnees/${x.slug}`} className="hover:text-(--violet)">
            <span className="text-[16px] font-medium">{x.title}</span>
            <span className="mt-0.5 block text-[14px] text-(--grey)">
              {int(x.rows)} ligne{x.rows > 1 ? "s" : ""} · publié le {dateFr(x.publishedAt)}
            </span>
          </Link>
          <a
            href={`/api/jeux-de-donnees/${x.slug}`}
            className="inline-flex h-10 shrink-0 items-center gap-2 self-start rounded-xl border border-[#e3e3e8] bg-white px-4 text-[14px] font-medium hover:border-(--ink) sm:self-auto"
          >
            <Download className="size-4" aria-hidden /> CSV
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Mention de licence commune aux jeux de données. */
export function DatasetLicence() {
  return (
    <p className="max-w-[680px] text-[13px] leading-relaxed text-(--grey)">
      Téléchargement libre et gratuit. Chaque ligne indique sa source. Les données venant d&apos;OpenStreetMap sont sous licence ODbL :
      si tu les réutilises, cite « © contributeurs OpenStreetMap ». Les lignes n&apos;ont pas toutes été vérifiées une à une : la colonne
      « Confiance » l&apos;indique.
    </p>
  );
}
