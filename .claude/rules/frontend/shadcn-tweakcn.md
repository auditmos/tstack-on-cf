---
paths:
  - "src/styles.css"
  - "src/components/ui/**"
---

# shadcn/ui Theming & tweakcn

## Theme Variables

`:root` and `.dark` in `src/styles.css` define the theme in `oklch()`. `@theme inline` maps each variable to a Tailwind color (`--color-primary: var(--primary)`); only mapped names produce classes like `bg-primary`.

Mapped today: `background`, `foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive` (each with `-foreground`), `border`, `input`, `ring`, `chart-1`…`chart-5`, `sidebar-*`. There is no `success`, `warning` or `info`: `bg-success/10` compiles to nothing. To add one, define it in both `:root` and `.dark` and map it in `@theme inline` in the same change.

## Component Variants

- **Alert**: `default`, `destructive`
- **Badge**: `default`, `secondary`, `destructive`, `outline`

## Installing a tweakcn Theme

```bash
pnpm dlx shadcn@latest add https://tweakcn.com/r/themes/<name>.json
```

After install:
1. Diff `src/styles.css`: the CLI merges variables, so ones you added survive but may clash with the new palette
2. If the theme sets `--font-sans` / `--font-serif` / `--font-mono`, load those fonts (an `@import url(...)` at the top of `styles.css`) and map them in `@theme inline` (`--font-sans: var(--font-sans);`) — the template ships neither
3. Restart the dev server

Pasting a theme by hand: replace the `:root` and `.dark` variables only; keep `@theme inline` intact.
