import { z } from 'zod';

/* ------------------------------ Enumerations ------------------------------ */

export const MACHINE_CONDITIONS = ['good', 'needs_repair', 'broken'] as const;

export type MachineCondition = (typeof MACHINE_CONDITIONS)[number];

export const MACHINE_CONDITION_LABELS = {
  good: 'Good',
  needs_repair: 'Needs repair',
  broken: 'Broken',
} as const;

/** Conditions a staff member can report when logging an issue. */
export const REPORTABLE_CONDITIONS = ['needs_repair', 'broken'] as const;

/* ------------------------------ Database row types ------------------------------ */
/* Dates are "YYYY-MM-DD". Money is integer PKR. */

export interface Machine {
  id: string;
  gym_id: string;
  name: string;
  photo_url: string | null;
  purchase_date: string | null;
  price: number | null;
  condition: MachineCondition;
  last_service: string | null;
  next_service: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One reported issue. It is open while fixed_date is null.
 * When it is fixed with a repair cost, an expense row is created and linked through expense_id.
 */
export interface MaintenanceLog {
  id: string;
  gym_id: string;
  machine_id: string;
  issue: string;
  reported_by: string | null;
  date: string;
  repair_cost: number;
  fixed_date: string | null;
  expense_id: string | null;
  created_at: string;
}

/** Machine with its maintenance history, used by the machine detail page. */
export interface MachineWithLogs extends Machine {
  logs: MaintenanceLog[];
  total_repair_cost: number;
  open_issue_count: number;
}

/** Row of the dashboard "machine alerts" widget. */
export interface MachineAlert {
  machine_id: string;
  name: string;
  condition: MachineCondition;
  issue: string | null;
  reported_date: string | null;
}

/* ------------------------------ Validation ------------------------------ */

const isoDate = z.iso.date('Use the format YYYY-MM-DD');
const optionalDate = isoDate.optional().or(z.literal(''));

/** Create or update a machine. Empty optional fields may arrive as "" from forms. */
export const machineSchema = z.object({
  name: z.string().trim().min(2, 'Machine name is required').max(100),
  photo_url: z.string().trim().max(500).optional(),
  purchase_date: optionalDate,
  price: z.number().int('Price must be a whole number').min(0).optional(),
  condition: z.enum(MACHINE_CONDITIONS),
  last_service: optionalDate,
  next_service: optionalDate,
  notes: z.string().trim().max(500).optional(),
});

export type MachineInput = z.infer<typeof machineSchema>;

/** Report a problem. The machine condition is updated to the chosen value. */
export const reportIssueSchema = z.object({
  machine_id: z.guid('Choose a machine'),
  issue: z.string().trim().min(3, 'Describe the problem').max(500),
  date: isoDate,
  condition: z.enum(REPORTABLE_CONDITIONS),
});

export type ReportIssueInput = z.infer<typeof reportIssueSchema>;

/** Mark an issue as fixed. A repair cost above 0 automatically creates an expense. */
export const resolveIssueSchema = z.object({
  log_id: z.guid(),
  repair_cost: z.number().int('Cost must be a whole number').min(0),
  fixed_date: isoDate,
  next_service: optionalDate,
});

export type ResolveIssueInput = z.infer<typeof resolveIssueSchema>;
