import { z } from "zod";
import { apiConsoleAdmin, jsonError } from "@/lib/api";
import { describeDataset, publishDataset, relaunchDataset, unpublishDataset } from "@/lib/jeux";

type Ctx = { params: Promise<{ position: string }> };

const bodySchema = z.object({ action: z.enum(["publier", "retirer", "relancer", "decrire"]), description: z.string().max(4000).optional() });

/** Relecture d'un jeu de données public : description corrigée, publié dans Explorer, retiré, ou relancé depuis le début. */
export async function POST(req: Request, { params }: Ctx) {
  const admin = await apiConsoleAdmin();
  if (!admin) return jsonError("Accès refusé", 403);
  const position = Number((await params).position);
  if (!Number.isInteger(position) || position < 1) return jsonError("Jeu introuvable", 404);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Données invalides");

  if (parsed.data.action === "decrire") {
    const [saved] = await describeDataset(position, parsed.data.description ?? "");
    return saved ? Response.json({ ok: true }) : jsonError("Jeu introuvable", 404);
  }
  if (parsed.data.action === "publier") {
    const saved = await publishDataset(position, admin.id);
    return saved ? Response.json({ slug: saved.slug }) : jsonError("Ce jeu n'est pas encore terminé");
  }
  if (parsed.data.action === "retirer") {
    const [saved] = await unpublishDataset(position);
    return saved ? Response.json({ ok: true }) : jsonError("Jeu introuvable", 404);
  }
  const saved = await relaunchDataset(position);
  return saved ? Response.json({ ok: true }) : jsonError("Jeu introuvable", 404);
}
