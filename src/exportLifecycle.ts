export type ExportStage = 'working' | 'paused' | 'recovering';

export function createExportLifecycle(signal?: AbortSignal, onStage?: (stage: ExportStage) => void) {
  signal?.throwIfAborted();

  let disposed = false;
  let hidden = document.visibilityState === 'hidden';
  let interruptions = Number(hidden);
  let foreground: Exclude<ExportStage, 'paused'> = 'working';
  let lastStage: ExportStage | undefined;
  let wakeLock: WakeLockSentinel | undefined;
  let lockGeneration = 0;
  const waiters = new Set<(resume: boolean) => void>();

  function reportStage() {
    const stage = hidden ? 'paused' : foreground;
    if (stage !== lastStage) {
      lastStage = stage;
      onStage?.(stage);
    }
  }

  function releaseLock() {
    lockGeneration += 1;
    if (wakeLock && !wakeLock.released) void wakeLock.release().catch(() => undefined);
    wakeLock = undefined;
  }

  async function requestLock() {
    const generation = ++lockGeneration;
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (!lock) return;
      if (generation === lockGeneration && !disposed && !hidden) wakeLock = lock;
      else if (!lock.released) await lock.release();
    } catch {
      // The visibility gate also works on browsers and LAN previews without a wake lock.
    }
  }

  function settleWaiters(resume: boolean) {
    for (const settle of waiters) settle(resume);
    waiters.clear();
  }

  function updateVisibility() {
    if (disposed) return;
    const nextHidden = document.visibilityState === 'hidden';
    if (hidden === nextHidden) return;

    hidden = nextHidden;
    if (hidden) {
      interruptions += 1;
      releaseLock();
    } else {
      settleWaiters(true);
      void requestLock();
    }
    reportStage();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('visibilitychange', updateVisibility);
    signal?.removeEventListener('abort', dispose);
    releaseLock();
    settleWaiters(false);
  }

  document.addEventListener('visibilitychange', updateVisibility);
  signal?.addEventListener('abort', dispose, { once: true });
  reportStage();
  if (!hidden) void requestLock();

  return {
    get interruptions() {
      updateVisibility();
      return interruptions;
    },
    waitForForeground() {
      signal?.throwIfAborted();
      updateVisibility();
      if (!hidden) return;
      return new Promise<void>((resolve, reject) => {
        waiters.add((resume) => {
          if (resume) resolve();
          else reject(signal?.reason ?? new DOMException('Export stopped.', 'AbortError'));
        });
      });
    },
    setForegroundStage(stage: typeof foreground) {
      if (disposed) return;
      foreground = stage;
      reportStage();
    },
    dispose,
  };
}

export type ExportLifecycle = ReturnType<typeof createExportLifecycle>;
