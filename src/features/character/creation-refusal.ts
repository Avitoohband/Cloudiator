// What the "Create your gladiator" dialog says when the server refused a creation it sent (an account that already has its gladiator is
// handled before this: the dialog reads it and closes). Pure, so the dialog only shows it. The name's refusals describe the name field.
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';

/** A `conflict` creation: the name is taken (or the account has its gladiator, which the dialog could not read). */
export const NAME_TAKEN = 'This name may already be taken, or this account already has a gladiator. Choose another name and try again.';
/** An `invalid` creation: the server refused the name or the points. */
export const NAME_OR_POINTS = 'Check your name and allocate exactly 10 whole points.';

/**
 * The line for a refused creation: the name (`conflict`, `invalid`), the session, the creation rate limit (with its wait, at least a second),
 * the day's 1,000 receipted commands (`action-limit`, 2.0; nothing was written), else an unconfirmed send (the same draft retries safely).
 */
export function creationRefusal(code: string, retryAfterMs?: number): string {
  if (code === 'conflict') return NAME_TAKEN;
  if (code === 'invalid') return NAME_OR_POINTS;
  if (code === 'unauthenticated') return 'Your session has expired. Sign in with Google again; your draft is safe.';
  if (code === 'rate-limited') return `Too many attempts. Wait ${Math.ceil(Math.max(1000, Number.isFinite(retryAfterMs) ? retryAfterMs! : 60_000) / 1000)} seconds before retrying.`;
  if (code === 'action-limit') return ACTION_LIMIT_TEXT;
  return 'Creation could not be confirmed. Retry with this draft to safely check the same request.';
}
