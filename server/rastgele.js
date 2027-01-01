// SON KART - tahmin edilemez rastgelelik ve oda kodu. Node'da da tarayıcıda da çalışır (Web Crypto).
const { crypto } = globalThis;
export function randomInt(n) { // 0 <= x < n, yanlılık yok
  const top = Math.floor(2 ** 32 / n) * n, a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= top);
  return a[0] % n;
}
const SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const randomToken = (n = 24) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => SAFE[b & 63]).join('');

const CODE_LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ23456789';   // I/O/0/1 gibi karışanlar yok
export const newCode = () => Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
export const cleanCode = (raw) => (typeof raw === 'string' ? raw.slice(0, 40).replace(/[iı]/g, 'I').toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

// Saniyede en çok perSecond, kısa süreli en çok burst mesaj
export function makeBucket(rate) {
  let tokens = rate.burst, last = Date.now(), dropped = 0, warned = 0;
  return () => {
    const now = Date.now();
    tokens = Math.min(rate.burst, tokens + ((now - last) / 1000) * rate.perSecond);
    last = now;
    if (tokens >= 1) { tokens--; dropped = Math.max(0, dropped - 1); return 'ok'; }
    if (++dropped > rate.drops) return 'close';
    if (now - warned > 2000) { warned = now; return 'warn'; }
    return 'drop';
  };
}
