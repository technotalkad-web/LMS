# 0040. The mail function accepts every current secret key of its project

Status: Proposed 2026-12-25. Accepted when the owner merges the pull request that carries it.
Date: 2026-12-25
Deciders: owner

## Context

All mail leaves the LMS through one Supabase Edge Function, `send-smtp`. The Worker calls it with the secret key it holds as `SUPABASE_SERVICE_ROLE_KEY`. The function compared that bearer with one injected value, read once when the function started.

Supabase lets a project have several secret keys at the same time, so that a key can be replaced while mail keeps going. With a comparison against one value that was not possible: as soon as the Worker held the new key, the function would refuse it and no mail would go out. The injected value cannot be set by us (the platform refuses custom names that begin with `SUPABASE_`).

## Decision

1. The function accepts a bearer that equals any key in `SUPABASE_SECRET_KEYS` (the dictionary of the project's current secret keys that the platform gives every function) or the value of `SUPABASE_SERVICE_ROLE_KEY`. Both are read on every request.
2. Every candidate is compared by SHA-256 digest, over all bytes, with no early exit.
3. An accepted request writes one log line with the name of the key that matched, types and lengths, never a key. Refused requests write at most one line per 10 seconds, with a count of the lines held back. A name that is not a short lower-case label could be key text and is replaced by its position.
4. Only the function changes. The Worker sends the same header as before, so every released version keeps working with it.
5. The order for replacing a key is: create the new key; redeploy the function; prove from the log line that the function knows the new key; switch the Worker; prove from the log line that the Worker uses it; move every other user of the key; only then delete the old key. On staging first, completely.
6. A project has one secret key, and two only while a key is being replaced. A key name is a short lower-case label.
7. After any change of a Worker secret, going back to an older release is a run of the production deploy on the older tag, never a Cloudflare version rollback: an older Worker version is treated as holding the older secret values.

## Alternatives

- **A separate token for the function.** Needs Worker code and a release, adds a secret in two places in each environment, and the function would still have to accept the old form for a rollback. Not now.
- **Asking the platform on every request whether the key is live.** No injected variable needed, but one more network call and one more way to fail for each mail. Kept as the fallback if the dictionary proves not to follow the project's keys.

## Consequences

- Every key the function accepts already has full database access, so no caller gains anything. If the platform later offers secret keys with narrower rights, such a key would open this function too; decision 1 is looked at again then.
- A deleted key stops opening the database at once. That it also stops opening the function depends on how the platform refreshes the injected values, which its documentation does not state. It is checked after each delete; a stricter rule for the service variable is the next step if a deleted key lingers.
- A service variable shorter than 32 characters is no longer accepted.
- The function is deployed from the Supabase dashboard, with JWT verification off, on each project separately. It does not ship with a release tag.

## Verification

- `tests/unit/send-smtp-auth.test.ts` evaluates the check from the text of the function file.
- On staging after the deploy: a known key is accepted, an unknown bearer, no bearer and a publishable key are refused, and a test mail arrives.
