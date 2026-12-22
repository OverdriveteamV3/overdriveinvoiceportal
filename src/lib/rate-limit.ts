import { Redis } from "@upstash/redis";

let redis: Redis | null | undefined;

function redisClient(): Redis | null {
  if (redis !== undefined) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "";
  redis = url && token ? new Redis({ url, token }) : null;
  return redis;
}

const memory = new Map<string, { count: number; resetAt: number }>();

/**
 * Fixed-window limiter. Uses Upstash Redis when configured so limits hold across serverless instances,
 * otherwise falls back to per-instance memory.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; retryAfter: number }> {
  const bucket = `ratelimit:${key}:${Math.floor(Date.now() / (windowSeconds * 1000))}`;
  const client = redisClient();
  if (client) {
    try {
      const count = await client.incr(bucket);
      if (count === 1) await client.expire(bucket, windowSeconds);
      return { ok: count <= limit, retryAfter: windowSeconds };
    } catch {
      // Fall back to memory if Redis is unreachable.
    }
  }
  const now = Date.now();
  const entry = memory.get(bucket);
  if (!entry || entry.resetAt < now) {
    memory.set(bucket, { count: 1, resetAt: now + windowSeconds * 1000 });
    if (memory.size > 5000) {
      for (const [k, v] of memory) if (v.resetAt < now) memory.delete(k);
    }
    return { ok: true, retryAfter: windowSeconds };
  }
  entry.count += 1;
  return { ok: entry.count <= limit, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}
