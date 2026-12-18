import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cancelBooking: vi.fn(),
}));

vi.mock('@/features/bookings/actions', () => ({
  cancelBooking: mocks.cancelBooking,
}));

import type {
  BookingListItem,
  BookingListPagination,
  BookingQueueFilter,
  BookingSort,
  BookingStatusFilter,
} from '@/features/bookings/queries';
import {
  ActivityType,
  BookingCustomerRole,
  BookingParticipantStatus,
  BookingStatus,
  BookingSource,
  ScheduleTimeSlot,
  UserRole,
} from '@/generated/prisma/enums';
import { BookingList } from './booking-list';
import { BookingListPendingSkeleton } from './list/booking-list-loading';

afterEach(() => {
  cleanup();
});

/**
 * Builds a booking list item for table rendering tests.
 *
 * @param overrides - Booking fields to override for a scenario.
 * @returns Booking list data matching the component contract.
 */
function booking(overrides: Partial<BookingListItem> = {}): BookingListItem {
  const createdAt = new Date('2026-07-01T08:00:00.000Z');
  const primaryCustomer = {
    id: 'customer-1',
    fullName: 'Maria Santos',
    firstName: null,
    lastName: null,
    chineseName: null,
    weChatId: null,
    whatsAppNumber: null,
    email: 'maria@example.test',
    phone: null,
    hotel: 'Customer Profile Hotel',
    preferredLanguage: null,
    notes: null,
    createdAt,
    updatedAt: createdAt,
  };

  return {
    id: 'booking-1',
    status: BookingStatus.SCHEDULED,
    activityType: ActivityType.FUN_DIVE,
    specialtyCourse: null,
    source: BookingSource.WHATSAPP,
    requestedDate: new Date('2026-07-14T00:00:00.000Z'),
    requestedTime: '08:00',
    requestedTimeSlot: ScheduleTimeSlot.AM,
    numberOfPeople: 2,
    referrerName: null,
    startAt: null,
    endAt: null,
    notes: null,
    internalNotes: null,
    adminNotes: null,
    needsMoreInfoReason: null,
    createdById: 'cs-1',
    createdBy: {
      id: 'cs-1',
      name: 'Casey Service',
    },
    activities: [
      {
        id: 'activity-1',
        bookingRequestId: 'booking-1',
        activityType: ActivityType.FUN_DIVE,
        specialtyCourse: null,
        requestedDate: new Date('2026-07-14T00:00:00.000Z'),
        requestedTime: '08:00',
        requestedTimeSlot: ScheduleTimeSlot.AM,
        notes: null,
        sortOrder: 0,
        createdAt,
        updatedAt: createdAt,
      },
    ],
    customers: [
      {
        bookingRequestId: 'booking-1',
        customerId: 'customer-1',
        role: BookingCustomerRole.PRIMARY_CONTACT,
        participationStatus: BookingParticipantStatus.ACTIVE,
        hotelAtBooking: 'Booking Hotel',
        equipmentNeeded: null,
        notes: null,
        certificationAgency: null,
        certificationLevel: null,
        lastDiveAt: null,
        heightCm: null,
        weightKg: null,
        shoeSize: null,
        divesLogged: null,
        createdAt,
        updatedAt: createdAt,
        customer: primaryCustomer,
      },
    ],
    deposits: [],
    scheduleItem: {
      id: 'schedule-1',
      date: new Date('2026-07-15T00:00:00.000Z'),
      startTime: '13:00',
      timeSlot: ScheduleTimeSlot.PM,
      assignments: [
        {
          id: 'assignment-1',
          user: {
            name: 'Inez Instructor',
          },
        },
      ],
    },
    createdAt,
    updatedAt: createdAt,
    displayCustomer: primaryCustomer,
    activeParticipantCount: 1,
    ...overrides,
  } as BookingListItem;
}

type RenderBookingListOptions = {
  currentUser?: {
    id: string;
    role: UserRole;
  };
  pagination?: BookingListPagination;
  selectedQueue?: BookingQueueFilter;
  selectedSort?: BookingSort;
  selectedStatus?: BookingStatusFilter;
};

/**
 * Renders the booking list with an admin user so row actions are visible.
 *
 * @param bookings - Booking rows to render.
 * @param options - Optional pagination metadata and active filters.
 * @returns React Testing Library render result.
 */
function renderBookingList(
  bookings: BookingListItem[],
  options: RenderBookingListOptions = {},
) {
  const pagination = options.pagination ?? {
    totalCount: bookings.length,
    page: 1,
    pageSize: 10,
    totalPages: Math.ceil(bookings.length / 10),
  };

  return render(
    <BookingList
      bookings={bookings}
      currentUser={
        options.currentUser ?? { id: 'admin-1', role: UserRole.ADMIN }
      }
      pagination={pagination}
      selectedQueue={options.selectedQueue}
      selectedSort={options.selectedSort ?? 'recently-updated'}
      selectedStatus={options.selectedStatus}
    />,
  );
}

/**
 * Creates a promise that intentionally remains unresolved for pending UI tests.
 *
 * @returns A never-resolving promise for mocked workflow server actions.
 */
function pendingPromise() {
  return new Promise(() => {});
}

/**
 * Opens the row action menu using the pointer event Radix dropdowns listen for.
 *
 * @param bookingId - Booking request ID included in the trigger label.
 */
function openRowActions(bookingId = 'booking-1') {
  fireEvent.pointerDown(
    screen.getByRole('button', {
      name: `Open actions for booking ${bookingId}`,
    }),
    {
      button: 0,
      ctrlKey: false,
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cancelBooking.mockResolvedValue({});
});

test('renders assigned staff names without exposing emails', () => {
  renderBookingList([
    booking({
      scheduleItem: {
        id: 'schedule-1',
        date: new Date('2026-07-15T00:00:00.000Z'),
        startTime: '13:00',
        timeSlot: ScheduleTimeSlot.PM,
        assignments: [
          { id: 'assignment-1', user: { name: 'Inez Instructor' } },
          { id: 'assignment-2', user: { name: 'Dina Divemaster' } },
        ],
      },
    }),
  ]);

  expect(screen.getByText('Inez Instructor')).not.toBeNull();
  expect(screen.getByText('Dina Divemaster')).not.toBeNull();
  expect(screen.queryByText('Inez Instructor, Dina Divemaster')).toBeNull();
  expect(screen.queryByText('inez@example.test')).toBeNull();
  expect(screen.queryByText('dina@example.test')).toBeNull();
});

test('renders each compact booking row as a labeled responsive card', () => {
  renderBookingList([booking()]);

  const action = screen.getByRole('button', {
    name: 'Open actions for booking booking-1',
  });
  const row = action.closest('tr');
  const tableHeader = screen
    .getByRole('table')
    .querySelector('[data-slot="table-header"]');

  expect(row).not.toBeNull();
  expect(tableHeader).not.toBeNull();
  expect(row?.classList.contains('grid')).toBe(true);
  expect(row?.classList.contains('xl:table-row')).toBe(true);
  expect(tableHeader?.classList.contains('hidden')).toBe(true);
  expect(within(row!).getByText('Booking')).not.toBeNull();
  expect(within(row!).getByText('Activity / Schedule')).not.toBeNull();
  expect(within(row!).getByText('Staff')).not.toBeNull();
  expect(within(row!).getByText('Updated')).not.toBeNull();
  expect(
    screen.getAllByRole('button', {
      name: 'Open actions for booking booking-1',
    }),
  ).toHaveLength(1);
});

test('flags only partially staffed bookings and counts slots independently of staff names', () => {
  const staffed = booking().scheduleItem!;
  const second = { ...staffed, id: 'schedule-2' };
  const empty = { ...staffed, id: 'schedule-3', assignments: [] };

  renderBookingList([
    booking({ scheduleItems: [staffed, second, empty] }),
    booking({ id: 'fully-staffed', scheduleItems: [staffed, second] }),
    booking({
      id: 'no-staff',
      scheduleItem: empty,
      scheduleItems: [empty, { ...empty, id: 'schedule-4' }],
    }),
  ]);

  const staffCell = screen.getByText('1 of 3 slots unassigned').closest('td');
  expect(within(staffCell!).getByText('Inez Instructor')).not.toBeNull();
  expect(screen.getAllByText(/slots unassigned/)).toHaveLength(1);
  expect(screen.getByText('Unassigned')).not.toBeNull();
});

test('renders staff state for unassigned and unscheduled bookings', () => {
  renderBookingList([
    booking({
      id: 'booking-unassigned',
      scheduleItem: {
        id: 'schedule-1',
        date: new Date('2026-07-15T00:00:00.000Z'),
        startTime: '13:00',
        timeSlot: ScheduleTimeSlot.PM,
        assignments: [],
      },
    }),
    booking({
      id: 'booking-unscheduled',
      status: BookingStatus.APPROVED,
      scheduleItem: null,
    }),
  ]);

  expect(screen.getByText('Unassigned')).not.toBeNull();
  const unscheduledRow = screen
    .getByRole('button', {
      name: 'Open actions for booking booking-unscheduled',
    })
    .closest('tr');

  expect(unscheduledRow).not.toBeNull();
  expect(within(unscheduledRow!).getByText('\u2014')).not.toBeNull();
});

test('shows the latest Needs More Info request as compact activity metadata', () => {
  renderBookingList([
    booking({
      status: BookingStatus.NEEDS_MORE_INFO,
      needsMoreInfoReason: ' Add phone number or WhatsApp before resubmitting. ',
    }),
  ]);

  const request = screen.getByText(
    'Add phone number or WhatsApp before resubmitting.',
  );

  expect(screen.getByText('Needs more info:')).not.toBeNull();
  expect(request.getAttribute('title')).toBe(
    'Add phone number or WhatsApp before resubmitting.',
  );
});

test('prefers the dedicated Needs More Info reason over legacy admin notes', () => {
  renderBookingList([
    booking({
      status: BookingStatus.NEEDS_MORE_INFO,
      needsMoreInfoReason: 'Confirm the primary contact phone number.',
      adminNotes: 'Legacy review note.',
    }),
  ]);

  expect(
    screen.getByText('Confirm the primary contact phone number.'),
  ).not.toBeNull();
  expect(screen.queryByText('Legacy review note.')).toBeNull();
});

test('falls back to legacy admin notes for Needs More Info bookings', () => {
  renderBookingList([
    booking({
      status: BookingStatus.NEEDS_MORE_INFO,
      needsMoreInfoReason: '   ',
      adminNotes: ' Add the missing certification details. ',
    }),
  ]);

  expect(
    screen.getByText('Add the missing certification details.'),
  ).not.toBeNull();
});

test('shows an explicit fallback when a Needs More Info booking has no note', () => {
  renderBookingList([
    booking({
      status: BookingStatus.NEEDS_MORE_INFO,
      needsMoreInfoReason: null,
      adminNotes: '   ',
    }),
  ]);

  expect(screen.getByText('No admin note provided.')).not.toBeNull();
});

test('hides Needs More Info metadata for every other booking status', () => {
  renderBookingList([
    booking({
      status: BookingStatus.PENDING_APPROVAL,
      needsMoreInfoReason: 'This request belongs to an earlier review.',
      adminNotes: 'Legacy review note.',
    }),
  ]);

  expect(screen.queryByText('Needs more info:')).toBeNull();
  expect(
    screen.queryByText('This request belongs to an earlier review.'),
  ).toBeNull();
  expect(screen.queryByText('Legacy review note.')).toBeNull();
});

test('renders every customer, activity, safe fallback, schedule, hotel, and row actions', () => {
  const createdAt = new Date('2026-07-01T08:00:00.000Z');
  const participantCustomer = {
    id: 'customer-2',
    fullName: 'Lina Chen',
    firstName: null,
    lastName: null,
    chineseName: null,
    weChatId: null,
    whatsAppNumber: null,
    email: null,
    phone: null,
    hotel: null,
    preferredLanguage: null,
    notes: null,
    createdAt,
    updatedAt: createdAt,
  };
  const unnamedCustomer = {
    ...participantCustomer,
    id: 'customer-3',
    fullName: null,
  };

  renderBookingList([
    booking({
      customers: [
        ...(booking().customers ?? []),
        {
          bookingRequestId: 'booking-1',
          customerId: 'customer-2',
          role: BookingCustomerRole.PARTICIPANT,
          participationStatus: BookingParticipantStatus.ACTIVE,
          hotelAtBooking: null,
          equipmentNeeded: null,
          notes: null,
          certificationAgency: null,
          certificationLevel: null,
          lastDiveAt: null,
          heightCm: null,
          weightKg: null,
          shoeSize: null,
          divesLogged: null,
          createdAt,
          updatedAt: createdAt,
          customer: participantCustomer,
        },
      ],
      activeParticipantCount: 2,
      activities: [
        ...(booking().activities ?? []),
        {
          id: 'activity-2',
          bookingRequestId: 'booking-1',
          activityType: ActivityType.OPEN_WATER_COURSE,
          specialtyCourse: null,
          requestedDate: new Date('2026-07-15T00:00:00.000Z'),
          requestedTime: '13:00',
          requestedTimeSlot: ScheduleTimeSlot.PM,
          notes: null,
          sortOrder: 1,
          createdAt,
          updatedAt: createdAt,
        },
      ],
    }),
    booking({
      id: 'booking-missing-customer',
      displayCustomer: unnamedCustomer,
      customers: [
        {
          bookingRequestId: 'booking-missing-customer',
          customerId: 'customer-3',
          role: BookingCustomerRole.PRIMARY_CONTACT,
          participationStatus: BookingParticipantStatus.ACTIVE,
          hotelAtBooking: null,
          equipmentNeeded: null,
          notes: null,
          certificationAgency: null,
          certificationLevel: null,
          lastDiveAt: null,
          heightCm: null,
          weightKg: null,
          shoeSize: null,
          divesLogged: null,
          createdAt,
          updatedAt: createdAt,
          customer: unnamedCustomer,
        },
      ],
      requestedDate: new Date('2026-07-16T00:00:00.000Z'),
      requestedTime: null,
      requestedTimeSlot: ScheduleTimeSlot.TBD,
      scheduleItem: null,
    }),
  ]);

  expect(screen.getByText('Maria Santos')).not.toBeNull();
  expect(screen.getByText('Lina Chen')).not.toBeNull();
  expect(screen.queryByText('Maria Santos + 1 more')).toBeNull();
  const primaryBookingRow = screen
    .getByRole('button', { name: 'Open actions for booking booking-1' })
    .closest('tr');

  expect(primaryBookingRow).not.toBeNull();
  expect(within(primaryBookingRow!).getByText('Fun Dive')).not.toBeNull();
  expect(screen.getByText('Open Water Course')).not.toBeNull();
  expect(screen.queryByText('Fun Dive + Open Water Course')).toBeNull();
  expect(screen.getByText('Unnamed customer')).not.toBeNull();
  expect(screen.getByText('15 Jul 2026 \u00b7 PM')).not.toBeNull();
  expect(screen.getByText('16 Jul 2026 \u00b7 TBD')).not.toBeNull();
  expect(screen.getByText('Hotel: Booking Hotel')).not.toBeNull();
  expect(
    screen.getAllByRole('button', { name: /Open actions for booking/ }).length,
  ).toBeGreaterThan(0);
});

test('shows only active participants in compact booking rows', () => {
  const createdAt = new Date('2026-07-01T08:00:00.000Z');
  const inactiveCustomer = {
    id: 'customer-inactive',
    fullName: 'Dropped Diver',
    firstName: null,
    lastName: null,
    chineseName: null,
    weChatId: null,
    whatsAppNumber: null,
    email: null,
    phone: null,
    hotel: 'Inactive Hotel',
    preferredLanguage: null,
    notes: null,
    createdAt,
    updatedAt: createdAt,
  };

  renderBookingList([
    booking({
      customers: [
        ...booking().customers,
        {
          bookingRequestId: 'booking-1',
          customerId: 'customer-inactive',
          role: BookingCustomerRole.PARTICIPANT,
          participationStatus: BookingParticipantStatus.DROPPED_OUT,
          hotelAtBooking: 'Inactive Booking Hotel',
          equipmentNeeded: null,
          notes: null,
          certificationAgency: null,
          certificationLevel: null,
          lastDiveAt: null,
          heightCm: null,
          weightKg: null,
          shoeSize: null,
          divesLogged: null,
          createdAt,
          updatedAt: createdAt,
          customer: inactiveCustomer,
        },
      ],
      activeParticipantCount: 1,
    }),
  ]);

  expect(screen.getByText('Maria Santos')).not.toBeNull();
  expect(screen.getByText('Active participants: 1')).not.toBeNull();
  expect(screen.queryByText('Dropped Diver')).toBeNull();
  expect(screen.queryByText('Hotel: Inactive Booking Hotel')).toBeNull();
});

test('shows scheduled cancellation for admin users in row actions', async () => {
  renderBookingList([booking()]);

  openRowActions();

  expect(await screen.findByText('View details')).not.toBeNull();
  expect(screen.getByText('Cancel booking')).not.toBeNull();
});

test('confirms scheduled cancellation from the row action menu', async () => {
  renderBookingList([booking()]);

  openRowActions();
  fireEvent.click(await screen.findByText('Cancel booking'));

  expect(await screen.findByText('Cancel scheduled booking?')).not.toBeNull();
  expect(
    screen.getByText(
      'This booking is already on the schedule. Cancelling it will remove it from active schedule views and assigned staff will no longer see it as active work.',
    ),
  ).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Keep booking' })).not.toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));

  expect(mocks.cancelBooking).toHaveBeenCalled();
});

test('shows pending copy while scheduled cancellation is submitting', async () => {
  mocks.cancelBooking.mockReturnValue(pendingPromise());
  renderBookingList([booking()]);

  openRowActions();
  fireEvent.click(await screen.findByText('Cancel booking'));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel booking' }));

  const pendingButton = await screen.findByRole('button', {
    name: 'Cancelling...',
  });

  expect(pendingButton.hasAttribute('disabled')).toBe(true);
  expect(mocks.cancelBooking).toHaveBeenCalledTimes(1);
});

test('hides scheduled cancellation from customer service row actions', async () => {
  renderBookingList([booking()], {
    currentUser: { id: 'cs-1', role: UserRole.CUSTOMER_SERVICE },
  });

  openRowActions();

  expect(await screen.findByText('View details')).not.toBeNull();
  expect(screen.queryByText('Cancel booking')).toBeNull();
});

test('falls back to customer profile hotel when booking-specific hotel is missing', () => {
  const row = booking();

  renderBookingList([
    booking({
      customers: row.customers.map((customer) => ({
        ...customer,
        hotelAtBooking: null,
      })),
    }),
  ]);

  const table = screen.getByRole('table');

  expect(
    within(table).getByText('Hotel: Customer Profile Hotel'),
  ).not.toBeNull();
});

test('renders booking count label without pagination for a single page', () => {
  renderBookingList([booking()], {
    pagination: {
      totalCount: 10,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    },
  });

  expect(screen.getByText('Showing 1 of 10 bookings')).not.toBeNull();
  expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();
});

test('renders pagination links that preserve a status filter', () => {
  renderBookingList([booking()], {
    pagination: {
      totalCount: 11,
      page: 1,
      pageSize: 10,
      totalPages: 2,
    },
    selectedStatus: BookingStatus.DRAFT,
  });

  expect(screen.getByText('Showing 1 of 11 bookings')).not.toBeNull();
  expect(
    screen.getByRole('navigation', { name: 'pagination' }),
  ).not.toBeNull();
  expect(screen.getByRole('link', { name: '2' }).getAttribute('href')).toBe(
    '/bookings?status=DRAFT&sort=recently-updated&page=2&pageSize=10',
  );
  expect(
    screen.getByRole('link', { name: 'Go to next page' }).getAttribute('href'),
  ).toBe('/bookings?status=DRAFT&sort=recently-updated&page=2&pageSize=10');
  expect(
    screen
      .getByRole('link', { name: 'Go to previous page' })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  const pagination = screen.getByRole('navigation', { name: 'pagination' });

  expect(pagination.classList.contains('justify-center')).toBe(true);
  expect(pagination.classList.contains('sm:justify-end')).toBe(true);
  expect(pagination.parentElement?.classList.contains('w-full')).toBe(true);
  expect(pagination.parentElement?.classList.contains('sm:w-auto')).toBe(true);
});

test('renders the pagination ellipsis and final page as separate items', () => {
  renderBookingList([booking()], {
    pagination: {
      totalCount: 56,
      page: 1,
      pageSize: 10,
      totalPages: 6,
    },
  });

  const pagination = screen.getByRole('navigation', { name: 'pagination' });
  const ellipsis = pagination.querySelector(
    '[data-slot="pagination-ellipsis"]',
  );
  const finalPageLink = screen.getByRole('link', { name: '6' });

  expect(ellipsis).not.toBeNull();
  expect(ellipsis?.closest('li')).not.toBe(finalPageLink.closest('li'));
});

test('renders pagination links that preserve the unassigned queue filter', () => {
  renderBookingList([booking()], {
    pagination: {
      totalCount: 21,
      page: 2,
      pageSize: 10,
      totalPages: 3,
    },
    selectedQueue: 'unassigned',
    selectedSort: 'activity-date',
  });

  expect(screen.getByRole('link', { name: '1' }).getAttribute('href')).toBe(
    '/bookings?queue=unassigned&sort=activity-date&page=1&pageSize=10',
  );
  expect(
    screen.getByRole('link', { name: 'Go to next page' }).getAttribute('href'),
  ).toBe('/bookings?queue=unassigned&sort=activity-date&page=3&pageSize=10');
});

test('renders empty state without count label or pagination', () => {
  renderBookingList([], {
    pagination: {
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 0,
    },
  });

  expect(screen.getByText('No bookings found')).not.toBeNull();
  expect(screen.queryByText(/Showing \d+ of \d+ bookings/)).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();
});

test('renders pending feedback with a table-shaped bookings skeleton', () => {
  render(<BookingListPendingSkeleton />);

  expect(screen.getByRole('status').textContent).toBe('Updating results...');
  expect(screen.getByRole('columnheader', { name: 'Status' })).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: 'Booking' })).not.toBeNull();
  expect(
    screen.getByRole('columnheader', { name: 'Activity / Schedule' }),
  ).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: 'Staff' })).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: 'Updated' })).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: 'Actions' })).not.toBeNull();
  const firstPendingRow = screen.getAllByRole('row', { hidden: true })[1];

  expect(firstPendingRow.classList.contains('grid')).toBe(true);
  expect(firstPendingRow.classList.contains('xl:table-row')).toBe(true);
  expect(within(firstPendingRow).getByText('Booking')).not.toBeNull();
  expect(within(firstPendingRow).getByText('Activity / Schedule')).not.toBeNull();
  expect(within(firstPendingRow).getByText('Staff')).not.toBeNull();
  expect(within(firstPendingRow).getByText('Updated')).not.toBeNull();
  expect(screen.queryByText(/Showing \d+ of \d+ bookings/)).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();
});
