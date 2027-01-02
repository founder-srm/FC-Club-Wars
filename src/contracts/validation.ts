import { z } from "zod";
import { FIXED_MEMBERS, DAILY_LIMIT } from "./roster";

// PostgreSQL returns UUIDs in lowercase. Normalize before comparing identities.
export const idSchema = z.uuid().toLowerCase();
export const authIdSchema = z.string().trim().min(1).max(200);
export const nameSchema = z.string().trim().min(1).max(120);
export const versionSchema = z.number().int().positive();
export const daySchema = z.union([z.literal(1), z.literal(2)]);
export const dayQuerySchema = z
  .enum(["1", "2"])
  .transform((value): 1 | 2 => (value === "1" ? 1 : 2));
export const versionQuerySchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(versionSchema);
export const reasonSchema = z
  .string()
  .trim()
  .max(500)
  .transform((value) => value || undefined)
  .optional();
export const memberInputSchema = z.union([
  z.strictObject({ name: nameSchema }),
  z.strictObject({ existingMemberId: idSchema }),
]);

export const registrationSchema = z.strictObject({
  clubName: nameSchema,
  repName: nameSchema,
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(8).max(128).optional(),
});
export const createTeamSchema = z.strictObject({
  name: nameSchema,
  representativeId: authIdSchema,
});
export const teamUpdateSchema = z.strictObject({
  name: nameSchema,
  version: versionSchema,
});
export const approvalSchema = z.strictObject({
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: reasonSchema,
  version: versionSchema,
});
export const constantSchema = z.strictObject({
  members: z
    .array(memberInputSchema)
    .length(FIXED_MEMBERS)
    .refine(
      (members) =>
        new Set(
          members.map((member) =>
            "name" in member
              ? `name:${member.name.toLowerCase()}`
              : member.existingMemberId,
          ),
        ).size === members.length,
      "Choose four distinct constant members.",
    ),
  version: versionSchema,
});
export const addVariableSchema = z.strictObject({
  day: daySchema,
  member: memberInputSchema,
  version: versionSchema,
});
export const replaceVariableSchema = z.strictObject({
  replacement: memberInputSchema,
  version: versionSchema,
});
export const memberUpdateSchema = z.strictObject({
  name: nameSchema,
  version: versionSchema,
});
export const paymentReviewSchema = z.strictObject({
  status: z.enum(["VERIFIED", "REJECTED"]),
  reason: reasonSchema,
  version: versionSchema,
});

export const scoreSchema = z
  .number()
  .finite()
  .min(0)
  .max(1_000_000)
  .refine(
    (n) => Math.round(n * 100) / 100 === n,
    "Use at most two decimal places.",
  );
const criteriaSchema = z
  .array(
    z.strictObject({
      name: nameSchema,
      maxScore: scoreSchema.refine(
        (n) => n > 0,
        "Maximum score must be positive.",
      ),
    }),
  )
  .min(1)
  .max(100);
export const roundCreateSchema = z.strictObject({
  name: nameSchema,
  order: z.number().int().min(1).max(10_000),
  criteria: criteriaSchema,
});
export const roundUpdateSchema = z
  .strictObject({
    name: nameSchema.optional(),
    order: z.number().int().min(1).max(10_000).optional(),
    criteria: criteriaSchema.optional(),
    version: versionSchema,
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.order !== undefined ||
      input.criteria !== undefined,
    "Provide a field to update.",
  );
export const attendanceInputSchema = z.strictObject({
  day: daySchema,
  teamId: idSchema,
  version: versionSchema,
  marks: z
    .array(
      z.strictObject({
        memberId: idSchema,
        status: z.enum(["PRESENT", "ABSENT"]),
      }),
    )
    .min(1)
    .max(DAILY_LIMIT)
    .refine(
      (marks) =>
        new Set(marks.map((mark) => mark.memberId)).size === marks.length,
      "Mark each member only once.",
    ),
});
export const judgeProvisionSchema = z.strictObject({ userId: authIdSchema });
export const assignmentsSchema = z.strictObject({
  assignments: z
    .array(z.strictObject({ judgeId: authIdSchema, teamId: idSchema }))
    .max(5000)
    .refine(
      (rows) => new Set(rows.map((row) => row.teamId)).size === rows.length,
      "Each team can have only one judge.",
    ),
});
export const evaluationSchema = z.strictObject({
  scores: z
    .array(z.strictObject({ criterionId: idSchema, score: scoreSchema }))
    .min(1)
    .max(100)
    .refine(
      (scores) =>
        new Set(scores.map((row) => row.criterionId)).size === scores.length,
      "Score each criterion only once.",
    ),
  version: versionSchema.optional(),
});
export const visibilitySchema = z.strictObject({ public: z.boolean() });
export const leaderboardLiveSchema = z.strictObject({
  scope: z.enum(["public", "admin"]),
});

export const activationSchema = z.strictObject({
  version: versionSchema,
  incompleteReason: z.string().trim().min(1).max(500).optional(),
  expectedActive: z
    .strictObject({ id: idSchema, version: versionSchema })
    .nullable(),
});
