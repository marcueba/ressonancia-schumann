/** A reading repeated from an earlier run is normal for a few hours; beyond this, the job fails. */
export const MAX_HOURS_WITHOUT_NEW_READING = 12;

/** Exit code for one run: 0 only when something was stored or the last stored reading is recent. */
export function exitCodeFor(result: string, latestAgeHours: number | null): number {
  if (result === 'persisted') return 0;
  if (result === 'already_exists') return latestAgeHours !== null && latestAgeHours <= MAX_HOURS_WITHOUT_NEW_READING ? 0 : 1;
  return 1;
}
