/** Derive each tick from the snapshot, including after a delayed callback or resume. */
export function countdownAt(remainingMs: number, receivedAt: number, now: number) {
  const remaining = Math.max(0, remainingMs - Math.max(0, now - receivedAt));
  const seconds = Math.ceil(remaining / 1000);
  return { seconds, delay: seconds ? remaining - (seconds - 1) * 1000 : null };
}

export function createCountdown(remainingMs: number, receivedAt: number) {
  const current = () => countdownAt(remainingMs, receivedAt, Date.now());
  return {
    read: () => current().seconds,
    subscribe(notify: () => void) {
      let handle: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => {
        const { delay } = current();
        if (delay !== null) handle = setTimeout(() => {
          schedule();
          notify();
        }, delay);
      };
      schedule();
      return () => clearTimeout(handle);
    },
  };
}
