import { Client } from "ssh2"
import { readFileSync } from "node:fs"

// Quote sederhana buat argumen shell POSIX -- cuma dipakai buat logPath
// dari targets.json (config lokal terpercaya, BUKAN dari request HTTP),
// sekadar jaga-jaga kalau pathnya ada spasi, bukan lapisan keamanan utama.
// Lapisan keamanan utama: command yang dieksekusi SELALU dari
// targets.json (statusCmd/enableCmd/disableCmd/logPath), TIDAK PERNAH
// dibangun dari teks yang datang dari request (lihat server.js -- filter
// "search"/"mode" cuma diterapkan di JS SETELAH log mentah ketarik, bukan
// dikirim jadi bagian command remote).
export function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`
}

// Exec 1 command di 1 target lewat SSH, timeout keras (jaga2 VM mati/
// jaringan putus nggak nge-hang si agent selamanya). Balikin {stdout,
// stderr, code}.
export function execOnTarget(target, command, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const conn = new Client()
    const timer = setTimeout(() => {
      conn.end()
      reject(new Error(`SSH timeout (>${timeoutMs}ms) ke ${target.host}`))
    }, timeoutMs)

    conn
      .on("ready", () => {
        conn.exec(command, (err, stream) => {
          if (err) { clearTimeout(timer); conn.end(); return reject(err) }
          let stdout = "", stderr = ""
          stream
            .on("close", code => {
              clearTimeout(timer)
              conn.end()
              resolve({ stdout, stderr, code })
            })
            .on("data", d => { stdout += d.toString("utf-8") })
            .stderr.on("data", d => { stderr += d.toString("utf-8") })
        })
      })
      .on("error", e => { clearTimeout(timer); reject(e) })
      .connect({
        host: target.host,
        port: target.port || 22,
        username: target.username,
        privateKey: target.privateKeyPath ? readFileSync(target.privateKeyPath) : undefined,
        passphrase: target.privateKeyPassphrase || undefined,
        password: target.password || undefined,
        readyTimeout: timeoutMs,
      })
  })
}
