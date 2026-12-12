# AWCIT GPS | instructions for coding agents

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before editing. These rules apply throughout this repository. Follow the nearest feature's conventions within these boundaries. Preserve the existing architecture unless the owner explicitly requests a change to it.

## Before editing

- Identify the owning workspace, feature, applicable roles, current API contract and affected tests. Inspect the existing implementation and working tree. Preserve unrelated edits.
- For a change to workspace boundaries, frameworks, device protocols, deployment topology, storage model or authentication design, explain the migration, compatibility and rollback plan and obtain owner approval before implementing it. Record approved decisions in the architecture document.
- Work on a feature branch. Do not merge, deploy, access production data or run destructive migrations without explicit authorization.

## While editing

- Keep Next.js pages thin. Put rendering in feature components, request and form state in feature hooks, and pure transformations in lib. Reuse the existing API client, i18n keys and Tailwind ordering. Preserve RTL and mobile behavior.
- Keep Nest route decorators, guards, parameter parsing and delegation in controllers. Use DTOs for validation and injectable services for queries and business rules. Register services in the corresponding module. Follow apps/api/src/devices. Do not expand legacy database access in controllers.
- Preserve authorization for each HTTP response and each live recipient, including revoked and expired grants. Validate inputs on the server. Never log credentials, raw location payloads or session tickets.
- Keep TCP decoding independent of persistence. Preserve durable writes before acknowledgement, idempotent position inserts, vehicle ordering and trip recovery. Do not add workers sharing a vehicle without a coordinated ownership design.
- Keep cross-workspace dependencies on public package exports. Never move server code into the browser. Never edit generated Prisma files or rewrite applied migrations.

## Before handing off

Run the verification section of the architecture guide. Add regression tests for behavior changes. Review the diff, including generated artifacts and lockfile changes. Report what ran, what failed, what was skipped and any operational impact. Keep architecture checks enabled. If a requested change conflicts with these rules, explain the conflict and ask for a decision instead of silently weakening the checks.
