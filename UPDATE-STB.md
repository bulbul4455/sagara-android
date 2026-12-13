# Update SAGARA di STB dan pasang APK di HP

**Yang naik ke STB:** web/API, logger SQLite/FCM, dan gateway Android. **Yang dipasang di HP:** APK. Untuk firmware dalam workspace ini tidak perlu flash ulang: ESP32 sudah mengirim `furnace/job/complete`.

Contoh di bawah untuk Armbian, user layanan `sagara`, web di `/opt/sagara`, database di `/opt/sagara/data/furnace.db`, dan Nginx yang sudah melayani web lewat HTTPS. Ganti alamat dan path sesuai instalasi. Jika web memakai PM2 atau Cloudflare Tunnel, gunakan pengelola yang sudah berjalan; jangan memulai web atau logger kedua.

## 1. Cek STB dan cadangkan sebelum update

Masuk melalui SSH. Catat direktori kerja, user, Node dan nama layanan yang benar:

```bash
node -v
command -v node
df -h /opt
systemctl list-units --type=service | grep -Ei 'sagara|furnace|mosquitto|nginx'
systemctl show sagara-web sagara-logger -p User -p WorkingDirectory -p ExecStart
# Jika instalasi Anda menggunakan PM2, jalankan sebagai user pemilik proses:
# pm2 list
# pm2 describe NAMA_PROSES
```

Gunakan Node **22.12+ atau 24 LTS** (termasuk pada unit systemd). Selesaikan sesi furnace aktif sebelum mengganti layanan. Di shell Bash yang sama:

```bash
WEB=/opt/sagara
GW=/opt/sagara-android-gateway
DB=/opt/sagara/data/furnace.db   # sesuaikan dengan SQLITE_PATH aktif
BACKUP="$HOME/sagara-sebelum-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$BACKUP"
test -f "$DB" && test -f "$WEB/.env" || { echo "Periksa DB dan WEB"; exit 1; }
sudo sqlite3 "$DB" ".backup '$BACKUP/furnace.db'"
sudo cp -p "$WEB/data/schema.sql" "$BACKUP/schema.sql"
sudo tar -C "$WEB" --exclude=./data --exclude=./backups --exclude=./.git \
  -czf "$BACKUP/web.tgz" .
if [ -d "$GW" ]; then sudo tar -C "$GW" -czf "$BACKUP/gateway.tgz" .; fi
sudo sqlite3 "$BACKUP/furnace.db" 'PRAGMA quick_check;'
```

Hasil `quick_check` harus `ok`. Arsip web mencakup `.env`, build, dan dependensi **di STB**, jadi simpan privat dan cek ruang sebelum mulai. Cadangkan juga konfigurasi reverse proxy dan unit lama bila akan diedit. Jika `SQLITE_PATH` berada di luar direktori `data`, jangan sertakan file database aktif dalam arsip sumber; gunakan hasil `.backup`.

## 2. Kirim kode dari Windows

Dari PowerShell di folder yang memuat `sagara-web` dan `sagara-android`, **untuk build ini paket sudah dibuat**:

```powershell
$Stb = 'user@IP-STB'   # ganti user SSH dan IP STB
scp .\sagara-android\dist\sagara-stb-update.tgz "${Stb}:sagara-stb-update.tgz"
```

Jika kodenya berubah atau paket belum ada (misalnya sesudah clone), buat dan kirim ulang:

```powershell
$Stb = 'user@IP-STB'   # ganti user SSH dan IP
$Paket = Join-Path $env:TEMP 'sagara-stb-update.tgz'
tar.exe -czf $Paket --exclude=node_modules --exclude=.next --exclude=.git --exclude=.env --exclude=.env.local --exclude=.data --exclude=backups --exclude="*.db*" --exclude="*.pem" --exclude="*.key" sagara-web/src sagara-web/public sagara-web/scripts sagara-web/data/schema.sql sagara-web/design-tokens sagara-web/package.json sagara-web/package-lock.json sagara-web/next.config.js sagara-web/tsconfig.json sagara-web/postcss.config.js sagara-web/tailwind.config.ts sagara-web/next-env.d.ts sagara-android/gateway
if ($LASTEXITCODE -ne 0) { throw 'Pembuatan arsip gagal' }
scp $Paket "${Stb}:sagara-stb-update.tgz"
```

Kembali ke SSH. Bangun web di staging dulu; web yang sedang berjalan belum perlu dihentikan. Gunakan direktori yang bisa diakses user layanan.

```bash
STAGE=$(sudo mktemp -d /var/tmp/sagara-update.XXXXXX)
sudo tar -xzf "$HOME/sagara-stb-update.tgz" -C "$STAGE"
sudo chown -R sagara:sagara "$STAGE"
sudo install -o sagara -g sagara -m 600 "$WEB/.env" "$STAGE/sagara-web/.env"
sudo -u sagara sh -c 'cd "$1" && npm ci && npm run build' sh "$STAGE/sagara-web"
sudo -u sagara sh -c 'cd "$1" && npm ci && npm test && npm prune --omit=dev' sh "$STAGE/sagara-android/gateway"
```

Lanjutkan **hanya jika kedua perintah berhasil**. Jika Node dipasang menggunakan NVM, pastikan user `sagara` memakai Node/npm yang sama. Paket `better-sqlite3` harus diinstal pada arsitektur STB, bukan disalin dari Windows.

## 3. Aktifkan kode dan gateway

Contoh systemd berikut mengasumsikan unit web/logger yang ditemukan pada langkah 1 bernama `sagara-web` dan `sagara-logger`. Jika menggunakan PM2, gunakan `pm2 stop` dan `pm2 restart` dengan nama proses aktual sebagai gantinya.

```bash
sudo systemctl stop sagara-web sagara-logger
sudo install -d -o sagara -g sagara "$GW"
sudo rsync -a --exclude=/.env --exclude=/data/ "$STAGE/sagara-web/" "$WEB/"
sudo install -o sagara -g sagara -m 644 "$STAGE/sagara-web/data/schema.sql" "$WEB/data/schema.sql"
sudo rsync -a --exclude=.env "$STAGE/sagara-android/gateway/" "$GW/"
if [ ! -e "$GW/.env" ]; then
  sudo install -o sagara -g sagara -m 600 "$GW/.env.example" "$GW/.env"
fi
sudoedit "$GW/.env"
```

Di `.env` **gateway**, isi `BROKER_URL=mqtt://127.0.0.1:1883`, `BROKER_USER`, `BROKER_PASSWORD`, `PORT=8443`. Untuk skenario reverse proxy, hapus/nonaktifkan `TLS_CERT` dan `TLS_KEY` versi lama: gateway akan mengikat **127.0.0.1 saja**. Jika sudah memiliki gateway HTTPS langsung, pertahankan pasangan sertifikat/kunci dan gunakan `VITE_SAGARA_GATEWAY_URL` saat build APK.

Gateway perlu hak MQTT **baca** `furnace/status`, `furnace/telemetry`, `furnace/alarm`, `furnace/command/ack` dan **tulis** `furnace/command`. Gunakan akun broker khusus; jangan mengekspos broker anonim ke internet. Periksa ACL web, logger, dan ESP32 sebelum mengubah konfigurasi broker aktif.

Web dan logger harus menunjuk `SQLITE_PATH` yang sama dan memiliki akses tulis. Pastikan `.env` web berisi kredensial `FIREBASE_ADMIN_PROJECT_ID`, `FIREBASE_ADMIN_CLIENT_EMAIL`, dan `FIREBASE_ADMIN_PRIVATE_KEY` yang aktif. Di proyek Firebase yang sama, aktifkan **Firebase Cloud Messaging API (HTTP v1)** dan beri service account logger izin mengirim pesan FCM. STB perlu akses HTTPS keluar ke Google. Tidak ada service-account key di APK.

Buat `/etc/systemd/system/sagara-android-gateway.service`. Ganti `/usr/bin/node` sesuai hasil `command -v node`. Pastikan `ExecStart` **logger** juga membaca `.env` web, misalnya `node --env-file=.env scripts/mqtt-logger.mjs` dari `$WEB`.

```ini
[Unit]
Description=SAGARA Android gateway
After=network-online.target mosquitto.service
Wants=network-online.target

[Service]
User=sagara
WorkingDirectory=/opt/sagara-android-gateway
ExecStart=/usr/bin/node --env-file=/opt/sagara/.env --env-file=.env server.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now sagara-android-gateway
sudo systemctl restart sagara-android-gateway sagara-logger sagara-web
curl -i http://127.0.0.1:8443/state
```

Respons yang diharapkan **401** tanpa token. Jika sebelumnya menjalankan gateway interaktif (`pair`), hentikan proses lama sebelum memulai unit baru agar port tidak bentrok.

## 4. Teruskan HTTPS HP ke gateway

Dalam blok `server` HTTPS **yang sudah melayani domain SAGARA**, tambahkan lokasi berikut. Pertahankan rute web, `/api/` dan WebSocket MQTT yang sudah ada.

```nginx
location ^~ /mobile-gateway/ {
    proxy_pass http://127.0.0.1:8443/;
    proxy_set_header Authorization $http_authorization;
    proxy_read_timeout 20s;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -i https://DOMAIN-ANDA/mobile-gateway/state
curl -i 'https://DOMAIN-ANDA/api/history?limit=1'
```

Keduanya harus **401 JSON**, bukan 404, halaman login proxy, atau 502. Pada tunnel tanpa Nginx, gunakan hostname HTTPS kedua yang meneruskan ke `http://127.0.0.1:8443`, lalu set `VITE_SAGARA_GATEWAY_URL=https://HOSTNAME-KEDUA`. HP harus memercayai sertifikat TLS dan dapat menjangkau alamat tersebut.

## 5. Firebase dan APK Android di Windows

1. Aktifkan provider **Google** di Firebase Authentication proyek web. Tambahkan aplikasi Android dengan package **`id.sagara.kontrol`**.
2. Dari `sagara-android/app/android` jalankan `.\gradlew.bat signingReport` (JDK 21). Tambahkan SHA-1 dan SHA-256 untuk sertifikat yang **benar-benar menandatangani APK**; untuk Play Store gunakan juga sertifikat Play App Signing.
3. Unduh ulang **`google-services.json`** sesudah menambahkan fingerprint. Taruh di **`sagara-android/app/android/app/google-services.json`**. Ini file konfigurasi klien Android, berbeda dengan private key Firebase Admin di STB.
4. Dari `sagara-android/app` salin `.env.example` menjadi `.env.local`; isi `VITE_SAGARA_WEB_URL=https://DOMAIN-ANDA`. Jika menggunakan lokasi Nginx langkah 4, alamat gateway otomatis mengikuti domain web. Perubahan URL memerlukan build ulang.
5. Dengan Android SDK Platform 36, jalankan:

   ```powershell
   npm.cmd ci
   npm.cmd run android:sync
   cd android
   .\gradlew.bat assembleDebug
   adb install -r .\app\build\outputs\apk\debug\app-debug.apk
   ```

   Bisa juga kirim APK tersebut ke HP dan buka di HP. Untuk update APK rilis yang sudah terpasang gunakan **keystore lama yang sama** dan `versionCode` lebih tinggi; buat signed APK lewat Android Studio. APK debug dengan sertifikat berbeda tidak bisa menimpa APK rilis.
6. Login Google di HP. Akun admin/operator lama tetap memakai role yang sama dengan web. Untuk akun baru yang sudah pernah login, admin dapat menjalankan `node scripts/set-role.mjs EMAIL operator` dari direktori web STB. Sesudah role berubah, login ulang satu kali. Buka **Akun dan notifikasi → Aktifkan notifikasi selesai**.

## 6. Cek hasil dan diagnosis

| Cek | Hasil yang diharapkan |
|---|---|
| Tutup dan buka aplikasi lagi | Langsung ke dashboard tanpa pemilih akun. APK lama berbasis pairing harus diperbarui. |
| Bandingkan web dan HP saat alat idle | ESP32, sensor, MQTT, suhu, SSR dan heater konsisten. Saat data hilang tidak muncul heater OFF palsu. |
| Sesi pendek dengan ESP32 terawasi | Timer menunggu suhu target. Saat HP terkunci, hanya operator yang memulai mendapat notifikasi selesai. Ketuk untuk membuka sesi yang sama di Riwayat. |
| Stop manual, sensor bermasalah, mode kontinu | Tidak mendapatkan push “selesai” hanya karena waktu berlalu. Riwayat tetap mencatat hasil sebenarnya. |
| Filter dan Bagikan CSV | Data sama dengan web dan lembar berbagi Android terbuka. |

```bash
sudo journalctl -u sagara-android-gateway -u sagara-logger -n 80 --no-pager
sudo sqlite3 "$DB" 'SELECT job_id,status,completion_reason,operator_uid FROM drying_sessions ORDER BY id DESC LIMIT 5;'
sudo sqlite3 "$DB" 'SELECT count(*) AS hp_terdaftar FROM mobile_tokens; SELECT count(*) AS menunggu_kirim FROM completion_push;'
```

- **Login Google gagal:** cocokkan project, package, SHA dari APK terpasang, dan JSON terbaru; pastikan HP punya Google Play services.
- **Login berhasil, akses ditolak:** cek role akun, project Firebase Admin di STB, dan waktu sistem STB.
- **Riwayat ada, push tidak ada:** cek izin notifikasi Android, akses internet, UID operator sesi, status `success`, alasan `timerComplete`, dan izin FCM service account. Logger mengulang kiriman sementara yang gagal. Android yang di-*force stop* melalui Setelan perlu dibuka lagi.
- **Riwayat kosong setelah update:** cek `SQLITE_PATH` serta working directory web dan logger sebelum mengubah database apa pun.

## Rollback

Saat tidak ada sesi aktif, hentikan layanan yang baru. Kembalikan kode web dari arsip ke **direktori pemulihan kosong**, lalu jalankan versi itu memakai `.env` dan `SQLITE_PATH` produksi yang sama. Untuk mengembalikan di path semula tanpa menimpa data:

```bash
sudo systemctl stop sagara-web sagara-logger sagara-android-gateway
RESTORE=$(sudo mktemp -d /var/tmp/sagara-rollback.XXXXXX)
sudo tar -xzf "$BACKUP/web.tgz" -C "$RESTORE"
sudo rsync -a --exclude=/data/ --exclude=/backups/ "$RESTORE/" "$WEB/"
sudo install -o sagara -g sagara -m 644 "$BACKUP/schema.sql" "$WEB/data/schema.sql"
sudo systemctl restart sagara-web sagara-logger
```

Tabel tambahan kompatibel dan tidak mengubah sesi lama. Pulihkan konfigurasi proxy/unit sebelumnya; jika ada gateway lama, pulihkan arsipnya dan gunakan APK lama yang cocok. Bila gateway baru tidak dipakai, `sudo systemctl disable --now sagara-android-gateway`. Jangan menimpa database aktif dengan backup kecuali memang ingin membuang sesi setelah waktu backup.
