// Safe page fetcher. The agent fetches URLs that users paste, so every request
// is checked against private networks (SSRF), the resolved IP is pinned for the
// connection, redirects are re-checked hop by hop, and size and time are capped.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { config } from '../config.js';

export class FetchError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'FetchError';
    this.code = code;
  }
}

const PRIVATE_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const v4ToInt = (ip) => ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8');
  }
  return true;
}

export function validateUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new FetchError('That is not a valid URL.', 'invalid_url');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new FetchError('Only http and https links are supported.', 'invalid_url');
  if (url.username || url.password) throw new FetchError('Links with credentials are not allowed.', 'invalid_url');
  if (!config.fetch.allowPrivateHosts) {
    if (url.port && !['80', '443'].includes(url.port)) throw new FetchError('Only standard web ports are allowed.', 'blocked_host');
    if (/^(localhost|.*\.local|.*\.internal)$/i.test(url.hostname)) throw new FetchError('Private hosts are not allowed.', 'blocked_host');
  }
  url.hash = '';
  return url;
}

function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: 4 }];
    const ok = config.fetch.allowPrivateHosts ? list : list.filter((a) => !isPrivateAddress(a.address));
    if (!ok.length) return callback(new FetchError(`Blocked private address for ${hostname}.`, 'blocked_host'));
    if (options && options.all) return callback(null, ok);
    return callback(null, ok[0].address, ok[0].family);
  });
}

function requestOnce(url) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    if (net.isIP(url.hostname) && !config.fetch.allowPrivateHosts && isPrivateAddress(url.hostname)) {
      reject(new FetchError('Private addresses are not allowed.', 'blocked_host'));
      return;
    }
    const req = mod.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        timeout: config.fetch.timeoutMs,
        headers: {
          'User-Agent': 'CutoffBot/1.0 (hackathon deadline reader)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'en',
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          resolve({ redirect: new URL(res.headers.location, url).toString(), status });
          return;
        }
        const type = String(res.headers['content-type'] || '');
        if (status >= 400) {
          res.resume();
          reject(new FetchError(`The page answered with HTTP ${status}.`, `http_${status}`));
          return;
        }
        if (type && !/text\/|html|xml|json/i.test(type)) {
          res.resume();
          reject(new FetchError(`Unsupported content type: ${type.split(';')[0]}.`, 'unsupported_type'));
          return;
        }
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        let stream = res;
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks = [];
        let size = 0;
        stream.on('data', (c) => {
          size += c.length;
          if (size > config.fetch.maxBytes) {
            req.destroy();
            reject(new FetchError('The page is too large to read.', 'too_large'));
            return;
          }
          chunks.push(c);
        });
        stream.on('end', () => resolve({ status, contentType: type, body: Buffer.concat(chunks).toString('utf8') }));
        stream.on('error', (e) => reject(new FetchError(`Could not decode the page: ${e.message}`, 'decode_error')));
      },
    );
    req.on('timeout', () => req.destroy(new FetchError('The page took too long to answer.', 'timeout')));
    req.on('error', (e) => reject(e instanceof FetchError ? e : new FetchError(e.code === 'ENOTFOUND' ? 'There is no website at that address. Check the link for a typo.' : `Could not reach the page: ${e.code || e.message}`, e.code || 'network_error')));
    req.end();
  });
}

const cache = new Map();

export function clearFetchCache() {
  cache.clear();
}

/**
 * Fetch a page's HTML safely.
 * @param {string} rawUrl
 * @param {{ useCache?: boolean }} [opts]
 * @returns {Promise<{ url: string, finalUrl: string, status: number, contentType: string, html: string, fromCache: boolean, ms: number }>}
 */
export async function fetchHtml(rawUrl, opts = {}) {
  const started = Date.now();
  let url = validateUrl(rawUrl);
  const key = url.toString();
  if (opts.useCache) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < config.fetch.cacheTtlMs) return { ...hit.value, fromCache: true, ms: Date.now() - started };
  }
  for (let hop = 0; hop < 5; hop++) {
    let res;
    try {
      res = await requestOnce(url);
    } catch (err) {
      // One retry for a dropped or reset connection; anything else is final.
      if (!['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'timeout'].includes(err.code)) throw err;
      res = await requestOnce(url);
    }
    if (res.redirect) {
      url = validateUrl(res.redirect);
      continue;
    }
    const value = { url: key, finalUrl: url.toString(), status: res.status, contentType: res.contentType, html: res.body, fromCache: false };
    if (opts.useCache) {
      cache.set(key, { at: Date.now(), value });
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    }
    return { ...value, ms: Date.now() - started };
  }
  throw new FetchError('Too many redirects.', 'too_many_redirects');
}
