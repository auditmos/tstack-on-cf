---
paths:
  - "src/components/**/*.tsx"
---

# UI Rules (Radix + Tailwind v4)

## Components

- Named exports; props as `interface {Name}Props` above the component
- Build on the primitives in `src/components/ui/` (Radix underneath: keyboard and focus handling come with them)
- Variants with `cva`, as `src/components/ui/button.tsx` does
- Icon-only controls need an `aria-label`

## Theme Awareness

`.dark` redefines the theme variables, so only theme classes follow dark mode; hardcoded palette colors stay the same in both themes.

- Text: `text-foreground`, `text-muted-foreground`, `text-primary`, `text-destructive`
- Backgrounds: `bg-background`, `bg-muted`, `bg-card`, `bg-accent`
- Borders: `border-border`, `border-input`
- Never `text-gray-*`, `text-white`, `text-black`, `bg-white`, `bg-gray-*`, or `dark:` overrides of them
- `body` already applies `bg-background text-foreground`; set a text color only to change it

Which theme colors exist: `shadcn-tweakcn.md`.

## Layout

- Utility classes, no inline styles; mobile-first (`md:`, `lg:`)
- `gap-*` over per-child margins
