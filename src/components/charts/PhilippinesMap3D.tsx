"use client"
// Peta 3D Filipina per zona penjualan (GMA/NOL/SOL/VIS/MIN) — diminta
// user buat lihat omzet per wilayah secara visual, bisa diputar/tilt
// (WebGL beneran, bukan cuma peta datar).
//
// Data batas provinsi dari repo publik faeldon/philippines-json-maps
// (MIT license, resolusi rendah/0.1% — sudah cukup buat web, nggak perlu
// detail pesisir super presisi), DIOLAH jadi src/data/ph_provinces.json
// via script sekali-jalan (bukan fetch runtime — lebih cepat & nggak
// bergantung network luar tiap buka halaman). 1 provinsi = 1 entri, tiap
// pulau/polygon dalam 1 zona jadi mesh SENDIRI-SENDIRI (bukan 1 mesh buat
// semua, lihat ZoneMesh) tapi tetap SATU warna & SATU hover/klik per
// zona — dipisah per-mesh justru buat nentuin tinggi ekstrusi proporsional
// ke luas tiap pulau (lihat buildZoneShapes).
//
// Pemetaan 18 region resmi PSA -> 5 zona Mayora (GMA/NOL/SOL/VIS/MIN)
// itu ASUMSI saya (GMA=NCR aja, NOL=Luzon Utara+CAR, SOL=CALABARZON+
// MIMAROPA+Bicol, VIS=semua region Visayas, MIN=semua region Mindanao+
// BARMM) — BUKAN data resmi dari user, cuma kesepakatan sales-territory
// FMCG yang umum. Kalau ternyata beda (mis. Bulacan/Cavite harusnya ikut
// GMA bukan NOL/SOL), kasih tahu saya, tinggal ubah ZONE_BY_REGION di
// scratchpad script-nya & regenerate src/data/ph_provinces.json.
import { useMemo, useRef, useState } from "react"
import { Canvas, type ThreeEvent } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"
import * as THREE from "three"
import phProvincesData from "@/data/ph_provinces.json"

interface ProvinceGeo { name: string; regionCode: number; zone: string; polygons: number[][][][] }
const PROVINCES = (phProvincesData as { provinces: ProvinceGeo[] }).provinces

export interface ZoneStat { current: number; prev: number; growth: number | null; achievement: number | null }
export const ZONE_LABELS: Record<string, string> = {
  GMA: "Greater Manila Area", NOL: "North Luzon", SOL: "South Luzon", VIS: "Visayas", MIN: "Mindanao",
}
export const ZONE_COLORS: Record<string, string> = {
  GMA: "#16A34A", NOL: "#0369A1", SOL: "#7C3AED", VIS: "#DC2626", MIN: "#F59E0B",
}
const ZONES = ["GMA", "NOL", "SOL", "VIS", "MIN"] as const

// NCR (GMA) itu beneran cuma ~620 km² di dunia nyata, dikelilingi region
// yang puluhan ribu km² (NOL/SOL) — geografisnya BENAR gitu adanya, tapi
// buat dashboard bisnis jadi masalah praktis: nyaris nggak kelihatan &
// susah di-klik, padahal omzetnya belum tentu kecil. Diperbesar TAMPILAN-
// nya aja (cartogram-style, dizoom dari titik tengahnya sendiri) — data
// geografis aslinya (ph_provinces.json) TIDAK diubah, cuma presentasinya.
const ZONE_DISPLAY_SCALE: Record<string, number> = { GMA: 4.5 }

function centroidOf(points: [number, number][]): [number, number] {
  let sx = 0, sy = 0
  for (const [x, y] of points) { sx += x; sy += y }
  return [sx / points.length, sy / points.length]
}

// Shoelace formula — luas poligon dari titik-titiknya (dipakai nentuin
// tinggi ekstrusi proporsional per pulau, lihat catatan di buildZoneShapes).
function polygonArea(points: [number, number][]): number {
  let a = 0
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]
    const [x2, y2] = points[(i + 1) % points.length]
    a += x1 * y2 - x2 * y1
  }
  return Math.abs(a) / 2
}

interface ZoneShape { shape: THREE.Shape; area: number }

function buildZoneShapes(zone: string): ZoneShape[] {
  const scale = ZONE_DISPLAY_SCALE[zone] || 1
  const zoneProvinces = PROVINCES.filter(p => p.zone === zone)
  const allPoints = zoneProvinces.flatMap(p => p.polygons.flatMap(poly => poly.flatMap(ring => ring as [number, number][])))
  const [cx, cy] = scale !== 1 ? centroidOf(allPoints) : [0, 0]
  const adj = ([x, y]: [number, number]): [number, number] => scale === 1 ? [x, y] : [cx + (x - cx) * scale, cy + (y - cy) * scale]

  const result: ZoneShape[] = []
  for (const prov of zoneProvinces) {
    for (const polygon of prov.polygons) {
      const [outer, ...holes] = polygon
      const outerAdj = (outer as [number, number][]).map(adj)
      const shape = new THREE.Shape(outerAdj.map(([x, y]) => new THREE.Vector2(x, y)))
      for (const hole of holes) shape.holes.push(new THREE.Path((hole as [number, number][]).map(p => { const [x, y] = adj(p); return new THREE.Vector2(x, y) })))
      result.push({ shape, area: polygonArea(outerAdj) })
    }
  }
  return result
}

// Pulau-pulau kecil di satu zona SEBELUMNYA dapat tinggi ekstrusi SAMA
// PERSIS kayak daratan utamanya (1 ExtrudeGeometry per zona, 1 depth buat
// semua shape) — dari sudut kamera rendah/miring itu kelihatan kayak
// "jarum" tipis menjulang nyebar ke mana-mana (dilaporin user, kebukti
// pas direproduksi: sudut kamera landai bikin pulau kecil yang tinggi
// jadi keliatan kayak paku/garis diagonal). Fix: tiap pulau (polygon)
// SEKARANG punya mesh+tinggi sendiri, diskalakan dari rasio luasnya ke
// pulau TERBESAR di zona itu (akar kuadrat biar nggak terlalu ekstrem),
// dibatasi minimal 12% dari tinggi zona biar tetep kelihatan dikit
// (bukan rata tak terlihat) tapi jauh dari ukuran daratan utama.
function ZoneMesh({ zone, height, isActive, onHover, onLeave, onClick }: {
  zone: string; height: number; isActive: boolean
  onHover: () => void; onLeave: () => void; onClick: () => void
}) {
  const shapes = useMemo(() => buildZoneShapes(zone), [zone])
  const geometries = useMemo(() => {
    const maxArea = Math.max(1, ...shapes.map(s => s.area))
    return shapes.map(s => {
      const factor = Math.max(0.12, Math.sqrt(s.area / maxArea))
      return new THREE.ExtrudeGeometry(s.shape, { depth: height * factor, bevelEnabled: false })
    })
  }, [shapes, height])
  const handlers = {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover() },
    onPointerOut: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onLeave() },
    onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick() },
  }
  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      {geometries.map((geometry, i) => (
        <mesh key={i} geometry={geometry} {...handlers}>
          <meshStandardMaterial
            color={ZONE_COLORS[zone]}
            emissive={ZONE_COLORS[zone]}
            emissiveIntensity={isActive ? 0.35 : 0}
            flatShading
          />
        </mesh>
      ))}
    </group>
  )
}

export default function PhilippinesMap3D({ zoneStats, selectedZone, onSelectZone }: {
  zoneStats: Record<string, ZoneStat>
  selectedZone: string | null
  onSelectZone: (zone: string | null) => void
}) {
  const [hoveredZone, setHoveredZone] = useState<string | null>(null)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // Tinggi extrude proporsional ke omset zona — "3D" beneran nunjukin
  // data (zona omset gede = menjulang), bukan cuma dekorasi datar warna.
  const maxCurrent = Math.max(1, ...ZONES.map(z => zoneStats[z]?.current || 0))
  const heightFor = (zone: string) => {
    const v = zoneStats[zone]?.current || 0
    return 3 + (v / maxCurrent) * 22
  }

  const activeZone = hoveredZone || selectedZone

  return (
    <div
      ref={containerRef}
      onPointerMove={e => {
        const rect = containerRef.current?.getBoundingClientRect()
        if (rect) setPointer({ x: e.clientX - rect.left, y: e.clientY - rect.top })
      }}
      onPointerLeave={() => setHoveredZone(null)}
      style={{ position: "relative", width: "100%", height: 420, borderRadius: 12, overflow: "hidden", background: "var(--surface2)", border: "1px solid var(--border)", cursor: hoveredZone ? "pointer" : "grab" }}
    >
      <Canvas camera={{ position: [0, 230, 230], fov: 40 }}>
        <ambientLight intensity={0.7} />
        <directionalLight position={[120, 220, 100]} intensity={0.9} />
        <directionalLight position={[-100, 100, -100]} intensity={0.3} />
        <group onPointerMissed={() => onSelectZone(null)}>
          {ZONES.map(zone => (
            <ZoneMesh
              key={zone}
              zone={zone}
              height={heightFor(zone)}
              isActive={activeZone === zone}
              onHover={() => setHoveredZone(zone)}
              onLeave={() => setHoveredZone(null)}
              onClick={() => onSelectZone(selectedZone === zone ? null : zone)}
            />
          ))}
        </group>
        <OrbitControls
          enablePan
          minDistance={80}
          maxDistance={500}
          minPolarAngle={0.1}
          maxPolarAngle={Math.PI / 2.4}
        />
      </Canvas>

      {/* Tooltip ngikutin kursor — nggak pakai drei <Html> biar nggak perlu
          raycast posisi 3D exact, cukup posisi pointer di DOM. */}
      {hoveredZone && pointer && (
        <div style={{
          position: "absolute", left: pointer.x + 14, top: pointer.y + 14, pointerEvents: "none",
          background: "rgba(15,23,42,0.95)", color: "white", borderRadius: 8, padding: "8px 12px",
          fontSize: 12, minWidth: 150, boxShadow: "0 4px 16px rgba(0,0,0,0.3)", zIndex: 10,
        }}>
          <div style={{ fontWeight: 800, color: ZONE_COLORS[hoveredZone], marginBottom: 2 }}>{ZONE_LABELS[hoveredZone]}</div>
          <div>Omset: <strong>₱{Math.round(zoneStats[hoveredZone]?.current || 0).toLocaleString("en-PH")}</strong></div>
          {zoneStats[hoveredZone]?.achievement != null && (
            <div>Achievement: <strong>{zoneStats[hoveredZone].achievement!.toFixed(1)}%</strong></div>
          )}
          <div style={{ fontSize: 10, color: "#94A3B8", marginTop: 4 }}>Klik buat lihat detail</div>
        </div>
      )}

      {/* Legend dipindah ke panel kanan (parent, layout kanan-kiri diminta
          user) — di sini cuma nyisain hint cara pakai. */}
      <div style={{ position: "absolute", right: 10, top: 10, fontSize: 10, color: "var(--text3)", background: "var(--surface)", padding: "3px 8px", borderRadius: 6, border: "1px solid var(--border)" }}>
        🖱️ Drag = putar · Scroll = zoom
      </div>
    </div>
  )
}
