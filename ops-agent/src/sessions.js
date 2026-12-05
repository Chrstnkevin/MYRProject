import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { execOnTarget } from "./ssh.js"
import { getService } from "./config.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_PATH = path.join(__dirname, "..", "sessions.state.json")

// Sesi "Mulai Debug" (toggle log level ke lebih verbose) HARUS balik
// normal sendiri walau user lupa klik stop / tutup tab / agent-nya
// sendiri restart di tengah jalan -- production system nggak boleh
// ketinggalan nyala debug mode selamanya. Makanya expiresAt disimpan ke
// disk (bukan cuma setTimeout di memory): kalau proses Node ini mati &
// nyala lagi (mis. server kantor reboot), begitu boot dia baca file ini,
// dan buat tiap sesi yang KEBETULAN masih "aktif" menurut catatan:
//  - kalau udah lewat expiresAt -> langsung jalanin disableCmd (telat
//    tapi tetap balik normal, lebih aman daripada nggak sama sekali).
//  - kalau belum -> jadwalkan ulang sisa waktunya.
const active = new Map() // key `${targetKey}:${serviceKey}` -> { expiresAt, timer }

function persist() {
  const rows = [...active.entries()].map(([key, v]) => ({ key, expiresAt: v.expiresAt }))
  writeFileSync(STATE_PATH, JSON.stringify(rows, null, 2))
}

async function revert(targetKey, serviceKey) {
  const key = `${targetKey}:${serviceKey}`
  active.delete(key)
  persist()
  try {
    const { target, service } = getService(targetKey, serviceKey)
    await execOnTarget(target, service.disableCmd)
  } catch (e) {
    // Dicatat ke stderr si agent (keliatan di log proses/systemd journal)
    // -- kegagalan auto-revert itu kondisi penting, harus kelihatan.
    console.error(`[sessions] GAGAL auto-revert ${key}:`, e.message)
  }
}

function schedule(targetKey, serviceKey, expiresAt) {
  const key = `${targetKey}:${serviceKey}`
  const ms = Math.max(0, expiresAt - Date.now())
  const timer = setTimeout(() => revert(targetKey, serviceKey), ms)
  timer.unref?.() // jangan nahan proses hidup cuma gara2 timer ini
  active.set(key, { expiresAt, timer })
}

// Dipanggil sekali pas server.js start.
export function restoreSessionsOnBoot() {
  if (!existsSync(STATE_PATH)) return
  let rows = []
  try { rows = JSON.parse(readFileSync(STATE_PATH, "utf-8")) } catch { return }
  for (const { key, expiresAt } of rows) {
    const [targetKey, serviceKey] = key.split(":")
    if (Date.now() >= expiresAt) revert(targetKey, serviceKey)
    else schedule(targetKey, serviceKey, expiresAt)
  }
}

export function isActive(targetKey, serviceKey) {
  const v = active.get(`${targetKey}:${serviceKey}`)
  if (!v) return { active: false }
  return { active: true, expiresAt: v.expiresAt, remainingMs: Math.max(0, v.expiresAt - Date.now()) }
}

export async function startSession(targetKey, serviceKey, durationMs) {
  const { target, service } = getService(targetKey, serviceKey)
  await execOnTarget(target, service.enableCmd)
  const expiresAt = Date.now() + durationMs
  schedule(targetKey, serviceKey, expiresAt)
  persist()
  return { expiresAt }
}

export async function stopSession(targetKey, serviceKey) {
  const key = `${targetKey}:${serviceKey}`
  const v = active.get(key)
  if (v) clearTimeout(v.timer)
  await revert(targetKey, serviceKey)
}
