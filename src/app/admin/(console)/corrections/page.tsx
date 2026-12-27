import { desc, eq, inArray, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { CorrectionReview } from "@/components/admin/correction-review";
import { PageTitle } from "@/components/admin/ui";
import { db, schema } from "@/db";
import { requireConsoleAdmin } from "@/lib/auth";
import { ficheHref, typeLabel } from "@/lib/fiches";
import { type EntityType, fieldLabel } from "@/lib/kb-fields";

export const metadata: Metadata = { title: "Corrections" };

export default async function Page() {
  await requireConsoleAdmin();
  const k = schema.kbCorrections;
  const e = schema.entities;
  const r = schema.kbRemoved;
  const list = await db
    .select({ k, userEmail: schema.user.email, entity: { id: e.id, type: e.type, name: e.name, city: e.city, fields: e.fields }, removedAt: r.createdAt })
    .from(k)
    // Sans auteur : signalement de la revérification de nuit
    .leftJoin(schema.user, eq(schema.user.id, k.userId))
    // Fiche retirée depuis : la correction reste, avec le nom gardé au moment de la proposition
    .leftJoin(e, eq(e.id, k.entityId))
    .leftJoin(r, eq(r.id, k.removedId))
    // Les propositions à vérifier d'abord, puis les plus récentes
    .orderBy(sql`${k.status} = 'pending' desc`, desc(k.createdAt))
    .limit(150);

  // Propositions déjà faites par chaque auteur et acceptées : aide à juger de sa fiabilité
  const authors = [...new Set(list.map((r) => r.k.userId).filter((u): u is string => u !== null))];
  const track = authors.length
    ? await db
        .select({ userId: k.userId, approved: sql<number>`count(*) filter (where ${k.status} = 'approved')`.mapWith(Number), total: sql<number>`count(*)`.mapWith(Number) })
        .from(k)
        .where(inArray(k.userId, authors))
        .groupBy(k.userId)
    : [];
  const byUser = new Map(track.map((t) => [t.userId, t]));

  const items = list.map(({ k: x, userEmail, entity, removedAt }) => ({
    id: x.id,
    kind: x.kind as "correction" | "retrait",
    status: x.status,
    note: x.note,
    sourceUrl: x.sourceUrl,
    reviewNote: x.reviewNote,
    createdAt: x.createdAt.toISOString(),
    userEmail,
    record: x.userId ? { approved: byUser.get(x.userId)?.approved ?? 0, total: byUser.get(x.userId)?.total ?? 0 } : null,
    entity: entity
      ? { name: entity.name, city: entity.city, type: typeLabel(entity.type as EntityType), href: ficheHref(entity), removedAt: null }
      : { name: x.entityName, city: null, type: typeLabel(x.entityType), href: null, removedAt: removedAt?.toISOString() ?? null },
    // La valeur actuelle peut avoir changé depuis la proposition : les deux sont montrées
    changes: Object.entries(x.changes).map(([key, c]) => ({
      key,
      label: key === "nom" ? "Nom" : fieldLabel(key),
      before: c.before === null ? null : String(c.before),
      now: !entity ? null : key === "nom" ? entity.name : entity.fields[key] ? String(entity.fields[key].v) : null,
      after: c.after,
    })),
  }));
  const pending = items.filter((i) => i.status === "pending").length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle title="Corrections" count={pending}>
        Propositions des utilisateurs sur les fiches publiques. Rien ne change avant ton accord. Une correction acceptée compte comme vérifiée ; une
        fiche retirée n&apos;est plus recréée par les collectes.
      </PageTitle>
      <CorrectionReview items={items} />
    </div>
  );
}
