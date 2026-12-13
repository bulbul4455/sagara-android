# SAGARA Android

Dashboard Capacitor untuk operator furnace: status ESP32/sensor/MQTT, grafik suhu 60 detik, duty cycle SSR, timer, mode Manual/Web Control, set target, mulai, lanjutkan, dan Stop. Riwayat dan CSV menggunakan API web. Operator masuk melalui Google sekali pada HP; Firebase Android mengelola sesi. Alamat STB ditentukan saat build, sehingga kode pairing versi lama tidak diperlukan.

**Build, upload ulang ke STB, konfigurasi Firebase dan rollback:** [Panduan update STB dan APK](UPDATE-STB.md).

## Coba tanpa alat

Gunakan Node.js 22.12+ atau 24 LTS. Jalankan perintah di dua terminal:

```powershell
# Terminal 1, dari sagara-android/gateway
npm.cmd ci
npm.cmd run demo
```

```powershell
# Terminal 2, dari sagara-android/app
npm.cmd ci
npm.cmd run dev:demo
```

Buka URL lokal dari Vite. Simulator hanya menerima koneksi loopback dan tidak menyentuh broker asli, akun Google, database STB, atau FCM. Jalankan `npm.cmd test` dari `gateway` untuk memeriksa akses dan konfirmasi perintah.

## Perilaku di alat

- Timer dimulai saat suhu target tercapai. Durasi kosong berarti kontinu; timer menerima 0,1 sampai 1.440 menit. Mulai memerlukan konfirmasi operator.
- Mulai/Lanjutkan memerlukan telemetri segar, mode Web Control dan sensor siap. Ketika sensor bermasalah atau suhu mencapai 65 °C, perintah pemanasan ditolak. Mode tidak bisa diganti ketika sesi masih aktif.
- Keberhasilan perintah memerlukan ACK ESP32 dan telemetri yang sesuai. Kehilangan koneksi bukan konfirmasi bahwa pemanas berhenti.
- Logger di STB menyimpan sesi dan antrean notifikasi dalam transaksi SQLite yang sama. Hanya `timerComplete` dengan `status=success` yang dikirim ke HP terdaftar milik operator sesi. Sesi lama tanpa UID tetap muncul dalam riwayat.
