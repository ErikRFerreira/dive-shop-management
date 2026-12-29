/**
 * Purpose: Prisma select projections and payload types for schedule queries.
 *
 * @module features/schedule/query-args
 */

import type { Prisma } from '@/generated/prisma/client';

export const schedulePageItemArgs = {
  select: {
    id: true,
    bookingRequestId: true,
    date: true,
    startTime: true,
    timeSlot: true,
    activityType: true,
    dayNumber: true,
    totalDays: true,
    scheduleNotes: true,
    createdAt: true,
    bookingActivity: {
      select: {
        id: true,
        activityType: true,
        specialtyCourse: true,
        requestedDate: true,
        requestedTime: true,
        requestedTimeSlot: true,
        notes: true,
      },
    },
    assignments: {
      select: {
        id: true,
        userId: true,
        role: true,
        revision: true,
        notes: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    },
    bookingRequest: {
      select: {
        id: true,
        status: true,
        createdById: true,
        source: true,
        referrerName: true,
        endAt: true,
        internalNotes: true,
        activities: {
          select: {
            id: true,
            activityType: true,
            specialtyCourse: true,
            requestedDate: true,
            requestedTime: true,
            requestedTimeSlot: true,
            notes: true,
            sortOrder: true,
          },
          orderBy: {
            sortOrder: 'asc',
          },
        },
        customers: {
          select: {
            role: true,
            participationStatus: true,
            hotelAtBooking: true,
            createdAt: true,
            customer: {
              select: {
                fullName: true,
                chineseName: true,
                firstName: true,
                lastName: true,
                hotel: true,
              },
            },
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    },
  },
} satisfies Prisma.ScheduleItemDefaultArgs;

export type ScheduleItemForSchedulePage = Prisma.ScheduleItemGetPayload<
  typeof schedulePageItemArgs
>;

const scheduleCalendarCustomerSelect = {
  role: true,
  participationStatus: true,
  hotelAtBooking: true,
  customer: {
    select: {
      fullName: true,
      chineseName: true,
      firstName: true,
      lastName: true,
      hotel: true,
    },
  },
} satisfies Prisma.BookingCustomerSelect;

const scheduleCalendarActivitySelect = {
  activityType: true,
  specialtyCourse: true,
} satisfies Prisma.BookingActivitySelect;

export const instructorScheduleCalendarArgs = {
  select: {
    id: true,
    date: true,
    timeSlot: true,
    activityType: true,
    dayNumber: true,
    totalDays: true,
    scheduleNotes: true,
    bookingActivity: {
      select: {
        activityType: true,
        specialtyCourse: true,
      },
    },
    assignments: {
      select: {
        role: true,
        user: {
          select: {
            name: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    },
    bookingRequest: {
      select: {
        activities: {
          select: scheduleCalendarActivitySelect,
          orderBy: {
            sortOrder: 'asc',
          },
        },
        customers: {
          select: scheduleCalendarCustomerSelect,
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    },
  },
} satisfies Prisma.ScheduleItemDefaultArgs;

export const scheduleViewerCalendarArgs = {
  select: {
    ...instructorScheduleCalendarArgs.select,
    bookingRequest: {
      select: {
        id: true,
        source: true,
        referrerName: true,
        internalNotes: true,
        activities: {
          select: scheduleCalendarActivitySelect,
          orderBy: {
            sortOrder: 'asc',
          },
        },
        customers: {
          select: scheduleCalendarCustomerSelect,
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    },
  },
} satisfies Prisma.ScheduleItemDefaultArgs;

export const scheduleManagementCalendarArgs = {
  select: {
    ...scheduleViewerCalendarArgs.select,
    assignments: schedulePageItemArgs.select.assignments,
  },
} satisfies Prisma.ScheduleItemDefaultArgs;

export type InstructorScheduleCalendarRecord = Prisma.ScheduleItemGetPayload<
  typeof instructorScheduleCalendarArgs
>;
export type ScheduleViewerCalendarRecord = Prisma.ScheduleItemGetPayload<
  typeof scheduleViewerCalendarArgs
>;
export type ScheduleManagementCalendarRecord = Prisma.ScheduleItemGetPayload<
  typeof scheduleManagementCalendarArgs
>;

/** Builds the personal-assignment projection with only the current assignment role. */
export function buildMyScheduleAssignmentArgs(currentUserId: string) {
  return {
    select: {
      id: true,
      date: true,
      timeSlot: true,
      activityType: true,
      dayNumber: true,
      totalDays: true,
      scheduleNotes: true,
      bookingActivity: {
        select: {
          activityType: true,
          specialtyCourse: true,
        },
      },
      assignments: {
        where: {
          userId: currentUserId,
        },
        select: {
          role: true,
        },
        take: 1,
      },
      bookingRequest: {
        select: {
          activities: {
            select: {
              activityType: true,
              specialtyCourse: true,
            },
            orderBy: {
              sortOrder: 'asc',
            },
          },
          customers: {
            select: {
              role: true,
              participationStatus: true,
              hotelAtBooking: true,
              customer: {
                select: {
                  fullName: true,
                  chineseName: true,
                  firstName: true,
                  lastName: true,
                  hotel: true,
                },
              },
            },
            orderBy: {
              createdAt: 'asc',
            },
          },
        },
      },
    },
  } satisfies Prisma.ScheduleItemDefaultArgs;
}

export type ScheduleItemForMyAssignments = Prisma.ScheduleItemGetPayload<
  ReturnType<typeof buildMyScheduleAssignmentArgs>
>;
