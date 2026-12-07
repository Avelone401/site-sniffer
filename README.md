# Site Sniffer

Yerel, açık kaynaklı, **Ave** monokrom tasarımlı evrensel indirme yöneticisi ve medya stüdyosu + **Brave / Chrome / Edge (Manifest V3)** tarayıcı eklentisi.

- **%100 Yerel & Gizlilik Odaklı**: Hiçbir üçüncü parti sunucuya veri göndermez, telemetri veya reklam içermez.
- **Çok Parçalı HTTP/HTTPS Motoru (IDM Modu)**: Büyük dosyaları 1–16 paralel bağlantıya bölerek indirir; **Duraklat / Devam Et**, canlı parça haritası, **Link Yenile**, hız sınırı, eşzamanlı kuyruk, toplu link ekleme, otomatik kategori klasörleme (`Videolar`, `Muzik`, `Sikistirilmis`, `Programlar`, `Belgeler`, `Gorseller`, `Diger`) ve **Klasörde Aç** sunar.
- **1.800+ Medya Sitesi (`yt-dlp` + `FFmpeg`)**: YouTube (4K/2K/1080p, 60fps, HDR, AV1/VP9/H.264, çoklu ses kanalı, oynatma listeleri), X/Twitter, Instagram, TikTok, Twitch, Reddit, Vimeo, SoundCloud ve şifresiz HLS (`.m3u8`) / DASH (`.mpd`) akışları; MP4/MKV/WEBM ve MP3/M4A/OPUS/FLAC/WAV çıktı, klip/zaman aralığı kesme, YouTube bölümleri, altyazı gömme veya `.srt`/`.vtt`/`.ass`, kapak/metadata, SponsorBlock ve uzman Ham Akış Seçici.
- **Brave / Chromium Eklentisi (`extension/`)**: Tarayıcıdaki büyük dosya indirmelerini otomatik yakalar, sayfalardaki şifresiz `.m3u8`/`.mpd`/`.mp4` akışlarını tespit eder (Video Sniffer), oturum çerezlerini güvenli biçimde yerel motora aktarır ve sağ tık menüsü ekler.
- **Ave Monokrom Tema**: `#565656` masa zemini, `#d6d6d6`/`#ebebeb`/`#e4e4e4` nötr yüzeyler, `#6e6e6e` vurgu, özel monokrom imleçler ve Ayarlar içinden **Ave Klasik / Ave Koyu / Sistem** seçimi.

> **Not (DRM):** Widevine gibi DRM korumalı platform içerikleri (Netflix, Crunchyroll, Disney+ vb.) desteklenmez; yalnızca DRM'siz içerikler ve dosyalar indirilebilir.

---

## Hızlı Başlangıç (Tek Tık)

**Gereksinim:** [Node.js 20+](https://nodejs.org)

### Windows
1. ZIP dosyasını bir klasöre çıkarın (veya repoyu klonlayın).
2. **`Start-Site-Sniffer.bat`** dosyasına çift tıklayın.
   - İlk çalıştırmada bağımlılıkları, `yt-dlp`, `FFmpeg` ve `FFprobe` araçlarını otomatik indirir ve tarayıcıda **`http://127.0.0.1:3456`** adresini açar.

### macOS / Linux
```bash
chmod +x start.sh
./start.sh
```

### Manuel Kurulum
```bash
npm install
npm run setup
npm run build
npm start
```

---

## Brave / Chrome / Edge Eklentisi Kurulumu

Eklenti klasörü proje kökündeki **`extension/`** dizinindedir:

1. Tarayıcı adres çubuğuna **`brave://extensions`** (veya `chrome://extensions` / `edge://extensions`) yazın.
2. Sağ üstten **Geliştirici modu (Developer mode)** anahtarını açın.
3. Sol üstten **Paketsiz öğe yükle (Load unpacked)** düğmesine tıklayıp **`extension`** klasörünü seçin.
4. Eklentiyi araç çubuğuna sabitleyin.

---

## Paylaşım Paketi Oluşturma & Testler

```bash
npm run typecheck    # TypeScript tip denetimi
npm test             # Birim ve entegrasyon testleri (23 test)
npm run pack:release # release/ altına temiz dağıtım ZIP paketleri üretir
```

## Lisans

[MIT](LICENSE)
