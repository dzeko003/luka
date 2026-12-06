"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Field = { key: string; label: string; value: string };

const inputCls = "w-full rounded-xl border border-[#e3e3e8] bg-white px-4 py-2.5 text-[15px] outline-none focus:border-(--violet)";
const LONG = new Set(["description", "resume", "horaires"]);

/** Formulaire public : corriger les informations d'une fiche, ou demander son retrait. Rien ne change avant l'accord de l'équipe. */
export function CorrectionForm({ entityId, name, fields, backHref }: { entityId: string; name: string; fields: Field[]; backHref: string }) {
  const [kind, setKind] = useState<"correction" | "retrait">("correction");
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries([["nom", name], ...fields.map((f) => [f.key, f.value])]));
  const [note, setNote] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const initial: Record<string, string> = { nom: name, ...Object.fromEntries(fields.map((f) => [f.key, f.value])) };
  const changed = Object.keys(values).filter((k) => values[k].trim() !== initial[k].trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const changes = Object.fromEntries(changed.map((k) => [k, values[k]]));
    const res = await fetch(`/api/fiches/${entityId}/corrections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, changes: kind === "correction" ? changes : undefined, note: note || undefined, sourceUrl: sourceUrl || undefined }),
    });
    setBusy(false);
    if (!res.ok) return setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Envoi impossible");
    setDone(true);
  }

  if (done) {
    return (
      <div className="rounded-xl border border-(--line) bg-white p-6">
        <p className="text-[17px] font-medium">Merci, ta proposition est envoyée.</p>
        <p className="mt-2 text-[15px] leading-relaxed text-(--grey)">
          L&apos;équipe Luka va la vérifier. Tu recevras une notification dans l&apos;application quand elle sera acceptée ou refusée.
        </p>
        <Link href={backHref} className="mt-4 inline-block text-[15px] text-(--violet) hover:underline">
          Revenir à la fiche
        </Link>
      </div>
    );
  }

  const tab = (k: typeof kind, label: string) => (
    <button
      type="button"
      onClick={() => setKind(k)}
      aria-pressed={kind === k}
      className={`rounded-full border px-4 py-2 text-[14px] ${kind === k ? "border-(--ink) bg-(--ink) text-white" : "border-[#e3e3e8] bg-white hover:border-(--ink)"}`}
    >
      {label}
    </button>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {tab("correction", "Corriger des informations")}
        {tab("retrait", "Demander le retrait")}
      </div>

      {kind === "correction" ? (
        <div className="space-y-4">
          <p className="text-[14px] text-(--grey)">Modifie les cases fausses ou complète celles qui manquent. Vide une case pour retirer une information.</p>
          {[{ key: "nom", label: "Nom" }, ...fields].map((f) => (
            <div key={f.key}>
              <label htmlFor={`f-${f.key}`} className="mb-1 flex items-center gap-2 text-[14px] font-medium">
                {f.label}
                {changed.includes(f.key) && <span className="rounded-md bg-[#f1edff] px-1.5 text-[12px] text-(--violet)">modifié</span>}
              </label>
              {LONG.has(f.key) ? (
                <textarea
                  id={`f-${f.key}`}
                  rows={3}
                  maxLength={500}
                  className={inputCls}
                  value={values[f.key]}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                />
              ) : (
                <input
                  id={`f-${f.key}`}
                  maxLength={500}
                  className={inputCls}
                  value={values[f.key]}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                />
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[14px] leading-relaxed text-(--grey)">
          Une fiche est retirée si elle est fausse (l&apos;établissement n&apos;existe pas ou a fermé), en double, ou si elle te concerne et
          que tu ne souhaites pas y figurer. Une fiche retirée n&apos;est plus recréée par les collectes.
        </p>
      )}

      <div>
        <label htmlFor="f-note" className="mb-1 block text-[14px] font-medium">
          {kind === "retrait" ? "Pourquoi la retirer ?" : "Explication (facultatif)"}
        </label>
        <textarea
          id="f-note"
          rows={3}
          maxLength={1000}
          required={kind === "retrait"}
          minLength={kind === "retrait" ? 10 : undefined}
          className={inputCls}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={kind === "retrait" ? "Ex. : la pharmacie a fermé en 2025." : "Ex. : nouveau numéro affiché sur la devanture."}
        />
      </div>
      <div>
        <label htmlFor="f-source" className="mb-1 block text-[14px] font-medium">
          Lien qui le confirme (facultatif)
        </label>
        <input id="f-source" type="url" maxLength={500} className={inputCls} value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://" />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-[#fdecec] px-4 py-3 text-[14px] text-[#b42318]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={busy || (kind === "correction" && changed.length === 0)}
          className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--ink) px-5 text-[15px] font-medium text-white hover:bg-(--purple) disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Envoyer à l&apos;équipe
        </button>
        <Link href={backHref} className="text-[15px] text-(--grey) hover:text-(--violet)">
          Annuler
        </Link>
      </div>
    </form>
  );
}
