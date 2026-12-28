import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { publicDatasetsPerDay, tierLimits } from "./config";
import { fileSlug } from "./csv-export";
import { DEMANDES_PUBLIQUES } from "./demandes-publiques";
import { recordCollecteStart } from "./quotas";
import { suggestColumns } from "./suggest";

/**
 * Jeux de données publics. La liste de src/lib/demandes-publiques.ts est lancée peu à peu, une collecte à la fois
 * (10 par jour par défaut), au nom d'un compte « Luka » qui ne peut pas se connecter (aucun mot de passe). Une
 * collecte terminée attend la relecture de l'administrateur ; publiée, elle se télécharge en CSV depuis Explorer.
 * Formule gratuite : aucune source payante, et rien de Google Maps.
 */

export const SYSTEM_USER = { id: "luka-jeux-de-donnees", name: "Luka", email: "jeux-de-donnees@luka.invalid" };
/** Adresse réservée (.invalid) : aucun e-mail n'y est envoyé. */
export const isSystemEmail = (email: string) => email.endsWith("@luka.invalid");

const d = schema.publicDatasets;
const RETRY_MS = 60 * 60_000;

let seeded = false;

/** Crée le compte « Luka » et les demandes de la liste qui manquent ; une demande pas encore lancée suit son texte. */
async function ensureSeeded() {
  if (seeded) return;
  await db.insert(schema.user).values({ ...SYSTEM_USER, emailVerified: true, shareData: false }).onConflictDoNothing();
  const list = DEMANDES_PUBLIQUES.map((request, i) => ({ position: i + 1, request }));
  if (list.length) {
    await db
      .insert(d)
      .values(list)
      .onConflictDoUpdate({ target: d.position, set: { request: sql`excluded.request` }, setWhere: isNull(d.collecteId) });
  }
  seeded = true;
}

/**
 * Lance la demande suivante si aucune collecte du compte « Luka » n'est en cours et que le quota du jour n'est pas
 * atteint. Appelé chaque minute par le travailleur : les collectes s'enchaînent sans se chevaucher.
 */
export async function queuePublicDatasets() {
  if (publicDatasetsPerDay <= 0 || launching) return null;
  launching = true;
  try {
    return await launchNext();
  } finally {
    launching = false;
  }
}

/** Un lancement à la fois par processus : la préparation précédente peut encore attendre l'IA. */
let launching = false;

async function launchNext() {
  await ensureSeeded();
  const c = schema.collectes;
  const [[busy], [today]] = await Promise.all([
    db.select({ n: count() }).from(c).where(and(eq(c.userId, SYSTEM_USER.id), inArray(c.status, ["pending", "running"]))),
    db.select({ n: count() }).from(d).where(gte(d.launchedAt, sql`date_trunc('day', now())`)),
  ]);
  if (busy.n > 0 || today.n >= publicDatasetsPerDay) return null;

  // Réservée avant le lancement : deux travailleurs ne lancent pas la même demande
  const next = sql`(select position from public_datasets where collecte_id is null
    and (tried_at is null or tried_at < now() - make_interval(secs => ${RETRY_MS / 1000})) order by position limit 1 for update skip locked)`;
  const [claimed] = await db.update(d).set({ triedAt: new Date() }).where(sql`${d.position} = ${next}`).returning();
  if (!claimed) return null;

  try {
    const { title, columns } = await suggestColumns(SYSTEM_USER.id, claimed.request);
    if (!columns.length) throw new Error("aucune colonne proposée");
    const maxRows = tierLimits("free").maxRows;
    const [created] = await db
      .insert(c)
      .values({ userId: SYSTEM_USER.id, title: (title || claimed.request).slice(0, 120), request: claimed.request, columns, maxRows, tier: "free", shareData: false })
      .returning({ id: c.id });
    await recordCollecteStart(SYSTEM_USER.id, "collecte");
    await db.update(d).set({ collecteId: created.id, launchedAt: new Date(), error: null }).where(eq(d.position, claimed.position));
    console.log(`[jeux de données] n° ${claimed.position} lancé : ${claimed.request}`);
    return claimed.position;
  } catch (e) {
    // Modèle saturé, par exemple : nouvel essai dans une heure
    await db.update(d).set({ error: (e as Error).message.slice(0, 300) }).where(eq(d.position, claimed.position));
    console.error(`[jeux de données] n° ${claimed.position} non lancé : ${(e as Error).message}`);
    return null;
  }
}

export type DatasetStatus = "a_lancer" | "en_cours" | "echec" | "a_relire" | "publie";

/** Toutes les demandes, avec l'état de leur collecte et son nombre de lignes (console d'administration). */
export async function listDatasets() {
  await ensureSeeded();
  const c = schema.collectes;
  const list = await db
    .select({
      d,
      title: c.title,
      status: c.status,
      rows: sql<number>`(select count(*) from rows r where r.collecte_id = ${d.collecteId} and r.status <> 'rejete')`.mapWith(Number),
    })
    .from(d)
    .leftJoin(c, eq(c.id, d.collecteId))
    .orderBy(asc(d.position));
  return list.map((x) => ({
    ...x.d,
    title: x.title,
    rows: x.rows,
    state: (x.d.publishedAt
      ? "publie"
      : !x.d.collecteId
        ? "a_lancer"
        : x.status === "done"
          ? "a_relire"
          : x.status === "failed"
            ? "echec"
            : "en_cours") as DatasetStatus,
  }));
}

/** Publie un jeu terminé (son adresse est fixée la première fois) ; null s'il n'est pas prêt. */
export async function publishDataset(position: number, adminId: string) {
  const c = schema.collectes;
  const [x] = await db.select({ d, title: c.title, status: c.status }).from(d).innerJoin(c, eq(c.id, d.collecteId)).where(eq(d.position, position));
  if (!x || x.status !== "done") return null;
  const slug = x.d.slug ?? `${fileSlug(x.title).slice(0, 70)}-${position}`;
  const [saved] = await db.update(d).set({ slug, publishedAt: new Date(), publishedBy: adminId }).where(eq(d.position, position)).returning();
  return saved;
}

/** Retire un jeu d'Explorer (il reste dans la liste, prêt à être republié). */
export const unpublishDataset = (position: number) => db.update(d).set({ publishedAt: null }).where(eq(d.position, position)).returning();

/** Relance une demande : l'ancienne collecte est supprimée, la suivante repart à zéro. */
export async function relaunchDataset(position: number) {
  const [x] = await db.select().from(d).where(eq(d.position, position));
  if (!x) return null;
  if (x.collecteId) await db.delete(schema.collectes).where(and(eq(schema.collectes.id, x.collecteId), eq(schema.collectes.userId, SYSTEM_USER.id)));
  const [saved] = await db
    .update(d)
    .set({ collecteId: null, launchedAt: null, triedAt: null, error: null, publishedAt: null })
    .where(eq(d.position, position))
    .returning();
  return saved;
}

/** Jeux publiés (Explorer), les plus récents d'abord, avec leur nombre de lignes. */
export async function publishedDatasets(limit?: number) {
  const c = schema.collectes;
  const q = db
    .select({
      slug: d.slug,
      title: c.title,
      request: d.request,
      columns: c.columns,
      publishedAt: d.publishedAt,
      rows: sql<number>`(select count(*) from rows r where r.collecte_id = ${c.id} and r.status <> 'rejete')`.mapWith(Number),
    })
    .from(d)
    .innerJoin(c, eq(c.id, d.collecteId))
    .where(and(isNotNull(d.publishedAt), isNotNull(d.slug)))
    .orderBy(desc(d.publishedAt));
  const list = await (limit ? q.limit(limit) : q);
  return list.map((x) => ({ ...x, slug: x.slug!, publishedAt: x.publishedAt! }));
}

export const countPublishedDatasets = async () => (await db.select({ n: count() }).from(d).where(isNotNull(d.publishedAt)))[0].n;

/** Un jeu publié, par son adresse, avec sa collecte. */
export async function publishedDataset(slug: string) {
  const [x] = await db
    .select({ d, collecte: schema.collectes })
    .from(d)
    .innerJoin(schema.collectes, eq(schema.collectes.id, d.collecteId))
    .where(and(eq(d.slug, slug), isNotNull(d.publishedAt)));
  return x ?? null;
}

