/**
 * In-process fixed-window rate limiter.
 * NOTE: state is per Node.js process. When running several instances behind a load balancer,
 * the effective limit is N x maxRequests; account lockout in the DB remains the hard control.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_KEYS = 50_000;
let lastSweep = 0;

function sweepExpired(now: number): void {
  if (now - lastSweep < 60_000 && attempts.size < MAX_KEYS) return;
  lastSweep = now;
  for (const [key, entry] of attempts) {
    if (now > entry.resetAt) attempts.delete(key);
  }
  // Hard cap: drop oldest entries if an attacker floods unique keys.
  if (attempts.size >= MAX_KEYS) {
    const overflow = attempts.size - MAX_KEYS + 1000;
    let i = 0;
    for (const key of attempts.keys()) {
      if (i++ >= overflow) break;
      attempts.delete(key);
    }
  }
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  sweepExpired(now);
  const entry = attempts.get(key);
  if (!entry || now > entry.resetAt) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000),
    };
  }
  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimit(key: string): void {
  attempts.delete(key);
}

export function rateLimitKeyCount(): number {
  return attempts.size;
}
