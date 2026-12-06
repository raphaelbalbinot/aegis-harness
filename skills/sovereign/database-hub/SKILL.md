---
name: database-hub
description: Unified hub consolidating official first-party database and ORM skills for PostgreSQL (Timescale pg-aiguide), MariaDB (MariaDB Foundation), MySQL (PlanetScale), Prisma ORM, and Firebase/Firestore. Load only the specific engine reference in references/ matching the repository stack when designing schemas, writing/optimizing SQL queries, running migrations, or configuring ORM/Firestore access.
---

# Database & ORM Hub (`database-hub`)

This hub consolidates official, first-party database and ORM skills into `references/` so every Aegis project gets high-signal database guidance with **zero index bloat**.

## Routing Rules (Load Only What Matches the Project Stack)

Inspect the repository's stack (`package.json`, `prisma/schema.prisma`, `pyproject.toml`, `composer.json`, `docker-compose.yml`, `firebase.json`) and load **only** the matching file(s) under `references/`:

| Engine / ORM | Reference(s) to Load | Official Upstream |
| :--- | :--- | :--- |
| **PostgreSQL** (tables, schema exploration, SQL, migrations) | `references/postgres.md`, `references/design-postgres-tables.md`, `references/postgres-database-migration.md`, `references/schema-exploration.md` | `timescale/pg-aiguide` |
| **MariaDB** (query optimization, features) | `references/mariadb-query-optimization.md`, `references/mariadb-features.md` | `mariadb/skills` |
| **MySQL** (schema safety, indexing, queries) | `references/mysql.md` | `planetscale/database-skills` |
| **Prisma ORM** (PostgreSQL, MySQL, SQLite via Prisma) | `references/prisma-cli.md`, `references/prisma-client-api.md` | `prisma/skills` |
| **Firebase / Firestore** | `references/firebase-basics.md`, `references/firebase-firestore.md` | `firebase/agent-skills` |

## Conflict & Safety Guardrails

1. **Native Host Plugin Precedence (Firebase):** If the current IDE/agent host already has an official native `firebase` plugin enabled (e.g., Antigravity Firebase plugin / `firestore-rules-author`), **prefer the native host plugin** over `references/firebase-*.md` to avoid duplicate or conflicting instructions.
2. **Strict Engine Isolation:** Never load MariaDB/MySQL references when working on a PostgreSQL codebase, or vice versa. Load only the exact reference file(s) needed for the active task.
3. **Destructive DDL Gate:** Never execute destructive operations (`DROP TABLE`, `TRUNCATE`, irreversible column drops, unguarded broad `DELETE`) without explicit user confirmation.
