# Performance notes

All measurements: PostgreSQL 16 in Docker on a laptop, one project with 100,000 seeded tasks (~33,000 per status), measured with `EXPLAIN ANALYZE`. Single runs, so treat numbers as approximate.

## Task list query

Filter by project and status, newest first, 50 rows.

| Query | Time | Plan |
|---|---|---|
| Before: index on (project_id, status) only | 10.75 ms | Bitmap scan reads ~33,000 rows, sorts them, keeps 50 |
| After: composite index (project_id, status, created_at DESC, id DESC) | 0.24 ms | Index scan, no sort, reads 50 rows |

## Deep-page (keyset) query

Page far into the results using a cursor.

| Cursor condition | Time | Plan |
|---|---|---|
| `created_at < x OR (created_at = x AND id < y)` | 17.2 ms | Cursor applied as a filter, 18,276 rows read and discarded |
| Row comparison `(created_at, id) < (x, y)` | 0.36 ms | Cursor applied as an index condition, reads 51 rows |

## With assignee names (N+1 avoided)

Same deep-page query plus `LEFT JOIN users`: 0.42 ms. Postgres caches repeated user lookups (Memoize), so `users_pkey` was hit 19 times for 51 rows, in a single query.

## Lessons

- A new index was ignored at first. `ORDER BY ... DESC` and an index built `DESC NULLS LAST` are different orderings in Postgres, so the query must spell out `NULLS LAST` to use it.
- `OR` cursor conditions can't be turned into an index range. A row comparison can (it requires both columns to sort in the same direction).
- JS `Date` keeps milliseconds but Postgres stores microseconds. The cursor carries the exact timestamp as text, and `taskCursor.test.ts` proves no rows are skipped.