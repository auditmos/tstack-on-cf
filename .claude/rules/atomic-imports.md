# Atomic Symbol Edits

The PostToolUse hook in `.claude/settings.json` runs `biome check --write --unsafe --no-errors-on-unmatched --skip=correctness/noUnusedImports` after every Edit/Write. Unused imports survive it; unused functions, classes and variables do not — `noUnusedVariables`'s unsafe fix renames them with a `_` prefix (`helper` → `_helper`), and the next edit that calls `helper` points at nothing.

**Add a new function, class or variable in the same Edit as its first use.**

If that is too large for one call, add the usage first, then the definition.

After a multi-edit change, grep the touched files for `_`-prefixed names you did not write.
