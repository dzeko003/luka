import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { apiConsoleAdmin, jsonError } from "@/lib/api";
import { removeEntity } from "@/lib/corrections";

type Ctx = { params: Promise<{ id: string }> };

/** Retire une fiche de la base Luka (demande de retrait, donnée erronée) ; ses liens partent avec elle et elle n'est plus recréée. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const admin = await apiConsoleAdmin();
  if (!admin) return jsonError("Accès refusé", 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError("Fiche introuvable", 404);
  const [x] = await db.select().from(schema.entities).where(eq(schema.entities.id, id));
  if (!x) return jsonError("Fiche introuvable", 404);
  // Sa clé est gardée : une collecte ou une source ne la recrée pas
  await removeEntity(x, "Retirée depuis la console", admin.id);
  return new Response(null, { status: 204 });
}
