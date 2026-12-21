/**
 * Purpose: Server actions for standalone booking workflow transitions.
 *
 * @module features/bookings/workflow-actions
 */

'use server';

import { redirect } from 'next/navigation';

import { BookingStatus } from '@/generated/prisma/enums';
import { db } from '@/lib/db';
import { requireCurrentUser } from '@/lib/current-user';

import {
  getValidationErrors,
  type BookingWorkflowActionState,
} from './action-results';
import {
  revalidateBookingWorkflowPaths,
  revalidateSchedulePath,
} from './cache';
import {
  canPerformBookingStatusTransition,
  canResubmitBookingForApproval,
  canReviewBookingRequest,
} from './permissions';
import { assertCanTransitionBookingStatus } from './status';
import { validateStoredBookingForSubmission } from './submission-validation';
import {
  cancelBookingSchema,
  markBookingNeedsMoreInfoSchema,
  resubmitBookingForApprovalSchema,
} from './validation';
import { staleBookingError } from './validation-messages';

/**
 * Records the administrator's reason for returning a pending booking request.
 *
 * The expected status and revision are checked during both read and write
 * operations so a stale form cannot act on details the reviewer never saw.
 *
 * @param _previousState - Previous form action state supplied by React.
 * @param formData - Payload containing `bookingId`, `expectedRevision`, and
 * `needsMoreInfoReason`.
 * @returns Workflow errors; on success, revalidates routes and redirects.
 */
export async function markBookingNeedsMoreInfo(
  _previousState: BookingWorkflowActionState,
  formData: FormData,
): Promise<BookingWorkflowActionState> {
  const validation = markBookingNeedsMoreInfoSchema.safeParse({
    bookingId: formData.get('bookingId'),
    expectedRevision: formData.get('expectedRevision'),
    needsMoreInfoReason: formData.get('needsMoreInfoReason'),
  });

  if (!validation.success) {
    return getValidationErrors(validation.error);
  }

  const currentUser = await requireCurrentUser();

  if (!canReviewBookingRequest(currentUser)) {
    return {
      formError: 'You do not have permission to request more information.',
    };
  }

  const booking = await db.bookingRequest.findUnique({
    where: { id: validation.data.bookingId },
    select: {
      id: true,
      status: true,
      revision: true,
    },
  });

  if (!booking) {
    return { formError: 'Booking request not found.' };
  }

  if (booking.status !== BookingStatus.PENDING_APPROVAL) {
    return {
      formError:
        'Only pending approval bookings can be marked as needing more information.',
    };
  }

  if (booking.revision !== validation.data.expectedRevision) {
    return { formError: staleBookingError };
  }

  if (
    !canPerformBookingStatusTransition(
      currentUser,
      booking.status,
      BookingStatus.NEEDS_MORE_INFO,
    )
  ) {
    return {
      formError: 'You do not have permission to request more information.',
    };
  }

  assertCanTransitionBookingStatus(
    booking.status,
    BookingStatus.NEEDS_MORE_INFO,
  );

  const result = await db.bookingRequest.updateMany({
    where: {
      id: booking.id,
      status: BookingStatus.PENDING_APPROVAL,
      revision: validation.data.expectedRevision,
    },
    data: {
      status: BookingStatus.NEEDS_MORE_INFO,
      revision: { increment: 1 },
      needsMoreInfoReason: validation.data.needsMoreInfoReason,
    },
  });

  if (result.count !== 1) {
    return {
      formError: staleBookingError,
    };
  }

  revalidateBookingWorkflowPaths(booking.id);
  redirect(`/bookings/${booking.id}`);
}

/**
 * Cancels a booking without deleting related operational or historical records.
 *
 * Scheduled bookings leave active schedule views through their status change;
 * existing schedule and assignment rows remain available as historical data.
 * A page loaded before approval or another change cannot cancel the booking.
 *
 * @param _previousState - Previous form action state supplied by React.
 * @param formData - Payload containing the booking ID, displayed revision, and
 * optional admin notes.
 * @returns Workflow errors; on success, revalidates routes and redirects.
 */
export async function cancelBooking(
  _previousState: BookingWorkflowActionState,
  formData: FormData,
): Promise<BookingWorkflowActionState> {
  const validation = cancelBookingSchema.safeParse({
    bookingId: formData.get('bookingId'),
    expectedRevision: formData.get('expectedRevision'),
    adminNotes: formData.get('adminNotes'),
  });

  if (!validation.success) {
    return getValidationErrors(validation.error);
  }

  const currentUser = await requireCurrentUser();

  if (!canReviewBookingRequest(currentUser)) {
    return {
      formError: 'You do not have permission to cancel this booking.',
    };
  }

  const booking = await db.bookingRequest.findUnique({
    where: { id: validation.data.bookingId },
    select: {
      id: true,
      status: true,
      revision: true,
      adminNotes: true,
      scheduleItems: {
        select: {
          id: true,
        },
        take: 1,
      },
    },
  });

  if (!booking) {
    return { formError: 'Booking request not found.' };
  }

  if (
    booking.status !== BookingStatus.PENDING_APPROVAL &&
    booking.status !== BookingStatus.NEEDS_MORE_INFO &&
    booking.status !== BookingStatus.SCHEDULED
  ) {
    return {
      formError:
        'Only pending approval, needs more info, or scheduled bookings can be cancelled.',
    };
  }

  if (booking.revision !== validation.data.expectedRevision) {
    return { formError: staleBookingError };
  }

  if (
    !canPerformBookingStatusTransition(
      currentUser,
      booking.status,
      BookingStatus.CANCELLED,
    )
  ) {
    return {
      formError: 'You do not have permission to cancel this booking.',
    };
  }

  assertCanTransitionBookingStatus(booking.status, BookingStatus.CANCELLED);

  const adminNotes = validation.data.adminNotes;
  const updateData = {
    status: BookingStatus.CANCELLED,
    revision: { increment: 1 },
    ...(adminNotes !== null ? { adminNotes } : {}),
  };

  const result = await db.bookingRequest.updateMany({
    where: {
      id: booking.id,
      status: booking.status,
      revision: validation.data.expectedRevision,
    },
    data: updateData,
  });

  if (result.count !== 1) {
    return {
      formError: staleBookingError,
    };
  }

  revalidateBookingWorkflowPaths(booking.id);
  revalidateSchedulePath();
  redirect(`/bookings/${booking.id}`);
}

/**
 * Returns a Needs More Info booking to the pending approval queue.
 *
 * Persisted booking data is validated before the status change, and the
 * existing Needs More Info reason remains available for reviewer context.
 *
 * @param _previousState - Previous form action state supplied by React.
 * @param formData - Payload containing the booking ID and displayed revision.
 * @returns Workflow errors; on success, revalidates routes and redirects.
 */
export async function resubmitBookingForApproval(
  _previousState: BookingWorkflowActionState,
  formData: FormData,
): Promise<BookingWorkflowActionState> {
  const validation = resubmitBookingForApprovalSchema.safeParse({
    bookingId: formData.get('bookingId'),
    expectedRevision: formData.get('expectedRevision'),
  });

  if (!validation.success) {
    return getValidationErrors(validation.error);
  }

  const currentUser = await requireCurrentUser();
  const booking = await db.bookingRequest.findUnique({
    where: { id: validation.data.bookingId },
    include: {
      activities: {
        orderBy: {
          sortOrder: 'asc',
        },
      },
      customers: {
        include: {
          customer: true,
        },
        orderBy: {
          createdAt: 'asc',
        },
      },
      deposits: {
        orderBy: {
          createdAt: 'desc',
        },
      },
    },
  });

  if (!booking) {
    return { formError: 'Booking request not found.' };
  }

  if (booking.status !== BookingStatus.NEEDS_MORE_INFO) {
    return {
      formError: 'Only bookings needing more information can be resubmitted.',
    };
  }

  if (
    !canPerformBookingStatusTransition(
      currentUser,
      booking.status,
      BookingStatus.PENDING_APPROVAL,
    ) ||
    !canResubmitBookingForApproval(
      currentUser,
      booking.createdById,
      booking.status,
    )
  ) {
    return {
      formError: 'You do not have permission to resubmit this booking.',
    };
  }

  if (booking.revision !== validation.data.expectedRevision) {
    return { formError: staleBookingError };
  }

  assertCanTransitionBookingStatus(
    booking.status,
    BookingStatus.PENDING_APPROVAL,
  );

  const bookingValidation = validateStoredBookingForSubmission(booking);
  if (!bookingValidation.success) {
    return {
      fieldErrors: bookingValidation.fieldErrors,
      formError: 'Booking is missing required information before resubmission.',
    };
  }

  const result = await db.bookingRequest.updateMany({
    where: {
      id: booking.id,
      status: BookingStatus.NEEDS_MORE_INFO,
      revision: validation.data.expectedRevision,
    },
    data: {
      status: BookingStatus.PENDING_APPROVAL,
      revision: { increment: 1 },
    },
  });

  if (result.count !== 1) {
    return {
      formError: staleBookingError,
    };
  }

  revalidateBookingWorkflowPaths(booking.id);
  redirect(`/bookings/${booking.id}`);
}
