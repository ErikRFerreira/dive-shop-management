/**
 * Purpose: Validation schemas for schedule assignment server actions.
 *
 * @module features/schedule/validation
 */

import { z } from 'zod';

import {
  ScheduleAssignmentRole,
  ScheduleTimeSlot,
} from '@/generated/prisma/enums';

/** Validates input for creating a schedule staff assignment. */
export const addScheduleAssignmentSchema = z.object({
  scheduleItemId: z.string().trim().min(1, 'Schedule item ID is required.'),
  userId: z.string().trim().min(1, 'User ID is required.'),
  role: z.enum(ScheduleAssignmentRole),
});

/** Identifies the assignment and the revision the manager saw when editing. */
export const removeScheduleAssignmentSchema = z.object({
  scheduleItemId: z.string().trim().min(1, 'Schedule item ID is required.'),
  assignmentId: z.string().trim().min(1, 'Assignment ID is required.'),
  expectedRevision: z.int32().positive('Assignment revision must be positive.'),
});

/** Validates a role change against the same target as a removal. */
export const updateScheduleAssignmentRoleSchema =
  removeScheduleAssignmentSchema.extend({
    role: z.enum(ScheduleAssignmentRole),
  });

/** Validates input for changing a scheduled activity's operational slot. */
export const updateScheduleItemTimeSlotSchema = z.object({
  scheduleItemId: z.string().trim().min(1, 'Schedule item ID is required.'),
  timeSlot: z.enum(ScheduleTimeSlot),
});

/** Validates input for appending one scheduled day to an activity. */
export const addScheduledCourseDaySchema = z.object({
  scheduleItemId: z.string().trim().min(1, 'Schedule item ID is required.'),
});

/** Validates input for removing one scheduled day from an activity. */
export const removeScheduledCourseDaySchema = z.object({
  scheduleItemId: z.string().trim().min(1, 'Schedule item ID is required.'),
  confirmAssignedRemoval: z.boolean(),
});
