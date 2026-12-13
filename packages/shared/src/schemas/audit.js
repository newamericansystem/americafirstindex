import { z } from 'zod';

const filter = z.string().trim().min(1).max(200).optional();

export const AuditQuery = z.object({
  entity: filter,
  entityId: filter,
  /** Matches the actor's email (case-insensitive substring) or exact ID. */
  actor: filter,
  cursor: z.uuid().optional(),
});
