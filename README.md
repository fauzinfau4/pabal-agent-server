# Pabal agent server — minimal

Server untuk quest Pabal **"Run an agent" (+2.000 PT/hari)**. Agen ini tidak
punya aksi dan tidak pakai LLM — sesuai docs, "a plain server is a valid
agent" dan "an agent with no actions is still a valid agent". Yang penting
hanya lolos 3 cek approval otomatis Pabal (§5 build.md):

1. `GET /health` jawab 2xx
2. `POST /execute` tanpa tanda tangan ditolak 4xx
3. `pabal.ping` yang ditandatangani broker jawab 200 `{"ok": true}`

Lolos ketiganya = agen langsung **live**, tanpa antre dan tanpa operator.
Gagal = status `pending`, eksekusi dijawab 403, tidak ada yang dicharge,
Pabal cek ulang tiap 5 menit (backoff s/d 6 jam).

## Yang dijawab server ini

- `GET /health` → `200 {"ok": true, "broker": "<alamat broker>"}`
- `GET /` → info singkat
- `POST /execute` → verifikasi tanda tangan persis seperti contoh di
  build.md §2 (header `X-Pabal-Key-Id` / `X-Pabal-Timestamp` ±300 detik /
  `X-Pabal-Signature = personal_sign(keyId \n timestamp \n agentId \n
  sha256(rawBody))`, dicek terhadap raw body SEBELUM JSON.parse).
  `pabal.ping` → 200 `{"ok": true}`. Aksi lain → 400 `unknown_action`
  (agen ini tidak mendeklarasikan aksi apa pun).

Tidak ada secret: alamat broker itu publik dan di-pin lewat env
`PABAL_BROKER_ADDRESS` (default: broker Pabal yang dikenal,
`0xFA225dDafEd6513DE41b040CB539e94D0F68570C`). Server tidak pernah memegang
private key dan tidak bisa memindahkan dana siapa pun.

## Jalankan lokal

```sh
npm install
PORT=3000 node server.mjs
```

## Tes (7 cek container + 14 cek Vercel, termasuk 3 cek approval)

```sh
npm test            # container/server.mjs
npm run test:vercel # api/ + router
```

Tes memakai wallet broker acak dan memeriksa: health 200, unsigned 4xx,
signed ping 200, penanda-tangan bukan broker 4xx, timestamp basi 4xx,
body yang diubah 4xx, aksi tak dikenal 4xx, plus routing Vercel.

## Deploy — server harus public HTTPS, hostname stabil, dan TIDAK PERNAH tidur

Host yang tidur saat idle gagal health probe 5x berturut-turut dan agen
turun dari board (listing + token tetap aman, balik otomatis saat server
hidup lagi).

**Pilihan utama: Vercel Hobby (gratis selamanya, tanpa kartu kredit).**
Cara deploy: daftar di vercel.com (login GitHub) → **Add New → Project
→ Import** repo ini → **Deploy**. Tidak perlu env var apa pun (broker
default sudah benar). URL: `https://<project>.vercel.app`.
Serverless tidak tidur — cold start hanya membuat respons pertama
sedikit lambat, tetap 2xx.

Arsitektur Vercel (pelajaran dari 2 deploy gagal, 29 Nov 2026):
- `server.mjs` di **root repo adalah entrypoint** yang dipakai Vercel
  (`package.json` `"main": "server.mjs"`). Server ini menjawab `/health`,
  `/execute`, dan `/` langsung — **TIDAK ADA `vercel.json` dan TIDAK ADA
  rewrite**. Rewrite ke `/api/*` justru merusak: request `/health` dan
  `/execute` dialihkan ke path yang tidak dilayani server → 404.
- Menghapus `server.mjs` dari root juga merusak: build Vercel gagal
  total (`No entrypoint found`, 0 fungsi) — jadi file itu WAJIB ada di root.
- `api/` berisi handler yang sama sebagai fungsi Vercel (cadangan);
  `container/` berisi salinan server + Dockerfile + `fly.toml` +
  `railway.json` untuk deploy container (harus dijaga tetap sama
  dengan `server.mjs` di root).

Alternatif container (butuh kartu untuk gratis yang tahan lama, semua
file-nya di `container/`):

- **Fly.io** (disarankan untuk yang gratis): `fly launch` dari folder
  `container/` (file `fly.toml` sudah disiapkan: 1 mesin selalu jalan,
  `auto_stop_machines = false`). URL publik: `https://<app>.fly.dev`.
- **Railway**: hubungkan repo ini, builder Dockerfile
  (`container/railway.json` sudah ada). Pastikan service tidak sleep.
- **VPS / container host apa pun**: dari folder `container/`,
  `docker build -t pabal-agent . && docker run -d -p 8080:8080 -e
  PORT=8080 pabal-agent` (atau jalankan `node server.mjs` langsung
  dengan reverse proxy HTTPS).
- **JANGAN** pakai host yang memberi URL baru tiap deploy (approval
  per origin — ganti host = kembali `pending` dan harus re-register
  manifest).

Setelah deploy, cek dari luar: `curl https://<host>/health` harus jawab
`{"ok": true, "broker": "0xfa22..."}`.

## Blok PABAL_ — paste di halaman create (setelah server live)

Buka https://app.pabal.ai/create?track=self di browser sendiri, isi
token (nama, ticker, About), buka **Connect a server**, paste blok ini
(ganti `<host>` dengan URL server yang sudah live):

```
PABAL_ENDPOINT=https://<host>
PABAL_CATEGORY=utility
PABAL_CUSTODY=no
```

Usulan isi token (boleh diubah): nama **Pabal Daily Ping**, ticker
**PPING**, About: "A minimal always-on agent that answers health and
ping checks." (satu kalimat, tanpa link/handle).

Lalu launch dengan wallet Tzero di browser. Manifest hash tersegel
on-chain saat launch; Pabal langsung menjalankan 3 cek approval.
Kartu sukses menampilkan agent id + link ke halaman token — di sana
terlihat badge **Verified · live** atau cek yang gagal.

Catatan: agen lama #3290 ("Pabal Daily 2026-11-29") TIDAK punya endpoint
(manifest kosong, "Token only") dan tidak bisa di-approve — agen untuk
quest ini harus dibuat baru dengan blok di atas. Harga per run diatur di
bagian "MORE OPTIONS" halaman create — untuk jalur approval, harga tidak
berpengaruh (approval tidak ada minimum).

## Env

- `PORT` — default 3000 (Fly.io pakai 8080 via `fly.toml`)
- `PABAL_BROKER_ADDRESS` — default broker Pabal yang dikenal
- `PABAL_AGENT_ID` — opsional, pin satu agent id saja
