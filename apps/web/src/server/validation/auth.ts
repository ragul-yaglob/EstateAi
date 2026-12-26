import { z } from "zod";

export const registerSchema = z.object({
  companyName: z
    .string()
    .trim()
    .min(2, "Company name must be at least 2 characters.")
    .max(160, "Company name is too long."),
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(140, "Full name is too long."),
  email: z.string().trim().email("Enter a valid work email address.").toLowerCase(),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must not exceed 128 characters."),
  timezone: z.string().trim().min(1).max(64).default("Asia/Kolkata"),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").toLowerCase(),
  password: z.string().min(1, "Password is required."),
});

export const createTeamInvitationSchema = z.object({
  fullName: z.string().trim().min(2).max(140),
  email: z.string().trim().email().toLowerCase(),
  role: z.enum(["COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"]),
});

export const acceptTeamInvitationSchema = z.object({
  token: z.string().min(40).max(128),
  password: z.string().min(10).max(128),
});

export const completePasswordResetSchema = z.object({
  token: z.string().min(40).max(128),
  password: z.string().min(10).max(128),
});

export const updateTeamMemberSchema = z.object({
  role: z.enum(["COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
}).refine((value) => value.role !== undefined || value.status !== undefined, {
  message: "Choose a role or account status to update.",
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateTeamInvitationInput = z.infer<typeof createTeamInvitationSchema>;
export type AcceptTeamInvitationInput = z.infer<typeof acceptTeamInvitationSchema>;
export type CompletePasswordResetInput = z.infer<typeof completePasswordResetSchema>;
export type UpdateTeamMemberInput = z.infer<typeof updateTeamMemberSchema>;
