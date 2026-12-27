"use client";

import { Check, ChevronRight, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dateTime } from "./format";
import { alertCls, Badge, btnDanger, btnSuccess, field } from "./ui";

export type AdminCorrection = {
  id: string;
  kind: "correction" | "retrait";
  status: string;
  note: string | null;
  sourceUrl: string | null;
  reviewNote: string | null;
  createdAt: string;
  userEmail: string | null;
  /** Vide pour un signalement de la revérification de nuit. */
  record: { approved: number; total: number } | null;
  /** Lien vide une fois la fiche retirée ; `removedAt` donne alors la date du retrait, si elle est connue. */
  entity: { name: string; city: string | null; type: string; href: string | null; removedAt: string | null };
  changes: { key: string; label: string; before: string | null; now: string | null; after: string }[];
};

const STATUS = {
  pending: { label: "À vérifier", tone: "warn" },
  approved: { label: "Acceptée", tone: "success" },
  rejected: { label: "Rejetée", tone: "neutral" },
} as const;

const Empty = () => <span className="text-muted italic">vide</span>;

function Item({ c }: { c: AdminCorrection }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const s = STATUS[c.status as keyof typeof STATUS] ?? { label: c.status, tone: "neutral" as const };

  async function act(action: "approve" | "reject") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/admin/corrections/${c.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, note: note || undefined }),
    });
    setBusy(false);
    if (!res.ok) return setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Action impossible");
    router.refresh();
  }

  return (
    <li>
      <details className="group" open={c.status === "pending"}>
        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate font-medium">{c.entity.name}</span>
              {c.kind === "retrait" ? <Badge tone="danger">Demande de retrait</Badge> : <Badge>{c.changes.length} champ(s)</Badge>}
              {!c.entity.href && <Badge tone="neutral">Fiche retirée</Badge>}
            </span>
            <span className="block truncate text-[12px] text-muted">
              {c.entity.type}
              {c.entity.city ? ` · ${c.entity.city}` : ""} ·{" "}
              {c.record ? `${c.userEmail} (${c.record.approved} acceptée(s) sur ${c.record.total})` : "Revérification automatique"}
            </span>
          </span>
          <Badge tone={s.tone}>{s.label}</Badge>
          <span className="hidden w-[118px] shrink-0 text-right text-[12px] text-muted md:block">{dateTime.format(new Date(c.createdAt))}</span>
        </summary>

        <div className="space-y-3 border-t border-border bg-bg/50 px-4 py-4 pl-10 text-[13px]">
          {c.entity.href ? (
            <Link href={c.entity.href} target="_blank" className="inline-flex items-center gap-1 text-[12.5px] underline underline-offset-2">
              Voir la fiche publique <ExternalLink className="size-3" />
            </Link>
          ) : (
            <p className="text-[12.5px] text-muted">
              Fiche retirée de la base{c.entity.removedAt ? ` le ${dateTime.format(new Date(c.entity.removedAt))}` : ""}.
            </p>
          )}

          {c.kind === "correction" && (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-surface-2 text-muted">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Champ</th>
                    <th className="px-3 py-1.5 font-medium">Actuel</th>
                    <th className="px-3 py-1.5 font-medium">Proposé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {c.changes.map((ch) => (
                    <tr key={ch.key} className="align-top">
                      <td className="px-3 py-1.5 text-muted">{ch.label}</td>
                      <td className="max-w-[320px] px-3 py-1.5 break-words">
                        {ch.now ?? <Empty />}
                        {c.status === "pending" && ch.now !== ch.before && <span className="mt-0.5 block text-[11.5px] text-warn">a changé depuis la proposition</span>}
                      </td>
                      <td className="max-w-[320px] px-3 py-1.5 font-medium break-words">{ch.after || <span className="text-danger">effacer</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-muted">
            <span className="font-medium text-text">{c.kind === "retrait" ? "Motif :" : "Explication :"}</span> {c.note || "aucune"}
          </p>
          <p className="text-muted">
            <span className="font-medium text-text">Source :</span>{" "}
            {c.sourceUrl ? (
              <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline underline-offset-2">
                {c.sourceUrl}
              </a>
            ) : (
              "aucune"
            )}
          </p>

          {c.status === "pending" ? (
            <div className="space-y-2">
              <input className={`${field} h-9 text-[13px]`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Message pour l'auteur (facultatif)" />
              {error && <p className={alertCls}>{error}</p>}
              <div className="flex gap-2">
                <button type="button" className={btnSuccess} disabled={busy} onClick={() => act("approve")}>
                  <Check className="size-3.5" /> {c.kind === "retrait" ? "Retirer la fiche" : "Appliquer"}
                </button>
                <button type="button" className={btnDanger} disabled={busy} onClick={() => act("reject")}>
                  <X className="size-3.5" /> Refuser
                </button>
              </div>
            </div>
          ) : (
            c.reviewNote && <p className="text-muted">Message envoyé : {c.reviewNote}</p>
          )}
        </div>
      </details>
    </li>
  );
}

/** Liste des corrections proposées sur les fiches publiques, avec l'écart entre la valeur actuelle et la valeur proposée. */
export function CorrectionReview({ items }: { items: AdminCorrection[] }) {
  if (!items.length) return <p className="rounded-lg border border-border px-4 py-10 text-center text-[13px] text-muted">Aucune proposition pour l&apos;instant.</p>;
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {items.map((c) => (
        <Item key={c.id} c={c} />
      ))}
    </ul>
  );
}
