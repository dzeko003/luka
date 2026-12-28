import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { apiConsoleAdmin, jsonError } from "@/lib/api";
import { applyCorrection, removeEntity } from "@/lib/corrections";
import { ficheHref } from "@/lib/fiches";
import { notify } from "@/lib/notifications";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ action: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() });

/** Modération d'une correction : acceptée, elle est appliquée à la fiche (ou la fiche est retirée) ; rejetée, rien ne change. */
export async function POST(req: Request, { params }: Ctx) {
  const admin = await apiConsoleAdmin();
  if (!admin) return jsonError("Accès refusé", 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError("Correction introuvable", 404);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Données invalides");
  const { action, note } = parsed.data;
  const c = schema.kbCorrections;

  const [k] = await db.select().from(c).where(eq(c.id, id));
  if (!k) return jsonError("Correction introuvable", 404);
  if (k.status !== "pending") return jsonError("Cette correction a déjà été traitée");
  const [x] = k.entityId ? await db.select().from(schema.entities).where(eq(schema.entities.id, k.entityId)) : [];
  if (!x) return jsonError("La fiche n'existe plus", 404);

  // Réservée avant d'être appliquée : deux clics ne l'appliquent pas deux fois
  const [claimed] = await db
    .update(c)
    .set({ status: action === "approve" ? "approved" : "rejected", reviewNote: note || null, reviewedBy: admin.id, reviewedAt: new Date() })
    .where(and(eq(c.id, id), eq(c.status, "pending")))
    .returning({ id: c.id });
  if (!claimed) return jsonError("Cette correction a déjà été traitée");

  if (action === "reject") {
    if (k.userId) await notify(k.userId, { title: `Proposition non retenue : ${x.name}`, body: note || "L'équipe n'a pas pu la confirmer.", href: ficheHref(x) });
    return Response.json({ status: "rejected" });
  }

  try {
    if (k.kind === "retrait") await removeEntity(x, k.note, admin.id);
    else await applyCorrection(x, k.changes, k.sourceUrl);
  } catch (err) {
    // Rien n'a été appliqué : la correction redevient à examiner
    await db.update(c).set({ status: "pending", reviewNote: null, reviewedBy: null, reviewedAt: null }).where(eq(c.id, id));
    return jsonError((err as Error).message, 409);
  }
  if (k.userId)
    await notify(k.userId, {
    title: k.kind === "retrait" ? `Fiche retirée : ${x.name}` : `Merci ! Correction acceptée : ${x.name}`,
    body: k.kind === "retrait" ? "Ta demande de retrait a été acceptée." : "La fiche publique est à jour.",
    href: k.kind === "retrait" ? "/explorer/fiches" : undefined,
  });
  return Response.json({ status: "approved" });
}
