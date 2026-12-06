import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { apiUser, getOwnedCollecte, jsonError } from "@/lib/api";
import { refreshReset } from "@/lib/refresh";

type Ctx = { params: Promise<{ id: string }> };

const logEntry = (message: string) => JSON.stringify([{ at: new Date().toISOString(), message, level: "warn" }]);

/**
 * Annule une collecte dans la file ou en cours. Elle passe aussitôt à « annulée » ; le travailleur qui l'exécute
 * s'arrête à sa prochaine étape, sans enregistrer de lignes (voir CollecteCancelled dans engine.ts).
 * Une mise à jour automatique annulée laisse les lignes existantes intactes : la collecte redevient « terminée ».
 */
export async function POST(_req: Request, { params }: Ctx) {
  const user = await apiUser();
  if (!user) return jsonError("Connexion requise", 401);
  const c = await getOwnedCollecte((await params).id, user.id);
  if (!c) return jsonError("Collecte introuvable", 404);
  const col = schema.collectes;
  const active = and(eq(col.id, c.id), inArray(col.status, ["pending", "running"]));

  const [done] = c.refreshing
    ? await db
        .update(col)
        .set({ ...refreshReset(c), log: sql`${col.log} || ${logEntry("Mise à jour annulée : tes lignes sont inchangées.")}::jsonb` })
        .where(active)
        .returning({ status: col.status })
    : await db
        .update(col)
        .set({ status: "cancelled", finishedAt: new Date(), error: null, log: sql`${col.log} || ${logEntry("Collecte annulée.")}::jsonb` })
        .where(active)
        .returning({ status: col.status });
  if (!done) return jsonError("Cette collecte n'est plus en cours");
  return Response.json({ status: done.status });
}
