import { auditLog, type Db } from '@afi/db';

/** A database handle or an open transaction, so audit rows commit or roll back with the write they describe. */
export type DbOrTx = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export type AuditEntry = {
  actor: { type: 'admin' | 'user' | 'system'; id?: string | null; email?: string | null };
  action: string;
  entity: string;
  entityId?: string | null;
  diff?: unknown;
  ip?: string | null;
};

export async function audit(db: DbOrTx, { actor, action, entity, entityId, diff, ip }: AuditEntry) {
  await db.insert(auditLog).values({
    actorType: actor.type,
    actorId: actor.id ?? null,
    actorEmail: actor.email ?? null,
    action,
    entity,
    entityId: entityId ?? null,
    diff: diff ?? null,
    ip: ip ?? null,
  });
}

type Comparable = Record<string, unknown>;

const normalize = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null);

/** `{ field: { from, to } }` for fields whose value changed; unchanged and ignored fields are omitted. */
export function diffObjects(
  before: Comparable | null,
  after: Comparable,
  ignore: readonly string[] = ['createdAt', 'updatedAt', 'createdBy', 'updatedBy'],
): Record<string, { from: unknown; to: unknown }> {
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)]);
  for (const key of keys) {
    if (ignore.includes(key)) continue;
    const from = normalize(before?.[key]);
    const to = normalize(after[key]);
    if (JSON.stringify(from) !== JSON.stringify(to)) diff[key] = { from, to };
  }
  return diff;
}
