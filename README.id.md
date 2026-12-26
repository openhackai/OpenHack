# OpenHack

<p align="center">
 <a href="https://www.star-history.com/openhackai/openhack">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=rank" /></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=openhackai/OpenHack&type=trending" /></picture>
 </a>
</p>

OpenHack adalah pemindai keamanan berbasis AI yang berjalan di mesin lokal. Ia memeriksa kode sumber dan melakukan pentest terhadap aplikasi web yang sedang berjalan dan yang Anda miliki izin untuk mengujinya. Pilih proyek atau target, hubungkan penyedia AI, lalu tinjau temuan di dasbor browser atau di terminal.

![Demo OpenHack v2 yang menunjukkan onboarding, pemindaian, dan peninjauan temuan](docs/assets/openhack-v2-demo.gif)

OpenHack melakukan dua hal:

- Pemindaian kode sumber memetakan basis kode, membagikan pemeriksaan yang terfokus, menguji setiap kandidat temuan, lalu menilai buktinya. Temuan yang terkonfirmasi disertai proof of concept yang bisa Anda jalankan sendiri.
- Pentest menguji aplikasi web yang berjalan dari luar di dalam sandbox Docker, meminta agen terpisah mereproduksi tiap temuan, lalu menulis dan menjalankan proof of concept. Lihat [Pentests](#pentests) dan [benchmark](https://openhack.com/benchmarks).

Riwayat pemindaian, temuan, catatan, dan konfigurasi tersimpan di ruang kerja lokal Anda. Tidak perlu akun. Penyedia AI yang dipilih memproses cuplikan kode sumber atau permintaan yang dibutuhkan untuk setiap pemeriksaan.

## Install

Di macOS atau Linux:

```sh
curl -fsSL https://install.openhack.com | sh
```

Saat ini installer memilih **v2.1.1**. Installer mendeteksi sistem operasi dan prosesor, mengunduh arsip rilis GitHub yang cocok, memverifikasi checksum SHA-256, lalu memasang `openhack` di `~/.local/bin`. Pemberitahuan lisensi disimpan di `~/.local/bin/openhack-licenses`. Installer tidak butuh sudo, tidak mengubah profil shell, dan tidak menjalankan aplikasi otomatis. Jika perlu, tambahkan direktori itu ke PATH terminal Anda saat ini:

```sh
export PATH="$HOME/.local/bin:$PATH"
openhack
```

Untuk memilih versi atau direktori pemasangan:

```sh
curl -fsSL https://install.openhack.com | sh -s -- --version 2.1.1 --install-dir "$HOME/.local/bin"
```

**Status rilis:** [v2.1.1 tersedia](https://github.com/openhackai/OpenHack/releases/tag/v2.1.1) untuk macOS dan Linux. Kedua build macOS ditandatangani Developer ID dan dinotarisasi Apple. Unduhan Windows ditunda sampai penandatanganan penerbit siap. Rilis sebelumnya memakai harness lama dan tidak dipasang oleh skrip ini.

Untuk memasang manual, unduh paket mandiri dari [GitHub Releases](https://github.com/openhackai/OpenHack/releases). Pilih arsip yang cocok dengan sistem operasi dan prosesor Anda:

| Sistem operasi | Prosesor | Akhiran arsip |
| --- | --- | --- |
| macOS | Apple Silicon | `darwin-arm64.tar.gz` |
| macOS | Intel | `darwin-x64.tar.gz` |
| Linux | ARM64 | `linux-arm64.tar.gz` |
| Linux | x64 | `linux-x64.tar.gz` |

Executable mandiri sudah menyertakan runtime Bun, aset dasbor, dan engine pentest. Anda tidak perlu memasang Bun, Node.js, Python, atau paket tambahan; pentest juga membutuhkan Docker (lihat [Pentests](#pentests)). Arsip Linux ditujukan untuk sistem glibc; Alpine/musl tidak didukung build ini.

Ekstrak arsip, lalu jalankan `openhack`. Anda bisa menaruh executable di direktori yang ada di `PATH` agar bisa dipanggil dari terminal mana pun. Arsip juga berisi lisensi dan manifest build; setiap unduhan disertai berkas checksum SHA-256 terpisah.

Pemindaian membutuhkan penyedia AI. Mode kunci API tidak butuh perangkat lunak penyedia tambahan. Untuk memakai langganan Codex atau Claude Code, pasang dan masuk ke CLI resmi penyedia tersebut.

## Memulai pemindaian pertama

```sh
openhack
```

OpenHack membuka dasbor di **http://127.0.0.1:6969**. Pengaturan awal langsung di halaman itu terdiri dari empat langkah:

1. **Hubungkan penyedia.** Pakai login Codex atau Claude Code yang sudah ada, simpan kunci API (OpenAI, Anthropic, Morph, atau layanan terhost seperti OpenRouter, Together AI, Fireworks AI, Groq, DeepSeek, Mistral AI, xAI, atau Cerebras), atau tambahkan endpoint OpenAI-compatible lain.
2. **Pilih model.** Pilih salah satu yang tercantum di penyedia, atau ketik ID model.
3. **Pilih proyek.** Telusuri memakai pemilih folder bawaan atau masukkan jalur direktori. Di sistem tanpa pemilih folder bawaan, tersedia penjelajah folder internal. Langkah ini boleh dilewati dan diisi nanti.
4. **Mulai pemindaian.** Periksa pengaturan lalu ikuti progresnya.

Setelah pengaturan awal, **Run scan** membuka halaman untuk memilih proyek yang pernah dipindai atau folder lain, serta penyedia dan model untuk pemindaian itu.

Dasbor berjalan di latar belakang. Menutup browser tidak menghentikannya; menjalankan `openhack` lagi membukanya kembali. Pakai `openhack --no-open` untuk menyalakannya tanpa membuka browser, atau `openhack --port 6970` untuk memilih port lain.

## Penyedia

| Penyedia | Autentikasi | Penagihan |
| --- | --- | --- |
| OpenAI API | Kunci API OpenAI | Akun API Anda |
| Anthropic API | Kunci API Anthropic | Akun API Anda |
| Morph | Kunci API Morph | Akun Morph Anda |
| Layanan terhost yang OpenAI-compatible | Kunci API untuk OpenRouter, Together AI, Fireworks AI, Groq, DeepSeek, Mistral AI, xAI, atau Cerebras | Akun layanan tersebut |
| Endpoint kustom | Endpoint API OpenAI-compatible lain (Chat Completions atau Responses), dengan bearer key, kunci di header lain, atau tanpa kunci | Tagihan mengikuti endpoint |
| Codex | Login CLI Codex resmi | Batas paket ChatGPT atau tagihan API, tergantung login |
| Claude Code | Login CLI Claude Code resmi | Batas pemakaian paket Claude Anda |

Hubungkan penyedia di **Settings** atau gunakan variabel lingkungan untuk akses API:

```sh
export OPENAI_API_KEY='your-api-key'
openhack scan /path/to/project --openai

export ANTHROPIC_API_KEY='your-api-key'
openhack scan /path/to/project --anthropic

export MORPH_API_KEY='your-api-key'
openhack scan /path/to/project --provider morph
```

Endpoint kustom diatur di **Settings · Provider**: nama, base URL (biasanya diakhiri `/v1`), API (Chat Completions untuk sebagian besar gateway dan server model, Responses untuk OpenAI dan Azure OpenAI), dan cara pengiriman kuncinya. Ini bekerja dengan gateway seperti OpenRouter atau LiteLLM, maupun server model di mesin lokal seperti vLLM, Ollama, atau LM Studio. Saat endpoint tidak bisa mendaftarkan modelnya, ketik ID model di Settings; pemindaian dan asisten menolak endpoint tanpa model dan memberi tahu alasannya. Pemindaian membutuhkan model yang mendukung pemanggilan tool.

Pemindaian kode sumber bekerja dengan semua penyedia di atas. Pentest membutuhkan OpenAI, Morph, atau endpoint OpenAI-compatible (terhost maupun kustom); langganan Codex atau Claude Code belum bisa menjalankan pentest.

Untuk langganan yang sudah ada:

```sh
codex login
openhack scan /path/to/project --codex

claude auth login
openhack scan /path/to/project --claude-code
```

OpenHack tetap memegang kendali atas alur pemindaian dan tool kode sumber. Adapter langganan memanggil CLI penyedia di direktori sementara terisolasi dengan tool eksekusi bawaan CLI itu dimatikan. Adapter memakai ulang autentikasi CLI tanpa menyalin token login-nya.

Pakai CLI penyedia versi terbaru yang mendukung flag isolasi OpenHack. Akses model dan batas pemakaian bergantung pada akun penyedia. Permintaan langganan bisa lebih lambat karena setiap putaran tool memanggil CLI lagi.

Pilih penyedia dan model di Settings atau dari terminal:

```sh
openhack providers
openhack config set provider codex
openhack config set model gpt-6-sol
openhack config set reasoning high
```

Mengganti penyedia tersimpan memilih model bawaan penyedia itu. Model yang diberikan untuk satu pemindaian hanya berlaku untuk pemindaian itu. Pemindaian yang dilanjutkan mempertahankan penyedia, model, dan konfigurasi aslinya.

## Dasbor

- **OpenHack Assistant:** halaman awal. Tanyakan proyek dan temuan dengan bahasa sehari-hari, atau minta ia memulai pemindaian, melanjutkan yang belum selesai, menilai satu temuan, atau menyiapkan pentest. Membuat, mengubah, menghapus, atau memulai pentest ditampilkan sebagai kartu Run / Cancel yang harus Anda setujui lebih dulu; kunci API tidak pernah lewat chat.
- **Dashboard:** ringkasan proyek, temuan terbuka, jumlah berdasarkan tingkat keparahan, dan pemindaian terbaru.
- **Scans:** semua proyek, aktivitas langsung, tugas agen, cakupan, temuan, perkiraan biaya, serta tombol untuk menghentikan atau melanjutkan pemindaian.
- **Findings:** temuan kode sumber dan pentest dalam satu kotak masuk: bukti sumber atau permintaan/respons, validasi, proof of concept, saran perbaikan, catatan, dan status manual open/resolved/dismissed. Filter **Validated** menyembunyikan temuan yang belum terkonfirmasi, dan **Copy for agent** menyerahkan temuan ke agen coding.
- **Pentests:** engagement terhadap aplikasi web yang berjalan, run beserta progres langsung, grafik rute yang ditemukan dan kaitan antartemuan, serta hasil tiap run. Lihat [Pentests](#pentests).
- **Projects:** setiap folder yang pernah dipindai, beserta riwayat pemindaian dan temuan terbukanya.
- **OpenHack Pro:** informasi tentang penilaian dampak bisnis, triase, perbaikan otomatis, dan integrasi Slack pada produk enterprise. Ini kemampuan Pro, bukan integrasi yang aktif di pemindai lokal.
- **Settings:** kredensial penyedia, model, tingkat penalaran, jumlah worker, batas biaya pemindaian, jumlah putaran tool, instruksi sistem, pengaturan bawaan pentest, pembaruan, dan konfigurasi lokal.

Biaya pemindaian diperkirakan dari harga token yang dipublikasikan penyedia; nilainya ditampilkan sebagai unknown untuk langganan dan model tanpa harga publik. Pemindaian berhenti di batas biayanya ($50 kecuali Anda mengubahnya) saat harga diketahui.

Pemindaian yang menghasilkan temuan berguna tetapi belum selesai ditandai **Partial**. Temuan tetap tersedia, dan fitur lanjut mengulang tugas yang belum selesai. Status Partial tidak berarti basis kode bersih.

## Pentests

Pentest menguji aplikasi web yang berjalan dari luar, seperti penyerang, di dalam sandbox Docker yang satu-satunya jalur keluar adalah proxy yang mengizinkan host dalam cakupan. Ia memetakan aplikasi, mengujinya, meminta validasi independen untuk tiap temuan, lalu menulis dan menjalankan proof of concept untuk masing-masing.

Setiap permintaan yang dikirim pentest membawa header `X-OpenHack-Engagement: <the pentest's ID>`, agar pemilik target bisa mengenali lalu lintas uji dan memblokirnya. ID itu sama dengan yang ada di alamat pentest di dasbor. Proxy menambahkan header pada HTTP polos; di dalam HTTPS, tool sandbox sendiri (curl, Python, ffuf, sqlmap, browser) yang mengirimnya. Di browser, header kustom ini membuat permintaan lintas origin meminta izin ke origin tujuan terlebih dahulu, seperti layaknya header kustom lain.

Uji hanya sistem yang Anda beri izin untuk mengujinya. Setiap engagement mencatat siapa pemberi izin, dan dasbor meminta konfirmasi ulang saat target atau cakupan berubah.

Kebutuhan pentest:

- **Docker** yang berjalan (Docker Desktop, OrbStack, atau Colima). Saat Docker terpasang tetapi berhenti, halaman Pentests menyalakannya. Saat belum terpasang, halaman itu merujuk ke [halaman instalasi Docker](https://docs.docker.com/get-started/get-docker/); OpenHack tidak mengunduh atau memasang Docker untuk Anda.
- **Model** dari OpenAI, Morph, atau endpoint OpenAI-compatible kustom. Pentest memakai penyedia bawaan jika penyedia itu mendukungnya, jika tidak maka memakai penyedia pertama di antara pilihan itu yang sudah terhubung.

Tidak ada lagi yang dipasang manual. Engine pentest berjalan di kontainernya sendiri, jadi Python tidak dibutuhkan. Ketiga imagenya (engine, sandbox agen dengan browser dan tool pengujian, serta proxy egress) diunduh sebelum pentest pertama dan dipakai ulang setelahnya; build yang belum dipublikasikan membangunnya secara lokal.

### Verifikasi email (opsional, login OpenHack)

Fitur ini mati secara bawaan saat layanan kotak masuk terhost masih disiapkan; jalankan OpenHack dengan `OPENHACK_ACCOUNT=1` untuk mengaktifkannya.

Banyak aplikasi mengirim kode atau tautan lewat email sebelum akun baru bisa masuk. Untuk menguji alur itu, pentest butuh kotak masuk sendiri. Di **Settings → OpenHack account**, pilih **Sign in with OpenHack** dan setujui kode di browser. Sejak saat itu setiap run diberi beberapa alamat receive-only di `inbox.openhack.com`. Penguji memakainya untuk mendaftar akun lalu membaca kode konfirmasi dan tautan yang masuk.

Login bersifat opsional dan tidak dibutuhkan fitur lain di OpenHack. Tanpa login, pentest berjalan seperti biasa dan melewati alur yang butuh email. Saat login aktif, yang dikirim ke OpenHack hanya permintaan alamat (jumlah dan label dari nama host target) serta pengecekan surat baru. Surat yang dikirim ke alamat itu diterima OpenHack dan dihapus setelah tujuh hari. Kode sumber, temuan, laporan, dan kunci model tetap di mesin Anda. Keluar di tempat yang sama; data login disimpan di `account.json` di ruang kerja dan hanya bisa dibaca oleh Anda.

Setiap engagement menetapkan batas waktu dan batas biaya; run berhenti saat salah satunya tercapai. Batas biaya memerlukan harga model: Morph mempublikasikan harganya, dan harga OpenAI ada di `src/harnesses/pentest/engine/prices.json`. Untuk model lain hanya batas waktu yang berlaku, dan halaman Pentests memberi tahu hal itu. Kata sandi akun uji tersimpan di berkas engagement, tidak pernah dikembalikan API dasbor, dan meninggalkan disk host segera setelah diserahkan ke kontainer engine.

## Perintah terminal

```sh
openhack scan                         # Scan the current directory
openhack scan /path/to/project
openhack scan . --workers 4 --steps 20
openhack scan . --context 'Multi-tenant API; verify tenant isolation.'
openhack scan . --json --fail-on high

openhack scans                       # Current project's history
openhack scans --all                 # All projects
openhack show SCAN_ID
openhack resume SCAN_ID --steps 30

openhack findings --severity high --state open
openhack status SCAN_ID:FINDING_ID resolved
openhack note SCAN_ID:FINDING_ID 'Reviewed the authorization boundary.'

openhack providers                   # Which providers are ready
openhack config                      # Show settings
openhack config set model gpt-6-sol
openhack docker status               # Whether Docker is ready for pentests

openhack update                      # Install the newest release
openhack update check

openhack dashboard status
openhack dashboard stop
openhack version
openhack help scan
```

Pentest dimulai dan dipantau dari dasbor.

`scans` dan `findings` bawaan memakai proyek saat ini; berikan direktori atau `--all` untuk memperluas cakupan. Dasbor selalu menampilkan semua proyek. Pakai `openhack help` atau `openhack COMMAND --help` untuk daftar perintah lengkap.

Progres ditulis ke stderr; `--json` menulis laporan akhir ke stdout. Kode keluar pemindaian: `0` untuk selesai, `1` untuk gagal/partial atau input tidak valid, `2` saat ada temuan tervalidasi terbuka yang memenuhi `--fail-on`, dan `130` untuk pembatalan.

Ctrl+C menyimpan checkpoint untuk pemindaian di terminal. Pakai Stop untuk pemindaian di dasbor. Melanjutkan pemindaian memerlukan snapshot kode sumber yang sama; setelah mengubah kode, mulailah pemindaian baru. `openhack dashboard stop` menyimpan checkpoint pemindaian milik dasbor itu sebelum mematikan dasbor.

## Penanganan data dan kode sumber

OpenHack mendengarkan di loopback dan menyimpan ruang kerjanya di `~/.openhack`:

```text
settings.json
credentials.json
account.json              # the optional OpenHack sign-in, when you use it
telemetry.json            # the random ID for the install and update event
updates.json              # when OpenHack last checked for a new release
chats/                    # conversations with the assistant
dashboard-<port>.json
dashboard-<port>.log
projects/<project-hash>/
  project.json
  scans/<scan-id>.json
  triage.json
pentests/<engagement-id>/
  engagement.json
  triage.json
  runs/<run-id>.json
  runs/<run-id>/          # the engine's report, events, transcript and proxy log
pentest/                  # the pentest engine, extracted by standalone executables
```

Pakai `OPENHACK_HOME` atau `--home DIRECTORY` untuk memilih ruang kerja lain. Laporan berisi bukti kode sumber, cakupan, konfigurasi, pemakaian, aktivitas, dan checkpoint. Triase terbawa antarpemindaian pada proyek yang sama; laporan lama tetap tersedia di riwayat pemindaian.

Kunci API tersimpan sebagai teks polos lokal di `credentials.json`, dengan izin berkas hanya untuk pemiliknya bila sistem mendukung. Kunci itu tidak dikembalikan API dasbor maupun dimasukkan ke laporan. Kunci API dari variabel lingkungan mengalahkan kunci tersimpan. Token login penyedia tetap dikelola oleh CLI penyedia.

Pengumpulan kode sumber menghormati `.gitignore` dan `.openhackignore`, melewati symlink serta jalur kredensial/dependensi/build umum, dan mencatat pengecualian serta cakupan yang tidak lengkap. Tambahkan jalur sensitif ke `.openhackignore` sebelum memindai.

Kode proyek dibaca, tidak dijalankan. Cuplikan kode sumber dan jalur yang dibutuhkan dikirim ke penyedia AI jarak jauh yang Anda pilih; pemindaian bukan inferensi offline. Permintaan OpenAI API memakai `store: false`. Kebijakan pemakaian dan retensi penyedia tetap berlaku. Temuan adalah hasil pemeriksaan kode sumber oleh AI, bukan bukti eksploitasi berhasil saat runtime. Setiap temuan terkonfirmasi mendapat proof of concept yang ditulis dari kode sumber, dengan placeholder untuk target dan kredensial. OpenHack tidak menjalankannya: pakai hanya terhadap instansi yang Anda miliki atau beri izin untuk diuji, atau jalankan [pentest](#pentests) agar temuan dibuktikan terhadap aplikasi yang berjalan. Pemindai lokal tidak mengubah kode atau membuat pull request otomatis.

## Pembaruan

OpenHack memeriksa GitHub beberapa kali sehari untuk rilis baru. Saat ada, dasbor menampilkan pemberitahuan dengan tombol **Update**, dan Settings → Workspace punya tombol yang sama. Dari terminal:

```sh
openhack update          # download, check and install the newest release
openhack update check    # only say whether there is one
```

Pembaruan mengunduh rilis untuk sistem Anda dari GitHub, memeriksa SHA-256 dan tanda tangan yang dipublikasikan, memastikan executable baru bisa berjalan, lalu menggantikan yang terpasang. Dasbor yang berjalan di latar belakang menyalakan ulang dengan versi baru. Data pemindaian tetap di ruang kerja. Pembaruan ditolak saat pemindaian atau pentest sedang berjalan.

Pengecekan meminta rilis terbaru ke GitHub dan tidak mengirim informasi apa pun tentang Anda atau pekerjaan Anda. Matikan di Settings, dengan `openhack config set updateCheck off`, atau dengan `OPENHACK_NO_UPDATE_CHECK=1`; pembaruan manual tetap bisa dilakukan.

Versi 2.0.0 tidak punya pembaruan otomatis. Jalankan installer sekali lagi untuk mendapatkannya: `curl -fsSL https://install.openhack.com | sh`. Salinan yang dijalankan dari sumber diperbarui dengan git, dan unduhan Windows diganti manual.

## Event instalasi dan pembaruan anonim

OpenHack mengirim satu event saat dipasang dan satu setiap kali diperbarui. Itu satu-satunya telemetri. Isi event:

- versi OpenHack, dan pada pembaruan, versi yang digantikannya
- sistem operasi dan jenis prosesor (misalnya `darwin`, `arm64`)
- ID acak yang dibuat untuk instalasi ini, tersimpan di `telemetry.json` di folder data Anda

Event tidak memuat proyek, kode, target, temuan, penyedia, model, atau cara Anda memakai OpenHack. Event dikirim ke server milik OpenHack sendiri (`telemetry.openhack.com`), bukan ke perusahaan analitik. Server menyimpan event dan waktu kedatangannya, tanpa alamat IP maupun lokasi.

Matikan di Settings → Workspace, dengan `openhack config set telemetry off`, atau dengan `OPENHACK_TELEMETRY=0` atau `DO_NOT_TRACK=1`. Tidak ada yang dikirim di CI atau dari salinan yang dijalankan dari sumber. Setel `OPENHACK_TELEMETRY_DEBUG=1` untuk mencetak tiap event saat dikirim.

## Pengembangan

Pasang versi Bun yang ditentukan di `.bun-version`, lalu:

```sh
git clone https://github.com/openhackai/OpenHack.git
cd OpenHack
bun install --frozen-lockfile
bun run dev
```

UI pengembangan berjalan di **http://localhost:5173** dengan hot reload, dan API-nya memakai port 6969 secara bawaan. Jika dasbor yang terpasang sudah memakai port itu:

```sh
OPENHACK_DEV_API_PORT=6970 bun run dev
```

Pengembangan memakai ruang kerja yang sama kecuali Anda mengubah `OPENHACK_HOME`. Untuk mengulang alur onboarding lengkap terhadap riwayat pemindaian yang ada, buka `http://localhost:5173/?demo=onboarding#/`. Menyelesaikan pengaturan awal memulai pemindaian sungguhan dan membuka daftar pemindaian lengkap. Replay ini hanya untuk pengembangan dan tidak masuk build produksi.

Validasi tidak memanggil API model berbayar:

```sh
bun run check          # Types, deterministic tests, production build
bun run test:package   # Extracted package and dashboard lifecycle
bun audit
```

Engine pentest punya tes sendiri yang memakai tiruan untuk model dan sandbox:

```sh
cd src/harnesses/pentest/engine
python3 -m venv .venv && .venv/bin/pip install -e ".[test]"
PYTHONPATH=src .venv/bin/python -m pytest
```

Tes pembatalan di terminal memakai dukungan PTY dari pustaka standar Python 3 di macOS/Linux. Ini dependensi tes pengembangan, bukan syarat pemasangan OpenHack.

## Membangun executable mandiri

```sh
bun run build:standalone
bun run test:standalone
```

Ini menghasilkan `dist/openhack` (atau `dist/openhack.exe`) untuk mesin build. Untuk membangun semua target yang didukung, atau satu target:

```sh
bun run build:all
bun run package:standalone --all

bun run build:standalone --target=bun-linux-x64
bun run package:standalone bun-linux-x64
```

Executable lintas platform ditulis ke `dist/standalone/<platform>/`; arsip berversi dan checksum masuk ke `dist/releases/`. `bun run sign:release` menandatangani tiap arsip dengan kunci rilis yang disebut di `OPENHACK_RELEASE_KEY_FILE`; pembaruan dalam aplikasi hanya memasang rilis bertanda tangan. CI membangun dan menguji singkat keenam target di sistem operasi dan arsitektur yang sesuai, termasuk aset dasbor serta perilaku start/reuse/stop tanpa runtime di `PATH`.

Alur build umum mengunggah artefak CI tanpa tanda tangan. Alur terpisah **Signed macOS builds** dijalankan manual dari `main`: menandatangani dengan Developer ID, mewajibkan notarisasi Apple berhasil, menguji executable bertanda tangan di arsitektur aslinya, baru setelah itu mengemas arsip dan checksum akhir. Alur itu tidak pernah merilis secara otomatis. Penandatanganan penerbit Windows masih menjadi prasyarat rilis tersendiri. Kompilasi lintas platform yang berhasil saja bukan pengujian runtime asli.

Alur macOS memakai secret Actions berikut: `MACOS_CERTIFICATE_P12` (identitas PKCS#12 base64 termasuk sertifikat intermediate), `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY`, `APPLE_NOTARY_KEY_P8`, `APPLE_NOTARY_KEY_ID`, dan `APPLE_NOTARY_ISSUER`. Kunci penandatanganan diimpor ke keychain sementara terisolasi dan dihapus setelah job. Tidak ada kredensial yang boleh berada di repo ini. Alur menolak jalan pada branch yang belum di-merge.

Untuk penandatanganan lokal, atur `OPENHACK_SIGNING_IDENTITY`, `OPENHACK_SIGNING_KEYCHAIN`, `OPENHACK_NOTARY_KEY_FILE`, `OPENHACK_NOTARY_KEY_ID`, dan `OPENHACK_NOTARY_ISSUER`, lalu jalankan `bash scripts/macos/sign-and-notarize.sh dist/standalone/darwin-arm64/openhack` (atau executable `darwin-x64`). Penolakan atau timeout dari Apple menggagalkan perintah. Berkas executable polos tidak bisa memasang tiket notarisasi; Apple mencatat hash bertanda tangan mereka. Jangan mengubah atau menandatangani ulang biner yang sudah diterima sebelum mengemasnya.

## Lisensi

Copyright (c) 2026 OpenHack. OpenHack dilisensikan di bawah **GNU Affero General Public License, versi 3 saja (AGPL-3.0-only)**. Lihat [LICENSE](LICENSE) untuk ketentuan lengkap, termasuk kewajiban berbagi kode sumber untuk distribusi dan versi modifikasi yang dipakai lewat jaringan. OpenHack disediakan tanpa garansi seperti yang dijelaskan dalam lisensi.

Lisensi ini berlaku sejak commit perubahan lisensi. Rilis **v2.0.0** dan revisi sebelumnya yang berlisensi MIT tetap memakai ketentuan MIT aslinya.

Kode sumber dan petunjuk build tersedia di [repository ini](https://github.com/openhackai/OpenHack). Untuk sebuah rilis, pakai Git tag yang sesuai untuk mendapatkan kode sumbernya.

Komponen pihak ketiga tetap memakai lisensinya masing-masing; lihat [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Distribusi mandiri menyertakan pemberitahuan lisensi Bun, font, dan dependensi.
