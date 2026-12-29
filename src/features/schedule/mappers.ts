/**
 * Purpose: Pure mappers that turn schedule query records into UI read models.
 *
 * @module features/schedule/mappers
 */

import {
  BookingCustomerRole,
  ScheduleTimeSlot,
} from '@/generated/prisma/enums';
import {
  getActiveBookingParticipants,
  getActiveParticipantCount,
  getPrimaryActiveBookingCustomer,
} from '@/features/bookings/participants';
import { getActivityShortLabel } from '@/features/bookings/activity-utils';
import { formatDateInputValue, formatEnumLabel } from '@/lib/format';
import type {
  InstructorScheduleCalendarRecord,
  ScheduleItemForMyAssignments,
  ScheduleItemForSchedulePage,
  ScheduleManagementCalendarRecord,
  ScheduleViewerCalendarRecord,
} from './query-args';
import type {
  MyScheduleAssignment,
  ScheduleAssignmentDetail,
  ScheduleAssignedStaff,
  ScheduleCalendarEvent,
  SchedulePageItem,
} from './types';
import {
  buildScheduleEventTitle,
  formatScheduleActivityLabel,
  formatScheduleDayLabel,
  getScheduleTimeSlotLabel,
} from './utils';

/**
 * Maps a ScheduleItem with booking/customer relations into the UI shape.
 *
 * @param scheduleItem - The schedule item and selected booking relations.
 * @returns A compact row containing only the fields the schedule list renders.
 */
export function mapScheduleItemForSchedulePage(
  scheduleItem: ScheduleItemForSchedulePage,
): SchedulePageItem {
  const booking = scheduleItem.bookingRequest;
  const timeSlot = scheduleItem.timeSlot ?? ScheduleTimeSlot.TBD;
  const displayBookingCustomer = getPrimaryActiveBookingCustomer(
    booking.customers,
  );

  return {
    scheduleItemId: scheduleItem.id,
    bookingId: booking.id,
    date: scheduleItem.date,
    timeSlot,
    startTime: scheduleItem.startTime,
    activityType: scheduleItem.activityType,
    activityLabel: formatScheduleActivityLabel(scheduleItem.activityType),
    activitySummary: summarizeScheduleItemActivity(scheduleItem),
    dayNumber: scheduleItem.dayNumber,
    totalDays: scheduleItem.totalDays,
    dayLabel: formatScheduleDayLabel(
      scheduleItem.dayNumber,
      scheduleItem.totalDays,
    ),
    primaryCustomerName: formatCustomerName(
      displayBookingCustomer?.customer ?? null,
    ),
    numberOfPeople: getActiveParticipantCount(booking.customers),
    hotel:
      displayBookingCustomer?.hotelAtBooking?.trim() ||
      displayBookingCustomer?.customer.hotel?.trim() ||
      null,
    source: booking.source,
    referrerName: booking.referrerName,
    notes: scheduleItem.scheduleNotes ?? booking.internalNotes,
    assignments: mapScheduleAssignments(scheduleItem.assignments),
  };
}

/**
 * Maps schedule rows into event objects for the schedule calendar.
 *
 * @param scheduleItems - Schedule rows returned by the calendar query.
 * @returns Calendar events with timed/TBD state and booking details attached.
 */
export function mapScheduleItemsToCalendarEvents(
  scheduleItems: ScheduleItemForSchedulePage[],
): ScheduleCalendarEvent[] {
  return scheduleItems.map((scheduleItem) =>
    mapScheduleCalendarRecord(scheduleItem, {
      bookingId: scheduleItem.bookingRequest.id,
      source: scheduleItem.bookingRequest.source,
      referrerName: scheduleItem.bookingRequest.referrerName,
      scheduleNotes:
        scheduleItem.scheduleNotes ?? scheduleItem.bookingRequest.internalNotes,
      managementAssignments: mapScheduleAssignments(
        scheduleItem.assignments,
      ),
    }),
  );
}

/**
 * Maps an instructor schedule row without booking or assignment-management data.
 *
 * @param scheduleItem - Minimal instructor-safe schedule query record.
 * @returns Instructor calendar event containing only rendered operational data.
 */
export function mapInstructorScheduleItemToCalendarEvent(
  scheduleItem: InstructorScheduleCalendarRecord,
) {
  return mapScheduleCalendarRecord(scheduleItem, {
    scheduleNotes: scheduleItem.scheduleNotes,
  });
}

/**
 * Maps a Customer Service schedule row with operational booking context.
 *
 * @param scheduleItem - Operational viewer schedule query record.
 * @returns Calendar event without assignment-management-only metadata.
 */
export function mapViewerScheduleItemToCalendarEvent(
  scheduleItem: ScheduleViewerCalendarRecord,
) {
  return mapScheduleCalendarRecord(scheduleItem, {
    bookingId: scheduleItem.bookingRequest.id,
    source: scheduleItem.bookingRequest.source,
    referrerName: scheduleItem.bookingRequest.referrerName,
    scheduleNotes:
      scheduleItem.scheduleNotes ?? scheduleItem.bookingRequest.internalNotes,
  });
}

/**
 * Maps an Admin or Manager schedule row with assignment-management metadata.
 *
 * @param scheduleItem - Management schedule query record.
 * @returns Calendar event containing the current management controls' data.
 */
export function mapManagementScheduleItemToCalendarEvent(
  scheduleItem: ScheduleManagementCalendarRecord,
) {
  return mapScheduleCalendarRecord(scheduleItem, {
    bookingId: scheduleItem.bookingRequest.id,
    source: scheduleItem.bookingRequest.source,
    referrerName: scheduleItem.bookingRequest.referrerName,
    scheduleNotes:
      scheduleItem.scheduleNotes ?? scheduleItem.bookingRequest.internalNotes,
    managementAssignments: mapScheduleAssignments(scheduleItem.assignments),
  });
}

type ScheduleCalendarRecord =
  | InstructorScheduleCalendarRecord
  | ScheduleViewerCalendarRecord
  | ScheduleManagementCalendarRecord
  | ScheduleItemForSchedulePage;

/** Optional operational metadata omitted entirely from instructor events. */
type ScheduleCalendarMappingOptions = Pick<
  ScheduleCalendarEvent,
  'scheduleNotes'
> &
  Partial<
    Pick<
      ScheduleCalendarEvent,
      'bookingId' | 'source' | 'referrerName' | 'managementAssignments'
    >
  >;

/**
 * Maps the fields common to every role-specific calendar projection.
 *
 * @param scheduleItem - Role-minimized schedule query record.
 * @param options - Optional operational fields authorized for the viewer.
 * @returns FullCalendar event with only the supplied role-specific metadata.
 */
function mapScheduleCalendarRecord(
  scheduleItem: ScheduleCalendarRecord,
  options: ScheduleCalendarMappingOptions,
): ScheduleCalendarEvent {
  const booking = scheduleItem.bookingRequest;
  const timeSlot = scheduleItem.timeSlot ?? ScheduleTimeSlot.TBD;
  const displayBookingCustomer = getPrimaryActiveBookingCustomer(
    booking.customers,
  );
  const primaryCustomerName = formatCustomerName(
    displayBookingCustomer?.customer ?? null,
  );
  const dateKey = getCalendarDateKey(scheduleItem.date);
  const activityLabel = formatScheduleActivityLabel(scheduleItem.activityType);
  const activitySummary = summarizeScheduleItemActivity(scheduleItem);
  const dayLabel = formatScheduleDayLabel(
    scheduleItem.dayNumber,
    scheduleItem.totalDays,
  );
  const assignments = mapScheduleAssignedStaff(scheduleItem.assignments);
  const slotTitlePrefix =
    timeSlot === ScheduleTimeSlot.TBD
      ? null
      : getScheduleTimeSlotLabel(timeSlot);

  return {
    id: scheduleItem.id,
    title: [
      slotTitlePrefix,
      buildScheduleCalendarEventTitle({
        activityLabel: activitySummary,
        assignments,
        customerName: primaryCustomerName,
        dayLabel,
        numberOfPeople: getActiveParticipantCount(booking.customers),
      }),
    ]
      .filter((part): part is string => Boolean(part))
      .join(' '),
    start: dateKey,
    end: null,
    allDay: true,
    ...(options.bookingId ? { bookingId: options.bookingId } : {}),
    scheduleItemId: scheduleItem.id,
    date: scheduleItem.date,
    timeSlot,
    activityType: scheduleItem.activityType,
    activityLabel,
    activitySummary,
    dayNumber: scheduleItem.dayNumber,
    totalDays: scheduleItem.totalDays,
    dayLabel,
    primaryCustomerName,
    customers: mapBookingCustomersForDisplay(booking.customers),
    numberOfPeople: getActiveParticipantCount(booking.customers),
    hotel:
      displayBookingCustomer?.hotelAtBooking?.trim() ||
      displayBookingCustomer?.customer.hotel?.trim() ||
      null,
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.referrerName !== undefined
      ? { referrerName: options.referrerName }
      : {}),
    scheduleNotes: options.scheduleNotes,
    assignments,
    ...(options.managementAssignments
      ? { managementAssignments: options.managementAssignments }
      : {}),
    isTimeTbd: timeSlot === ScheduleTimeSlot.TBD,
  };
}

/**
 * Maps selected schedule items into personal assignment rows for one user.
 *
 * @param scheduleItems - Schedule items fetched with My Assignments relations.
 * @returns Display-ready personal assignment rows in query order.
 */
export function mapScheduleItemsToMyScheduleAssignments(
  scheduleItems: ScheduleItemForMyAssignments[],
) {
  return scheduleItems.map(mapScheduleItemToMyScheduleAssignment);
}

/**
 * Maps one assigned schedule item into the My Assignments read model.
 *
 * @param scheduleItem - The selected schedule row and booking relations.
 * @returns Display-ready personal assignment details without booking internal notes.
 */
export function mapScheduleItemToMyScheduleAssignment(
  scheduleItem: ScheduleItemForMyAssignments,
): MyScheduleAssignment {
  const booking = scheduleItem.bookingRequest;
  const timeSlot = scheduleItem.timeSlot ?? ScheduleTimeSlot.TBD;
  const displayBookingCustomer = getPrimaryActiveBookingCustomer(
    booking.customers,
  );
  const primaryCustomerName = formatCustomerName(
    displayBookingCustomer?.customer ?? null,
  );
  const currentUserAssignment = scheduleItem.assignments[0];

  if (!currentUserAssignment) {
    throw new Error('Assigned schedule item is missing current user assignment.');
  }

  return {
    scheduleItemId: scheduleItem.id,
    date: scheduleItem.date,
    timeSlot,
    isTimeTbd: timeSlot === ScheduleTimeSlot.TBD,
    activityType: scheduleItem.activityType,
    activityLabel: formatScheduleActivityLabel(scheduleItem.activityType),
    activitySummary: summarizeScheduleItemActivity(scheduleItem),
    dayNumber: scheduleItem.dayNumber,
    totalDays: scheduleItem.totalDays,
    dayLabel: formatScheduleDayLabel(
      scheduleItem.dayNumber,
      scheduleItem.totalDays,
    ),
    activities: booking.activities.map((activity) => ({
      activityType: activity.activityType,
      activityLabel: activity.activityType
        ? getActivityShortLabel(activity)
        : null,
      specialtyCourse: activity.specialtyCourse,
    })),
    primaryCustomerName,
    customers: mapBookingCustomersForDisplay(booking.customers),
    numberOfPeople: getActiveParticipantCount(booking.customers),
    hotel:
      displayBookingCustomer?.hotelAtBooking?.trim() ||
      displayBookingCustomer?.customer.hotel?.trim() ||
      null,
    scheduleNotes: scheduleItem.scheduleNotes,
    assignmentRole: currentUserAssignment.role,
  };
}

/**
 * Maps selected assignment rows into the shared schedule assignment type.
 *
 * @param assignments - Assignment rows selected with each schedule item.
 * @returns Staff assignment details safe for schedule views and future controls.
 */
function mapScheduleAssignments(
  assignments:
    | ScheduleItemForSchedulePage['assignments']
    | ScheduleManagementCalendarRecord['assignments'],
): ScheduleAssignmentDetail[] {
  return assignments.map((assignment) => ({
    id: assignment.id,
    userId: assignment.userId,
    role: assignment.role,
    revision: assignment.revision,
    notes: assignment.notes,
    user: {
      id: assignment.user.id,
      name: assignment.user.name,
      email: assignment.user.email,
      role: assignment.user.role,
    },
  }));
}

/**
 * Maps assignments into the minimal name and operational-role schedule shape.
 *
 * @param assignments - Role-specific schedule assignments containing names and roles.
 * @returns Assigned staff display rows without account or management metadata.
 */
function mapScheduleAssignedStaff(
  assignments: ScheduleCalendarRecord['assignments'],
): ScheduleAssignedStaff[] {
  return assignments.map((assignment) => ({
    name: assignment.user.name,
    role: assignment.role,
  }));
}

/**
 * Maps active booking customer links into compact schedule customer display rows.
 *
 * @param customers - Booking customer rows selected with each schedule item.
 * @returns Active customer/diver rows in query order with safe display names.
 */
function mapBookingCustomersForDisplay(
  customers:
    | ScheduleItemForSchedulePage['bookingRequest']['customers']
    | ScheduleItemForMyAssignments['bookingRequest']['customers']
    | InstructorScheduleCalendarRecord['bookingRequest']['customers']
    | ScheduleViewerCalendarRecord['bookingRequest']['customers']
    | ScheduleManagementCalendarRecord['bookingRequest']['customers'],
) {
  return getActiveBookingParticipants(customers).map((bookingCustomer) => {
    const chineseName = bookingCustomer.customer.chineseName?.trim() || null;

    return {
      name: formatCustomerDisplayName(bookingCustomer.customer),
      chineseName,
      isPrimaryContact:
        bookingCustomer.role === BookingCustomerRole.PRIMARY_CONTACT,
      role: bookingCustomer.role,
    };
  });
}

/**
 * Formats a customer name for detailed schedule customer/diver lists.
 *
 * @param customer - Customer name fields selected from the booking relation.
 * @returns English and Chinese names together, Chinese-only, or a safe fallback.
 */
function formatCustomerDisplayName(customer: {
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  chineseName: string | null;
}) {
  const englishName = formatCustomerEnglishName(customer);
  const chineseName = customer.chineseName?.trim();

  if (englishName && chineseName) {
    return `${englishName} / ${chineseName}`;
  }

  return englishName || chineseName || 'Unnamed customer';
}

/**
 * Formats a customer name for display, falling back to first/last name if
 * fullName is not available.
 *
 * @param customer - The customer record to format.
 * @returns The formatted name, or null if no name is available.
 */
function formatCustomerName(
  customer: {
    fullName: string | null;
    firstName: string | null;
    lastName: string | null;
    chineseName?: string | null;
  } | null,
) {
  const englishName = formatCustomerEnglishName(customer);
  const chineseName = customer?.chineseName?.trim();

  return englishName || chineseName || null;
}

/**
 * Formats the English portion of a customer name.
 *
 * @param customer - Customer name fields selected from the booking relation.
 * @returns Full name, first/last name, or null when no English name is available.
 */
function formatCustomerEnglishName(
  customer: {
    fullName: string | null;
    firstName: string | null;
    lastName: string | null;
  } | null,
) {
  const fullName = customer?.fullName?.trim();
  if (fullName) {
    return fullName;
  }

  const name = [customer?.firstName, customer?.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(' ')
    .trim();

  return name || null;
}

/**
 * Builds a calendar event title that is useful across FullCalendar views.
 *
 * @param input - Event title ingredients derived from the schedule item.
 * @returns A compact operational title with staff, activity, active headcount, and customer.
 */
function buildScheduleCalendarEventTitle(input: {
  activityLabel: string;
  assignments: ScheduleAssignedStaff[];
  customerName: string | null;
  dayLabel: string | null;
  numberOfPeople: number | null;
}) {
  return buildScheduleEventTitle({
    activityLabel: input.activityLabel,
    customerName: input.customerName,
    dayLabel: input.dayLabel,
    numberOfPeople: input.numberOfPeople,
    staffPrefix: buildScheduleStaffPrefix(input.assignments),
  });
}

/**
 * Builds the bracketed staff prefix for a schedule calendar event title.
 *
 * @param assignments - Staff assignments already mapped for schedule display.
 * @returns `[Unassigned]` or compact staff names in assignment order.
 */
function buildScheduleStaffPrefix(assignments: ScheduleAssignedStaff[]) {
  if (assignments.length === 0) {
    return '[Unassigned]';
  }

  const staffNames = assignments.map(formatScheduleStaffName);

  return `[${staffNames.join('/')}]`;
}

/**
 * Formats one assigned staff member for compact calendar event titles.
 *
 * @param assignment - Staff assignment used to derive a safe display name.
 * @returns The staff first name, role label, or generic fallback.
 */
function formatScheduleStaffName(assignment: ScheduleAssignedStaff) {
  const displayName = assignment.name.trim();
  const firstName = displayName.split(/\s+/)[0]?.trim();

  return firstName || formatEnumLabel(assignment.role) || 'Staff';
}

/**
 * Summarizes the stored booking activity list for a schedule event.
 *
 * @param activities - Ordered booking activities selected with the schedule row.
 * @param fallbackActivityType - Schedule item activity used when no activity
 * list is available.
 * @returns A compact activity summary for calendar titles and event metadata.
 */
function summarizeScheduleActivities(
  activities: ScheduleCalendarRecord['bookingRequest']['activities'],
  fallbackActivityType: ScheduleItemForSchedulePage['activityType'],
) {
  const labels = activities
    .map((activity) => (activity.activityType ? getActivityShortLabel(activity) : null))
    .filter((label): label is string => label !== null);

  if (labels.length === 0) {
    return formatScheduleActivityLabel(fallbackActivityType);
  }

  if (labels.length === 1) {
    return labels[0];
  }

  if (labels.length === 2) {
    return `${labels[0]} + ${labels[1]}`;
  }

  return `${labels[0]} + ${labels.length - 1} more`;
}

/**
 * Summarizes the activity for one schedule row, preferring the linked activity.
 *
 * @param scheduleItem - Schedule row selected with booking and optional activity relations.
 * @returns A compact activity label for row-specific schedule displays.
 */
function summarizeScheduleItemActivity(
  scheduleItem: ScheduleCalendarRecord | ScheduleItemForMyAssignments,
) {
  if (scheduleItem.bookingActivity?.activityType) {
    return getActivityShortLabel(scheduleItem.bookingActivity);
  }

  return summarizeScheduleActivities(
    scheduleItem.bookingRequest.activities,
    scheduleItem.activityType,
  );
}

/**
 * Converts a schedule date into the ISO date string expected by calendar events.
 *
 * @param date - The schedule item's date-only value.
 * @returns A `YYYY-MM-DD` date string.
 */
function getCalendarDateKey(date: Date) {
  return formatDateInputValue(date) ?? '';
}

