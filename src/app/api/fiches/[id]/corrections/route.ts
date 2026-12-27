import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { apiUser, jsonError } from "@/lib/api";
import { type Changes, checkValue, correctionQuota, editableFields, MAX_VALUE } from "@/lib/corrections";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  kind: z.enum(["correction", "retrait"]),
  changes: z.record(z.string().max(60), z.string().max(MAX_VALUE + 50)).optional(),
  note: z.string().trim().max(1000).optional(),
  sourceUrl: z.string().trim().max(500).optional(),
});

/** Proposition d'un utilisateur connecté sur une fiche publique : de nouvelles valeurs, ou une demande de retrait. */
export async function POST(req: Request, { params }: Ctx) {
  const user = await apiUser();
  if (!user) return jsonError("Connexion requise", 401);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError("Fiche introuvable", 404);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Données invalides");
  const { kind, note, sourceUrl } = parsed.data;

  const [x] = await db.select().from(schema.entities).where(eq(schema.entities.id, id));
  if (!x) return jsonError("Fiche introuvable", 404);
  const quota = await correctionQuota(user.id);
  if (quota) return jsonError(quota, 429);
  if (sourceUrl && !/^https?:\/\/\S+\.\S+$/i.test(sourceUrl)) return jsonError("Source : une adresse web commençant par https:// est attendue");

  const changes: Changes = {};
  if (kind === "retrait") {
    if (!note || note.length < 10) return jsonError("Explique en quelques mots pourquoi cette fiche devrait être retirée");
  } else {
    const allowed = new Set(["nom", ...editableFields(x).map((f) => f.key)]);
    for (const [key, raw] of Object.entries(parsed.data.changes ?? {})) {
      if (!allowed.has(key)) return jsonError("Champ non modifiable");
      const after = raw.trim().replace(/\s+/g, " ");
      const before = key === "nom" ? x.name : (x.fields[key]?.v ?? null);
      if (after === String(before ?? "")) continue;
      if (key === "nom" && after.length < 2) return jsonError("Le nom ne peut pas être vide");
      const err = checkValue(key, after);
      if (err) return jsonError(err);
      changes[key] = { before, after };
    }
    if (!Object.keys(changes).length) return jsonError("Aucune valeur n'a changé");
  }

  await db.insert(schema.kbCorrections).values({ entityId: x.id, entityType: x.type, entityName: x.name, userId: user.id, kind, changes, note: note || null, sourceUrl: sourceUrl || null });
  return Response.json({ ok: true }, { status: 201 });
}
