// Resolusi Doc/Table + sync ke Supabase (tabel `superhuman_cache`) buat
// 3 table Superhuman Docs yang dipakai halaman CODA. Logic resolusi di
// sini PORTINGAN dari findTable/resolveLocation/pickBestMatch di
// src/app/dashboard/coda/page.tsx (nggak bisa di-reuse langsung karena
// page.tsx itu "use client", nggak boleh di-import ke route server) —
// panggil Coda API LANGSUNG lewat callSuperhumanDocsApi* (bukan lewat
// HTTP ke API route kita sendiri) karena ini sudah jalan server-side.
import type { SupabaseClient } from "@supabase/supabase-js"
import { callSuperhumanDocsApi, callSuperhumanDocsApiAllPages, SuperhumanDocsError } from "./superhumanDocs"

// Doc ID tempat semua table Plan Pilot/ADOP/List Monitoring berada,
// diekstrak dari link Superhuman Docs user ("_d" penanda path, bukan
// bagian ID). Dicoba duluan biar nggak ambigu kalau ada table lain
// bernama sama di doc lain, fallback ke pencarian semua Doc di bawah
// kalau ID ini ternyata berubah/doc-nya pindah.
const KNOWN_DOC_ID = "Rt3S4eDoOn"

interface CodaDocItem { id: string; name: string }
interface CodaTableItem { id: string; name: string; tableType?: string }
interface CodaRowItem { id: string; name?: string; values: Record<string, unknown> }

export interface SuperhumanTableDef {
  key: string
  label: string
  matcher: (name: string) => boolean
  pageNameHint?: string
}

// HARUS tetap sinkron manual sama TABS di src/app/dashboard/coda/page.tsx
// (matcher & pageNameHint disalin persis dari sana).
export const SUPERHUMAN_TABLES: SuperhumanTableDef[] = [
  { key: "plan-pilot", label: "Plan Pilot", matcher: n => n.trim().toLowerCase() === "plan pilot" },
  { key: "adop", label: "ADOP", matcher: n => /adop/i.test(n) && /backlog/i.test(n) },
  { key: "semua-dokumen", label: "Semua Dokumen", matcher: n => n.trim().toLowerCase().startsWith("list monitoring"), pageNameHint: "yona" },
]

async function pageNameOfTable(docId: string, tableId: string): Promise<string> {
  try {
    const res = await callSuperhumanDocsApi<{ parent?: { name?: string } }>(`/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(tableId)}`)
    return res?.parent?.name || ""
  } catch {
    return ""
  }
}

// Dari SEMUA kandidat yang cocok matcher: 1 kandidat -> langsung dipakai;
// >1 kandidat -> cek page induk satu-satu, ambil yang mengandung
// pageNameHint; nggak ketemu -> fallback kandidat pertama.
async function pickBestMatch(docId: string, candidates: CodaTableItem[], pageNameHint?: string): Promise<CodaTableItem | null> {
  if (candidates.length === 0) return null
  if (candidates.length === 1 || !pageNameHint) return candidates[0]
  for (const c of candidates) {
    const pageName = await pageNameOfTable(docId, c.id)
    if (pageName.toLowerCase().includes(pageNameHint.toLowerCase())) return c
  }
  return candidates[0]
}

async function resolveInDoc(docId: string, def: SuperhumanTableDef): Promise<string | null> {
  const tables = await callSuperhumanDocsApiAllPages<CodaTableItem>(`/docs/${encodeURIComponent(docId)}/tables`, { limit: 100 })
  const candidates = tables.filter(t => def.matcher(t.name))
  const match = await pickBestMatch(docId, candidates, def.pageNameHint)
  if (!match) return null
  // Kalau match-nya View, pakai base table-nya (parentTable) — View
  // nggak kena filter "per-user" yang nempel di base table-nya, dan
  // parentTable cuma kebaca lewat endpoint detail satuan, bukan /tables.
  if (match.tableType === "view") {
    const detail = await callSuperhumanDocsApi<{ parentTable?: { id?: string } }>(`/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(match.id)}`)
    if (detail?.parentTable?.id) return detail.parentTable.id
  }
  return match.id
}

export async function resolveSuperhumanTable(def: SuperhumanTableDef): Promise<{ docId: string; tableId: string }> {
  const viaKnown = await resolveInDoc(KNOWN_DOC_ID, def)
  if (viaKnown) return { docId: KNOWN_DOC_ID, tableId: viaKnown }

  const docs = await callSuperhumanDocsApiAllPages<CodaDocItem>("/docs", { limit: 100 })
  for (const d of docs) {
    if (d.id === KNOWN_DOC_ID) continue
    const tableId = await resolveInDoc(d.id, def)
    if (tableId) return { docId: d.id, tableId }
  }
  throw new SuperhumanDocsError(`Table "${def.label}" nggak ketemu di Doc manapun yang kebaca token ini.`)
}

// Upsert per-batch (bukan 1 request gede) — Plan Pilot ~9900 baris bisa
// bikin payload kegedean kalau dikirim sekaligus.
const UPSERT_BATCH = 500

export async function syncSuperhumanTable(supabase: SupabaseClient, def: SuperhumanTableDef): Promise<{ count: number }> {
  const { docId, tableId } = await resolveSuperhumanTable(def)
  const items = await callSuperhumanDocsApiAllPages<CodaRowItem>(
    `/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(tableId)}/rows`,
    { limit: 1000, useColumnNames: true, valueFormat: "simple" }
  )

  const syncedAt = new Date().toISOString()
  for (let i = 0; i < items.length; i += UPSERT_BATCH) {
    const batch = items.slice(i, i + UPSERT_BATCH).map(r => ({
      table_key: def.key, row_id: r.id, row_name: r.name || null, values: r.values, updated_at: syncedAt,
    }))
    const { error } = await supabase.from("superhuman_cache").upsert(batch, { onConflict: "table_key,row_id" })
    if (error) throw new SuperhumanDocsError(`Gagal simpan ke Supabase (${def.key}, batch mulai baris ${i}): ${error.message}`)
  }

  // Baris yang HILANG dari Coda (dihapus/dipindah user) nggak ke-upsert
  // di atas, jadi updated_at-nya masih dari sync SEBELUMNYA (lebih lama
  // dari syncedAt) -- dibersihkan di sini biar cache nggak nyimpen data
  // basi selamanya. DIJAGA skip kalau items kosong -- table Coda-nya
  // hampir pasti nggak pernah beneran 0 baris, 0 lebih mungkin tanda
  // ada yang salah di pull-nya; mending cache lama tetap kepegang
  // daripada kehapus semua gara-gara fluke.
  if (items.length > 0) {
    const { error: delErr } = await supabase.from("superhuman_cache").delete().eq("table_key", def.key).lt("updated_at", syncedAt)
    if (delErr) throw new SuperhumanDocsError(`Gagal bersihin baris basi (${def.key}): ${delErr.message}`)
  }

  return { count: items.length }
}
