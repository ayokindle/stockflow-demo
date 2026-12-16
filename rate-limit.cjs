// Counts attempts per key in memory. Counts reset when the app restarts.
module.exports = function createLimiter({ max, minutes }) {
  const entries = new Map();
  const timer = setInterval(() => { for (const [key, entry] of entries) if (entry.until <= Date.now()) entries.delete(key); }, 60000);
  timer.unref();
  const current = key => {
    const entry = entries.get(key);
    return entry && entry.until > Date.now() ? entry : null;
  };
  return {
    // Minutes left to wait, or 0 when another attempt is allowed.
    wait(key) {
      const entry = current(key);
      return entry && entry.count >= max ? Math.ceil((entry.until - Date.now()) / 60000) : 0;
    },
    hit(key) {
      const entry = current(key) || { count: 0, until: Date.now() + minutes * 60000 };
      entry.count++;
      entries.set(key, entry);
    },
    clear(key) { entries.delete(key); }
  };
};
module.exports.waitText = minutes => `${minutes} minute${minutes === 1 ? '' : 's'}`;
