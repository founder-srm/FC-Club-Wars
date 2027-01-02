import type { z } from "zod";
import type * as schemas from "./validation";

// Wire inputs come from the same schemas that validate requests on the server.
export type RegistrationInput = z.input<typeof schemas.registrationSchema>;
export type CreateTeamInput = z.input<typeof schemas.createTeamSchema>;
export type TeamUpdateInput = z.input<typeof schemas.teamUpdateSchema>;
export type ApprovalInput = z.input<typeof schemas.approvalSchema>;
export type MemberInput = z.input<typeof schemas.memberInputSchema>;
export type ConstantInput = z.input<typeof schemas.constantSchema>;
export type AddVariableInput = z.input<typeof schemas.addVariableSchema>;
export type ReplaceVariableInput = z.input<
  typeof schemas.replaceVariableSchema
>;
export type MemberUpdateInput = z.input<typeof schemas.memberUpdateSchema>;
export type PaymentReviewInput = z.input<typeof schemas.paymentReviewSchema>;
export type RoundCreateInput = z.input<typeof schemas.roundCreateSchema>;
export type RoundUpdateInput = z.input<typeof schemas.roundUpdateSchema>;
export type ActivationInput = z.input<typeof schemas.activationSchema>;
export type AttendanceInput = z.input<typeof schemas.attendanceInputSchema>;
export type JudgeProvisionInput = z.input<typeof schemas.judgeProvisionSchema>;
export type AssignmentsInput = z.input<typeof schemas.assignmentsSchema>;
export type EvaluationInput = z.input<typeof schemas.evaluationSchema>;
export type VisibilityInput = z.input<typeof schemas.visibilitySchema>;
export type LeaderboardLiveInput = z.input<
  typeof schemas.leaderboardLiveSchema
>;
