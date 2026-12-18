/** Shared per-page request budget below the public API's 120/minute limit.
 * Background refreshes yield to history requests instead of piling up.
 */
export class PublicRequestBudget {
  private started: number[] = [];
  private active = 0;
  private waiting: Array<() => void> = [];
  private wake: ReturnType<typeof setTimeout> | undefined;
  private blockedUntil = 0;

  constructor(private readonly cap = 96, private readonly concurrency = 6, private readonly windowMs = 60_000) {}

  private prune(now: number): void {
    this.started = this.started.filter((at) => at > now - this.windowMs);
  }

  private available(now: number): boolean {
    this.prune(now);
    return now >= this.blockedUntil && this.active < this.concurrency && this.started.length < this.cap;
  }

  private drain(): void {
    if (this.wake !== undefined) clearTimeout(this.wake);
    this.wake = undefined;
    while (this.waiting.length && this.available(Date.now())) this.waiting.shift()!();
    if (this.waiting.length && this.active < this.concurrency) {
      const now = Date.now();
      const next = Math.max(this.blockedUntil, this.started.length >= this.cap ? this.started[0]! + this.windowMs : now);
      this.wake = setTimeout(() => this.drain(), Math.max(1, next - now));
    }
  }

  async request(url: string, background = false): Promise<Response | null> {
    const now = Date.now();
    if (background && (this.waiting.length || !this.available(now))) return null;
    await new Promise<void>((resolve) => {
      const start = () => { this.active++; this.started.push(Date.now()); resolve(); };
      if (this.available(Date.now()) && this.waiting.length === 0) start();
      else { this.waiting.push(start); this.drain(); }
    });
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After');
        const parsed = retry ? Number(retry) * 1000 : NaN;
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + (Number.isFinite(parsed) ? Math.max(1000, parsed) : 60_000));
      }
      return response;
    } finally { this.active--; this.drain(); }
  }
}
