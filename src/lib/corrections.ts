import { and, count, eq, gte, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { KbValue } from "@/db/schema";
import { ENTITY_FIELDS, type EntityType, entityKey, fieldLabel, isExtraKey } from "./kb-fields";
import { notify } from "./notifications";

/**
 * Corrections de la communauté sur les fiches publiques. Un utilisateur connecté propose de nouvelles valeurs ou un
 * retrait ; l'équipe accepte ou refuse depuis la console. Une valeur acceptée compte comme vérifiée : une collecte
 * isolée ne peut plus l'écraser (voir mergeFields dans kb.ts).
 */

type Entity = typeof schema.entities.$inferSelect;
export type Changes = Record<string, { before: string | number | null; after: string }>;

/** Identifiants publics et coordonnées : jamais modifiés à la main (ils servent à reconnaître la fiche). */
const LOCKED = new Set(["ville", "latitude", "longitude", "doi", "openalex", "orcid", "ror", "wikidata"]);
const URL_FIELDS = new Set(["site_web", "page_profil", "lien"]);

/** Plafonds par utilisateur, contre les abus. */
export const MAX_PENDING_PER_USER = 10;
export const MAX_PER_DAY = 20;
export const MAX_VALUE = 500;

/** Champs qu'on peut corriger sur une fiche : ceux de son type (sauf identifiants), plus ses colonnes gardées telles quelles. */
export function editableFields(x: Pick<Entity, "type" | "fields">) {
  const own = ENTITY_FIELDS[x.type as EntityType].filter((f) => f !== "nom" && !LOCKED.has(f));
  const extras = x.type === "lieu" ? Object.keys(x.fields).filter(isExtraKey) : [];
  return [...own, ...extras].map((key) => ({ key, label: fieldLabel(key) }));
}

/** Vérifie une valeur proposée ; renvoie un message d'erreur, ou null si elle convient. */
export function checkValue(key: string, value: string): string | null {
  if (value.length > MAX_VALUE) return `${fieldLabel(key)} : ${MAX_VALUE} caractères au plus`;
  if (!value) return null;
  if (URL_FIELDS.has(key) && !/^https?:\/\/\S+\.\S+$/i.test(value)) return `${fieldLabel(key)} : une adresse web commençant par https:// est attendue`;
  if (key === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "E-mail : adresse invalide";
  return null;
}

/** Plafonds atteints ? Renvoie le message à montrer, sinon null. */
export async function correctionQuota(userId: string) {
  const c = schema.kbCorrections;
  const since = new Date(Date.now() - 24 * 3600_000);
  const [[{ pending }], [{ today }]] = await Promise.all([
    db.select({ pending: count() }).from(c).where(and(eq(c.userId, userId), eq(c.status, "pending"))),
    db.select({ today: count() }).from(c).where(and(eq(c.userId, userId), gte(c.createdAt, since))),
  ]);
  if (pending >= MAX_PENDING_PER_USER) return `Tu as déjà ${pending} propositions en attente : attends que l'équipe les examine.`;
  if (today >= MAX_PER_DAY) return `${MAX_PER_DAY} propositions par jour au plus : reviens demain.`;
  return null;
}

/**
 * Retire une fiche et garde sa clé, pour qu'aucune collecte ni source ne la recrée. Ses corrections restent, reliées
 * au retrait ; celles encore à examiner sont closes et leurs auteurs prévenus.
 */
export async function removeEntity(x: Pick<Entity, "id" | "type" | "key" | "name">, reason: string | null, by: string | null) {
  const r = schema.kbRemoved;
  const c = schema.kbCorrections;
  const closed = await db.transaction(async (tx) => {
    const [created] = await tx.insert(r).values({ type: x.type, key: x.key, name: x.name, reason, removedBy: by }).onConflictDoNothing().returning({ id: r.id });
    // Déjà retirée sous cette clé (fiche recréée à la main) : le premier retrait reste la référence
    const removedId = created?.id ?? (await tx.select({ id: r.id }).from(r).where(and(eq(r.type, x.type), eq(r.key, x.key))))[0].id;
    await tx.update(c).set({ removedId }).where(eq(c.entityId, x.id));
    const open = await tx
      .update(c)
      .set({ status: "rejected", reviewNote: "Fiche retirée de la base", reviewedBy: by, reviewedAt: new Date() })
      .where(and(eq(c.entityId, x.id), eq(c.status, "pending")))
      .returning({ userId: c.userId });
    await tx.delete(schema.entities).where(eq(schema.entities.id, x.id));
    return open;
  });
  for (const userId of new Set(closed.map((k) => k.userId))) {
    if (userId) await notify(userId, { title: `Proposition close : ${x.name}`, body: "Cette fiche a été retirée de la base Luka." });
  }
}

/** Applique une correction acceptée à la fiche. Lève une erreur si le nouveau nom est déjà pris par une autre fiche. */
export async function applyCorrection(x: Entity, changes: Changes, sourceUrl: string | null) {
  const now = new Date().toISOString();
  const fields: Record<string, KbValue> = { ...x.fields };
  let name = x.name;
  for (const [key, { after }] of Object.entries(changes)) {
    const v = after.trim();
    if (key === "nom") {
      if (v.length >= 2) name = v.slice(0, 300);
      continue;
    }
    if (!v) {
      delete fields[key];
      continue;
    }
    // Vérifiée par l'équipe : au moins deux confirmations, pour qu'une collecte isolée ne la remplace pas
    fields[key] = { v, n: Math.max(fields[key]?.n ?? 0, 1) + 1, at: now, src: "contribution", url: sourceUrl };
  }
  const plain = Object.fromEntries(Object.entries(fields).map(([k, val]) => [k, val.v]));
  const key = entityKey(x.type as EntityType, name, { city: x.city, fields: plain });
  if (key !== x.key) {
    const e = schema.entities;
    const [other] = await db.select({ id: e.id }).from(e).where(and(eq(e.type, x.type), eq(e.key, key), ne(e.id, x.id)));
    if (other) throw new Error("Une autre fiche porte déjà ce nom : supprime le doublon avant d'accepter cette correction.");
  }
  await db
    .update(schema.entities)
    .set({ name, key, fields, verifiedAt: new Date(), category: typeof changes.categorie?.after === "string" && changes.categorie.after.trim() ? changes.categorie.after.trim() : x.category, updatedAt: new Date() })
    .where(eq(schema.entities.id, x.id));
}
