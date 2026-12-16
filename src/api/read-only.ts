/**
 * Read-only lock for Procore API calls.
 *
 * `PROCORE_READ_ONLY` defaults to on: only GET and HEAD requests reach Procore,
 * and every create, change or delete is refused before anything is sent. Set it
 * to "false" to allow writes. Any value other than true/false (case-insensitive)
 * throws, so a typo can never silently unlock writes. `src/index.ts` calls
 * `isReadOnly()` at startup so a bad value stops the server before it serves.
 */

/** Error name for a write refused by the read-only lock; no request was sent. */
export const READ_ONLY_BLOCKED = "ReadOnlyBlocked";

const READ_METHODS = new Set(["GET", "HEAD"]);

export function isReadOnly(): boolean {
  const raw = process.env.PROCORE_READ_ONLY?.trim().toLowerCase();
  if (!raw) return true;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(
    `PROCORE_READ_ONLY must be "true" or "false", got ${JSON.stringify(process.env.PROCORE_READ_ONLY)}. ` +
      `Unset it to keep the default (read-only).`
  );
}

/** Throws a READ_ONLY_BLOCKED error when the lock is on and `method` is not a read. */
export function assertMethodAllowed(method: string): void {
  const verb = method.toUpperCase();
  if (READ_METHODS.has(verb) || !isReadOnly()) return;
  const err = new Error(
    `Read-only mode: ${verb} requests are blocked, so nothing was sent to Procore. ` +
      `This server only reads data. An admin can set PROCORE_READ_ONLY=false and restart it to allow changes.`
  );
  err.name = READ_ONLY_BLOCKED;
  throw err;
}
