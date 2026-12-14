const MAX_ATTEMPTS = 3;
const WINDOW_MS = 10 * 60_000;
const MAX_TRACKED_CLIENTS = 4_096;

export function createExportRateLimiter() {
  const clients = new Map();

  function prune(now = performance.now()) {
    for (const [address, entry] of clients) {
      if (entry.expiresAt > now) break;
      clients.delete(address);
    }
  }

  function consume(address, now = performance.now()) {
    prune(now);
    const entry = clients.get(address);
    if (entry) {
      if (entry.attempts >= MAX_ATTEMPTS) return Math.ceil((entry.expiresAt - now) / 1_000);
      entry.attempts++;
      return 0;
    }
    if (clients.size >= MAX_TRACKED_CLIENTS) {
      const oldest = clients.values().next().value;
      return Math.ceil((oldest.expiresAt - now) / 1_000);
    }
    clients.set(address, { attempts: 1, expiresAt: now + WINDOW_MS });
    return 0;
  }

  return { consume, prune, clear: () => clients.clear() };
}
