# ADR-001 — Roadmap Pengembangan dan Perluasan VoidModules

- **Status:** Diterima sebagai arah/roadmap; implementasi dan rilis tetap melewati gate per fitur
- **Tanggal:** 2026-12-14
- **Ruang lingkup:** Repository VoidModules dan integrasinya dengan kemampuan module yang sudah tersedia di VoidTune
- **Pemilik keputusan:** Pemilik proyek / maintainer
- **Keputusan terkait:** Tetap menggunakan provider modular, memperbaiki kualitas dan validasi module yang sudah ada, lalu mengevaluasi sumber metadata baru secara terukur

> ADR ini mencatat persetujuan terhadap arah kerja dan prioritas. Ini **bukan** persetujuan untuk mengubah core/Kotlin VoidTune, membuka akses layanan yang dibatasi wilayah/akun, atau merilis paket/registry publik tanpa release sync yang disetujui.

## 1. Ringkasan keputusan

VoidModules akan dikembangkan dengan prinsip **kualitas dan bukti dulu, fitur baru kemudian**. Prioritas awal adalah menguji serta memperkuat module yang sudah ada, menjaga pencocokan lagu tetap konservatif, dan mengevaluasi provider metadata baru (misalnya YouTube Music atau MusicBrainz) sebagai prototipe terpisah.

Perluasan capability (lirik, audio, atau Canvas) hanya dilakukan jika tersedia sumber/API yang stabil, cocok dengan kontrak host, dapat digunakan secara sah, serta lulus pengujian dan UAT. Batas layanan per wilayah, login, subscription, DRM, dan hak cipta tidak akan diakali.

VoidTune saat ini mengembalikan **metadata dari provider pertama yang menghasilkan hasil non-null**; ia tidak menggabungkan field dari semua metadata module. Karena itu provider metadata baru menambah peluang fallback, tetapi tidak otomatis mengisi field yang kosong dari hasil provider sebelumnya. Penggabungan multi-sumber perlu dilakukan oleh satu aggregator module atau melalui perubahan core tersendiri. Perubahan core tidak termasuk ADR ini dan memerlukan persetujuan eksplisit.

## 2. Tujuan

1. Mencatat secara rapi module mana yang layak diperluas, diuji, ditahan, atau diparkir.
2. Meningkatkan ketepatan pencocokan lagu, kestabilan jaringan, dan perilaku fallback tanpa mengorbankan akurasi.
3. Memastikan klaim kemampuan module sesuai dengan data/API yang benar-benar tersedia.
4. Memisahkan perubahan yang dapat dilakukan di VoidModules dari perubahan yang memerlukan VoidTune core.
5. Menetapkan gate pengujian, privasi, lisensi, UAT, dan release sebelum suatu module dianggap siap dipakai luas.
6. Menilai setiap usulan dari **nilai guna nyata (“pure utility”) versus hype/novelty**.

## 3. Konteks teknis dan produk

### 3.1 Module yang ada pada baseline

| Module | Capability saat ini | Peran saat ini |
| --- | --- | --- |
| TIDAL 1.1.1 | `searchTracks`, `getTrackStreamUrl` | Provider audio berlangganan |
| Qobuz 1.0.1 | `searchTracks`, `getTrackStreamUrl` | Provider audio berlangganan |
| JioSaavn 1.0.1 | `searchTracks`, `getTrackStreamUrl` | Provider audio |
| LRCLIB 1.1.1 | `getLyrics` | Provider lirik: word-synced, LRC, dan plain sesuai data yang tersedia |
| Spotify 1.0.1 | `getTrackMetadata`, `getCanvas` | Metadata; callback Canvas saat ini mengembalikan no-result |
| BetterLyrics Motion Artwork 0.1.0 | `getCanvas` | Adapter motion-artwork eksperimental |
| Deezer 1.0.1 | `getTrackMetadata` | Metadata katalog publik |
| Apple Music 1.0.1 | `getTrackMetadata` | Metadata iTunes publik, Tier 1 tanpa key/token |

### 3.2 Batas host yang memengaruhi keputusan

- Module hanya dapat menggunakan capability yang dikenal host. Menambahkan capability baru di manifest tidak dengan sendirinya menambahkan UI atau perilaku baru ke aplikasi.
- Provider audio memerlukan pasangan pencarian dan resolusi stream (`searchTracks` + `getTrackStreamUrl`); metadata/lirik/Canvas merupakan jalur berbeda.
- Metadata host bersifat **first-success**, bukan field-by-field merge.
- Canvas module dapat mengembalikan artwork/animasi/video sesuai kontrak `getCanvas`, tetapi cakupan, layout thumbnail, dan pengaturan Canvas tetap ditentukan oleh host.
- VoidTune sudah memiliki sumber Canvas bawaan, termasuk BetterLyrics. BetterLyrics Motion Artwork di VoidModules adalah jalur terpisah dan bisa tumpang tindih.
- Module tidak dapat menambah halaman pencarian, feed, atau navigasi baru tanpa dukungan core.
- Penggunaan layanan eksternal mengirim metadata pencarian yang diperlukan ke upstream dan membuka alamat IP jaringan peminta kepada layanan tersebut; dokumentasi dan pilihan sumber harus transparan.

## 4. Keputusan dan rencana per module

### 4.1 LRCLIB — lanjutkan validasi dan perluas corpus pengujian

**Keputusan:** Pertahankan LRCLIB sebagai provider lirik. Tambahkan fixture positif/negatif untuk alias, kolaborasi, transliterasi, tanda baca, variasi judul, dan lagu dengan beberapa versi lirik. Verifikasi tampilan badge/sumber serta word-sync di perangkat.

**Batas:** Jangan melonggarkan pencocokan hanya untuk mengejar jumlah hasil. Kandidat yang meragukan harus menghasilkan no-result, bukan lirik lagu yang salah. Perubahan format atau pemeringkatan harus diuji terhadap batas/validator host dan perilaku QuickJS.

**Gate:** Node tests, QuickJS host-shim probe, lalu UAT Android untuk hasil LRC/word-sync sebelum klaim siap rilis.

### 4.2 Apple Music — pertahankan Tier 1 keyless

**Keputusan:** Tetap memakai iTunes Search/Lookup publik tanpa developer token, media-user-token, atau akun. Tambahkan pengujian storefront `id`, ejaan/romanization, artist credit gabungan, dan kasus kandidat yang harus ditolak.

**Batas:** Tier 2/authenticated AMP enrichment dan Apple lyrics tidak termasuk scope. Jangan mengklaim ISRC, UPC, BPM, label, atau kredit jika endpoint keyless tidak menyediakannya. Pencocokan identitas tetap konservatif.

**Gate:** UAT Android pada lagu yang ejaan judul/artisnya memang tersedia di katalog Apple; no-result untuk variasi yang tidak cocok adalah hasil aman, bukan kegagalan.

### 4.3 Deezer — perkuat metadata; evaluasi capability lain secara terpisah

**Keputusan:** Pertahankan Deezer sebagai metadata provider publik. Perluas pengujian untuk kredit multi-artis, versi live/remix/acoustic/remaster, album kompilasi, tanggal rilis, dan field yang memang hilang dari respons upstream.

**Metadata yang sudah dipetakan:** title, artists, album, album artist, release date, genres, label, ISRC, UPC, composer, lyricist, producer, BPM, explicit, artwork, dan link jika diterbitkan Deezer.

**Batas capability lain:**
- `getLyrics`: belum ada di module sekarang. Hanya ditambahkan jika ditemukan endpoint/sumber lirik yang stabil dan penggunaan datanya sesuai. LRCLIB tetap provider lirik terpisah untuk saat ini.
- Audio: bukan perubahan kecil pada metadata module. Harus ada jalur streaming resmi/berizin yang kompatibel dengan host, dengan akses akun/region yang sah. Preview tidak boleh dipasarkan sebagai full track; jangan menggunakan bypass DRM atau alur downloader tidak resmi.
- Canvas: Deezer metadata tidak otomatis menyediakan motion artwork/video. Jika ada sumber klip yang sesuai, tempatkan sebagai provider Canvas terpisah dan patuhi perubahan UI/thumbnail yang masih ditunda.

### 4.4 JioSaavn — validasi kegunaan dan kualitas stream

**Keputusan:** Uji pencocokan, format/bitrate, expiry URL, fallback, serta playback aktual di perangkat dan jaringan pengguna. Catat cakupan wilayah secara jujur; jangan mengasumsikan layanan India tersedia atau memiliki katalog penuh di Indonesia.

**Batas:** Jangan mengganti identitas lagu atau mengembalikan preview sebagai full track. Perubahan kualitas hanya diterima bila stream tetap dapat diputar stabil melalui kontrak host.

### 4.5 TIDAL dan Qobuz — pertahankan tanpa bypass region

**Keputusan:** Untuk kebutuhan pengguna di Indonesia, kedua module bukan prioritas fitur karena login dilaporkan tidak didukung untuk akun/wilayah pengguna. Perbaikan yang masih layak adalah pesan kegagalan yang jelas, klasifikasi masalah login/region, dan fallback yang tidak mengganggu.

**Batas:** Tidak mencoba mengakali region lock, login, subscription, atau proteksi stream. Keberadaan module di katalog tidak berarti layanan dapat dipakai di semua negara. Module boleh tetap relevan bagi pengguna di wilayah yang didukung.

### 4.6 Spotify — tetap parked

**Keputusan:** Jangan melanjutkan pekerjaan Spotify 1.1.0 (hash/TOTP/Canvas) sampai pengguna secara eksplisit membuka kembali pekerjaan itu. Catatan saat ini: metadata ada pada module 1.0.1; callback Canvas belum menyediakan hasil.

**Batas:** Jangan menyebut Canvas Spotify berfungsi sebelum ada implementasi dan UAT yang nyata. Jangan menyimpan atau meminta credential pengguna di luar mekanisme module yang disetujui.

### 4.7 BetterLyrics Motion Artwork — tahan ekspansi; hindari duplikasi

**Keputusan:** Pertahankan status **experimental**. Pengguna telah mengonfirmasi bahwa sumber BetterLyrics bawaan VoidTune sudah bekerja; module VoidModules terpisah ini berpotensi menduplikasi cakupan tersebut. Tidak ada pekerjaan baru pada video Canvas sampai kebutuhan layout/thumbnail player di VoidTune dibahas kembali.

**Gate jika dibuka lagi:** cek perbedaan nyata dari sumber bawaan, provenance/attribution, storefront, matching judul/artis, hasil non-statis, penggunaan data, dan UAT perangkat. Jangan menganggap dukungan field video di kontrak sebagai bukti bahwa konten tersedia atau cocok.

### 4.8 Provider metadata baru — evaluasi YouTube Music/MusicBrainz

**Keputusan:** Setujui eksplorasi/prototipe provider metadata baru sebagai pekerjaan VoidModules, dengan kandidat sumber YouTube Music/InnerTube dan/atau MusicBrainz. Library seperti YouTube.js dapat menjadi referensi teknis, bukan paket VoidTune yang siap dipasang.

**Scope kandidat:** field yang dapat diverifikasi, misalnya album, album artist, release date/year, genres, artwork, URL, serta identifier/kredit jika sumber memang menerbitkannya. Tidak mengarang BPM, ISRC, label, lirik, atau tanggal.

**Matching:** normalisasi judul/artis yang tidak menghapus qualifier rekaman (live/remix/acoustic); gunakan durasi bila diketahui; tolak hasil ambigu; cache hasil/miss secara terbatas; batasi request dan timeout; catat sumber/provenance.

**Batas arsitektur:** provider baru dapat menambah fallback jika provider sebelumnya no-result. Ia tidak otomatis mengisi field kosong dari provider sebelumnya. Pilihan berikutnya:
1. prototipe provider tunggal yang menggabungkan sumber-sumbernya sendiri, dengan aturan prioritas field yang terdokumentasi; atau
2. usulkan ADR terpisah untuk perubahan core yang menggabungkan hasil provider.

Opsi kedua memerlukan persetujuan eksplisit sebelum menyentuh VoidTune Kotlin/core. Tidak ada perubahan core yang disetujui oleh ADR ini.

## 5. “Pure utility” versus hype

Istilah “hype or pure” ditafsirkan sebagai pemeriksaan apakah pekerjaan memberi nilai guna nyata atau hanya menambah label fitur.

### Pure utility — diterima
- Mengurangi hasil salah dan memperjelas no-result/error.
- Memperbaiki stabilitas playback, lirik, metadata, atau update melalui pengujian yang dapat diulang.
- Mengisi field metadata yang benar-benar tersedia dan berguna bagi pengguna.
- Menguji kemampuan di perangkat sebelum menyebutnya siap.
- Memberi status ketersediaan wilayah yang jujur dan menjaga fallback.

### Hype — ditolak sebagai alasan tunggal
- Menambahkan nama capability di manifest tanpa endpoint/hasil yang berfungsi.
- Menyebut “full audio”, “Canvas video”, atau “YouTube support” hanya berdasarkan preview, URL halaman, atau field kosong.
- Menambahkan banyak provider tanpa meningkatkan hit rate yang benar atau tanpa kontrol salah-cocok.
- Mengklaim dukungan Indonesia karena package dapat dipasang, padahal login/stream upstream ditolak.
- Mengambil jalan pintas dengan cookie rahasia, bypass DRM/region, scraping yang tidak stabil, atau mengirim full-length video sebagai Canvas tanpa tujuan/layout yang jelas.

### Ukuran nilai
Setiap perubahan kandidat harus menjawab: masalah pengguna apa yang berkurang, field/capability apa yang benar-benar bertambah, bagaimana ketepatan diukur, dan apa hasil aman jika upstream gagal.

## 6. Alternatif yang dipertimbangkan

1. **Tambahkan semua capability ke module Deezer sekaligus.** Ditolak untuk sekarang: satu manifest tidak membuat endpoint lyrics/audio/Canvas menjadi tersedia; masing-masing punya kebutuhan API dan kebijakan berbeda.
2. **Buat satu metadata aggregator di VoidModules.** Layak sebagai prototipe, tetapi perlu sumber stabil, field precedence, permission domain, dan audit privasi. Ini tidak otomatis menggabungkan provider lain yang dikelola host.
3. **Ubah VoidTune agar merge seluruh hasil metadata module.** Ditunda: menyentuh core/Kotlin dan membutuhkan desain konflik/priority serta persetujuan terpisah.
4. **Bekukan semua module.** Ditolak sebagai strategi total: masih ada nilai nyata pada test coverage, UAT, kualitas matching, dan provider metadata baru yang terukur.
5. **Mengakali batas wilayah atau proteksi layanan.** Ditolak: tidak aman, tidak berkelanjutan, dan bukan tujuan ekosistem module.

## 7. Urutan kerja yang disetujui

### Tahap 0 — jaga batas perubahan
- Jangan menyentuh core/Kotlin VoidTune, UI player/thumbnail, atau flow Canvas yang sedang ditunda.
- Jangan menerbitkan package/registry publik sebagai bagian dari penulisan ADR ini.
- Pertahankan keputusan Apple Tier 1 dan Spotify 1.1.0 parked.

### Tahap 1 — kualitas module yang ada
- Uji LRCLIB matching dan tampilan word-sync.
- Uji Apple storefront Indonesia dan kasus judul alternatif yang tepat.
- Perluas fixture Deezer tanpa melonggarkan identity gate.
- Uji stream JioSaavn secara nyata dan catat kualitas/error.
- Catat kegagalan login/region TIDAL/Qobuz tanpa bypass.

### Tahap 2 — metadata source prototype
- Riset field nyata dari YouTube Music/InnerTube dan MusicBrainz.
- Buat prototype source + test lokal hanya setelah akses, domain permission, provenance, dan bentuk respons diketahui.
- Pastikan provider baru tidak disalahartikan sebagai host-level metadata merge.

### Tahap 3 — evaluasi capability tambahan
- Deezer lyrics/audio/Canvas hanya dilanjutkan jika sumber/API yang layak ditemukan dan diuji.
- Canvas video, Spotify, dan perubahan thumbnail/player tetap ditunda sampai pengguna membuka scope tersebut.

### Tahap 4 — release gate
- Review package, manifest, versi, checksum, dokumentasi, privacy, dan test.
- Sinkronisasi registry/paket publik dilakukan hanya dalam release sync yang disetujui; UAT Android harus disebutkan apa adanya.

## 8. Kriteria penerimaan per implementasi

1. Provider hanya mengembalikan hasil dengan identitas lagu yang memadai; hasil meragukan menjadi `null`.
2. Fixture positif dan negatif mencakup versi rekaman, kolaborasi, ejaan alternatif, durasi, dan respons malformed.
3. Request memakai domain yang dinyatakan/diizinkan, timeout dan ukuran respons dibatasi, serta data yang dikirim minimum.
4. Credential tidak diminta atau disimpan kecuali capability benar-benar memerlukannya dan model keamanan disetujui.
5. Module diuji dengan Node tests, QuickJS/host-shim probe yang sesuai, validasi package, dan UAT Android sebelum klaim release-ready.
6. Metadata menyertakan hanya field yang diterbitkan upstream; sumber field dan batas cakupan dijelaskan.
7. Audio tidak mengembalikan preview sebagai full track dan tidak membuka stream terlindungi melalui bypass.
8. Canvas hanya mengklaim hasil yang dapat diputar dan cocok; dukungan `videoUrl` sendiri bukan bukti ketersediaan klip.
9. Perubahan publik pada package/registry tidak dilakukan tanpa release sync yang disetujui.
10. Perubahan VoidTune core/Kotlin memerlukan persetujuan eksplisit dan ADR tersendiri.

## 9. Risiko dan mitigasi

| Risiko | Mitigasi |
| --- | --- |
| API privat/unofficial berubah | Batasi scope, cache secara wajar, timeout, fallback/no-result; jangan klaim jaminan uptime |
| Salah cocok versi lagu | Exact identity, durasi bila tersedia, qualifier dipertahankan, negative tests |
| Provider pertama menutupi field provider lain | Dokumentasikan first-success; gunakan aggregator yang teruji atau proposal core terpisah |
| Region/login tidak didukung | Laporkan secara eksplisit; jangan mencoba bypass |
| Stream terlindungi atau preview | Hentikan implementasi audio kecuali ada jalur resmi/berizin yang kompatibel |
| Data judul/artis dan IP terkirim ke pihak ketiga | Minimalkan parameter, jelaskan upstream, hindari credential yang tidak perlu |
| Canvas menggandakan sumber bawaan atau membuat UI tidak cocok | Tunda sampai kebutuhan thumbnail/player jelas; uji sumber dan layout terpisah |
| Test lokal disalahartikan sebagai UAT | Bedakan hasil synthetic, QuickJS, live endpoint, dan perangkat Android |

## 10. Konsekuensi

### Positif
- Pengembangan tetap berada pada batas module yang dapat diuji dan dipelihara.
- Modul audio/lyrics/metadata/Canvas tidak dipaksa memakai API yang tidak sesuai.
- Keterbatasan Indonesia, katalog, login, dan upstream dijelaskan sebelum pengguna mengandalkan module.
- Ada jalur eksplisit untuk provider metadata baru tanpa menjanjikan merge yang host belum lakukan.

### Negatif / trade-off
- Beberapa fitur (Deezer full audio/lyrics/Canvas, YouTube video Canvas, core metadata merge) tetap belum tersedia sampai ada sumber dan persetujuan yang sesuai.
- Provider metadata baru dapat menambah fallback, tetapi belum tentu memperkaya hasil provider sebelumnya.
- Fokus pada validasi/UAT dapat menunda fitur yang lebih “terlihat” tetapi belum terbukti.

## 11. Hal yang belum diputuskan

- Apakah provider metadata baru dimulai sebagai YouTube Music, MusicBrainz, atau gabungan.
- Apakah manfaat field-by-field merge cukup besar untuk membenarkan perubahan core VoidTune.
- Apakah Deezer mempunyai jalur API lirik/audio/Canvas yang resmi, stabil, dan dapat dipakai di wilayah pengguna.
- Apakah BetterLyrics Motion Artwork memberi cakupan tambahan di luar sumber bawaan yang sudah bekerja.
- Apakah/ kapan pengguna membuka kembali pekerjaan Spotify 1.1.0 dan redesign Canvas/player thumbnail.

Setiap butir membutuhkan bukti atau persetujuan tersendiri; ADR ini tidak menganggapnya sudah terselesaikan.

## 12. Ringkasan status

**Diterima:** roadmap pengujian dan pengembangan bertahap untuk semua module, eksplorasi provider metadata baru, penghormatan batas wilayah/credential, serta penundaan perubahan Canvas/player dan Spotify 1.1.0.

**Belum dilakukan oleh ADR ini:** perubahan source module, manifest, package, registry, VoidTune core/Kotlin, atau rilis publik. Semua implementasi tetap memerlukan test/UAT dan release gate di atas.
