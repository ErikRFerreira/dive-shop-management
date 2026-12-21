import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, expect, test, vi } from 'vitest';

import { BookingForm } from '@/components/bookings/booking-form';
import {
  submitEditedBookingForApproval,
  updateBooking,
} from '@/features/bookings/actions';
import { bookingFormDefaultValues } from '@/features/bookings/form-values';
import type { BookingActionAvailability } from '@/features/bookings/permissions';
import type { BookingFormValues } from '@/features/bookings/types';
import {
  getBookingEditFormAutosaveKey,
  NEW_BOOKING_FORM_AUTOSAVE_KEY,
  useBookingFormAutosave,
} from '@/features/bookings/use-booking-form-autosave';
import {
  ActivityType,
  BookingCustomerRole,
  BookingSource,
  BookingStatus,
  Currency,
  PreferredLanguage,
} from '@/generated/prisma/enums';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/features/bookings/actions', () => ({
  createBookingDraft: vi.fn(),
  resubmitEditedBookingForApproval: vi.fn(),
  submitEditedBookingForApproval: vi.fn(),
  submitBookingForApproval: vi.fn(),
  updateBooking: vi.fn(),
}));

vi.mock('@/features/customers/booking-actions', () => ({
  findBookingCustomerDuplicates: vi.fn().mockResolvedValue([]),
  searchBookingCustomers: vi.fn().mockResolvedValue([]),
}));

const draftEditActions: BookingActionAvailability = {
  canApproveAndSchedule: false,
  canCancel: false,
  canOpenReview: false,
  canRequestMoreInfo: false,
  canResubmitForApproval: false,
  canSaveChanges: true,
  canSubmitForApproval: true,
};

const customerServiceNeedsMoreInfoActions: BookingActionAvailability = {
  ...draftEditActions,
  canResubmitForApproval: true,
  canSubmitForApproval: false,
};

const pendingReviewerActions: BookingActionAvailability = {
  ...draftEditActions,
  canApproveAndSchedule: true,
  canCancel: true,
  canOpenReview: true,
  canRequestMoreInfo: true,
  canSubmitForApproval: false,
};

const needsMoreInfoReviewerActions: BookingActionAvailability = {
  ...pendingReviewerActions,
  canApproveAndSchedule: false,
  canRequestMoreInfo: false,
};

const noBookingActions: BookingActionAvailability = {
  canApproveAndSchedule: false,
  canCancel: false,
  canOpenReview: false,
  canRequestMoreInfo: false,
  canResubmitForApproval: false,
  canSaveChanges: false,
  canSubmitForApproval: false,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
});

test('restores repeatable activity and customer values from a saved booking draft', async () => {
  window.localStorage.setItem(
    NEW_BOOKING_FORM_AUTOSAVE_KEY,
    JSON.stringify({
      activities: [
        {
          ...bookingFormDefaultValues.activities[0],
          activityType: ActivityType.FUN_DIVE,
        },
      ],
      customers: [
        {
          ...bookingFormDefaultValues.customers[0],
          role: BookingCustomerRole.PRIMARY_CONTACT,
          preferredLanguage: PreferredLanguage.ENGLISH,
        },
      ],
      currency: Currency.PESOS,
    }),
  );

  const { result } = renderHook(() => {
    const form = useForm<BookingFormValues>({ defaultValues: bookingFormDefaultValues });
    useBookingFormAutosave(form);
    return form;
  });

  await waitFor(() => {
    expect(result.current.getValues()).toMatchObject({
      activities: [{ activityType: ActivityType.FUN_DIVE }],
      customers: [{ preferredLanguage: PreferredLanguage.ENGLISH }],
      currency: Currency.PESOS,
    });
  });

  act(() => {
    result.current.setValue('customers.0.customerName', 'Maria Santos');
  });

  expect(
    JSON.parse(window.localStorage.getItem(NEW_BOOKING_FORM_AUTOSAVE_KEY) ?? '{}'),
  ).toMatchObject({
    activities: [{ activityType: ActivityType.FUN_DIVE }],
    customers: [{ customerName: 'Maria Santos' }],
    currency: Currency.PESOS,
  });
});

test('displays restored nested enum select values in the booking form', async () => {
  window.localStorage.setItem(
    NEW_BOOKING_FORM_AUTOSAVE_KEY,
    JSON.stringify({
      activities: [
        {
          ...bookingFormDefaultValues.activities[0],
          activityType: ActivityType.FUN_DIVE,
        },
      ],
      customers: [
        {
          ...bookingFormDefaultValues.customers[0],
          preferredLanguage: PreferredLanguage.ENGLISH,
        },
      ],
      currency: Currency.PESOS,
    }),
  );

  render(<BookingForm />);

  await waitFor(() => {
    expect(screen.getByLabelText(/Activity type/).textContent).toContain('Fun Dive');
    expect(screen.getByLabelText('Preferred language').textContent).toContain('English');
    expect(screen.getByLabelText('Currency').textContent).toContain('Pesos');
  });
});

test('uses edit-specific autosave in edit mode without restoring new-booking autosave', async () => {
  const editAutosaveKey = getBookingEditFormAutosaveKey('booking-1');

  window.localStorage.setItem(
    NEW_BOOKING_FORM_AUTOSAVE_KEY,
    JSON.stringify({ rawBookingText: 'Unsaved new booking' }),
  );
  window.localStorage.setItem(
    editAutosaveKey,
    JSON.stringify({
      revision: 2,
      values: { rawBookingText: 'Unsaved edit for this booking' },
    }),
  );

  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={draftEditActions}
      initialStatus={BookingStatus.DRAFT}
      initialValues={{
        ...bookingFormDefaultValues,
        rawBookingText: 'Saved booking',
        activities: [
          {
            ...bookingFormDefaultValues.activities[0],
            activityType: ActivityType.OPEN_WATER_COURSE,
            requestedDate: '2099-07-14',
          },
        ],
        source: BookingSource.EMAIL,
        customers: [
          {
            ...bookingFormDefaultValues.customers[0],
            role: BookingCustomerRole.PRIMARY_CONTACT,
            customerName: 'Maria Santos',
            email: 'maria@example.com',
          },
        ],
      }}
    />,
  );

  await waitFor(() => {
    expect(
      document.querySelector<HTMLTextAreaElement>(
        'textarea[name="rawBookingText"]',
      )?.value,
    ).toBe('Unsaved edit for this booking');
  });

  expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeNull();
  const editForm = screen
    .getByRole('button', { name: 'Save Changes' })
    .closest('form');

  expect(editForm?.textContent).not.toContain('Save Draft');
  expect(editForm?.textContent).toContain('Submit for Approval');
});

test('persists edit mode changes to the booking-specific autosave key', async () => {
  const editAutosaveKey = getBookingEditFormAutosaveKey('booking-1');

  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={draftEditActions}
      initialStatus={BookingStatus.DRAFT}
      initialValues={{
        ...bookingFormDefaultValues,
        rawBookingText: 'Saved booking',
      }}
    />,
  );

  fireEvent.change(
    document.querySelector<HTMLTextAreaElement>(
      'textarea[name="rawBookingText"]',
    )!,
    { target: { value: 'Temporary edit' } },
  );

  await waitFor(() => {
    expect(
      JSON.parse(window.localStorage.getItem(editAutosaveKey) ?? '{}'),
    ).toMatchObject({
      revision: 2,
      values: { rawBookingText: 'Temporary edit' },
    });
  });
  expect(window.localStorage.getItem(NEW_BOOKING_FORM_AUTOSAVE_KEY)).toBeNull();
});

test('retries draft edit submission after fixing the primary contact method', async () => {
  vi.mocked(submitEditedBookingForApproval).mockResolvedValue({
    success: true,
    redirectTo: '/bookings/booking-1',
  });

  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={draftEditActions}
      initialStatus={BookingStatus.DRAFT}
      initialValues={{
        ...bookingFormDefaultValues,
        activities: [
          {
            ...bookingFormDefaultValues.activities[0],
            activityType: ActivityType.OPEN_WATER_COURSE,
            requestedDate: '2099-07-14',
          },
        ],
        source: BookingSource.EMAIL,
        customers: [
          {
            ...bookingFormDefaultValues.customers[0],
            role: BookingCustomerRole.PRIMARY_CONTACT,
            customerName: 'Maria Santos',
          },
        ],
      }}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Submit for Approval' }));

  expect(
    await screen.findAllByText(
      /Provide at least one contact method for the primary contact/,
    ),
  ).not.toHaveLength(0);
  expect(submitEditedBookingForApproval).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'maria@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Submit for Approval' }));

  await waitFor(() => {
    expect(submitEditedBookingForApproval).toHaveBeenCalledTimes(1);
  });
});

test('keeps incomplete linked customers attached while staff fixes validation errors', async () => {
  vi.mocked(submitEditedBookingForApproval).mockResolvedValue({
    success: true,
    redirectTo: '/bookings/booking-1',
  });

  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={draftEditActions}
      initialStatus={BookingStatus.DRAFT}
      initialValues={{
        ...bookingFormDefaultValues,
        activities: [
          {
            ...bookingFormDefaultValues.activities[0],
            activityType: ActivityType.OPEN_WATER_COURSE,
            requestedDate: '2099-07-14',
          },
        ],
        source: BookingSource.EMAIL,
        customers: [
          {
            ...bookingFormDefaultValues.customers[0],
            customerId: 'customer-1',
            role: BookingCustomerRole.PRIMARY_CONTACT,
          },
        ],
      }}
    />,
  );

  expect(screen.getByText('Linked existing customer')).not.toBeNull();
  const customerNameInput = screen.getByLabelText(
    /Customer name/,
  ) as HTMLInputElement;
  expect(customerNameInput.readOnly).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Submit for Approval' }));

  expect(
    await screen.findByText(
      'Customer name is required before submitting for approval.',
    ),
  ).not.toBeNull();
  expect(screen.getByText('Linked existing customer')).not.toBeNull();
  expect(customerNameInput.readOnly).toBe(false);
  expect(customerNameInput.getAttribute('aria-readonly')).toBeNull();

  fireEvent.change(customerNameInput, {
    target: { value: 'Maria Santos' },
  });
  fireEvent.change(screen.getByLabelText('Phone'), {
    target: { value: '+639171234567' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Submit for Approval' }));

  await waitFor(() => {
    expect(submitEditedBookingForApproval).toHaveBeenCalledTimes(1);
  });
  expect(submitEditedBookingForApproval).toHaveBeenCalledWith(
    'booking-1',
    2,
    expect.objectContaining({
      customers: [
        expect.objectContaining({
          customerId: 'customer-1',
          phone: '+639171234567',
        }),
      ],
    }),
  );
});

test('shows resubmit action only for editable Needs More Info bookings', () => {
  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={customerServiceNeedsMoreInfoActions}
      initialStatus={BookingStatus.NEEDS_MORE_INFO}
      initialValues={{
        ...bookingFormDefaultValues,
        rawBookingText: 'Saved booking',
      }}
    />,
  );

  expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeNull();
  expect(
    screen.getByRole('button', { name: 'Resubmit for Approval' }),
  ).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Submit for Approval' })).toBeNull();
});

test('shows review instead of resubmit for a Needs More Info reviewer', () => {
  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={needsMoreInfoReviewerActions}
      initialStatus={BookingStatus.NEEDS_MORE_INFO}
      initialValues={bookingFormDefaultValues}
    />,
  );

  expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeNull();
  expect(screen.getByRole('link', { name: 'Review Booking' })).not.toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Resubmit for Approval' }),
  ).toBeNull();
});

test('shows save and review actions for a pending approval reviewer', () => {
  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={pendingReviewerActions}
      initialStatus={BookingStatus.PENDING_APPROVAL}
      initialValues={{
        ...bookingFormDefaultValues,
        rawBookingText: 'Saved booking',
      }}
    />,
  );

  expect(screen.getByRole('button', { name: 'Save Changes' })).not.toBeNull();
  expect(screen.getByRole('link', { name: 'Review Booking' })).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Submit for Approval' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Resubmit for Approval' }),
  ).toBeNull();
});

test('renders no mutation actions when edit capabilities are empty', () => {
  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={noBookingActions}
      initialStatus={BookingStatus.PENDING_APPROVAL}
      initialValues={bookingFormDefaultValues}
    />,
  );

  expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Submit for Approval' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Resubmit for Approval' }),
  ).toBeNull();
  expect(screen.queryByRole('link', { name: 'Review Booking' })).toBeNull();
});

test.each([
  [
    'an older revision',
    { revision: 1, values: { rawBookingText: 'Outdated edit' } },
  ],
  ['no revision', { rawBookingText: 'Outdated edit' }],
])('discards an edit backup with %s and explains why', async (_label, backup) => {
  const editAutosaveKey = getBookingEditFormAutosaveKey('booking-1');
  window.localStorage.setItem(editAutosaveKey, JSON.stringify(backup));

  render(
    <BookingForm
      mode="edit"
      bookingId="booking-1"
      initialRevision={2}
      availableActions={draftEditActions}
      initialStatus={BookingStatus.DRAFT}
      initialValues={{
        ...bookingFormDefaultValues,
        rawBookingText: 'Latest saved booking',
      }}
    />,
  );

  expect((await screen.findByRole('status')).textContent).toContain(
    'Unsaved changes from an earlier version of this booking were discarded.',
  );
  expect(
    document.querySelector<HTMLTextAreaElement>(
      'textarea[name="rawBookingText"]',
    )?.value,
  ).toBe('Latest saved booking');
  expect(window.localStorage.getItem(editAutosaveKey)).toBeNull();
});

test('submits the originally loaded revision after the route refreshes', async () => {
  vi.mocked(updateBooking).mockResolvedValue({
    success: false,
    fieldErrors: {},
    formError: 'Updated elsewhere.',
  });
  const props = {
    mode: 'edit' as const,
    bookingId: 'booking-1',
    availableActions: draftEditActions,
    initialStatus: BookingStatus.DRAFT,
    initialValues: {
      ...bookingFormDefaultValues,
      rawBookingText: 'Saved booking',
    },
  };
  const { rerender } = render(<BookingForm {...props} initialRevision={2} />);

  rerender(<BookingForm {...props} initialRevision={3} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

  await waitFor(() => {
    expect(updateBooking).toHaveBeenCalledWith(
      'booking-1',
      2,
      expect.objectContaining({ rawBookingText: 'Saved booking' }),
    );
  });
});
