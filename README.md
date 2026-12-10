# SAGARA Android

Aplikasi satu layar untuk mengontrol pengering dari Android, tanpa login operator. Proyek ini mandiri dari `../sagara-web`. Pengguna melihat status alat, suhu, dan sisa waktu. Jika firmware menjeda proses, pengguna dapat melanjutkannya ketika sensor kembali siap. Perintah jeda dan penggantian mode tidak dikirim dari aplikasi ini.

## Coba tanpa alat

Gunakan Node.js 22 atau lebih baru. Di dua terminal, jalankan:

```powershell
# Dari sagara-android/gateway
npm.cmd ci
npm.cmd run demo
```

```powershell
# Dari sagara-android/app
npm.cmd ci
npm.cmd run dev:demo
```

Buka `http://localhost:5173` di browser dan pilih ukuran layar HP. Simulator menjalankan broker dan alat tiruan di loopback. Layar bertanda **Simulasi** tidak mengirim ke alat nyata.

## Build Android

Siapkan Android Studio, JDK 21, dan Android SDK Platform 36. Aplikasi mendukung Android 7.0 (API 24) ke atas dengan Android System WebView yang mutakhir.

```powershell
# Dari sagara-android/app
npm.cmd ci
npm.cmd run android:sync
npm.cmd run android:open
```

Di Android Studio, pilih perangkat untuk menjalankan build debug, atau gunakan **Build > Generate Signed App Bundle / APK** untuk membuat APK rilis. Build rilis tidak menyertakan mode simulator. Ikon bawaan templat Android masih digunakan untuk uji coba.

## Menyambungkan HP ke gateway

1. Siapkan broker uji dan akun MQTT khusus gateway. Batasi akses akun itu untuk mengirim ke `furnace/command` dan membaca `furnace/command/ack`, `furnace/telemetry`, `furnace/status`, serta `furnace/alarm`. Perangkat lain di jaringan HP tidak boleh punya akses langsung untuk mengirim perintah ke broker.
2. Siapkan nama host lokal dan sertifikat HTTPS yang dipercaya oleh Android, dengan nama host yang cocok. Di jaringan HP, nama tersebut harus mengarah ke mesin gateway. Gunakan contoh `gateway/.env.example` sebagai acuan; ubah nilai pada salinan `gateway/.env`.
3. Dari `gateway/`, jalankan `npm.cmd ci --omit=dev`, lalu `node --env-file=.env server.mjs`. Di konsol gateway, ketik `pair` untuk membuat kode sekali pakai yang berlaku lima menit.
4. Di dashboard Android, buka **Pasangkan HP dengan bantuan teknisi**. Masukkan alamat HTTPS gateway beserta port jika diperlukan, lalu kode pemasangan. Kredensial disimpan terenkripsi menggunakan Android Keystore. Setelah itu, pembukaan berikutnya langsung menampilkan dashboard.
5. Untuk melihat atau mencabut akses, gunakan `devices` atau `revoke <ID>` di konsol gateway.

Gunakan broker terpisah untuk pilot. Konfigurasi Mosquitto lama di `../sagara-infrastructure/` masih mengizinkan akses anonim, dan web lama mengirim perintah langsung ke sana. Jangan sambungkan ke alat produksi sebelum akses broker produksi dibatasi dan alur web lama diverifikasi secara terpisah. Proyek ini tidak mengubah konfigurasi aktif tersebut.

## Perilaku kontrol

- Versi ini mewajibkan suhu bulat 1–60 °C dan durasi 1–1.440 menit. Sesuai firmware, timer mulai menghitung saat suhu target tercapai.
- Aplikasi memblokir mulai dan lanjutkan saat sensor tidak siap, alat berada dalam kondisi gangguan, atau suhu mencapai batas peringatan firmware (65 °C).
- Gateway memeriksa kondisi alat dengan data segar sebelum mengirim perintah. Pengiriman MQTT bersifat satu kali (QoS 0) agar tidak ada perintah **Mulai** yang otomatis diputar ulang setelah koneksi putus. Hasil dinyatakan berhasil setelah ada balasan ESP32 dan telemetri yang menunjukkan status baru. Bila keduanya belum diterima dalam 10 detik, hasil belum terkonfirmasi.
- Kehilangan koneksi tidak berarti pengering berhenti. Gunakan cara penghentian fisik yang disepakati di lokasi ketika HP tidak dapat mengonfirmasi hasil.
- Perintah dan telemetri diuji terhadap simulator dengan `npm.cmd test` dari `gateway/`. Sebelum dipakai, uji juga pada HP target dan ESP32 terawasi, termasuk putus Wi-Fi, mode manual, sensor bermasalah, dan penghentian fisik.
