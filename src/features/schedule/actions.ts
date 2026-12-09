/**
 * Purpose: Server actions for managing staff assignments on scheduled activities.
 *
 * @module features/schedule/actions
 */

'use server';

import { Prisma } from '@/generated/prisma/client';
import {
  ActivityType,
  BookingStatus,
  ScheduleTimeSlot,
} from '@/generated/prisma/enums';
import {
  revalidateBookingWorkflowPaths,
  revalidateSchedulePath,
} from '@/features/bookings/cache';
import { db } from '@/lib/db';
import { requireCurrentUser } from '@/lib/current-user';
import { addUtcDateOnlyDays } from '@/lib/operational-date';

import { getScheduleAssignmentRoster } from './assignment-queries';
import {
  canManageScheduleAssignments,
  isAssignableStaffRole,
} from './permissions';
import type { ScheduleAssignedStaff } from './types';
import {
  addScheduledCourseDaySchema,
  addScheduleAssignmentSchema,
  removeScheduledCourseDaySchema,
  removeScheduleAssignmentSchema,
  updateScheduleAssignmentRoleSchema,
  updateScheduleItemTimeSlotSchema,
} from './validation';

type ScheduleActionError = {
  success: false;
  fieldErrors?: Record<string, string[]>;
  formError?: string;
};

type ScheduleAssignmentActionError = ScheduleActionError & { conflict?: true };

export type ScheduleAssignmentActionResult =
  | { success: true; roster: ScheduleAssignedStaff[] }
  | (ScheduleAssignmentActionError & { roster?: ScheduleAssignedStaff[] | null });

export type ScheduleDayActionResult =
  | { success: true }
  | (ScheduleActionError & { requiresConfirmation?: boolean });

type ScheduleAssignmentRevisionTarget = {
  scheduleItemId: string;
  assignmentId: string;
  expectedRevision: number;
};

type ScheduleItemAssignmentGuard = {
  id: string;
  bookingRequest: {
    id: string;
    status: BookingStatus;
  };
};

type ScheduleItemCourseGroupGuard = ScheduleItemAssignmentGuard & {
  bookingRequestId: string;
  bookingActivityId: string | null;
  bookingActivity: {
    id: string;
  } | null;
};

type ScheduleDayGuard = {
  id: string;
  bookingRequestId: string;
  bookingActivityId: string | null;
  date: Date;
  startTime: string | null;
  timeSlot?: ScheduleTimeSlot | null;
  activityType: ActivityType;
  scheduleNotes: string | null;
  bookingRequest: {
    id: string;
    status: BookingStatus;
  };
  _count: {
    assignments: number;
  };
};

type ScheduleDaySibling = {
  id: string;
  date: Date;
  startTime: string | null;
  timeSlot?: ScheduleTimeSlot | null;
  activityType: ActivityType;
  scheduleNotes: string | null;
  createdAt: Date;
  dayNumber: number | null;
  totalDays: number;
};

type ScheduleAssignmentCourseDay = {
  id: string;
  assignments: {
    id: string;
  }[];
};

/**
 * Converts schedule action validation failures into the shared result shape.
 *
 * @param error - Zod validation error from a schedule assignment schema.
 * @returns Field and form errors consumable by future assignment controls.
 */
function getScheduleValidationErrors(error: {
  flatten: () => {
    fieldErrors: Record<string, string[] | undefined>;
    formErrors: string[];
  };
}): ScheduleActionError {
  const flattened = error.flatten();
  const fieldErrors = Object.fromEntries(
    Object.entries(flattened.fieldErrors).filter(
      (entry): entry is [string, string[]] => entry[1] !== undefined,
    ),
  );

  return {
    success: false,
    fieldErrors,
    formError: flattened.formErrors[0],
  };
}

/**
 * Checks whether an authenticated user can manage schedule assignments.
 *
 * @returns A failure result when the user lacks permission, otherwise null.
 */
async function getScheduleAssignmentPermissionError() {
  const currentUser = await requireCurrentUser();

  return canManageScheduleAssignments(currentUser)
    ? null
    : ({
        success: false,
        formError: 'You do not have permission to manage schedule assignments.',
      } satisfies ScheduleAssignmentActionResult);
}

/**
 * Checks whether an authenticated user can manage scheduled course days.
 *
 * @returns A failure result when the user lacks permission, otherwise null.
 */
async function getScheduleDayPermissionError() {
  const currentUser = await requireCurrentUser();

  return canManageScheduleAssignments(currentUser)
    ? null
    : ({
        success: false,
        formError: 'You do not have permission to manage scheduled days.',
      } satisfies ScheduleDayActionResult);
}

/**
 * Loads a schedule item with the related booking status needed for mutation guards.
 *
 * @param scheduleItemId - Schedule item being assigned.
 * @returns The schedule item and related booking status, or null when missing.
 */
async function loadScheduleItemAssignmentGuard(scheduleItemId: string) {
  return db.scheduleItem.findUnique({
    where: { id: scheduleItemId },
    select: {
      id: true,
      bookingRequest: {
        select: {
          id: true,
          status: true,
        },
      },
    },
  });
}

/**
 * Loads a schedule item with the fields needed for course-group mutations.
 *
 * @param scheduleItemId - Schedule item identifying the target course day group.
 * @returns The schedule item, booking status, and linked booking activity, or null.
 */
async function loadScheduleItemCourseGroupGuard(
  scheduleItemId: string,
): Promise<ScheduleItemCourseGroupGuard | null> {
  return db.scheduleItem.findUnique({
    where: { id: scheduleItemId },
    select: {
      id: true,
      bookingRequestId: true,
      bookingActivityId: true,
      bookingActivity: {
        select: {
          id: true,
        },
      },
      bookingRequest: {
        select: {
          id: true,
          status: true,
        },
      },
    },
  });
}

/**
 * Loads a scheduled day with booking status and assignment count for day actions.
 *
 * @param scheduleItemId - Schedule item being added after or removed.
 * @returns The schedule item day guard, or null when missing.
 */
async function loadScheduleDayGuard(
  scheduleItemId: string,
): Promise<ScheduleDayGuard | null> {
  return db.scheduleItem.findUnique({
    where: { id: scheduleItemId },
    select: {
      id: true,
      bookingRequestId: true,
      bookingActivityId: true,
      date: true,
      startTime: true,
      timeSlot: true,
      activityType: true,
      scheduleNotes: true,
      bookingRequest: {
        select: {
          id: true,
          status: true,
        },
      },
      _count: {
        select: {
          assignments: true,
        },
      },
    },
  });
}

/**
 * Limits a role change or removal to the exact assignment the manager saw.
 *
 * @param target - Validated activity, assignment, and revision from the editor.
 * @returns A write predicate that also requires an officially scheduled booking.
 */
function buildScheduleAssignmentRevisionWhere(
  target: ScheduleAssignmentRevisionTarget,
): Prisma.ScheduleAssignmentWhereInput {
  return {
    id: target.assignmentId,
    scheduleItemId: target.scheduleItemId,
    revision: target.expectedRevision,
    scheduleItem: {
      bookingRequest: { status: BookingStatus.SCHEDULED },
    },
  };
}

/**
 * Validates that assignment changes are allowed for the related booking status.
 *
 * @param scheduleItem - Schedule item and booking status loaded for the action.
 * @returns A failure result for non-scheduled bookings, otherwise null.
 */
function getScheduleStatusError(scheduleItem: ScheduleItemAssignmentGuard) {
  return scheduleItem.bookingRequest.status === BookingStatus.SCHEDULED
    ? null
    : ({
        success: false,
        formError: 'Only scheduled bookings can have staff assignments changed.',
        roster: null,
      } satisfies ScheduleAssignmentActionResult);
}

/**
 * Validates the selected staff account before assignment mutations.
 *
 * @param userId - User selected in the assignment form.
 * @returns A failure result when the staff member is missing or not assignable.
 */
async function getAssignableStaffSelectionError(
  userId: string,
): Promise<ScheduleAssignmentActionError | null> {
  const selectedUser = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      isActive: true,
    },
  });

  if (!selectedUser) {
    return {
      success: false,
      formError: 'Selected staff member not found. Refresh and try again.',
    };
  }

  if (!selectedUser.isActive || !isAssignableStaffRole(selectedUser.role)) {
    return {
      success: false,
      formError:
        'Only active instructors and divemasters can be assigned to scheduled activities.',
    };
  }

  return null;
}

/**
 * Validates that scheduled day changes are allowed for the related booking status.
 *
 * @param scheduleItem - Schedule item and booking status loaded for the action.
 * @returns A failure result for non-scheduled bookings, otherwise null.
 */
function getScheduleDayStatusError(scheduleItem: ScheduleItemAssignmentGuard) {
  return scheduleItem.bookingRequest.status === BookingStatus.SCHEDULED
    ? null
    : ({
        success: false,
        formError: 'Only scheduled bookings can have scheduled days changed.',
      } satisfies ScheduleDayActionResult);
}

/**
 * Builds the sibling predicate for schedule days belonging to the same activity.
 *
 * @param scheduleItem - Schedule item whose activity group is being managed.
 * @returns Prisma where input matching the schedule item's activity day group.
 */
function buildScheduleDaySiblingWhere(scheduleItem: ScheduleDayGuard) {
  return {
    bookingRequestId: scheduleItem.bookingRequestId,
    bookingActivityId: scheduleItem.bookingActivityId,
  } satisfies Prisma.ScheduleItemWhereInput;
}

/**
 * Builds the sibling predicate for schedule days in a linked booking activity.
 *
 * @param scheduleItem - Schedule item whose course/activity group is targeted.
 * @returns Prisma where input for all days in that booking activity group.
 */
function buildCourseActivitySiblingWhere(
  scheduleItem: ScheduleItemCourseGroupGuard,
) {
  return {
    bookingRequestId: scheduleItem.bookingRequestId,
    bookingActivityId: scheduleItem.bookingActivityId,
  } satisfies Prisma.ScheduleItemWhereInput;
}

/**
 * Loads every course day in the target activity group with selected-user matches.
 *
 * @param scheduleItem - Schedule item identifying the course/activity group.
 * @param userId - Staff user whose existing assignments should be detected.
 * @returns Course days and matching assignments for duplicate-safe creation.
 */
async function loadCourseAssignmentDays(
  scheduleItem: ScheduleItemCourseGroupGuard,
  userId: string,
): Promise<ScheduleAssignmentCourseDay[]> {
  return db.scheduleItem.findMany({
    where: buildCourseActivitySiblingWhere(scheduleItem),
    select: {
      id: true,
      assignments: {
        where: {
          userId,
        },
        select: {
          id: true,
        },
      },
    },
    orderBy: [{ date: 'asc' }, { dayNumber: 'asc' }, { createdAt: 'asc' }],
  });
}

/**
 * Loads schedule days that belong to the same booking activity.
 *
 * @param transaction - Prisma client or transaction scoped client.
 * @param scheduleItem - Schedule item whose activity group is being managed.
 * @returns Sibling schedule days ordered for stable day numbering.
 */
async function loadScheduleDaySiblings(
  transaction: Pick<Prisma.TransactionClient, 'scheduleItem'>,
  scheduleItem: ScheduleDayGuard,
): Promise<ScheduleDaySibling[]> {
  return transaction.scheduleItem.findMany({
    where: buildScheduleDaySiblingWhere(scheduleItem),
    select: {
      id: true,
      date: true,
      startTime: true,
      timeSlot: true,
      activityType: true,
      scheduleNotes: true,
      createdAt: true,
      dayNumber: true,
      totalDays: true,
    },
    orderBy: [{ date: 'asc' }, { dayNumber: 'asc' }, { createdAt: 'asc' }],
  });
}

/**
 * Updates persisted day labels for an ordered group of scheduled days.
 *
 * @param transaction - Prisma transaction client used for atomic renumbering.
 * @param scheduleItems - Ordered schedule days that should become day 1..n.
 * @param totalDaysOverride - Total day count to write when appending a new day.
 */
async function renumberScheduleDays(
  transaction: Pick<Prisma.TransactionClient, 'scheduleItem'>,
  scheduleItems: ScheduleDaySibling[],
  totalDaysOverride?: number,
) {
  const totalDays = totalDaysOverride ?? scheduleItems.length;

  await Promise.all(
    scheduleItems.map((scheduleItem, index) =>
      transaction.scheduleItem.update({
        where: {
          id: scheduleItem.id,
        },
        data: {
          dayNumber: index + 1,
          totalDays,
        },
      }),
    ),
  );
}

/**
 * Revalidates schedule surfaces and booking routes affected by schedule day changes.
 *
 * @param bookingId - Booking whose scheduled day count changed.
 */
function revalidateScheduleDayPaths(bookingId: string) {
  revalidateSchedulePath();
  revalidateBookingWorkflowPaths(bookingId);
}

/**
 * Revalidates schedule and booking detail routes affected by an assignment change.
 *
 * @param bookingId - Booking whose schedule assignment changed.
 */
function revalidateScheduleAssignmentPaths(bookingId: string) {
  revalidateSchedulePath();
  revalidateBookingWorkflowPaths(bookingId);
}

/**
 * Reads the saved roster so managers can see the outcome even if their editor closes.
 *
 * @param scheduleItemId - Activity affected by the authorized attempt.
 * @param error - Optional reason the attempt failed or conflicted.
 * @returns The outcome and current staff, or an unavailable activity result.
 */
async function getScheduleAssignmentResult(
  scheduleItemId: string,
  error?: ScheduleAssignmentActionError,
): Promise<ScheduleAssignmentActionResult> {
  const activity = await getScheduleAssignmentRoster(scheduleItemId);

  if (!activity) {
    return {
      success: false,
      formError: 'This activity is no longer on the schedule.',
      roster: null,
    };
  }

  if (error) {
    return { ...error, roster: activity.staff };
  }

  revalidateScheduleAssignmentPaths(activity.bookingId);
  return { success: true, roster: activity.staff };
}

/**
 * Reports whether the conditional write matched the revision the manager saw.
 *
 * @param scheduleItemId - Activity whose roster the manager should review.
 * @param count - Number of rows matched by the guarded write.
 * @returns A saved result or a conflict with the latest roster.
 */
function getVersionedScheduleAssignmentResult(
  scheduleItemId: string,
  count: number,
) {
  return getScheduleAssignmentResult(
    scheduleItemId,
    count === 0
      ? {
          success: false,
          conflict: true,
          formError:
            'This assignment changed or was removed. Review the current staff and try again.',
        }
      : undefined,
  );
}

/**
 * Adds one staff assignment to a scheduled activity.
 *
 * @param scheduleItemId - Schedule item receiving the staff assignment.
 * @param userId - Active instructor or divemaster user to assign.
 * @param role - Assignment role the staff member will fill for this schedule item.
 * @returns Success or validation/authorization/business-rule errors.
 */
export async function addScheduleAssignment(
  scheduleItemId: string,
  userId: string,
  role: unknown,
): Promise<ScheduleAssignmentActionResult> {
  const validation = addScheduleAssignmentSchema.safeParse({
    scheduleItemId,
    userId,
    role,
  });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleAssignmentPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleItemAssignmentGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled activity not found. Refresh and try again.',
      roster: null,
    };
  }

  const statusError = getScheduleStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  const staffSelectionError = await getAssignableStaffSelectionError(
    validation.data.userId,
  );
  if (staffSelectionError) {
    return getScheduleAssignmentResult(scheduleItem.id, staffSelectionError);
  }

  const existingAssignment = await db.scheduleAssignment.findUnique({
    where: {
      scheduleItemId_userId: {
        scheduleItemId: validation.data.scheduleItemId,
        userId: validation.data.userId,
      },
    },
    select: {
      id: true,
    },
  });

  const duplicateAssignmentError = {
    success: false,
    formError: 'This staff member is already assigned to this scheduled activity.',
  } satisfies ScheduleAssignmentActionError;

  if (existingAssignment) {
    return getScheduleAssignmentResult(scheduleItem.id, duplicateAssignmentError);
  }

  try {
    await db.scheduleAssignment.create({
      data: {
        scheduleItemId: validation.data.scheduleItemId,
        userId: validation.data.userId,
        role: validation.data.role,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return getScheduleAssignmentResult(
        scheduleItem.id,
        duplicateAssignmentError,
      );
    }

    throw error;
  }

  return getScheduleAssignmentResult(scheduleItem.id);
}

/**
 * Adds one staff assignment to every day in the same scheduled course/activity.
 *
 * Existing assignments for the selected staff member are skipped so their
 * current roles remain unchanged and duplicate rows are not created.
 *
 * @param scheduleItemId - Current schedule item identifying the course day group.
 * @param userId - Active instructor or divemaster user to assign.
 * @param role - Assignment role to use for newly created course-day assignments.
 * @returns Success or validation/authorization/business-rule errors.
 */
export async function assignStaffToAllCourseDays(
  scheduleItemId: string,
  userId: string,
  role: unknown,
): Promise<ScheduleAssignmentActionResult> {
  const validation = addScheduleAssignmentSchema.safeParse({
    scheduleItemId,
    userId,
    role,
  });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleAssignmentPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleItemCourseGroupGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled activity not found. Refresh and try again.',
      roster: null,
    };
  }

  const statusError = getScheduleStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  if (!scheduleItem.bookingActivityId || !scheduleItem.bookingActivity) {
    return getScheduleAssignmentResult(scheduleItem.id, {
      success: false,
      formError:
        'This scheduled activity is not linked to a course/activity group.',
    });
  }

  const staffSelectionError = await getAssignableStaffSelectionError(
    validation.data.userId,
  );
  if (staffSelectionError) {
    return getScheduleAssignmentResult(scheduleItem.id, staffSelectionError);
  }

  const courseDays = await loadCourseAssignmentDays(
    scheduleItem,
    validation.data.userId,
  );

  if (courseDays.length <= 1) {
    return getScheduleAssignmentResult(scheduleItem.id, {
      success: false,
      formError:
        'Assign to all course days is only available for multi-day courses.',
    });
  }

  const assignmentsToCreate = courseDays
    .filter((courseDay) => courseDay.assignments.length === 0)
    .map((courseDay) => ({
      scheduleItemId: courseDay.id,
      userId: validation.data.userId,
      role: validation.data.role,
    }));

  if (assignmentsToCreate.length > 0) {
    await db.scheduleAssignment.createMany({
      data: assignmentsToCreate,
      skipDuplicates: true,
    });
  }

  return getScheduleAssignmentResult(scheduleItem.id);
}

/**
 * Updates the assignment role for an existing scheduled activity staff member.
 *
 * @param input - Target assignment, displayed revision, and desired role.
 * @returns The outcome and current roster after an authorized attempt.
 */
export async function updateScheduleAssignmentRole(
  input: ScheduleAssignmentRevisionTarget & { role: unknown },
): Promise<ScheduleAssignmentActionResult> {
  const validation = updateScheduleAssignmentRoleSchema.safeParse(input);

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleAssignmentPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const { count } = await db.scheduleAssignment.updateMany({
    where: buildScheduleAssignmentRevisionWhere(validation.data),
    data: {
      role: validation.data.role,
      revision: { increment: 1 },
    },
  });

  return getVersionedScheduleAssignmentResult(
    validation.data.scheduleItemId,
    count,
  );
}

/**
 * Updates the broad operational slot for one scheduled activity day.
 *
 * @param scheduleItemId - Schedule item whose slot should change.
 * @param timeSlot - New operational AM/PM/Night/TBD slot.
 * @returns Success or validation/authorization/business-rule errors.
 */
export async function updateScheduleItemTimeSlot(
  scheduleItemId: string,
  timeSlot: unknown,
): Promise<ScheduleDayActionResult> {
  const validation = updateScheduleItemTimeSlotSchema.safeParse({
    scheduleItemId,
    timeSlot,
  });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleDayPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleDayGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled day not found. Refresh and try again.',
    };
  }

  const statusError = getScheduleDayStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  await db.scheduleItem.update({
    where: {
      id: validation.data.scheduleItemId,
    },
    data: {
      timeSlot: validation.data.timeSlot,
    },
  });

  revalidateScheduleDayPaths(scheduleItem.bookingRequest.id);
  return { success: true };
}

/**
 * Applies one operational slot to every scheduled day in the same course/activity.
 *
 * @param scheduleItemId - Current schedule item identifying the activity group.
 * @param timeSlot - AM, PM, Night, or TBD slot to write to every related day.
 * @returns Success or validation/authorization/business-rule errors.
 */
export async function applyScheduleSlotToCourseDays(
  scheduleItemId: string,
  timeSlot: unknown,
): Promise<ScheduleDayActionResult> {
  const validation = updateScheduleItemTimeSlotSchema.safeParse({
    scheduleItemId,
    timeSlot,
  });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleDayPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleItemCourseGroupGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled day not found. Refresh and try again.',
    };
  }

  const statusError = getScheduleDayStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  if (!scheduleItem.bookingActivityId || !scheduleItem.bookingActivity) {
    return {
      success: false,
      formError:
        'This scheduled day is not linked to a course/activity group.',
    };
  }

  const siblingWhere = buildCourseActivitySiblingWhere(scheduleItem);
  const courseDayCount = await db.scheduleItem.count({
    where: siblingWhere,
  });

  if (courseDayCount <= 1) {
    return {
      success: false,
      formError: 'Apply to all days is only available for multi-day courses.',
    };
  }

  await db.scheduleItem.updateMany({
    where: siblingWhere,
    data: {
      timeSlot: validation.data.timeSlot,
    },
  });

  revalidateScheduleDayPaths(scheduleItem.bookingRequest.id);
  return { success: true };
}

/**
 * Removes an existing staff assignment from a scheduled activity.
 *
 * @param input - Target assignment and displayed revision.
 * @returns The outcome and current roster after an authorized attempt.
 */
export async function removeScheduleAssignment(
  input: ScheduleAssignmentRevisionTarget,
): Promise<ScheduleAssignmentActionResult> {
  const validation = removeScheduleAssignmentSchema.safeParse(input);

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleAssignmentPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const { count } = await db.scheduleAssignment.deleteMany({
    where: buildScheduleAssignmentRevisionWhere(validation.data),
  });

  return getVersionedScheduleAssignmentResult(
    validation.data.scheduleItemId,
    count,
  );
}

/**
 * Adds one scheduled day after the last day for the selected activity group.
 *
 * @param scheduleItemId - Existing schedule item in the activity group to extend.
 * @returns Success or validation/authorization/business-rule errors.
 */
export async function addScheduledCourseDay(
  scheduleItemId: string,
): Promise<ScheduleDayActionResult> {
  const validation = addScheduledCourseDaySchema.safeParse({ scheduleItemId });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleDayPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleDayGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled day not found. Refresh and try again.',
    };
  }

  const statusError = getScheduleDayStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  await db.$transaction(async (transaction) => {
    const siblings = await loadScheduleDaySiblings(transaction, scheduleItem);
    const latestScheduleItem = siblings.at(-1) ?? scheduleItem;
    const totalDays = siblings.length + 1;

    await renumberScheduleDays(transaction, siblings, totalDays);

    await transaction.scheduleItem.create({
      data: {
        bookingRequestId: scheduleItem.bookingRequestId,
        bookingActivityId: scheduleItem.bookingActivityId,
        date: addUtcDateOnlyDays(latestScheduleItem.date, 1),
        startTime: null,
        timeSlot: latestScheduleItem.timeSlot ?? ScheduleTimeSlot.TBD,
        activityType: latestScheduleItem.activityType,
        dayNumber: totalDays,
        totalDays,
        scheduleNotes: latestScheduleItem.scheduleNotes,
      },
    });
  });

  revalidateScheduleDayPaths(scheduleItem.bookingRequest.id);
  return { success: true };
}

/**
 * Removes one scheduled day and renumbers the remaining days in its activity group.
 *
 * @param scheduleItemId - Schedule item day to remove.
 * @param confirmAssignedRemoval - Whether assigned-staff removal has been confirmed.
 * @returns Success, confirmation-required, or validation/authorization/business-rule errors.
 */
export async function removeScheduledCourseDay(
  scheduleItemId: string,
  confirmAssignedRemoval: boolean,
): Promise<ScheduleDayActionResult> {
  const validation = removeScheduledCourseDaySchema.safeParse({
    scheduleItemId,
    confirmAssignedRemoval,
  });

  if (!validation.success) {
    return getScheduleValidationErrors(validation.error);
  }

  const permissionError = await getScheduleDayPermissionError();
  if (permissionError) {
    return permissionError;
  }

  const scheduleItem = await loadScheduleDayGuard(
    validation.data.scheduleItemId,
  );

  if (!scheduleItem) {
    return {
      success: false,
      formError: 'Scheduled day not found. Refresh and try again.',
    };
  }

  const statusError = getScheduleDayStatusError(scheduleItem);
  if (statusError) {
    return statusError;
  }

  const siblings = await loadScheduleDaySiblings(db, scheduleItem);

  if (siblings.length <= 1) {
    return {
      success: false,
      formError: 'A scheduled activity must keep at least one day.',
    };
  }

  if (
    scheduleItem._count.assignments > 0 &&
    !validation.data.confirmAssignedRemoval
  ) {
    return {
      success: false,
      requiresConfirmation: true,
      formError:
        'This scheduled day has assigned staff. Confirm removal to delete this day and its assignments.',
    };
  }

  await db.$transaction(async (transaction) => {
    await transaction.scheduleItem.delete({
      where: {
        id: validation.data.scheduleItemId,
      },
    });

    await renumberScheduleDays(
      transaction,
      siblings.filter((sibling) => sibling.id !== validation.data.scheduleItemId),
    );
  });

  revalidateScheduleDayPaths(scheduleItem.bookingRequest.id);
  return { success: true };
}
