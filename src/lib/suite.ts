/** Page d'accueil par défaut après la connexion ou l'inscription. */
export const DEFAULT_NEXT = "/tableau-de-bord";

// Pages où l'on peut revenir après la connexion : la correction d'une fiche publique (seule page qui l'exige pour l'instant)
const SUITE = /^\/fiches\/[a-z0-9-]+\/corriger$/;

/**
 * Page où aller après la connexion ou l'inscription, d'après l'adresse : une demande tapée sur l'accueil est reprise
 * dans le formulaire de collecte ; « suite » ramène à la page d'où l'on vient, si elle fait partie des pages permises.
 */
export function nextFromSearch(sp: Record<string, string | string[] | undefined>) {
  const demande = typeof sp.demande === "string" ? sp.demande.trim().slice(0, 2000) : "";
  if (demande) return `/collectes/nouvelle?demande=${encodeURIComponent(demande)}`;
  return typeof sp.suite === "string" && SUITE.test(sp.suite) ? sp.suite : DEFAULT_NEXT;
}

/** Paramètres à garder dans l'adresse pour retrouver `next` en passant de la connexion à l'inscription (et inversement). */
export function nextQuery(next: string) {
  if (next === DEFAULT_NEXT) return "";
  if (next.startsWith("/collectes/nouvelle?")) return next.slice("/collectes/nouvelle".length);
  return `?suite=${encodeURIComponent(next)}`;
}
