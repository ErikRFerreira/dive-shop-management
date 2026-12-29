/**
 * Purpose: Server-only queries for the internal schedule page.
 *
 * @module features/schedule/queries
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { BookingStatus, UserRole } from '@/generated/prisma/enums';
import {
  assertAuthorizedCapability,
  canAccessBookings,
  canAccessGlobalSchedule,
  canManageAssignments,
} from '@/features/auth/permissions';
import { db } from '@/lib/db';
import type { CurrentUser } from '@/lib/current-user';
import { getShopDateOnlyRange } from '@/lib/operational-date';
import { getScheduleDateRangeForFilter } from './date-ranges';
import { getActivityTypesForScheduleType } from './filters';
import {
  buildMyScheduleAssignmentArgs,
  instructorScheduleCalendarArgs,
  scheduleManagementCalendarArgs,
  schedulePageItemArgs,
  scheduleViewerCalendarArgs,
} from './query-args';
import {
  mapInstructorScheduleItemToCalendarEvent,
  mapManagementScheduleItemToCalendarEvent,
  mapScheduleItemForSchedulePage,
  mapScheduleItemToMyScheduleAssignment,
  mapScheduleItemsToMyScheduleAssignments,
  mapViewerScheduleItemToCalendarEvent,
} from './mappers';
import { canViewMyScheduleAssignments } from './permissions';
import type {
  AssignableStaff,
  MyScheduleAssignment,
  MyScheduleAssignmentBriefing,
  ScheduleCalendarEvent,
  ScheduleFilters,
  SchedulePageItem,
  ScheduleStaffFilterOption,
} from './types';

const MY_ASSIGNMENTS_UPCOMING_LIMIT = 20;
const scheduleAssignmentOrderBy = [
  { date: 'asc' },
  { timeSlot: 'asc' },
  { createdAt: 'asc' },
] satisfies Prisma.ScheduleItemOrderByWithRelationInput[];

/**
 * Returns active staff users who can be assigned to scheduled activities.
 *
 * @param currentUser - Authenticated operations user requesting management data.
 * @returns Active instructor and divemaster users sorted for picker display.
 */
export async function getAssignableStaff(
  currentUser: CurrentUser,
): Promise<AssignableStaff[]> {
  assertAuthorizedCapability(canManageAssignments(currentUser));

  return db.user.findMany({
    where: {
      isActive: true,
      role: {
        in: [UserRole.INSTRUCTOR, UserRole.DIVEMASTER],
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
    orderBy: [{ name: 'asc' }, { email: 'asc' }],
  });
}

/**
 * Returns the minimal active staff data used by read-only schedule filters.
 *
 * @param currentUser - Authenticated user requesting the global schedule.
 * @returns Active instructor and divemaster IDs, names, and roles without email.
 */
export async function getScheduleStaffFilterOptions(
  currentUser: CurrentUser,
): Promise<ScheduleStaffFilterOption[]> {
  assertAuthorizedCapability(canAccessGlobalSchedule(currentUser));

  return db.user.findMany({
    where: {
      isActive: true,
      role: {
        in: [UserRole.INSTRUCTOR, UserRole.DIVEMASTER],
      },
    },
    select: {
      id: true,
      name: true,
      role: true,
    },
    orderBy: [{ name: 'asc' }, { email: 'asc' }],
  });
}

/**
 * Builds the schedule-page visibility filter for the current user.
 *
 * @param currentUser - The authenticated user whose role scopes visibility.
 * @param filters - Optional schedule filters to apply after visibility rules.
 * @returns A ScheduleItem filter that requires an official scheduled booking
 * and returns no rows for roles without global schedule access.
 */
export function buildSchedulePageWhere(
  currentUser: Pick<CurrentUser, 'id' | 'role'>,
  filters: ScheduleFilters = {},
): Prisma.ScheduleItemWhereInput {
  const bookingRequest: Prisma.BookingRequestWhereInput = {
    status: BookingStatus.SCHEDULED,
  };
  const where: Prisma.ScheduleItemWhereInput = { bookingRequest };

  if (!canAccessGlobalSchedule(currentUser)) {
    where.id = { in: [] };
  }

  return applyScheduleFiltersToWhere(where, filters);
}

/**
 * Adds schedule filter predicates to an existing visibility-safe where clause.
 *
 * @param where - Base ScheduleItem predicate containing role visibility rules.
 * @param filters - Optional filters parsed from the schedule URL.
 * @returns The same ScheduleItem predicate with filter conditions included.
 */
function applyScheduleFiltersToWhere(
  where: Prisma.ScheduleItemWhereInput,
  filters: ScheduleFilters,
): Prisma.ScheduleItemWhereInput {
  const dateRange = getScheduleDateRangeForFilter(filters.range);
  const andFilters: Prisma.ScheduleItemWhereInput[] = [];

  if (dateRange) {
    where.date = {
      gte: dateRange.start,
      lt: dateRange.end,
    };
  }

  if (filters.staffId) {
    andFilters.push({
      assignments: {
        some: {
          userId: filters.staffId,
        },
      },
    });
  }

  if (filters.unassignedOnly) {
    andFilters.push({
      assignments: {
        none: {},
      },
    });
  }

  if (filters.scheduleType) {
    andFilters.push(
      buildActivityTypeFilter(
        getActivityTypesForScheduleType(filters.scheduleType),
      ),
    );
  }

  if (filters.activityType) {
    andFilters.push(buildActivityTypeFilter([filters.activityType]));
  }

  if (andFilters.length > 0) {
    where.AND = andFilters;
  }

  return where;
}

/**
 * Builds a predicate that matches ScheduleItem activity type or child booking activities.
 *
 * @param activityTypes - Exact activity types that should remain visible.
 * @returns Prisma where input for activity matching across schedule and booking rows.
 */
function buildActivityTypeFilter(
  activityTypes: ReturnType<typeof getActivityTypesForScheduleType>,
): Prisma.ScheduleItemWhereInput {
  return {
    OR: [
      {
        activityType: {
          in: activityTypes,
        },
      },
      {
        bookingRequest: {
          activities: {
            some: {
              activityType: {
                in: activityTypes,
              },
            },
          },
        },
      },
    ],
  };
}

/**
 * Returns official scheduled bookings for the simple schedule page.
 *
 * This query reads ScheduleItem rows and requires the related BookingRequest to
 * have status `SCHEDULED`, intentionally excluding draft, pending approval,
 * needs-more-info, approved-but-unscheduled, and cancelled booking records. The
 * status filter also prevents stale ScheduleItem rows from appearing if a
 * booking is no longer official schedule material.
 *
 * @param currentUser - The authenticated user whose role scopes visibility.
 * @returns Schedule rows shaped for the grouped list UI.
 */
export async function getScheduledBookingsForSchedulePage(
  currentUser: CurrentUser,
): Promise<SchedulePageItem[]> {
  assertAuthorizedCapability(canAccessBookings(currentUser));
  const scheduleItems = await db.scheduleItem.findMany({
    ...schedulePageItemArgs,
    where: buildSchedulePageWhere(currentUser),
    orderBy: [{ date: 'asc' }, { timeSlot: 'asc' }, { createdAt: 'asc' }],
  });

  return scheduleItems.map(mapScheduleItemForSchedulePage);
}

/**
 * Returns official scheduled bookings mapped for the future schedule calendar UI.
 *
 * The query intentionally uses the same official schedule filter as the simple
 * list view: a row must be a ScheduleItem whose related BookingRequest has
 * status `SCHEDULED`. Draft, pending approval, needs-more-info, approved-only,
 * and cancelled bookings are excluded.
 *
 * @param currentUser - The authenticated user whose role scopes visibility.
 * @param filters - Optional schedule filters parsed from URL search params.
 * @returns Schedule rows mapped into feature-specific calendar event objects.
 */
export async function getScheduleItemsForCalendar(
  currentUser: CurrentUser,
  filters: ScheduleFilters = {},
): Promise<ScheduleCalendarEvent[]> {
  assertAuthorizedCapability(canAccessGlobalSchedule(currentUser));
  const where = buildSchedulePageWhere(currentUser, filters);
  const orderBy = [
    { date: 'asc' as const },
    { timeSlot: 'asc' as const },
    { createdAt: 'asc' as const },
  ];

  if (currentUser.role === UserRole.INSTRUCTOR) {
    const scheduleItems = await db.scheduleItem.findMany({
      ...instructorScheduleCalendarArgs,
      where,
      orderBy,
    });

    return scheduleItems.map(mapInstructorScheduleItemToCalendarEvent);
  }

  if (canManageAssignments(currentUser)) {
    const scheduleItems = await db.scheduleItem.findMany({
      ...scheduleManagementCalendarArgs,
      where,
      orderBy,
    });

    return scheduleItems.map(mapManagementScheduleItemToCalendarEvent);
  }

  const scheduleItems = await db.scheduleItem.findMany({
    ...scheduleViewerCalendarArgs,
    where,
    orderBy,
  });

  return scheduleItems.map(mapViewerScheduleItemToCalendarEvent);
}

/**
 * Returns official scheduled items assigned to the current staff user.
 *
 * The current user's id is always used as the assignment predicate, so callers
 * cannot request another instructor's personal assignment list.
 * Only `SCHEDULED` booking requests are included.
 *
 * @param currentUser - The authenticated user whose assignments are requested.
 * @returns Read-only assignment rows for the future My Assignments page.
 */
export async function getMyScheduleAssignments(
  currentUser: CurrentUser,
): Promise<MyScheduleAssignment[]> {
  assertAuthorizedCapability(canViewMyScheduleAssignments(currentUser));

  const scheduleItems = await db.scheduleItem.findMany({
    ...buildMyScheduleAssignmentArgs(currentUser.id),
    where: buildMyScheduleAssignmentsWhere(currentUser, {
      gte: getShopDateOnlyRange(new Date()).start,
    }),
    orderBy: scheduleAssignmentOrderBy,
  });

  return scheduleItems.map(mapScheduleItemToMyScheduleAssignment);
}

/**
 * Returns a bounded staff briefing for the current user's personal assignments.
 *
 * The briefing separates today and tomorrow from future work, excludes past
 * assignments, and caps the upcoming table so the page remains scalable for
 * instructors with many future scheduled activities.
 *
 * @param currentUser - The authenticated instructor.
 * @returns Date-bucketed assignments plus summary counts for the briefing UI.
 */
export async function getMyScheduleAssignmentBriefing(
  currentUser: CurrentUser,
): Promise<MyScheduleAssignmentBriefing> {
  assertAuthorizedCapability(canViewMyScheduleAssignments(currentUser));

  const todayRange = getShopDateOnlyRange(new Date());
  const tomorrowRange = getShopDateOnlyRange(new Date(), 1);
  const upcomingDateFilter: Prisma.DateTimeFilter<'ScheduleItem'> = {
    gte: tomorrowRange.end,
  };
  const assignmentArgs = buildMyScheduleAssignmentArgs(currentUser.id);

  const [
    todayScheduleItems,
    tomorrowScheduleItems,
    upcomingScheduleItems,
    upcomingCount,
  ] = await Promise.all([
    db.scheduleItem.findMany({
      ...assignmentArgs,
      where: buildMyScheduleAssignmentsWhere(currentUser, {
        gte: todayRange.start,
        lt: todayRange.end,
      }),
      orderBy: scheduleAssignmentOrderBy,
    }),
    db.scheduleItem.findMany({
      ...assignmentArgs,
      where: buildMyScheduleAssignmentsWhere(currentUser, {
        gte: tomorrowRange.start,
        lt: tomorrowRange.end,
      }),
      orderBy: scheduleAssignmentOrderBy,
    }),
    db.scheduleItem.findMany({
      ...assignmentArgs,
      where: buildMyScheduleAssignmentsWhere(currentUser, upcomingDateFilter),
      orderBy: scheduleAssignmentOrderBy,
      take: MY_ASSIGNMENTS_UPCOMING_LIMIT,
    }),
    db.scheduleItem.count({
      where: buildMyScheduleAssignmentsWhere(currentUser, upcomingDateFilter),
    }),
  ]);

  const todayAssignments = mapScheduleItemsToMyScheduleAssignments(todayScheduleItems);
  const tomorrowAssignments =
    mapScheduleItemsToMyScheduleAssignments(tomorrowScheduleItems);
  const upcomingAssignments =
    mapScheduleItemsToMyScheduleAssignments(upcomingScheduleItems);
  const nextAssignment =
    todayAssignments[0] ?? tomorrowAssignments[0] ?? upcomingAssignments[0] ?? null;

  return {
    todayAssignments,
    tomorrowAssignments,
    upcomingAssignments,
    upcomingLimit: MY_ASSIGNMENTS_UPCOMING_LIMIT,
    summary: {
      todayCount: todayAssignments.length,
      tomorrowCount: tomorrowAssignments.length,
      upcomingCount,
      nextAssignment: nextAssignment
        ? {
            date: nextAssignment.date,
            activitySummary: nextAssignment.activitySummary,
          }
        : null,
    },
  };
}

/**
 * Builds the visibility-safe predicate for the current user's assignments.
 *
 * @param currentUser - The authenticated user whose assignment rows are requested.
 * @returns A ScheduleItem filter requiring scheduled bookings and current-user assignment.
 */
function buildMyScheduleAssignmentsWhere(
  currentUser: Pick<CurrentUser, 'id'>,
  date?: Prisma.DateTimeFilter<'ScheduleItem'>,
): Prisma.ScheduleItemWhereInput {
  return {
    bookingRequest: {
      status: BookingStatus.SCHEDULED,
    },
    ...(date ? { date } : {}),
    assignments: {
      some: {
        userId: currentUser.id,
      },
    },
  };
}
