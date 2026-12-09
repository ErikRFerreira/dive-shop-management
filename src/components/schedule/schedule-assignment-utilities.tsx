import { toast } from 'sonner';

import type { ScheduleAssignmentActionResult } from '@/features/schedule/actions';
import type {
  AssignableStaff,
  ScheduleAssignedStaff,
  ScheduleAssignmentDetail,
} from '@/features/schedule/types';
import { ScheduleAssignmentRole } from '@/generated/prisma/enums';
import { formatEnumLabel } from '@/lib/format';

export const assignmentRoles = Object.values(ScheduleAssignmentRole);

/* Shared styling for the compact native selects, matched to the schedule
   filter controls for visual consistency. */
export const selectClass =
  'h-9 truncate rounded-lg border border-border bg-background px-2.5 text-sm text-foreground shadow-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 [&>span]:truncate';

type AssignmentActionErrorProps = {
  message?: string;
};

/**
 * Removes staff who are already assigned to the selected schedule item.
 *
 * @param assignableStaff - Staff users available for assignment.
 * @param assignments - Current schedule item assignments.
 * @returns Staff users not already assigned to this schedule item.
 */
export function getAvailableAssignableStaff(
  assignableStaff: AssignableStaff[],
  assignments: ScheduleAssignmentDetail[],
) {
  const assignedUserIds = new Set(
    assignments.map((assignment) => assignment.userId),
  );

  return assignableStaff.filter((staff) => !assignedUserIds.has(staff.id));
}

/**
 * Formats a staff picker option with account role context.
 *
 * @param staff - Assignable staff user.
 * @returns A compact staff picker label.
 */
export function formatStaffOption(staff: AssignableStaff) {
  return `${staff.name} (${formatEnumLabel(staff.role)})`;
}

/**
 * Shows the confirmed roster in a toast that survives a calendar refresh.
 *
 * @param result - Result returned by a schedule assignment server action.
 * @param refresh - Callback that refreshes the current route.
 * @param setError - Callback that stores inline error text.
 */
export function handleAssignmentActionResult(
  result: ScheduleAssignmentActionResult,
  refresh: () => void,
  setError: (message?: string) => void,
) {
  const description = result.roster
    ? formatCurrentScheduleStaff(result.roster)
    : undefined;

  if (result.success) {
    toast.success('Assignments saved', { description });
  } else {
    const message = getAssignmentActionErrorMessage(result);
    setError(message);
    if (result.conflict) {
      toast.warning(message, { description, duration: 10000 });
    } else if (result.roster !== undefined) {
      toast.error(message, { description });
    }
  }

  if (result.roster !== undefined) {
    refresh();
  }
}

/**
 * Prompts the manager to review refreshed staff if a request ends without a result.
 *
 * @param refresh - Callback that reloads the server-rendered roster.
 * @param setError - Callback that also shows the message inside the editor.
 */
export function handleUnconfirmedAssignmentAttempt(
  refresh: () => void,
  setError: (message?: string) => void,
) {
  const message =
    'Could not confirm the save. Check the refreshed assignments before trying again.';
  setError(message);
  toast.error(message);
  refresh();
}

/**
 * Formats a complete saved roster, including an explicit unassigned state.
 *
 * @param staff - Staff and their roles for the activity being edited.
 * @returns A summary of who is currently assigned to this activity.
 */
function formatCurrentScheduleStaff(staff: ScheduleAssignedStaff[]) {
  if (staff.length === 0) {
    return 'No staff are currently assigned to this activity.';
  }

  const names = staff.map(({ name, role }) => `${name} (${formatEnumLabel(role)})`);
  return `Currently assigned to this activity: ${names.join(', ')}.`;
}

/**
 * Formats server action errors for inline assignment form display.
 *
 * @param result - Failed assignment action result.
 * @returns A single staff-facing error message.
 */
export function getAssignmentActionErrorMessage(
  result: Extract<ScheduleAssignmentActionResult, { success: false }>,
) {
  const fieldError = result.fieldErrors
    ? Object.values(result.fieldErrors).flat()[0]
    : undefined;

  return result.formError ?? fieldError ?? 'Unable to update assignments.';
}

/**
 * Renders an accessible inline action error.
 *
 * @param props - Optional error message.
 * @returns Inline error text when a message exists.
 */
export function AssignmentActionError({ message }: AssignmentActionErrorProps) {
  return message ? (
    <p aria-live="polite" className="text-sm text-destructive">
      {message}
    </p>
  ) : null;
}
