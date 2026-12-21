<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

# Dive Shop Management System

This is an internal operations dashboard. The current code and `prisma/schema.prisma`
take precedence over historical plans.

## Working agreement

- Before editing code, read the relevant files, check existing patterns and the Prisma schema, and make a short plan.
- Keep changes focused. Avoid unrelated refactors. Preserve behavior, routes, permissions, and schema unless explicitly asked to change them.
- Add JSDoc to every function you add or update. Explain intent, inputs, outputs, and important business rules.
- Run applicable checks before finishing (`npm run lint`, `npm test`, `npm run build`). Report changes, affected files, manual test steps, and risks or follow-ups.

## Sprint 4 scope

Polish existing workflows. Prioritize readable booking tables, details, forms,
calendars, customer pages, dashboards, and role-aware navigation. Make status
and missing information easy to spot during review.

- Reuse existing components and shadcn/ui primitives. Keep spacing, typography, cards, buttons, and badges consistent. Avoid distracting decoration.
- Give clear empty states, validation feedback, and actionable errors. Show pending states for searches, customer selection, booking actions, assignments, and navigation or filters where useful.
- Keep dashboards operational with simple stat cards and work queues.

Do not expand product scope without an explicit request. This includes new major
routes, models, integrations, public booking, customer accounts, payments, CRM
or customer merging, messaging automation, notifications, multilingual UI,
AI parsing, analytics, charts, payroll, and reporting.

Scheduling exclusions include availability, conflict detection, instructor
confirmation, drag-and-drop, resource timelines or columns, calendar exports,
and Google Calendar sync. If sync is requested later, prefer one-way sync
from the app to Google Calendar.

## Access and workflow

Enforce permissions and data visibility on the server, even when the UI hides controls.

| Role | Access | Dashboard |
| --- | --- | --- |
| Customer service | Create drafts, edit and submit own drafts, fix and resubmit own Needs More Info bookings. View relevant bookings, customers, schedules, and assignments. No review, direct publishing, user management, or admin controls. | Own work |
| Admin / manager | View and edit all bookings, review submissions, approve, cancel, or request more information. View customers and the global schedule. Only these roles manage assignments. | Global queues |
| Instructor | View the global schedule and assignments. Scope `/assignments` to the signed-in instructor. No booking edits, review decisions, or admin or customer service controls. | Own assignments |
| Divemaster | Assignable to activities. No login or navigation. | None |

## Data integrity

- `BookingRequest` is the central record. Support multiple customers and activities per booking.
- Keep reusable profile data on `Customer`. Preserve historical `BookingCustomer` values when reading or updating profiles, including role, primary contact, hotel, certification, last dive, logged dives, equipment, and notes.
- Create and display `ScheduleItem` records only for `APPROVED` or `SCHEDULED` bookings. Exclude drafts, pending approval, needs more info, and cancelled bookings.
- Persist schedule data in the app database. FullCalendar only renders it. Use multiple `ScheduleAssignment` records per activity as needed.
- Use Zod and validate on the server for booking creation, edits, submission, customer selection, status transitions, paid deposits, fun diver and equipment requirements, and assignment changes. Client validation supplements these checks.

## Code organization

Use the existing Next.js App Router, TypeScript, Auth.js, PostgreSQL, Prisma,
Tailwind CSS, shadcn/ui, and Zod stack.

- `src/app` owns routes, layouts, and page composition. Keep business logic in `src/features/<feature>` alongside queries, validation, permissions, mappers, and types.
- Use Server Actions for internal mutations. Reserve Route Handlers for uploads, webhooks, external integrations, and future public APIs.
- In `src/components`, keep shadcn primitives in `ui`, reusable app components in `common`, the shell in `layout`, and feature UI in the matching feature folder.
- Reserve `src/lib` for app-wide utilities. Keep schema and seeds in `prisma`.
- Prefer one meaningful component per file and focused functions with domain-specific names. Review files around 400–500 lines and usually split at 700+. Avoid generic abstractions just to shorten files.
- Prefer focused Prisma `select` queries and `count()` for totals. Avoid N+1 queries and large `include` trees. Keep `src/features/dashboard/queries.ts` thin by reusing booking and schedule queries.

## Manual test priorities

1. Create and submit a draft as customer service. Request more information as admin, fix and resubmit as the owner, then approve as admin.
2. Verify schedule visibility before and after approval, assign multiple staff as admin or manager, and check filters.
3. Verify instructor access to the global schedule and isolation of personal assignments.
4. Check customer search, existing customer selection, and dashboard scope for each role.
