// dist/ klasörünü hazırlar (Cloudflare Workers statik dosyaları). Hem `npm run yayinla` hem GitHub Actions kullanır.
//
//  - Yalnızca tarayıcının gerçekten yüklediği src dosyaları kopyalanır (main.js'in import zinciri + style.css);
//    sunucu tarafı veri dosyaları (ör. 4 MB'lık arşiv JSON'u) yayına girmez.
//  - Her dosyanın adresine içerik özeti eklenir (?v=<hash>) ve _headers ile bir yıl "immutable" önbelleğe alınır:
//    tekrar gelen ziyaretçi JS/CSS için sunucuya hiç gitmez, yeni yayında adres değiştiği için eskisi takılmaz.
//  - esbuild kuruluysa (npm i -D esbuild) JS ve CSS ayrıca küçültülür; kurulu değilse dosyalar olduğu gibi kopyalanır.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const hash = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);

let esbuild = null;
try { esbuild = await import('esbuild'); } catch { /* isteğe bağlı */ }

async function minify(code, loader) {
  if (!esbuild) return code;
  try {
    // target belirtilmez: modern CSS (color-mix, animation-timeline, iç içe kurallar) olduğu gibi kalır.
    const out = await esbuild.transform(code, {loader, minify: true, legalComments: 'none'});
    return out.code;
  } catch (e) {
    console.warn(`  ! ${loader} küçültülemedi, olduğu gibi kopyalanıyor: ${e.message.split('\n')[0]}`);
    return code;
  }
}

// main.js'ten başlayıp göreli statik import'ları (./, ../) izler.
const IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,]+\s*from\s*)?|\bexport\s*[\w*{}\s,]+\s*from\s*)(['"])(\.{1,2}\/[^'"?]+\.js)\2/g;
function collect(entry, seen = new Map()) {
  const abs = path.resolve(entry);
  if (seen.has(abs)) return seen;
  const code = fs.readFileSync(abs, 'utf8');
  seen.set(abs, code);
  for (const m of code.matchAll(IMPORT_RE)) collect(path.resolve(path.dirname(abs), m[3]), seen);
  return seen;
}

export async function buildDist({skipPosters = false} = {}) {
  fs.rmSync(DIST, {recursive: true, force: true});
  const modules = collect(path.join(ROOT, 'src', 'main.js'));
  // Önce bağımlılıklar küçültülüp özetlenir, sonra onları içe aktaranların adresleri güncellenir (en derinden yukarı).
  const versions = new Map();   // mutlak yol → hash
  const order = [...modules.keys()].reverse();
  for (const abs of order) {
    let code = modules.get(abs);
    code = code.replace(IMPORT_RE, (all, head, q, spec) => {
      const v = versions.get(path.resolve(path.dirname(abs), spec));
      return v ? `${head}${q}${spec}?v=${v}${q}` : all;
    });
    code = await minify(code, 'js');
    versions.set(abs, hash(code));
    const to = path.join(DIST, path.relative(ROOT, abs));
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.writeFileSync(to, code);
  }
  const css = await minify(fs.readFileSync(path.join(ROOT, 'src', 'style.css'), 'utf8'), 'css');
  fs.writeFileSync(path.join(DIST, 'src', 'style.css'), css);

  const mainAbs = path.join(ROOT, 'src', 'main.js');
  let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    .replace(/(\/src\/style\.css)\?v=[\w.-]+/, `$1?v=${hash(css)}`)
    .replace(/(\/src\/main\.js)\?v=[\w.-]+/, `$1?v=${versions.get(mainAbs)}`);
  // main.js'in içe aktardığı modüller ayrı bir gidiş-dönüş beklemesin: tarayıcı main.js ile birlikte indirir.
  const preloads = [...modules.keys()].filter(a => a !== mainAbs)
    .map(a => `<link rel="modulepreload" href="/${path.relative(ROOT, a).split(path.sep).join('/')}?v=${versions.get(a)}">`).join('\n');
  if (preloads) html = html.replace(/(<script type="module" src="\/src\/main\.js[^"]*"><\/script>)/, `${preloads}\n$1`);
  fs.writeFileSync(path.join(DIST, 'index.html'), html);

  const pubFrom = path.join(ROOT, 'public'), pubTo = path.join(DIST, 'public');
  fs.mkdirSync(pubTo, {recursive: true});
  for (const name of fs.readdirSync(pubFrom)) {
    if (skipPosters && name === 'posters') continue;
    fs.cpSync(path.join(pubFrom, name), path.join(pubTo, name), {recursive: true});
  }

  // index.html her seferinde doğrulanır (yeni sürüm hemen görünür); sürümlü dosyalar bir yıl önbellekte kalır.
  fs.writeFileSync(path.join(DIST, '_headers'), [
    '/src/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    // Not: eşleşen tüm kurallar birleştirilir; aynı başlığı iki kez yazan çakışan yollar ekleme.
    '/public/*',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '',
  ].join('\n'));

  const size = f => fs.statSync(path.join(DIST, f)).size;
  console.log(`  dist/ hazır${esbuild ? ' (küçültüldü)' : ' (esbuild yok: küçültme atlandı)'}: main.js ${(size('src/main.js') / 1024).toFixed(0)} KB, style.css ${(size('src/style.css') / 1024).toFixed(0)} KB, ${modules.size - 1} modül önyüklemesi`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDist({skipPosters: process.argv.includes('--skip-posters')});
}
