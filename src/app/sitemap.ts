import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { allFiches, ficheHref, siteUrl } from "@/lib/fiches";

/** Plan du site pour les moteurs de recherche : pages publiques et fiches de la base (lu à chaque demande). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const base = siteUrl();
  const pages: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/explorer`, changeFrequency: "daily", priority: 0.9 },
    { url: `${base}/conditions-utilisation`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${base}/confidentialite`, changeFrequency: "yearly", priority: 0.2 },
  ];
  let fiches: Awaited<ReturnType<typeof allFiches>> = [];
  try {
    fiches = await allFiches(49_000);
  } catch (e) {
    // Base indisponible : le plan garde au moins les pages publiques
    console.error(`[sitemap] fiches indisponibles : ${(e as Error).message}`);
  }
  return [...pages, ...fiches.map((f) => ({ url: `${base}${ficheHref(f)}`, lastModified: f.updatedAt, changeFrequency: "monthly" as const, priority: 0.6 }))];
}
