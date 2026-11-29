"use client"
// Peta 3D Filipina per zona penjualan (GMA/NOL/SOL/VIS/MIN) — diminta
// user buat lihat omzet per wilayah secara visual, bisa diputar/tilt
// (WebGL beneran, bukan cuma peta datar).
//
// Data batas provinsi dari repo publik faeldon/philippines-json-maps
// (MIT license, resolusi rendah/0.1% — sudah cukup buat web, nggak perlu
// detail pesisir super presisi), DIOLAH jadi src/data/ph_provinces.json
// via script sekali-jalan (bukan fetch runtime — lebih cepat & nggak
// bergantung network luar tiap buka halaman). 1 provinsi = 1 entri,
// semua provinsi dalam 1 zona DIGABUNG jadi SATU mesh (biar hover/klik
// kerasa 1 wilayah utuh, bukan per-provinsi kecil2).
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
const ZONE_COLORS: Record<string, string> = {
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

function buildZoneShapes(zone: string): THREE.Shape[] {
  const scale = ZONE_DISPLAY_SCALE[zone] || 1
  const zoneProvinces = PROVINCES.filter(p => p.zone === zone)
  const allPoints = zoneProvinces.flatMap(p => p.polygons.flatMap(poly => poly.flatMap(ring => ring as [number, number][])))
  const [cx, cy] = scale !== 1 ? centroidOf(allPoints) : [0, 0]
  const adj = ([x, y]: [number, number]): [number, number] => scale === 1 ? [x, y] : [cx + (x - cx) * scale, cy + (y - cy) * scale]

  const shapes: THREE.Shape[] = []
  for (const prov of zoneProvinces) {
    for (const polygon of prov.polygons) {
      const [outer, ...holes] = polygon
      const shape = new THREE.Shape((outer as [number, number][]).map(p => { const [x, y] = adj(p); return new THREE.Vector2(x, y) }))
      for (const hole of holes) shape.holes.push(new THREE.Path((hole as [number, number][]).map(p => { const [x, y] = adj(p); return new THREE.Vector2(x, y) })))
      shapes.push(shape)
    }
  }
  return shapes
}

function ZoneMesh({ zone, height, isActive, onHover, onLeave, onClick }: {
  zone: string; height: number; isActive: boolean
  onHover: () => void; onLeave: () => void; onClick: () => void
}) {
  const shapes = useMemo(() => buildZoneShapes(zone), [zone])
  const geometry = useMemo(() => new THREE.ExtrudeGeometry(shapes, { depth: height, bevelEnabled: false }), [shapes, height])
  return (
    <mesh
      geometry={geometry}
      rotation={[-Math.PI / 2, 0, 0]}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover() }}
      onPointerOut={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onLeave() }}
      onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick() }}
    >
      <meshStandardMaterial
        color={ZONE_COLORS[zone]}
        emissive={ZONE_COLORS[zone]}
        emissiveIntensity={isActive ? 0.35 : 0}
        flatShading
      />
    </mesh>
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
      style={{ position: "relative", width: "100%", height: 420, borderRadius: 12, overflow: "hidden", background: "linear-gradient(180deg,#0B1220,#1E293B)", cursor: hoveredZone ? "pointer" : "grab" }}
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
          maxPolarAngle={Math.PI / 2.1}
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

      {/* Legend kecil di pojok — biar warna zona kebaca tanpa hover. */}
      <div style={{ position: "absolute", left: 10, bottom: 10, display: "flex", flexDirection: "column", gap: 3, background: "rgba(15,23,42,0.75)", borderRadius: 8, padding: "6px 10px" }}>
        {ZONES.map(z => (
          <div key={z} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, color: "white" }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: ZONE_COLORS[z] }} />
            {ZONE_LABELS[z]}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", right: 10, top: 10, fontSize: 10, color: "rgba(255,255,255,0.6)" }}>
        🖱️ Drag = putar · Scroll = zoom
      </div>
    </div>
  )
}
