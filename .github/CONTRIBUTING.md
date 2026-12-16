# Contributing to TanStack Start on Cloudflare

Thanks for your interest in contributing to TanStack Start on Cloudflare!
This guide will help you get started.

## Code Style

- Use TypeScript
- Follow existing code patterns

## Working with Claude Code

| File | Role |
|------|------|
| `AGENTS.md` | Project-wide context (`.claude/CLAUDE.md` is a symlink to it) |
| `.claude/rules/*` | Auto-load per file path, enforce patterns |
| `docs/` | Business requirements and design docs |
| `docs/decisions/` | Standing decisions — read before re-litigating one |

Deploy with `pnpm run deploy` (bare `pnpm deploy` is pnpm's own command).

## Pull Requests

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Make your changes
4. Test your changes locally (`pnpm types && pnpm test && pnpm lint`)
5. Commit with a [Conventional Commits](https://www.conventionalcommits.org/) message — `feat:`, `fix:`, etc. (see `.github/workflows/release.yml` for the version-bump mapping)
6. Push and open a PR. Add a detailed description of your changes and attach a screenshot if you made UI changes.
