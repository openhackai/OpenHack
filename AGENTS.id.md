# Panduan OpenHack v2

## Cakupan

Repo ini berisi CLI lokal Bun/TypeScript, dasbor React/Vite, dan dua harness. Dasbor terikat pada loopback dan menyimpan pemindaian, pentest, temuan, pengaturan, serta kredensial di direktori `.openhack` milik pengguna.

## Tata letak

- `src/harnesses/code-scanning/`: harness pemindaian kode sumber (TypeScript). Letakkan pemeriksaan kode sumber di sini. Ia membaca kode dan tidak pernah menjalankannya: proof of concept yang ditulis untuk temuan terkonfirmasi berupa teks yang dijalankan pengguna sendiri; tidak boleh ada klaim bahwa proof of concept itu sudah dijalankan.
- `src/harnesses/pentest/`: harness pentest. `engine/` berisi engine Python (dengan `pyproject.toml`, tes, dan Dockerfile sendiri). Engine berjalan di kontainernya sendiri (`docker/runner.Dockerfile`), jadi pengguna butuh Docker tetapi tidak butuh Python. Berkas TypeScript di sebelahnya mencari Docker, menarik atau membangun image (`images.ts`), menjalankan engine (`runner.ts`), dan menyimpan engagement, run, serta triase (`pentests.ts`).
- `src/core/`: layanan aplikasi yang dipakai kedua harness (ruang kerja, chat, kredensial, penyimpanan berkas).
- `src/providers/`, `src/server/`, `src/cli/`, `src/shared/`: penyedia model, API loopback, CLI, dan kontrak yang dipakai bersama `web/`.
- `tests/` mencerminkan struktur `src/`; tes engine Python ada di `src/harnesses/pentest/engine/tests/`.

Jangan menambahkan kewajiban akun, rahasia deployment, engine pemindaian lain, atau perbaikan otomatis. Pentest hanya dijalankan terhadap target yang dikonfirmasi pengguna memiliki izin untuk mengujinya; pertahankan konfirmasi ini sebagai syarat wajib.

## Akun OpenHack dan layanan terhost

OpenHack harus tetap sepenuhnya bisa dipakai tanpa akun: pemindaian, pentest, temuan, dan dasbor tidak pernah memerlukan login. Satu-satunya pengecualian dari "semuanya lokal" adalah akun OpenHack opsional (`src/core/account.ts`, Settings → OpenHack account), yang membuka layanan terhost untuk aplikasi lokal. Saat ini ada satu layanan, yaitu kotak masuk. Akun mati kecuali `OPENHACK_ACCOUNT=1` (`accountEnabled()` di `src/core/workspace.ts`): saat mati, route akun menjawab 404 dan dasbor menyembunyikan opsi login serta catatan kotak masuk sampai route kotak masuk aplikasi aktif.

- **Login** memakai alur device-code aplikasi OpenHack (`POST /api/cli/auth`, lalu `/api/cli/auth/poll`). Pengguna memilih Sign in with OpenHack, menyetujui kode di browser, lalu token untuk organisasi yang dipilih disimpan dengan izin hanya pemilik di `account.json` di bawah folder data. `OPENHACK_APP_URL` mengarahkan build pengembangan ke aplikasi lain; harus https, atau http di localhost.
- **Token akun hanya dikirim ke aplikasi OpenHack dan tidak pernah ke mana pun selain itu.** Jangan pernah mengembalikannya dari API dasbor, dan jangan pernah memasukkannya ke laporan, log, prompt model, berkas engagement, atau kontainer. Login terikat pada aplikasi yang menerbitkannya: di bawah `OPENHACK_APP_URL` lain, instalasi dianggap keluar.
- **Kotak masuk.** Saat login aktif, sebuah run pentest meminta alamat kotak masuk receive-only ke aplikasi (`POST /api/mailbox/addresses`) dan menerima alamat itu beserta token baca yang hanya bisa membaca surat untuk alamat tersebut. Hanya token baca ini yang sampai ke engine (`mailbox` di berkas engagement). `mailbox.py` di engine memeriksa surat lalu menyalinnya ke sandbox di `/work/engagement/mailbox/inbox.json`; sandbox tidak punya rute ke kotak masuk dan tidak pernah melihat token. Run yang gagal mendapat alamat menjelaskan alasannya dan tetap lanjut tanpa alamat itu.
- **Yang keluar dari mesin:** pertukaran login, permintaan alamat (jumlah dan label dari host target), dan pengecekan surat. Surat yang dikirim ke alamat itu diterima dan disimpan OpenHack. Kode sumber, target selain label itu, temuan, laporan, dan kunci model tidak pernah dikirim ke OpenHack.
- Surat ditulis oleh target atau orang asing. Penguji diinstruksikan memperlakukannya sebagai data, dan aktivitas di dasbor menyebut pengirim serta penerima, bukan isi surat.
- Menambahkan layanan terhost lain harus mengikuti bentuk yang sama: opsional, di balik login ini, kegagalan tidak pernah menghalangi kerja lokal, dan apa yang dikirimnya didokumentasikan di sini dan di README. Jangan menambahkan telemetri selain event instalasi dan pembaruan di bawah.
- **Pembaruan** (`src/core/updates.ts`). OpenHack meminta rilis terbaru ke GitHub, dan atas permintaan mengunduhnya, memeriksa SHA-256 serta tanda tangan yang dipublikasikan, memastikan ia bisa berjalan, lalu menggantikan executable yang terpasang; dasbor lalu menyalakan ulang dengannya. Setiap arsip rilis bertanda tangan (`bun run sign:release`, kunci Ed25519 yang bagian publiknya ada di `RELEASE_KEYS`): pembaruan menolak rilis tanpa `.sig` valid, jadi tandatangani sebelum merilis. Kunci privat tidak boleh berada di repo ini; untuk rotasi, kirim kunci publik baru satu rilis lebih awal sebelum menandatangani dengannya. Tidak ada proses baru yang dimulai di dasbor saat pembaruan berlangsung. Hanya executable rilis yang menggantikan dirinya sendiri. Pembaruan ditolak saat pemindaian atau pentest berjalan. Pengecekan bisa dimatikan (`updateCheck`, `OPENHACK_NO_UPDATE_CHECK=1`).
- **Event instalasi dan pembaruan** (`src/core/telemetry.ts`). Satu-satunya telemetri: satu event saat pemasangan dan satu per pembaruan, membawa versi, versi sebelumnya, sistem operasi, jenis prosesor, dan ID acak per instalasi. Jangan pernah menambah event atau properti lain, dan jangan pernah mengirim jalur, target, penyedia, model, temuan, atau data pemakaian. Ini didokumentasikan di README dan `openhack --help`, mati dengan `telemetry` bernilai false, `OPENHACK_TELEMETRY=0`, `DO_NOT_TRACK`, di CI, dan di checkout sumber; kegagalan tidak pernah menghalangi apa pun. Event dikirim ke collector milik OpenHack sendiri, yang menyimpan event dan waktu kedatangannya tanpa alamat; collector dan dasbornya bersifat privat, bukan bagian dari repo ini, dan tidak boleh ada kredensial untuk keduanya di sini.
- Tes memakai aplikasi tiruan (`tests/account.test.ts`) dan kotak masuk tiruan (`engine/tests/test_mailbox.py`); tes otomatis tidak boleh memanggil aplikasi OpenHack, GitHub, atau host analitik.

## Pengaman pentest

Pengaman ini ada agar pentest hanya berjalan dengan izin dan agar pemilik target bisa mengenali serta memblokirnya. Jangan menghapus, melemahkan, melewati, atau menjadikan opsional salah satu di antaranya, dan jangan menambahkan pengaturan, flag, variabel lingkungan, atau jalur kode yang mematikan salah satunya. Perubahan yang menyentuh salah satunya harus tetap sekurang-kurangnya seketat sebelumnya. Jika sebuah tugas tampaknya memerlukan pelonggaran, berhenti dan tanyakan ke maintainer.

- **Konfirmasi otorisasi.** Engagement tidak bisa disimpan atau dijalankan tanpa `authorization.confirmed: true` (`src/shared/pentest.ts`), dan engine menolak mulai tanpa itu serta nama pemberi izin (`engine/src/ph4/engagement.py`).
- **Layar persetujuan.** Dasbor menyebut syaratnya dengan warna merah di tempat persetujuan diberikan dan bertanya lagi saat target atau cakupan berubah (`NewPentest.tsx`, `PentestForm.tsx`). Semua cara memulai atau melanjutkan run dari dasbor lewat pertanyaan kedua, `PentestConsentDialog` (`web/src/pages/pentests/PentestConsent.tsx`): kotak centangnya mulai kosong setiap kali, dan run hanya dimulai dari sana. Cara baru memulai atau melanjutkan run juga harus lewat sana. Aksi pentest Assistant tetap berada di balik kartu persetujuannya (`confirmedTools` di `src/core/chat-tools.ts`).
- **Penanda lalu lintas.** Setiap permintaan yang dikirim pentest membawa `X-OpenHack-Engagement: <engagement id>` (`engine/src/ph4/marker.py`). Proxy egress menambahkannya pada HTTP polos dan mengganti nilai yang dipasang penguji (`engine/docker/egress_proxy.py`); curl, Python, ffuf, dan browser di sandbox mengirimnya di dalam HTTPS. Pertahankan nama header itu, pertahankan pada setiap klien di sandbox, dan beri perlakuan sama pada tool baru yang ditambahkan ke image sandbox.
- **Cakupan dan ritme.** Satu-satunya jalur keluar sandbox adalah proxy, yang menolak host di luar cakupan engagement, menolak alamat internal yang nanti diresolusi dari nama, dan membatasi ritme permintaan. Cakupan wildcard polos ditolak.
- **Bawaan non-destruktif.** `rules.destructive` bernilai false kecuali pemilik mengaturnya, dan pelindung shell (`guardrails.refuse_damage`) berlaku untuk semua pemanggil.
- **Catatan.** Siapa yang mengonfirmasi otorisasi, cakupan, dan ID engagement disimpan bersama setiap run.

Tes mencakup masing-masing poin ini (`engine/tests/test_marker.py`, `test_guardrails.py`, tes engagement dan proxy). Jangan menghapus atau melonggarkan tes itu agar perubahan lolos.

## Kontrak CLI dan UI

- `openhack` membuka dasbor lokal, menyalakannya di latar belakang bila perlu.
- `openhack scan` memindai direktori saat ini. Perintah eksplisit dan pintasan penyedia didukung; pertahankan help khusus per perintah.
- Pakai kontrol Base UI yang sama dan gaya aplikasi yang ada. Pakai ikon aplikasi/Nucleo yang ada; jangan menambah pustaka ikon lain.
- Pertahankan model eksplisit pengguna dan konfigurasi pemindaian tersimpan saat melanjutkan pemindaian.

## Validasi

Pakai Bun. Jalankan `bun install --frozen-lockfile`, `bun run check`, dan `bun run test:package` sebelum rilis. Untuk engine pentest, jalankan juga `PYTHONPATH=src python -m pytest` di `src/harnesses/pentest/engine` (Python 3.11+, `pip install -e ".[test]"`). Tes otomatis tidak boleh memanggil API model berbayar atau menyalakan kontainer. Jangan memasukkan kredensial, data pemindaian lokal, hasil build, dan `node_modules` ke commit. Jangan pernah mencatat nilai kredensial atau error mentah penyedia yang bisa memuat kode sumber atau rahasia.
