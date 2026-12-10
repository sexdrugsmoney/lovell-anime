# LOVELL - Türkçe Dublaj Politikası 🎬🇹🇷

**Tarih:** 2026-11-25  
**Durum:** ✅ Aktif

---

## 📋 Temel İlkeler

### ✅ Ne Gösterilir?
- **Türkçe Dublajlı Anime** (110+ başlık)
  - SonAnime, AnimODE, AniMedia, AnimaLive, AniStream ve 15+ diğer platform
  - Her anime minimum 2-3 kaynak ile desteklenir
  
- **Türkçe Dublajlı Film/TV** (100+ başlık)
  - Hollywood action/drama
  - Türk yapımı dizi/film
  - Koreli ve Asyalı dramalar (Türkçe dublaj)
  
- **Türkçe Fansub Anime** (AnimeCix kaynakları)
  - Profesyonel fansub takımları
  - Türkçe altyazılı bölümler

### ❌ Ne GÖSTERILMEZ?
- Yabancı dildeki anime (sadece İngilizce/Japonca)
- Yabancı dildeki filmler (dublaj yok)
- Generic international streaming kaynakları
- Türkçe altyazısı olmayan içerik

---

## 🗑️ Kaldırılan Kaynaklar (2026-11-25)

**Toplam Kaldırılan Kaynak:** 48  
**Neden:** Türkçe dublaj garantisi yok

### Kategori: Generic Streaming (28)
```
VidRift, VidRock, VixSrc, VidSrc.sh, FrameX, Viduki, VidCore,
EmbedWave, VidSrc.io, CineSrc, VidStorm, VidZen, YapGrid,
Videasy, VidPlus, VidLink, VidZee, 1Embed, PrimeSrc, VidUp,
HnEmbed, VidFast, MoviesAPI, MyCineBy, AutoEmbed, VidNest,
VidSrc.to, VidSrc.party
```

### Kategori: Regional Non-Turkish (10)
```
VidSrc.link, VidSrc.top, VidSrc.ru, CinemaOS (English), VidUp,
2Embed, 2Embed.online, EmbedMaster, VidSrc.buzz, VidLove
```

### Kategori: Anime English-Only (10)
```
AniXo, Ani.pm, AniFlow, Zoko, TryEmbed, SupaPlay, YumeZone,
VidHawk, Vidly Anime, JustPlay
```

---

## 📊 Mevcut Kaynaklar

### Film/TV: 16 Türkçe Dublaj Platformu

| Platform | Tür | Durum |
|----------|-----|-------|
| UFilmizle | Film/TV | ✅ Aktif |
| YFilmizle | Film/TV | ✅ Aktif |
| DiziSol | TV/Film | ✅ Aktif |
| FilmizleTV | Film/TV | ✅ Aktif |
| DiziIzleTV | TV | ✅ Aktif |
| DiziWatch | TV | ✅ Aktif |
| Dizister | TV | ✅ Aktif |
| DiziIzleTV2 | TV | ✅ Aktif |
| FilmIO | Film/TV | ✅ Aktif |
| DiziFlix | TV | ✅ Aktif |
| AsyaIzle | Asya Dizi | ✅ Aktif |
| Vizyon | Film/TV | ✅ Aktif |
| FullFilmizle | Film | ✅ Aktif |
| HDOnline | Film/TV | ✅ Aktif |
| Filmizyon (vixolity) | Film/TV — Türkçe ses izi varsa dublaj, yoksa Türkçe altyazılı | ✅ `fetchFilmizyonDub` — IMDb kimliğinden doğrudan HLS, `/api/hls` geçidinden oynar |
| SinemaIzle (vidmixi) | Film/TV — dublaj etiketi ana listedeki Türkçe ses izinden (sayfa etiketine güvenilmez), yoksa Türkçe altyazılı | ✅ `fetchSinemaizleDub` — arama JSON → oturum + CSRF ile `/px` → vidmixi HLS, `/api/hls` geçidinden; SRT altyazı geçitte VTT olur |

### Anime: 20 Türkçe Dublaj Kaynağı

| Platform | Dil | Durum |
|----------|-----|-------|
| SonAnime | Türkçe Dublaj | ✅ Birincil |
| AnimODE | Türkçe Dublaj | ✅ Birincil |
| AniMedia | Türkçe Dublaj | ✅ Birincil |
| AnimaLive | Türkçe Dublaj | ✅ Birincil |
| AniStream | Türkçe Dublaj | ✅ Birincil |
| TurkAnimeler | Türkçe Dublaj | ✅ Yedek |
| Türkçe Dübbing Merkezi | Türkçe Dublaj | ✅ Yedek |
| Anime Nyus | Türkçe Dublaj | ✅ Yedek |
| AniStudio | Türkçe Dublaj | ✅ Yedek |
| TurkAnime | Türkçe Altyazı (fansub; dublaj yok) | ✅ `fetchTurkanimeEmbed` — iç host gömülür (SendVid, Mail.ru, Drive, OK.ru, Sibnet, Mp4Upload, VK) |
| AnimeIzle (animeizle.org) | Bölüm bilgi satırına göre: "Ses: Türkçe dublaj" → dublaj, "Altyazı: Türkçe" → altyazılı | ✅ `fetchAnimeizleSources` — AniList kimliği og:image ile doğrulanır; HLS `/api/hls` geçidinden, MP4 doğrudan |
| Animeler.live | Türkçe Altyazı (fansub) | ✅ `fetchAnimelerEmbed` — kimlik anilist.co bağlantısıyla doğrulanır; yalnız güvenli hostlar (SendVid, Mail.ru, Drive…) |
| Anime Hayati | Türkçe Dublaj | ✅ Yedek |
| AniPlanet | Türkçe Dublaj | ✅ Yedek |
| Anime Planet TR | Türkçe Dublaj | ✅ Yedek |
| TurkHub | Türkçe Dublaj | ✅ Yedek |
| Siber Dublaj | Türkçe Dublaj | ✅ Yedek |
| AniMentor | Türkçe Dublaj | ✅ Yedek |
| AnimeCix | Türkçe Fansub | ✅ Özel |

---

## 🛡️ Hata Mesajı (Türkçe Dublaj Yok)

Eğer bir film/anime Türkçe dublajı olmadığı takdirde:

```
❌ Bu içerik Türkçe dublajı/altyazısı olmadığı için kaldırılmıştır
Alternatif: Türkçe dublajlı başka bir içerik seçiniz
```

---

## 🔄 İçerik Kontrol Süreci

1. **Ekleme Öncesi**: İçeriğin Türkçe dublaj/altyazısı doğrulanır
2. **Kaynak Kontrol**: En az 1 Türkçe dub kaynağı bulunmalı
3. **Yedek Sistem**: 2-3 kaynak ile redundancy sağlanır
4. **Düzenli Kontrol**: Kaynak erişilebilirliği aylık kontrol edilir

---

## 📈 İstatistikler

```
Toplam İçerik: 210+
├─ Anime (Türkçe Dub): 110+
├─ Film (Türkçe Dub): 50+
└─ TV Series (Türkçe Dub): 50+

Toplam Kaynaklar: 34
├─ Anime: 20
├─ Film/TV: 14
└─ Fallback: 5+

Kaldırılan Non-Turkish: 48
İçerik Kapsamı: 100% Türkçe Dublaj
```

---

## 🚀 Gelecek Planı

- [ ] Daha fazla Türkçe dublaj anime ekle
- [ ] Yeni Türkçe dub film kaynakları bul
- [ ] Provider health check sistemi
- [ ] Otomatik kaynak doğrulama

---

**LOVELL = Sadece Türkçe Dublaj** 🇹🇷🎬

**Son Güncelleme:** 2026-11-25  
**Durum:** ✅ **Aktif & Temiz**
