import { createClient } from 'redis';

/** The backing store could not be reached, or it failed. The data may well still exist. */
export class StoreUnavailableError extends Error {
  /** The underlying failure, kept so it shows up when the error is logged. */
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'StoreUnavailableError';
    this.cause = cause;
  }
}

/**
 * The storage operations the game needs. Every method rejects with StoreUnavailableError when
 * the backend fails, so a caller can tell "the key is not there" from "I could not look".
 */
export interface KvStore {
  get(key: string): Promise<string | null>;
  getMany(keys: string[]): Promise<Array<string | null>>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Writes only when the key does not exist. Resolves to whether it wrote. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  /**
   * Replaces the value (or deletes the key when `next` is null) only if the key still holds
   * `expected`. Resolves to whether it wrote.
   */
  compareAndSet(key: string, expected: string, next: string | null, ttlSeconds: number): Promise<boolean>;
  del(keys: string[]): Promise<void>;
  expire(keys: string[], ttlSeconds: number): Promise<void>;
  setAdd(key: string, member: string): Promise<void>;
  setRemove(key: string, members: string[]): Promise<void>;
  /** The members of a set, in no particular order: it can differ between two reads. */
  setMembers(key: string): Promise<string[]>;
  /** Adds one to a counter that expires `ttlSeconds` after its first increment. */
  increment(key: string, ttlSeconds: number): Promise<number>;
}

type MemoryEntry = { value: string | Set<string> | number; expiresAt: number | null };
type RedisClient = ReturnType<typeof createClient>;

// Kept on globalThis because the dev server re-evaluates modules on every edit, and each
// re-evaluation would otherwise start with an empty store and a new Redis connection.
const shared = globalThis as typeof globalThis & {
  __impostorMemory?: Map<string, MemoryEntry>;
  __impostorRedis?: { client: RedisClient; ready: Promise<unknown> };
};

function memoryEntries(): Map<string, MemoryEntry> {
  if (!shared.__impostorMemory) shared.__impostorMemory = new Map();
  return shared.__impostorMemory;
}

function liveEntry(key: string): MemoryEntry | undefined {
  const entries = memoryEntries();
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
    entries.delete(key);
    return undefined;
  }
  return entry;
}

function stringValue(key: string): string | null {
  const value = liveEntry(key)?.value;
  return typeof value === 'string' ? value : null;
}

const expiry = (ttlSeconds: number) => Date.now() + ttlSeconds * 1000;

// Values are stored as strings, like in Redis, so a caller never shares an object with the
// store and compareAndSet has the same semantics on both backends.
const memoryStore: KvStore = {
  async get(key) {
    return stringValue(key);
  },
  async getMany(keys) {
    return keys.map(stringValue);
  },
  async set(key, value, ttlSeconds) {
    memoryEntries().set(key, { value, expiresAt: expiry(ttlSeconds) });
  },
  async setIfAbsent(key, value, ttlSeconds) {
    if (liveEntry(key)) return false;
    memoryEntries().set(key, { value, expiresAt: expiry(ttlSeconds) });
    return true;
  },
  async compareAndSet(key, expected, next, ttlSeconds) {
    if (stringValue(key) !== expected) return false;
    if (next === null) memoryEntries().delete(key);
    else memoryEntries().set(key, { value: next, expiresAt: expiry(ttlSeconds) });
    return true;
  },
  async del(keys) {
    for (const key of keys) memoryEntries().delete(key);
  },
  async expire(keys, ttlSeconds) {
    for (const key of keys) {
      const entry = liveEntry(key);
      if (entry) entry.expiresAt = expiry(ttlSeconds);
    }
  },
  async setAdd(key, member) {
    const entry = liveEntry(key);
    if (entry && entry.value instanceof Set) entry.value.add(member);
    else memoryEntries().set(key, { value: new Set([member]), expiresAt: null });
  },
  async setRemove(key, members) {
    const entry = liveEntry(key);
    if (entry && entry.value instanceof Set) {
      for (const member of members) entry.value.delete(member);
    }
  },
  async setMembers(key) {
    const entry = liveEntry(key);
    if (!entry || !(entry.value instanceof Set)) return [];
    // A set has no order, and some Redis providers start each read at a different member.
    // Doing the same here makes code that relies on the order fail in development and tests.
    const members = Array.from(entry.value);
    const start = Math.floor(Math.random() * members.length);
    return [...members.slice(start), ...members.slice(0, start)];
  },
  async increment(key, ttlSeconds) {
    const entry = liveEntry(key);
    if (entry && typeof entry.value === 'number') {
      entry.value += 1;
      return entry.value;
    }
    memoryEntries().set(key, { value: 1, expiresAt: expiry(ttlSeconds) });
    return 1;
  },
};

const CONNECT_TIMEOUT_MS = 5000;

// GET, compare and SET run as one script, so no other writer can slip in between them.
const COMPARE_AND_SET_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then
  redis.call('DEL', KEYS[1])
else
  redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
end
return 1`;

// The TTL is set only by the first increment, so the window does not slide with each request.
const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return count`;

async function redisClient(): Promise<RedisClient> {
  if (!shared.__impostorRedis) {
    const client = createClient({
      url: process.env.REDIS_URL,
      // Without this the client queues commands while it is disconnected, and a request would
      // hang until the platform kills it instead of failing fast.
      disableOfflineQueue: true,
      socket: { connectTimeout: CONNECT_TIMEOUT_MS },
    });
    client.on('error', (error) => console.error('[redis] client error:', error));
    const ready = client.connect();
    // The rejection is reported to whoever awaits `ready` below; this only keeps Node from
    // treating it as unhandled when nobody is waiting.
    ready.catch(() => {});
    shared.__impostorRedis = { client, ready };
  }

  const { client, ready } = shared.__impostorRedis;
  if (client.isReady) return client;

  // The client keeps retrying the connection on its own, so `ready` can stay pending for as
  // long as Redis is down. Waiting is bounded here, and the next request tries again.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out connecting to Redis')), CONNECT_TIMEOUT_MS);
  });
  try {
    await Promise.race([ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
  return client;
}

async function withRedis<T>(run: (client: RedisClient) => Promise<T>): Promise<T> {
  try {
    return await run(await redisClient());
  } catch (error) {
    throw new StoreUnavailableError('Redis operation failed', error);
  }
}

const redisStore: KvStore = {
  get(key) {
    return withRedis((client) => client.get(key));
  },
  getMany(keys) {
    if (keys.length === 0) return Promise.resolve([]);
    return withRedis((client) => client.mGet(keys));
  },
  async set(key, value, ttlSeconds) {
    await withRedis((client) => client.set(key, value, { expiration: { type: 'EX', value: ttlSeconds } }));
  },
  async setIfAbsent(key, value, ttlSeconds) {
    const reply = await withRedis((client) =>
      client.set(key, value, { expiration: { type: 'EX', value: ttlSeconds }, condition: 'NX' })
    );
    return reply !== null;
  },
  async compareAndSet(key, expected, next, ttlSeconds) {
    const reply = await withRedis((client) =>
      client.eval(COMPARE_AND_SET_SCRIPT, {
        keys: [key],
        arguments: [expected, next ?? '', String(ttlSeconds)],
      })
    );
    return Number(reply) === 1;
  },
  async del(keys) {
    if (keys.length === 0) return;
    await withRedis((client) => client.del(keys));
  },
  async expire(keys, ttlSeconds) {
    if (keys.length === 0) return;
    await withRedis((client) => Promise.all(keys.map((key) => client.expire(key, ttlSeconds))));
  },
  async setAdd(key, member) {
    await withRedis((client) => client.sAdd(key, member));
  },
  async setRemove(key, members) {
    if (members.length === 0) return;
    await withRedis((client) => client.sRem(key, members));
  },
  setMembers(key) {
    return withRedis((client) => client.sMembers(key));
  },
  async increment(key, ttlSeconds) {
    const reply = await withRedis((client) =>
      client.eval(INCREMENT_SCRIPT, { keys: [key], arguments: [String(ttlSeconds)] })
    );
    return Number(reply);
  },
};

/**
 * Redis when REDIS_URL is set, otherwise a store that lives in this process. The in-process
 * store is refused in production: serverless instances do not share memory, so players of the
 * same game would each see a different one.
 */
export function getStore(): KvStore {
  if (process.env.REDIS_URL) return redisStore;
  if (process.env.VERCEL_ENV === 'production') {
    throw new StoreUnavailableError('REDIS_URL is not set in production');
  }
  return memoryStore;
}
