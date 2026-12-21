/**
 * Purpose: This module provides a React hook for automatically saving and restoring unsaved booking form values in the browser's localStorage.
 *
 * @remarks
 * - The `useBookingFormAutosave` hook watches the form values and persists them to localStorage.
 * - It restores any saved values when the component mounts, ensuring that users do not lose their progress.
 * - The hook provides a function to clear the saved values from localStorage when needed.
 *
 * @module features/bookings/use-booking-form-autosave
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';

import { bookingFormDefaultValues } from '@/features/bookings/form-values';
import type { BookingFormValues } from '@/features/bookings/types';

/** Versioned browser storage key for unsaved new-booking form values. */
export const NEW_BOOKING_FORM_AUTOSAVE_KEY = 'dive-shop:new-booking-form:v3';

/** Versioned browser storage key for unsaved edits to one existing booking. */
export function getBookingEditFormAutosaveKey(bookingId: string) {
  return `dive-shop:booking-edit-form:${bookingId}:v3`;
}

/**
 * Checks if a value is a plain object (i.e., a record with string keys and unknown values).
 *
 * @param value - The value to check.
 * @returns True if the value is a plain object, otherwise false.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

type BookingFormAutosaveOptions =
  | boolean
  | {
      enabled?: boolean;
      storageKey?: string;
      /** Saved booking revision the form was loaded from. Omit for new bookings. */
      revision?: number;
      restoreBaseValues?: BookingFormValues;
    };

/**
 * Reads the form values from a parsed browser backup.
 *
 * Backups of existing bookings are tied to a revision. A backup without the
 * current revision may predate another user's changes, so it is never restored.
 *
 * @param backup - Parsed localStorage value.
 * @param revision - Revision being edited, or undefined for a new booking.
 * @returns Restorable values, or null when the backup is invalid or outdated.
 */
function getRestorableValues(
  backup: unknown,
  revision: number | undefined,
): Partial<BookingFormValues> | null {
  if (!isRecord(backup)) {
    return null;
  }

  if (revision === undefined) {
    return backup as Partial<BookingFormValues>;
  }

  return backup.revision === revision && isRecord(backup.values)
    ? (backup.values as Partial<BookingFormValues>)
    : null;
}

/**
 * Restores and persists unsaved booking form values in browser localStorage.
 *
 * @param form - React Hook Form instance that owns the booking values.
 * @param options - Enabled flag, or storage key, revision, and base values.
 * @returns A function that removes the current unsaved browser backup, and
 * whether an outdated backup was discarded instead of restored.
 * @remarks This hook is intentionally browser-only and does not implement
 * retries, synchronization, or conflict resolution.
 */
export function useBookingFormAutosave(
  form: Pick<UseFormReturn<BookingFormValues>, 'reset' | 'watch'>,
  options: BookingFormAutosaveOptions = true,
) {
  const hasRestored = useRef(false);
  const [discardedStaleBackup, setDiscardedStaleBackup] = useState(false);
  const autosaveOptions =
    typeof options === 'boolean' ? { enabled: options } : options;
  const enabled = autosaveOptions.enabled ?? true;
  const storageKey =
    autosaveOptions.storageKey ?? NEW_BOOKING_FORM_AUTOSAVE_KEY;
  const revision = autosaveOptions.revision;
  const restoreBaseValues =
    autosaveOptions.restoreBaseValues ?? bookingFormDefaultValues;

  const clearAutosave = useCallback(() => {
    window.localStorage.removeItem(storageKey);
  }, [storageKey]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    hasRestored.current = false;

    /**
     * Backs up form changes, tagged with the revision for existing bookings.
     *
     * @param values - Current form values reported by React Hook Form.
     */
    function saveBackup(values: unknown) {
      if (hasRestored.current) {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify(
            revision === undefined ? values : { revision, values },
          ),
        );
      }
    }

    try {
      const savedValues = window.localStorage.getItem(storageKey);

      if (savedValues) {
        const parsedBackup: unknown = JSON.parse(savedValues);
        const restorableValues = getRestorableValues(parsedBackup, revision);

        if (restorableValues) {
          queueMicrotask(() => {
            if (cancelled) {
              return;
            }

            form.reset({
              ...restoreBaseValues,
              ...restorableValues,
            });
            hasRestored.current = true;
          });

          const subscription = form.watch(saveBackup);

          return () => {
            cancelled = true;
            subscription.unsubscribe();
          };
        }

        if (revision !== undefined) {
          queueMicrotask(() => {
            if (!cancelled) {
              clearAutosave();
              setDiscardedStaleBackup(true);
            }
          });
        }
      }
    } catch {
      clearAutosave();
    }

    hasRestored.current = true;

    const subscription = form.watch(saveBackup);

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [clearAutosave, enabled, form, restoreBaseValues, revision, storageKey]);

  return { clearAutosave, discardedStaleBackup };
}
