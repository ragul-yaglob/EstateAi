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

export const createTeamMemberSchema = z.object({
  fullName: z.string().trim().min(2).max(140),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(10).max(128),
  role: z.enum(["COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"]),
});

export const updateTeamMemberSchema = z.object({
  role: z.enum(["COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateTeamMemberInput = z.infer<typeof createTeamMemberSchema>;
export type UpdateTeamMemberInput = z.infer<typeof updateTeamMemberSchema>;
