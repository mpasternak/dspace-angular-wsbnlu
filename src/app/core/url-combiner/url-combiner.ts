import { isEmpty } from '@dspace/shared/utils/empty.util';

/**
 * Bounded cache of normalized urls, keyed by the joined parts. The same urls are combined
 * thousands of times per page render; the normalization below is a pure function of the
 * joined string, so it can be memoized safely.
 */
const NORMALIZED_URL_CACHE_MAX = 1000;
const normalizedUrlCache = new Map<string, string>();

/**
 * Combines a variable number of strings representing parts
 * of a URL in to a single, normalized URL
 */
export class URLCombiner {
  private parts: string[];

  /**
   * Creates a new URLCombiner
   *
   * @param parts
   *      a variable number of strings representing parts of a URL
   */
  constructor(...parts: string[]) {
    // can't do this in the constructor signature,
    // because of the spread operator
    this.parts = parts;
  }

  /**
   * Combines the parts of this URLCombiner in to a single,
   * normalized URL
   *
   * e.g.  new URLCombiner('http:/foo.com/', '/bar', 'id', '5').toString()
   * returns: http://foo.com/bar/id/5
   *
   * @return {string}
   *      The combined URL
   */
  toString(): string {
    if (isEmpty(this.parts)) {
      return '';
    } else {
      const joined = this.parts.join('/');
      const cached = normalizedUrlCache.get(joined);
      if (cached !== undefined) {
        return cached;
      }
      let url = joined;

      // make sure protocol is followed by two slashes
      url = url.replace(/:\//g, '://');

      // remove consecutive slashes
      url = url.replace(/([^:\s])\/+/g, '$1/');

      // remove trailing slash
      url = url.replace(/\/($|\?|&|#[^!])/g, '$1');

      // replace ? in parameters with &
      url = url.replace(/(\?.+)\?/g, '$1&');

      if (normalizedUrlCache.size >= NORMALIZED_URL_CACHE_MAX) {
        // drop the oldest entry (Map keeps insertion order)
        normalizedUrlCache.delete(normalizedUrlCache.keys().next().value);
      }
      normalizedUrlCache.set(joined, url);
      return url;
    }
  }

}
