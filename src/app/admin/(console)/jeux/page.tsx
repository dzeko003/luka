import type { Metadata } from "next";
import Link from "next/link";
import { DatasetActions } from "@/components/admin/dataset-actions";
import { DatasetDescription } from "@/components/admin/dataset-description";
import { dateTime, int } from "@/components/admin/format";
import { Badge, PageTitle } from "@/components/admin/ui";
import { requireConsoleAdmin } from "@/lib/auth";
import { publicDatasetsPerDay } from "@/lib/config";
import { THEMES, isTheme } from "@/lib/demandes-publiques";
import { autoDescription, type DatasetStatus, listDatasets } from "@/lib/jeux";

export const metadata: Metadata = { title: "Jeux de données" };

const STATES: Record<DatasetStatus, { label: string; tone: "neutral" | "info" | "success" | "danger" | "warn" }> = {
  a_lancer: { label: "À lancer", tone: "neutral" },
  en_cours: { label: "En cours", tone: "info" },
  echec: { label: "Échec", tone: "danger" },
  a_relire: { label: "À relire", tone: "warn" },
  publie: { label: "Publié", tone: "success" },
};

export default async function Page() {
  await requireConsoleAdmin();
  const list = await listDatasets();
  // Description proposée pour les jeux terminés qui n'en ont pas encore
  const proposed = new Map(
    await Promise.all(
      list
        .filter((x) => (x.state === "a_relire" || x.state === "publie") && x.collecteId && !x.description)
        .map(async (x) => [x.position, await autoDescription({ theme: x.theme, collecteId: x.collecteId!, columns: x.columns ?? [] })] as const),
    ),
  );
  const by = (s: DatasetStatus) => list.filter((x) => x.state === s).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle title="Jeux de données publics" count={list.length}>
        Les demandes de la liste sont lancées une à une au nom du compte « Luka » ({publicDatasetsPerDay} par jour au plus). Ouvre une
        collecte terminée pour relire ses lignes, corrige sa description si besoin, puis publie-la : elle apparaît alors dans le
        catalogue d&apos;Explorer, téléchargeable en CSV.
      </PageTitle>

      <p className="flex flex-wrap gap-2 text-[12.5px]">
        {(Object.keys(STATES) as DatasetStatus[]).map((s) => (
          <Badge key={s} tone={STATES[s].tone}>
            {STATES[s].label} · {int(by(s))}
          </Badge>
        ))}
      </p>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-[13px]">
          <thead className="bg-surface-2 text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">N°</th>
              <th className="px-3 py-2 font-medium">Demande</th>
              <th className="px-3 py-2 font-medium">État</th>
              <th className="px-3 py-2 text-right font-medium">Lignes</th>
              <th className="px-3 py-2 font-medium">Lancée</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {list.map((x) => (
              <tr key={x.position} className="align-top">
                <td className="px-3 py-2 text-muted tabular-nums">{x.position}</td>
                <td className="max-w-[440px] px-3 py-2">
                  {x.collecteId ? (
                    <Link href={`/admin/collectes/${x.collecteId}`} className="font-medium underline-offset-2 hover:underline">
                      {x.title ?? x.request}
                    </Link>
                  ) : (
                    <span>{x.request}</span>
                  )}
                  {x.title && x.title !== x.request && <span className="mt-0.5 block text-[12px] text-muted">{x.request}</span>}
                  {x.error && !x.collecteId && <span className="mt-0.5 block text-[12px] text-danger">Dernier essai : {x.error}</span>}
                  {isTheme(x.theme) && <span className="mt-0.5 block text-[12px] text-muted">{THEMES[x.theme]}</span>}
                  {(x.state === "a_relire" || x.state === "publie") && (
                    <DatasetDescription position={x.position} saved={x.description} proposed={proposed.get(x.position) ?? ""} />
                  )}
                  {x.state === "publie" && x.slug && (
                    <Link href={`/explorer/jeux-de-donnees/${x.slug}`} className="mt-0.5 block text-[12px] text-muted underline underline-offset-2">
                      Page publique
                    </Link>
                  )}
                </td>
                <td className="px-3 py-2">
                  <Badge tone={STATES[x.state].tone}>{STATES[x.state].label}</Badge>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {x.collecteId ? int(x.rows) : "—"}
                  {x.state === "publie" && <span className="block text-[11.5px] text-muted">{int(x.downloads)} téléch.</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted">{x.launchedAt ? dateTime.format(x.launchedAt) : "—"}</td>
                <td className="px-3 py-2">
                  <DatasetActions position={x.position} state={x.state} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
