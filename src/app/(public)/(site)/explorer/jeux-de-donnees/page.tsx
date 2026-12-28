import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { DatasetLicence, DatasetList } from "@/components/dataset-list";
import { publishedDatasets } from "@/lib/jeux";

export const metadata: Metadata = {
  title: "Jeux de données à télécharger",
  description: "Listes de données sur le Congo (lieux, organisations, publications, statistiques) réunies par Luka, à télécharger librement en CSV.",
  alternates: { canonical: "/explorer/jeux-de-donnees" },
};

export default async function Page() {
  await connection();
  const list = await publishedDatasets();
  return (
    <div className="border-b border-(--line)">
      <div className="mx-auto max-w-[1330px] border-x border-(--line) px-5 py-12 sm:px-10 sm:py-16 lg:px-14">
        <Link href="/explorer" className="inline-flex items-center gap-1.5 text-[14px] text-(--grey) hover:text-(--violet)">
          <ArrowLeft className="size-4" aria-hidden /> Explorer la base
        </Link>
        <h1 className="mt-6 max-w-[760px] text-[32px] leading-tight font-semibold tracking-tight sm:text-[44px]">Jeux de données à télécharger</h1>
        <p className="mt-4 max-w-[680px] text-[16px] leading-relaxed text-(--grey)">
          Des listes prêtes à l&apos;emploi sur le Congo, réunies par Luka et relues par l&apos;équipe. Chaque fichier s&apos;ouvre dans Excel.
        </p>
        <div className="mt-8">
          {list.length ? <DatasetList list={list} /> : <p className="text-[15px] text-(--grey)">Les premiers jeux de données arrivent bientôt.</p>}
        </div>
        <div className="mt-8">
          <DatasetLicence />
        </div>
      </div>
    </div>
  );
}
