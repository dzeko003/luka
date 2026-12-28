"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn, field } from "./ui";

/** Description d'un jeu de données, affichée dans Explorer : proposée automatiquement, corrigeable avant publication. */
export function DatasetDescription({ position, saved, proposed }: { position: number; saved: string | null; proposed: string }) {
  const router = useRouter();
  const [text, setText] = useState(saved ?? proposed);
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function save() {
    setState("busy");
    const res = await fetch(`/api/admin/jeux/${position}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "decrire", description: text }),
    });
    setState(res.ok ? "done" : "error");
    if (res.ok) router.refresh();
  }

  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer text-[12px] text-muted hover:text-text">
        Description {saved ? "(corrigée)" : "(proposée automatiquement)"}
      </summary>
      <label className="sr-only" htmlFor={`desc-${position}`}>
        Description du jeu n° {position}
      </label>
      <textarea
        id={`desc-${position}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setState("idle");
        }}
        rows={7}
        maxLength={4000}
        className={`${field} mt-1.5 h-auto py-2 text-[12.5px] leading-relaxed`}
      />
      <div className="mt-1.5 flex items-center gap-2">
        <button className={btn} disabled={state === "busy"} onClick={save}>
          {state === "busy" ? "Enregistrement…" : "Enregistrer la description"}
        </button>
        {state === "done" && <span className="text-[12px] text-success">Enregistrée.</span>}
        {state === "error" && (
          <span role="alert" className="text-[12px] text-danger">
            Enregistrement impossible.
          </span>
        )}
      </div>
    </details>
  );
}
