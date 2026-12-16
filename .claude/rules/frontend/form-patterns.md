---
paths:
  - "src/components/**/*.{ts,tsx}"
---

# Form Patterns

## House Pattern

Follow `src/components/clients/clients-page.tsx`:

- Read values from native `FormData` on submit — no `useState` per field
- Submit through `useMutation`; `onSuccess` invalidates the query key (see `tanstack.md`)
- Place a failed save's error where it belongs: an `ApiError` whose `field` names an input goes under that input (`aria-invalid` + `aria-describedby`), anything else once for the whole form, with its `requestId` as "Reference" for the user to quote
- `mutation.reset()` when the form reopens — a mutation keeps its last error until reset

`@tanstack/react-form` is not a dependency. Add it when a form needs client-side field validation or submit gating.

## mutate vs mutateAsync

- `mutate()` when `onSuccess` does the follow-up (invalidate, close a dialog)
- `mutateAsync()` when the caller must act after completion (`navigate(...)`)

## Schema Alignment

A Zod `.default()` makes the field required in the output type (`active: z.boolean().default(true)`). Send it explicitly: `mutation.mutate({ ...values, active: true })`.
