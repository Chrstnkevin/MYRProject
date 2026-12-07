import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TARGETS_PATH = path.join(__dirname, "..", "config", "targets.json")

// Dibaca ULANG tiap request (bukan di-cache sekali di memory) -- targets
// cuma berubah manual/jarang, jadi overhead baca file kecil nggak masalah,
// tapi keuntungannya edit targets.json langsung kepake tanpa restart agent.
export function loadTargets() {
  let raw
  try {
    raw = readFileSync(TARGETS_PATH, "utf-8")
  } catch {
    throw new Error(
      `config/targets.json belum ada. Copy dari config/targets.example.json lalu isi data VM asli (lihat README.md).`
    )
  }
  return JSON.parse(raw)
}

export function getTarget(targetKey) {
  const targets = loadTargets()
  const target = targets[targetKey]
  if (!target) throw new Error(`agent_vm_key "${targetKey}" nggak ketemu di targets.json`)
  return target
}

export function getService(targetKey, serviceKey) {
  const target = getTarget(targetKey)
  const service = target.services?.[serviceKey]
  if (!service) throw new Error(`Service "${serviceKey}" nggak ketemu untuk target "${targetKey}"`)
  return { target, service }
}
