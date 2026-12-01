import { Redis } from "ioredis";
import { config } from "../config.js";

/**
 * BullMQ needs `maxRetriesPerRequest: null` on connections used by Workers and QueueEvents (they hold
 * long-blocking Redis commands). Each part gets its own connection, because blocking commands can't share one.
 */
export function createRedis() {
  return new Redis(config.redisUrl, { maxRetriesPerRequest: null });
}
