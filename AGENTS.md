# Congxin Fast Label AI Maintenance Guide

## Invariants

- Document geometry is stored in millimetres. Screen zoom must never mutate physical geometry.
- Template JSON requires `schemaVersion`; add migrations before changing existing fields.
- PDF is an output artifact, not the editable source of truth.
- Private-template authorization is enforced in SQL/backend, never only in UI.
- Browser input never becomes an executable path or raw command line.
- Build SumatraPDF arguments with `ProcessStartInfo.ArgumentList` and validated structured fields.
- Production data, tools and configuration must survive application upgrades.
- Port 57081 is the project default; do not use port 80.

## Architecture

- `client`: Preact/Vite UI; editor code is lazy-loaded.
- `src/WebLabel.Server`: ASP.NET Core Minimal API and static hosting.
- `Data/AppDatabase.cs`: schema, migrations/bootstrap and queries.
- `Services/PrintQueue.cs`: single-reader print queue and Sumatra process boundary.
- `tests`: backend regression tests.
- `DESIGN.md`: persistent UI design system; update when UI rules change.

## Required checks

Before handoff, run:

```bash
(cd client && npm run build && npm audit --audit-level=moderate)
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
```

For editor changes, manually verify: selection, drag, transform, undo/redo, save/reopen, PDF export, page import and print submission.

## Security

- Never log passwords, API tokens or authentication request bodies.
- Keep the built-in administrator recoverable and prevent self-lockout.
- Validate visibility on every template read/write.
- Enforce upload size and file signatures.
- Avoid SQL string concatenation; use Dapper parameters.
- Do not expose stack traces in production responses.

## Deployment

Build `win-x64 --self-contained true`. The target machine must not require .NET, Node.js, IIS or SQLite installation. Preserve `data`, `tools`, `fonts`, `logs` and production `appsettings.json` across releases.
