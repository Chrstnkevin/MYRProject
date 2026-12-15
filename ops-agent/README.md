# PHI Debug Ops-Agent

Service kecil yang jalan di **komputer/server kantor** yang punya akses
VPN/jaringan internal ke VM distributor PHI — jembatan antara MYRProject
(di-host di Vercel, cloud publik, TIDAK bisa nembus VPN kantor) dan VM-VM
itu. Vercel manggil agent ini lewat HTTPS (lewat tunnel), agent yang
beneran SSH ke VM. Vercel/Supabase **tidak pernah** pegang kredensial SSH.

```
Browser --> MYRProject (Vercel) --> [HTTPS + secret, lewat tunnel] --> ops-agent (kantor) --> SSH --> VM PHI
```

(Fitur Verifikasi Fileset/"All About Fileset" TIDAK lewat ops-agent ini
-- situs itu reachable langsung dari internet, jadi Vercel manggil
langsung, lihat src/lib/ssqaappAuth.ts di repo utama.)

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
