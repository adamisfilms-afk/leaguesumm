'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// A small cache kept in memory and on disk, so API quotas last and restarts
// are quick. A `ttl` of Infinity means the entry never expires (e.g. player
// stats from a match that has finished).
class Cache {
  constructor(dir) {
    this.dir = dir;
    this.mem = new Map();
    this.inflight = new Map();
    fs.mkdirSync(dir, { recursive: true });
  }

  file(key) {
    const h = crypto.createHash('sha1').update(key).digest('hex');
    return path.join(this.dir, h + '.json');
  }

  read(key) {
    if (this.mem.has(key)) return this.mem.get(key);
    try {
      const entry = JSON.parse(fs.readFileSync(this.file(key), 'utf8'));
      this.mem.set(key, entry);
      return entry;
    } catch {
      return null;
    }
  }

  write(key, value, ttl) {
    const entry = { value, expires: ttl === Infinity ? null : Date.now() + ttl };
    this.mem.set(key, entry);
    try {
      fs.writeFileSync(this.file(key), JSON.stringify(entry));
    } catch (err) {
      console.warn('cache write failed:', err.message);
    }
  }

  // Returns the cached value, or runs `loader` once (sharing it between
  // callers that ask at the same time). If the loader fails and an expired
  // copy exists, the stale copy is returned instead.
  async get(key, ttl, loader) {
    const entry = this.read(key);
    const fresh = entry && (entry.expires === null || entry.expires > Date.now());
    if (fresh) return entry.value;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = (async () => {
      try {
        const value = await loader();
        this.write(key, value, ttl);
        return value;
      } catch (err) {
        if (entry) {
          console.warn(`using stale cache for ${key}: ${err.message}`);
          return entry.value;
        }
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }
}

module.exports = Cache;
