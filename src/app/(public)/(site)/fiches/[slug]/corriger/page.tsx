import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CorrectionForm } from "@/components/correction-form";
import { getSession } from "@/lib/auth";
import { editableFields } from "@/lib/corrections";
import { ficheHref, getFiche, idOfSlug, typeLabel } from "@/lib/fiches";
import type { EntityType } from "@/lib/kb-fields";

export const metadata: Metadata = { title: "Proposer une correction", robots: { index: false } };

/** Correction ou demande de retrait d'une fiche publique, réservée aux utilisateurs connectés. */
export default async function Page({ params }: PageProps<"/fiches/[slug]/corriger">) {
  const { slug } = await params;
  const id = idOfSlug(slug);
  const f = id ? await getFiche(id) : null;
  if (!f) notFound();
  const x = f.entity;
  const back = ficheHref(x);
  if (!(await getSession())) redirect(`/connexion?suite=${encodeURIComponent(`${back}/corriger`)}`);

  const current = new Map(f.fields.map((fl) => [fl.key, String(fl.value)]));
  const fields = editableFields(x).map((fl) => ({ ...fl, value: current.get(fl.key) ?? "" }));

  return (
    <div className="border-b border-(--line)">
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-10 sm:px-10 sm:py-14 lg:px-14">
        <Link href={back} className="inline-flex items-center gap-1 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Revenir à la fiche
        </Link>
        <p className="mt-6 text-[13px] font-semibold tracking-wide text-(--violet) uppercase">{typeLabel(x.type as EntityType)}</p>
        <h1 className="mt-2 max-w-[900px] text-[28px] leading-tight font-semibold tracking-tight sm:text-[36px]">Proposer une correction</h1>
        <p className="mt-2 text-[16px] text-(--grey)">
          {x.name}
          {x.city ? `, ${x.city}` : ""}
        </p>
        <div className="mt-8 max-w-[720px]">
          <CorrectionForm entityId={x.id} name={x.name} fields={fields} backHref={back} />
        </div>
      </div>
    </div>
  );
}
