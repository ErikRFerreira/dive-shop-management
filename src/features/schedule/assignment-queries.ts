import 'server-only';

import { BookingStatus } from '@/generated/prisma/enums';
import { db } from '@/lib/db';

import type { ScheduleAssignedStaff } from './types';

/**
 * Reads the current roster after an authorized assignment action.
 *
 * @param scheduleItemId - The activity the manager was editing, even if the
 * targeted assignment no longer exists.
 * @returns The booking ID and current staff, or null if the activity has left
 * the official schedule.
 */
export async function getScheduleAssignmentRoster(
  scheduleItemId: string,
): Promise<{ bookingId: string; staff: ScheduleAssignedStaff[] } | null> {
  const scheduleItem = await db.scheduleItem.findUnique({
    where: {
      id: scheduleItemId,
      bookingRequest: { status: BookingStatus.SCHEDULED },
    },
    select: {
      bookingRequestId: true,
      assignments: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          role: true,
          user: { select: { name: true } },
        },
      },
    },
  });

  return scheduleItem
    ? {
        bookingId: scheduleItem.bookingRequestId,
        staff: scheduleItem.assignments.map(({ role, user }) => ({
          name: user.name,
          role,
        })),
      }
    : null;
}
