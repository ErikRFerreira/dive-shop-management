import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { BookingFilterCounts } from '@/features/bookings/types';
import { BookingStatus, UserRole } from '@/generated/prisma/enums';

const mocks = vi.hoisted(() => ({
  bookingRequestCount: vi.fn(),
  bookingRequestGroupBy: vi.fn(),
  bookingRequestFindMany: vi.fn(),
}));

vi.mock('server-only', () => ({}));

vi.mock('@/lib/db', () => ({
  db: {
    bookingRequest: {
      count: mocks.bookingRequestCount,
      groupBy: mocks.bookingRequestGroupBy,
      findMany: mocks.bookingRequestFindMany,
    },
  },
}));

import {
  getBookingRequests,
  parseBookingStatusFilter,
} from '@/features/bookings/queries';

const adminUser = {
  id: 'admin-1',
  name: 'Admin User',
  email: 'admin@example.test',
  role: UserRole.ADMIN,
};

const emptyFilterCounts = {
  all: 0,
  byStatus: {
    [BookingStatus.DRAFT]: 0,
    [BookingStatus.PENDING_APPROVAL]: 0,
    [BookingStatus.NEEDS_MORE_INFO]: 0,
    [BookingStatus.SCHEDULED]: 0,
    [BookingStatus.CANCELLED]: 0,
  },
  unassigned: 0,
} satisfies BookingFilterCounts;

beforeEach(() => {
  mocks.bookingRequestCount.mockReset().mockResolvedValue(0);
  mocks.bookingRequestGroupBy.mockReset().mockResolvedValue([]);
  mocks.bookingRequestFindMany.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Ensures unauthorized roles cannot fetch either rows or filter counts. */
test('rejects instructor booking queries before Prisma access', async () => {
  await expect(
    getBookingRequests(
      { ...adminUser, id: 'instructor-1', role: UserRole.INSTRUCTOR },
      undefined,
      undefined,
      { page: 1, pageSize: 10 },
    ),
  ).rejects.toMatchObject({ name: 'AuthorizationError' });

  expect(mocks.bookingRequestCount).not.toHaveBeenCalled();
  expect(mocks.bookingRequestGroupBy).not.toHaveBeenCalled();
  expect(mocks.bookingRequestFindMany).not.toHaveBeenCalled();
});

/** Verifies that Scheduled filters counts and rows within Customer Service's scope. */
test('filters Scheduled bookings by status and ownership without requiring assignments', async () => {
  const currentUser = {
    ...adminUser,
    id: 'cs-1',
    role: UserRole.CUSTOMER_SERVICE,
  };
  const where = {
    status: BookingStatus.SCHEDULED,
    createdById: currentUser.id,
  };
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 2),
    bookingStatusGroup(BookingStatus.SCHEDULED, 11),
  ]);
  mocks.bookingRequestCount.mockResolvedValue(3);
  mocks.bookingRequestFindMany.mockResolvedValue([]);

  const { filterCounts, pagination } = await getBookingRequests(
    currentUser,
    parseBookingStatusFilter('SCHEDULED'),
    undefined,
    { page: 2, pageSize: 10 },
    'newest-created',
  );

  expect(filterCounts).toEqual({
    all: 13,
    byStatus: {
      ...emptyFilterCounts.byStatus,
      [BookingStatus.DRAFT]: 2,
      [BookingStatus.SCHEDULED]: 11,
    },
    unassigned: 3,
  });
  expect(pagination.totalCount).toBe(filterCounts.byStatus[BookingStatus.SCHEDULED]);
  expect(mocks.bookingRequestGroupBy).toHaveBeenCalledWith({
    by: ['status'],
    where: { createdById: currentUser.id },
    _count: { _all: true },
  });
  expect(mocks.bookingRequestCount).toHaveBeenCalledWith({
    where: {
      ...where,
      scheduleItems: { some: {}, none: { assignments: { some: {} } } },
    },
  });
  expect(mocks.bookingRequestFindMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    }),
  );
});

/**
 * Verifies that the unassigned operational queue uses schedule assignments,
 * not a BookingStatus value.
 */
test('queries scheduled bookings with schedule items that have no assignments', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.SCHEDULED, 30),
  ]);
  mocks.bookingRequestCount.mockResolvedValue(26);
  mocks.bookingRequestFindMany.mockResolvedValue([]);

  await expect(
    getBookingRequests(adminUser, undefined, 'unassigned', {
      page: 2,
      pageSize: 10,
    }),
  ).resolves.toEqual({
    bookings: [],
    filterCounts: {
      all: 30,
      byStatus: {
        ...emptyFilterCounts.byStatus,
        [BookingStatus.SCHEDULED]: 30,
      },
      unassigned: 26,
    },
    pagination: {
      totalCount: 26,
      page: 2,
      pageSize: 10,
      totalPages: 3,
    },
  });

  expect(mocks.bookingRequestCount).toHaveBeenCalledWith({
    where: {
      status: BookingStatus.SCHEDULED,
      scheduleItems: {
        some: {},
        none: {
          assignments: {
            some: {},
          },
        },
      },
    },
  });

  expect(mocks.bookingRequestFindMany).toHaveBeenCalledWith(
    expect.objectContaining({
      include: expect.objectContaining({
        scheduleItems: {
          select: {
            id: true,
            date: true,
            startTime: true,
            timeSlot: true,
            dayNumber: true,
            totalDays: true,
            bookingActivityId: true,
            activityType: true,
            assignments: {
              select: {
                id: true,
                userId: true,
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
          },
          orderBy: [
            { date: 'asc' },
            { dayNumber: 'asc' },
            { createdAt: 'asc' },
          ],
        },
      }),
      where: {
        status: BookingStatus.SCHEDULED,
        scheduleItems: {
          some: {},
          none: {
            assignments: {
              some: {},
            },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    }),
  );
});

/** Counts compatibility statuses toward All and supplies zeroes for empty chips. */
test('includes legacy approved bookings in the All total', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 1),
    bookingStatusGroup(BookingStatus.APPROVED, 2),
  ]);
  mocks.bookingRequestFindMany.mockResolvedValue([]);

  const { filterCounts, pagination } = await getBookingRequests(adminUser);

  expect(filterCounts).toEqual({
    ...emptyFilterCounts,
    all: 3,
    byStatus: { ...emptyFilterCounts.byStatus, [BookingStatus.DRAFT]: 1 },
  });
  expect(pagination.totalCount).toBe(filterCounts.all);
  expect(mocks.bookingRequestGroupBy).toHaveBeenCalledWith({
    by: ['status'],
    where: {},
    _count: { _all: true },
  });
});

/** Verifies that newest-created uses createdAt ordering with a stable tie breaker. */
test('sorts booking requests by newest created when requested', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 1),
  ]);
  mocks.bookingRequestFindMany.mockResolvedValue([]);

  await getBookingRequests(
    adminUser,
    undefined,
    undefined,
    {
      page: 1,
      pageSize: 10,
    },
    'newest-created',
  );

  expect(mocks.bookingRequestFindMany).toHaveBeenCalledWith(
    expect.objectContaining({
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 10,
    }),
  );
});

/** Verifies activity-date sorting across scheduled, requested, and undated bookings. */
test('sorts booking requests by operational activity date', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-10T01:00:00.000Z'));

  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 5),
    bookingStatusGroup(BookingStatus.SCHEDULED, 1),
  ]);
  mocks.bookingRequestFindMany
    .mockResolvedValueOnce([
      {
        id: 'undated-booking',
        requestedDate: null,
        scheduleItems: [],
        activities: [{ requestedDate: null }],
      },
      {
        id: 'scheduled-booking',
        requestedDate: null,
        scheduleItems: [{ date: new Date('2026-07-20T00:00:00.000Z') }],
        activities: [{ requestedDate: new Date('2026-07-01T00:00:00.000Z') }],
      },
      {
        id: 'activity-booking',
        requestedDate: null,
        scheduleItems: [],
        activities: [{ requestedDate: new Date('2026-07-12T00:00:00.000Z') }],
      },
      {
        id: 'today-legacy-booking',
        requestedDate: new Date('2026-07-10T00:00:00.000Z'),
        scheduleItems: [],
        activities: [{ requestedDate: null }],
      },
      {
        id: 'older-past-booking',
        requestedDate: null,
        scheduleItems: [],
        activities: [{ requestedDate: new Date('2026-06-01T00:00:00.000Z') }],
      },
      {
        id: 'recent-past-booking',
        requestedDate: null,
        scheduleItems: [],
        activities: [{ requestedDate: new Date('2026-07-09T00:00:00.000Z') }],
      },
    ])
    .mockResolvedValueOnce([
      bookingListRecord('undated-booking'),
      bookingListRecord('scheduled-booking'),
      bookingListRecord('today-legacy-booking'),
      bookingListRecord('activity-booking'),
      bookingListRecord('older-past-booking'),
      bookingListRecord('recent-past-booking'),
    ]);

  await expect(
    getBookingRequests(
      adminUser,
      undefined,
      undefined,
      {
        page: 1,
        pageSize: 10,
      },
      'activity-date',
    ),
  ).resolves.toMatchObject({
    bookings: [
      { id: 'today-legacy-booking' },
      { id: 'activity-booking' },
      { id: 'scheduled-booking' },
      { id: 'undated-booking' },
      { id: 'recent-past-booking' },
      { id: 'older-past-booking' },
    ],
  });

  expect(mocks.bookingRequestFindMany).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      select: {
        id: true,
        requestedDate: true,
        scheduleItems: {
          select: {
            date: true,
          },
          orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        },
        activities: {
          select: {
            requestedDate: true,
          },
        },
      },
      where: {},
    }),
  );
  expect(mocks.bookingRequestFindMany).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      where: {
        AND: [
          {},
          {
            id: {
              in: [
                'today-legacy-booking',
                'activity-booking',
                'scheduled-booking',
                'undated-booking',
                'recent-past-booking',
                'older-past-booking',
              ],
            },
          },
        ],
      },
    }),
  );
});

/** Verifies that activity-date sorting keeps status filters in both query phases. */
test('preserves booking filters when sorting by operational activity date', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 1),
  ]);
  mocks.bookingRequestFindMany
    .mockResolvedValueOnce([
      {
        id: 'draft-booking',
        requestedDate: null,
        scheduleItems: [],
        activities: [{ requestedDate: new Date('2026-07-12T00:00:00.000Z') }],
      },
    ])
    .mockResolvedValueOnce([bookingListRecord('draft-booking')]);

  await getBookingRequests(
    adminUser,
    BookingStatus.DRAFT,
    undefined,
    {
      page: 1,
      pageSize: 10,
    },
    'activity-date',
  );

  expect(mocks.bookingRequestFindMany).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      where: {
        status: BookingStatus.DRAFT,
      },
    }),
  );
  expect(mocks.bookingRequestFindMany).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      where: {
        AND: [
          {
            status: BookingStatus.DRAFT,
          },
          {
            id: {
              in: ['draft-booking'],
            },
          },
        ],
      },
    }),
  );
});

/** Verifies that out-of-range booking pages use the last available page. */
test('clamps requested booking pages to the last page', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 23),
  ]);
  mocks.bookingRequestFindMany.mockResolvedValue([]);

  await expect(
    getBookingRequests(adminUser, BookingStatus.DRAFT, undefined, {
      page: 9,
      pageSize: 10,
    }),
  ).resolves.toMatchObject({
    bookings: [],
    pagination: {
      totalCount: 23,
      page: 3,
      pageSize: 10,
      totalPages: 3,
    },
  });

  expect(mocks.bookingRequestFindMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        status: BookingStatus.DRAFT,
      },
      skip: 20,
      take: 10,
    }),
  );
});

/** Keeps counts for other filters when an empty selection skips the row fetch. */
test('returns an empty page and keeps other filter counts when no bookings match', async () => {
  mocks.bookingRequestGroupBy.mockResolvedValue([
    bookingStatusGroup(BookingStatus.DRAFT, 1),
  ]);

  await expect(
    getBookingRequests(adminUser, BookingStatus.CANCELLED, undefined, {
      page: 3,
      pageSize: 10,
    }),
  ).resolves.toEqual({
    bookings: [],
    filterCounts: {
      ...emptyFilterCounts,
      all: 1,
      byStatus: { ...emptyFilterCounts.byStatus, [BookingStatus.DRAFT]: 1 },
    },
    pagination: {
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 0,
    },
  });

  expect(mocks.bookingRequestFindMany).not.toHaveBeenCalled();
});

/**
 * Builds one status bucket from Prisma's grouped booking counts.
 *
 * @param status - The status shared by bookings in the bucket.
 * @param count - Number of bookings in the bucket.
 * @returns A grouped-count row for the mocked query.
 */
function bookingStatusGroup(status: BookingStatus, count: number) {
  return { status, _count: { _all: count } };
}

/**
 * Builds the minimum hydrated booking row needed by booking list query tests.
 *
 * @param id - Booking request ID for the mocked hydrated record.
 * @returns Hydrated booking row with empty relation arrays.
 */
function bookingListRecord(id: string) {
  const timestamp = new Date('2026-07-01T00:00:00.000Z');

  return {
    id,
    customers: [],
    scheduleItems: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
