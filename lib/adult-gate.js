// +18 gizli giriş kapısı.
// Kod, profil anahtarından (X-Lovell-Key) HMAC ile türetilir; iki yönlü saklanmaz ve başka anahtara geçmez.
// Yani kodu bilen kişi anahtarı da bilmeden giremez, anahtarı değiştirince kod da değişir.

const enc = new TextEncoder();
// İnsan tarafından yazılabilir küçük harf/rakam alfabesi (I, O, 0, 1 yok)
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
// Gizli tuz: ADULT_SALT tanımlıysa o, değilse sabit tuz kullanılır
const salt = env => String(env?.ADULT_SALT || 'lovell-18-hidden-door');

async function digest(secret, key) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(String(key || '').toLowerCase())));
}

/** Profil anahtarı → 10 karakterlik erişim kodu. Aynı anahtar her zaman aynı kodu üretir. */
export async function adultCode(env, key) {
  if (!key) return '';
  const bytes = await digest(salt(env), key);
  let out = '';
  for (let i = 0; i < 10; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

/** Girilen kod gerçekten bu anahtarın kodu mu? */
export async function adultCodeOk(env, key, given) {
  const expect = await adultCode(env, key);
  if (!expect) return false;
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const a = norm(expect), b = norm(given);
  if (!b) return false;
  // Sabit zamanlı karşılaştırma
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}