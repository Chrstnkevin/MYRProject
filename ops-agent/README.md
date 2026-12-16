# Ops-Agent

Service kecil yang jalan di **komputer/server kantor** (jaringan yang
dipercaya — IP-nya nggak diblokir pihak luar, beda dari IP datacenter
Vercel) — jembatan antara MYRProject (Vercel, cloud publik) dan sistem
yang nggak bisa diakses langsung dari sana. Vercel manggil agent ini
lewat HTTPS (lewat tunnel) + shared secret; Vercel/Supabase **tidak
pernah** pegang kredensial SSH ataupun kredensial sistem lain yang
di-relay.

Dipakai buat 2 hal:
1. **Error Debugger PHI** — SSH ke VM distributor yang VPN-only.
2. **Verifikasi Fileset** — relay ke "All About Fileset"
   (ss-qa-app.mayora.co.id/web-fileset). Situs ini reachable dari WiFi/
   internet biasa, TAPI **connect timeout** (`UND_ERR_CONNECT_TIMEOUT`)
   kalau dipanggil langsung dari IP datacenter Vercel — dikonfirmasi
   dari tes live, bukan asumsi (sama pola kayak Logix: firewall yang
   ngizinin trafik WiFi/internet rumahan biasa tapi nge-blok/diemin
   trafik dari range IP cloud provider).

```
Browser --> MYRProject (Vercel) --> [HTTPS + secret, lewat tunnel] --> ops-agent (kantor) --> SSH ke VM PHI
                                                                                  \--> HTTPS ke ss-qa-app.mayora.co.id
```

## Setup

1. **Install Node.js 18+** di komputer/server yang dipilih (harus nyala
   terus & punya akses VPN ke VM PHI).
2. `cd ops-agent && npm install`
3. `cp .env.example .env` — isi `AGENT_SECRET` dengan random string
   panjang (`openssl rand -hex 32`), dan **catat nilai yang sama** buat
   diisi ke env var Vercel (`PHI_AGENT_SECRET`, lihat bagian Vercel di
   bawah).
4. `cp config/targets.example.json config/targets.json` — isi data VM
   ASLI (host, username, path private key SSH, log path, dan command
   enable/disable/status buat toggle level log — lihat komentar di
   dalam file itu). File ini **sengaja di-gitignore**, jangan pernah di-
   commit ke repo manapun.
5. Pastikan komputer ini bisa SSH ke semua VM target (test manual dulu:
   `ssh -i <privateKeyPath> <username>@<host>`).
6. `npm start` — kalau `AGENT_SECRET` belum di-set, agent nolak jalan.

## Expose ke internet (biar Vercel bisa manggil)

Agent ini dengerin di `localhost:8787` doang — **jangan** expose port itu
langsung ke internet/router (siapapun yang nemu IP publiknya bisa coba
nebak secret). Pakai salah satu:

- **Cloudflare Tunnel** (direkomendasikan — gratis, URL stabil, bisa
  tambah Cloudflare Access buat lapisan auth kedua):
  ```
  cloudflared tunnel --url http://localhost:8787
  ```
  atau setup tunnel permanen dengan domain sendiri (lihat dokumentasi
  `cloudflared`).
- **ngrok** (lebih gampang buat coba-coba, tapi URL gratis berubah tiap
  restart — kalau dipakai produksi, pakai domain reserved ngrok).

Catat URL publik yang dihasilkan (mis. `https://xxxx.trycloudflare.com`).

## Hubungkan ke MYRProject (Vercel)

Di Vercel project MYRProject, set environment variables:

| Key | Value |
|---|---|
| `PHI_AGENT_BASE_URL` | URL tunnel di atas, tanpa trailing slash |
| `PHI_AGENT_SECRET` | SAMA PERSIS dengan `AGENT_SECRET` di `.env` agent |

Lalu isi tabel Supabase `phi_debug_targets` (lewat SQL Editor atau nanti
lewat UI admin) — tiap baris butuh `agent_vm_key` yang **sama persis**
dengan key target di `config/targets.json` (mis. `"B203"`), dan `services`
(array `{key,label}`) yang key-nya **sama persis** dengan key service di
`targets.json` buat target itu.

## Relay "All About Fileset" (dashboard Verifikasi Fileset)

Nggak butuh config `targets.json` — cukup isi di `.env`:

| Key | Value |
|---|---|
| `SSQAAPP_GROUP` | `DEV`/`BR`/`APP` (sesuai tombol login di tool itu) |
| `SSQAAPP_PASSWORD` | Password buat login grup itu |

Endpoint `/fileset/decrypt` (lihat `src/ssqaapp.js`) cuma manggil
`api/auth/login` + `api/crypt/extract7z` punya "All About Fileset" —
**TIDAK** merepilkasi fitur Bank/Run Query mereka (yang butuh akses
database tiap VM distributor) — scope sengaja dipersempit ke
"decrypt 1 file fileset" doang.

## Catatan keamanan

- `AGENT_SECRET` adalah satu-satunya penghalang antara internet dan
  kemampuan SSH ke VM produksi — jaga kerahasiaannya kayak password
  database.
- Semua command yang dieksekusi via SSH (`logPath`, `statusCmd`,
  `enableCmd`, `disableCmd`) **selalu** datang dari `config/targets.json`
  (file lokal terpercaya), **tidak pernah** dibangun dari teks yang
  dikirim lewat request HTTP (lihat komentar di `src/server.js` &
  `src/ssh.js`) — jadi kotak pencarian/filter di UI nggak bisa dipakai
  buat nge-inject command tambahan ke VM.
- "Mulai Debug" otomatis balik ke level normal setelah durasi habis
  (default 5 menit, maksimum 15 menit) — bahkan kalau agent ini restart
  di tengah jalan (lihat `src/sessions.js`), supaya nggak ada VM
  produksi yang "lupa" dimatiin mode debug-nya.
