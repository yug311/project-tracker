# Architecture Decision Records

## 1. Sessions in an httpOnly cookie, not JWT

**Decision.** Login creates a server-side session stored in Postgres. The browser holds only a session ID in an `httpOnly`, `Secure`, `SameSite=Lax` cookie.

**Why.**
- JavaScript can't read an `httpOnly` cookie, so an XSS bug can't steal the token the way it can from `localStorage`.
- Sessions can be revoked instantly (delete the row). A JWT stays valid until it expires unless you build a denylist, which brings back server-side state anyway.
- This app has one backend and a database already, so the usual JWT advantage (stateless verification across many services) doesn't apply.

**Costs.**
- Every authenticated request does a session lookup. Acceptable here, and the session table is indexed.
- Cookie auth is exposed to CSRF. We rely on `SameSite=Lax`, which stops browsers from sending the cookie on cross-site POST/PATCH/DELETE requests. We don't have separate CSRF tokens, so this protection depends on browser behavior.

**When JWT would fit better.** Many independent services verifying identity without sharing a session store, or non-browser clients.

## 2. Non-members get 404, members without permission get 403

**Decision.** If you aren't a member of a project, every route inside it returns 404, the same response as a project that doesn't exist. If you are a member but your role doesn't allow the action, you get 403.

**Why.** A 403 on a real project and a 404 on a fake one would let outsiders discover which project IDs exist. A test asserts the two 404 bodies are identical. Members already know the project exists, so 403 is the honest answer for them.

**Costs.** Slightly harder debugging, since "not found" can also mean "not yours". Task and comment lookups are always scoped to the project in the URL, so an ID from another project also returns 404.

## 3. Optimistic locking for task edits (vs. pessimistic row locks)

**Decision.** Each task has a `version`. An update sends the version it read, and runs `UPDATE ... WHERE id = ? AND version = ?` while incrementing it. Zero rows updated means someone else saved first, so the API returns 409.

**Why.** Two people editing the same task is rare, and edits are made over minutes (a human reads, thinks, then saves). Holding a database lock across that time would be wasteful and fragile. Optimistic locking costs nothing when there's no conflict and detects the rare one. A test fires two simultaneous edits and asserts exactly one wins.

**Contrast with the payments project.** Money transfers are short, conflicts on a hot account are common, and a lost update means wrong balances. There, pessimistic locking (`SELECT ... FOR UPDATE`) fits: take the lock, do the work in milliseconds, release it. Rule of thumb: pessimistic when conflicts are likely and the critical section is short, optimistic when conflicts are rare and the user holds the data for a long time.

**Known gap.** An update that changes nothing (for example, setting the status it already has) returns 200 even with a stale version, because there is no write to protect.

## 4. One origin through a proxy rule, not cross-site cookies

**Decision.** The frontend (static site) and API are separate deployments, but the static host forwards `/api/*` to the API. The browser sees one origin.

**Why.** Two different domains would make the session cookie cross-site: it would need `SameSite=None`, and browsers that block third-party cookies would break login. The same-origin setup mirrors the Vite dev proxy, so development and production behave the same.

**Costs.** The static host's rewrite rule is now part of the deployment. The API also needs `trust proxy` set so Express treats the forwarded HTTPS request as secure.