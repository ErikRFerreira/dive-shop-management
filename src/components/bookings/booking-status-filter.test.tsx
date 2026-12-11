import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import type {
  BookingFilterCounts,
  BookingStatusFilter as BookingStatusFilterValue,
} from '@/features/bookings/types';
import { BookingStatus } from '@/generated/prisma/enums';
import { BookingStatusFilter } from './booking-status-filter';

const filterCounts = {
  all: 31,
  byStatus: {
    [BookingStatus.DRAFT]: 2,
    [BookingStatus.PENDING_APPROVAL]: 3,
    [BookingStatus.NEEDS_MORE_INFO]: 0,
    [BookingStatus.SCHEDULED]: 25,
    [BookingStatus.CANCELLED]: 1,
  },
  unassigned: 4,
} satisfies BookingFilterCounts;

afterEach(() => {
  cleanup();
});

/**
 * Renders the status filter with default props for interaction tests.
 *
 * @param props - Optional filter counts and navigation state overrides.
 * @returns The filter selection spy used by the rendered component.
 */
function renderBookingStatusFilter(
  props: Partial<Parameters<typeof BookingStatusFilter>[0]> = {},
) {
  const onFilterSelect = vi.fn();

  render(
    <BookingStatusFilter
      filterCounts={filterCounts}
      onFilterSelect={onFilterSelect}
      pageSize={10}
      selectedQueue={props.selectedQueue}
      selectedSort="activity-date"
      selectedStatus={props.selectedStatus}
      {...props}
    />,
  );

  return onFilterSelect;
}

/** Verifies counted chips preserve the sort and start at page one when selected. */
test.each<[string, string, BookingStatusFilterValue]>([
  ['All (31)', '/bookings?sort=activity-date&page=1&pageSize=10', BookingStatus.DRAFT],
  [
    'Draft (2)',
    '/bookings?status=DRAFT&sort=activity-date&page=1&pageSize=10',
    BookingStatus.SCHEDULED,
  ],
  [
    'Pending Approval (3)',
    '/bookings?status=PENDING_APPROVAL&sort=activity-date&page=1&pageSize=10',
    BookingStatus.DRAFT,
  ],
  [
    'Needs More Info (0)',
    '/bookings?status=NEEDS_MORE_INFO&sort=activity-date&page=1&pageSize=10',
    BookingStatus.DRAFT,
  ],
  [
    'Scheduled (25)',
    '/bookings?status=SCHEDULED&sort=activity-date&page=1&pageSize=10',
    BookingStatus.DRAFT,
  ],
  [
    'Cancelled (1)',
    '/bookings?status=CANCELLED&sort=activity-date&page=1&pageSize=10',
    BookingStatus.DRAFT,
  ],
  [
    'Unassigned (4)',
    '/bookings?queue=unassigned&sort=activity-date&page=1&pageSize=10',
    BookingStatus.DRAFT,
  ],
])(
  'selecting %s requests the existing filter href',
  (label, href, selectedStatus) => {
    const onFilterSelect = renderBookingStatusFilter({
      selectedStatus,
    });

    fireEvent.click(screen.getByRole('button', { name: label }));

    expect(onFilterSelect).toHaveBeenCalledWith(href, expect.any(String));
  },
);

/** Checks that the filter bar reflects a Scheduled selection from the URL. */
test('shows Scheduled as selected and omits the Approved filter', () => {
  renderBookingStatusFilter({ selectedStatus: BookingStatus.SCHEDULED });

  const scheduled = screen.getByRole('button', { name: 'Scheduled (25)' });

  expect(scheduled.getAttribute('aria-current')).toBe('page');
  expect(scheduled.getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('button', { name: /^Approved\b/ })).toBeNull();
});

/** Checks that the Scheduled chip is highlighted while navigation is pending. */
test('disables filter controls and keeps the pending filter visually active', () => {
  const onFilterSelect = renderBookingStatusFilter({
    disabled: true,
    pendingFilterKey: 'scheduled',
    selectedStatus: BookingStatus.DRAFT,
  });

  const scheduled = screen.getByRole('button', { name: 'Scheduled (25)' });

  expect(scheduled.getAttribute('aria-current')).toBe('page');
  expect(scheduled.getAttribute('aria-pressed')).toBe('true');
  expect(
    screen
      .getAllByRole('button')
      .every(
        (button) => button instanceof HTMLButtonElement && button.disabled,
      ),
  ).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Cancelled (1)' }));

  expect(onFilterSelect).not.toHaveBeenCalled();
});

test('renders status filters as a non-shrinking horizontal scroller on compact layouts', () => {
  renderBookingStatusFilter();

  const navigation = screen.getByRole('navigation', {
    name: 'Filter bookings by status or operational queue',
  });
  const filterRow = navigation.firstElementChild;

  expect(navigation.classList.contains('overflow-x-auto')).toBe(true);
  expect(navigation.classList.contains('xl:overflow-visible')).toBe(true);
  expect(filterRow?.classList.contains('min-w-max')).toBe(true);
  expect(filterRow?.classList.contains('xl:flex-wrap')).toBe(true);
  expect(
    screen
      .getAllByRole('button')
      .every((button) => button.classList.contains('shrink-0')),
  ).toBe(true);
});
