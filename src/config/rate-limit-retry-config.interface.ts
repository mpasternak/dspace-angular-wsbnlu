import { Config } from './config.interface';

/**
 * Settings for retrying REST API requests that get HTTP 429 (Too Many Requests),
 * used by the RateLimitInterceptor. All limits apply to each request on its own.
 */
export interface RateLimitRetryConfig extends Config {
  /**
   * Whether GET, HEAD and OPTIONS requests to the REST API are retried after a 429
   */
  enabled: boolean;

  /**
   * Maximum number of retries of a single request
   */
  maxRetries: number;

  /**
   * Longest single wait (in seconds) that is accepted. If Retry-After asks for longer,
   * the request fails at once.
   */
  maxWaitSeconds: number;

  /**
   * Longest total wait (in seconds) of a single request, over all its retries
   */
  totalWaitSeconds: number;
}

/**
 * Used for the settings that are missing from the configuration
 */
export const DEFAULT_RATE_LIMIT_RETRY_CONFIG: RateLimitRetryConfig = {
  enabled: true,
  maxRetries: 3,
  maxWaitSeconds: 20,
  totalWaitSeconds: 30,
};
