# High-risk areas

Contents
- Authentication and permissions
- Outside input and matching
- Concurrency, caching and shared state
- Data changes and migrations
- Money and quantities
- Public APIs and contracts
- Agent-written changes

Use only the sections the change touches. Each item is a question to answer from the code, not a comment to post. A finding still needs a failure scenario (SKILL.md, step 5).

## Authentication and permissions

- Does every new route, handler, mutation or job check who the caller is and what they may do, on the server side?
- When several roles are allowed, is the condition "any of them" (`||`) and not "all of them" (`&&`)? Is the check made on the resource being changed, not only on a parent?
- Callers without a user: API keys, service tokens, cron jobs, webhooks. Can a field like `member`, `user` or `session` be null for them?
- Does an error path or early return skip the check?

## Outside input and matching

- Are both sides of a comparison normalized the same way (case, surrounding whitespace, Unicode form, trailing dot in domains) before checking block lists, allow lists and uniqueness?
- Is a pattern anchored? `@example.com` matches `user@evil-example.com` and `example.com.evil.org` unless bounded.
- Duplicates in the input: are they removed before insert, and does a database constraint back that up?
- Can the input be empty, huge, or of an unexpected type? What happens then?
- Is any input built into SQL, shell, HTML, a path or a URL without escaping or parameters?

## Concurrency, caching and shared state

- Read-modify-write (`count = record.count + 1`, then save): can two callers interleave and lose an update? Prefer an atomic update.
- Lazy initialization under a lock: is the value checked again after the lock is taken? What is stored when the computation fails: an error value, a nil, a partial result?
- Does a read operation write (statistics, counters, "last seen")? Does that write run inside another transaction that may roll it back?
- Is shared state read or written outside the lock that guards it anywhere else in the file?
- Can a record be deleted between being read from a cache and being used?
- Tests of concurrent code: do they wait for every thread or task before asserting?

## Data changes and migrations

- Does a delete or update filter on every condition it should (type, owner, tenant)? Read the `where` clause as a set: what else matches it?
- Can a migration run on a large table without locking it for long? Can it be rolled back? Does old code still run against the new schema during deploy?
- Are defaults and nullability right for existing rows?

## Money and quantities

- Floating point used for money; rounding direction; currency mixed in arithmetic.
- Limits: amounts or sizes past 32-bit or platform maximums, negative quantities, zero.

## Public APIs and contracts

- Does the change break a documented guarantee (return never null, sorted output, error type)? Read the interface's documentation, not only the implementation.
- Did a signature, default value, return type or raised error change for existing callers? Search for callers in the repository.
- Equality and hashing: do objects that compare equal still hash equal? Does the new comparison raise for inputs the old one accepted?

## Agent-written changes

- Does the description match the diff? List what the description claims and check each claim.
- Were tests deleted, skipped, loosened, or changed to match the new output without a reason?
- Are there edits outside the stated scope (formatting sweeps, unrelated files, dependency bumps)?
- Do new tests fail on the old code, or would they pass either way?
