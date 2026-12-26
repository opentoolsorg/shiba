import { z } from "zod";

export const peopleAccessKindSchema = z.enum(["devices", "apps"]);
export type PeopleAccessKind = z.infer<typeof peopleAccessKindSchema>;

export const peopleAccessItemSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string(),
  detail: z.string(),
  lastUsedAt: z.number().nullable(),
}).strict();
export type PeopleAccessItem = z.infer<typeof peopleAccessItemSchema>;

export const peopleAccessListResponseSchema = z.object({
  devices: z.array(peopleAccessItemSchema),
  apps: z.array(peopleAccessItemSchema),
}).strict();
export type PeopleAccessListResponse = z.infer<typeof peopleAccessListResponseSchema>;

export const peopleAccessRevokeTargetSchema = z.object({
  kind: peopleAccessKindSchema,
  id: z.string().min(1),
}).strict();

export const peopleAccessRevokeResponseSchema = z.object({ revoked: z.literal(true) }).strict();
