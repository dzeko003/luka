import {
  Banknote,
  BookOpen,
  Building2,
  ChartColumn,
  Database,
  Download,
  GraduationCap,
  HeartPulse,
  Landmark,
  ShoppingBag,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { isTheme, type Theme, THEMES } from "@/lib/demandes-publiques";

export type PublicDataset = {
  slug: string;
  title: string;
  theme: string | null;
  description: string | null;
  rows: number;
  columns: unknown[];
  downloads: number;
  updatedAt: Date;
};

export const THEME_ICONS: Record<Theme, LucideIcon> = {
  sante: HeartPulse,
  commerce: ShoppingBag,
  loisirs: UtensilsCrossed,
  education: GraduationCap,
  finance: Banknote,
  institutions: Landmark,
  organisations: Building2,
  personnes: Users,
  recherche: BookOpen,
  statistiques: ChartColumn,
};

const int = (n: number) => n.toLocaleString("fr-FR");
export const dateShort = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });

/** Icône du thème d'un jeu, dans une pastille. */
export function ThemeIcon({ theme, size = "md" }: { theme: string | null; size?: "md" | "lg" }) {
  const Icon = isTheme(theme) ? THEME_ICONS[theme] : Database;
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-xl bg-[#f1edff] text-(--violet) ${size === "lg" ? "size-14 [&>svg]:size-7" : "size-12 [&>svg]:size-6"}`}
    >
      <Icon />
    </span>
  );
}

/** Catalogue : une carte par jeu, avec sa description, sa taille, ses formats et le téléchargement direct. */
export function DatasetList({ list }: { list: PublicDataset[] }) {
  return (
    <ul className="divide-y divide-(--line) border-y border-(--line)">
      {list.map((x) => (
        <li key={x.slug} className="flex gap-4 py-5 sm:px-3">
          <ThemeIcon theme={x.theme} />
          <div className="min-w-0 flex-1">
            <Link href={`/explorer/jeux-de-donnees/${x.slug}`} className="text-[17px] font-semibold hover:text-(--violet)">
              {x.title}
            </Link>
            {x.description && <p className="mt-1 line-clamp-2 max-w-[820px] text-[14px] leading-relaxed text-(--grey)">{x.description.split("\n\n")[0]}</p>}
            <p className="mt-2 flex flex-wrap gap-x-2 text-[13px] text-(--grey)">
              {isTheme(x.theme) && <span className="font-medium text-(--ink)">{THEMES[x.theme]}</span>}
              <span>
                {int(x.rows)} ligne{x.rows > 1 ? "s" : ""} · {x.columns.length} colonnes · CSV, JSON
              </span>
              <span>· Mis à jour le {dateShort(x.updatedAt)}</span>
              <span>
                · {int(x.downloads)} téléchargement{x.downloads > 1 ? "s" : ""}
              </span>
            </p>
          </div>
          <a
            href={`/api/jeux-de-donnees/${x.slug}`}
            aria-label={`Télécharger « ${x.title} » en CSV`}
            className="inline-flex h-10 shrink-0 items-center gap-2 self-start rounded-xl border border-[#e3e3e8] bg-white px-4 text-[14px] font-medium hover:border-(--ink)"
          >
            <Download className="size-4" aria-hidden /> <span className="hidden sm:inline">CSV</span>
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
