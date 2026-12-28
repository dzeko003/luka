import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/lib/fiches";

/** Les moteurs de recherche peuvent lire la vitrine, l'explorateur et les fiches ; jamais l'espace connecté ni l'API. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/explorer", "/fiches/"],
      disallow: ["/api/", "/admin", "/collectes", "/compte", "/tableau-de-bord", "/contribuer", "/premium", "/explorer?", "/explorer/fiches?", "/fiches/*/corriger"],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
