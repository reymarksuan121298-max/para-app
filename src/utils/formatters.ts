export function formatDate(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

export function formatTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

export function formatSecondsToMinutes(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

/**
 * Combines first, middle, and last names into a clean, single-spaced string.
 * Omits middle name cleanly if not present.
 */
export function formatFullName(
  firstName?: string | null,
  middleName?: string | null,
  lastName?: string | null,
  fallback = 'User'
): string {
  const parts = [firstName?.trim(), middleName?.trim(), lastName?.trim()].filter(
    (part): part is string => Boolean(part && part.length > 0)
  );
  return parts.length > 0 ? parts.join(' ') : fallback;
}

