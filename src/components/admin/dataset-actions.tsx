"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn, btnGhost, btnSuccess } from "./ui";

type Action = "publier" | "retirer" | "relancer";

/** Boutons de relecture d'un jeu de données public. */
export function DatasetActions({ position, state }: { position: number; state: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(action: Action) {
    setBusy(action);
    setError(null);
    const res = await fetch(`/api/admin/jeux/${position}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(null);
    if (!res.ok) return setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Action impossible");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {state === "a_relire" && (
        <button className={btnSuccess} disabled={busy !== null} onClick={() => act("publier")}>
          {busy === "publier" ? "Publication…" : "Publier"}
        </button>
      )}
      {state === "publie" && (
        <button className={btn} disabled={busy !== null} onClick={() => act("retirer")}>
          {busy === "retirer" ? "Retrait…" : "Retirer d'Explorer"}
        </button>
      )}
      {(state === "a_relire" || state === "echec") && (
        <button className={btnGhost} disabled={busy !== null} onClick={() => act("relancer")}>
          {busy === "relancer" ? "Relance…" : "Relancer"}
        </button>
      )}
      {error && (
        <p role="alert" className="w-full text-right text-[12px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
