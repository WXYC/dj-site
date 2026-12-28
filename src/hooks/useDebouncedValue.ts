import { useState, useEffect } from "react";

/**
 * `value`, held back until it has gone `delay` ms without changing.
 *
 * `settleKey` is for a caller that can tell a finished edit from one still in
 * progress: when the key changes, the current `value` is adopted at once and
 * the wait applies again from the next change. Omitted, nothing ever settles
 * early. The key is a primitive because it is compared by identity on every
 * render: an object built inline would differ each time, and the render that
 * adopts it would restart without end.
 *
 * `initialValue` is what a mount returns until the first delay has passed, for
 * a caller that must wait even for the value it mounted with. Omitted, the
 * first `value` is adopted at once.
 */
export function useDebouncedValue<T>(
  value: T,
  delay: number,
  settleKey?: string | number,
  initialValue: T = value,
): T {
  const [debounced, setDebounced] = useState(initialValue);
  const [settledKey, setSettledKey] = useState(settleKey);

  // Adjusted during render rather than in an effect: React re-renders before
  // committing, so no committed render pairs the new key with the old value.
  if (!Object.is(settledKey, settleKey)) {
    setSettledKey(settleKey);
    setDebounced(value);
  }

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}
