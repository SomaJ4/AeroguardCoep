import { useEffect, useRef } from 'react'
import { MapContainer, TileLayer, Marker, Popup, Polyline, Polygon, Circle, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Drone, Incident, DispatchLogRecord, NoFlyZone } from '../api'

// Fix default marker icons
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
})

const makeDroneIcon = (status: string) => {
  const opacity = status === 'charging' ? 0.4 : 1
  const size = status === 'en_route' ? 36 : 30
  return L.divIcon({
    className: '',
    html: `<img src="/drone.png" style="width:${size}px;height:${size}px;opacity:${opacity};filter:drop-shadow(0 0 6px ${
      status === 'available' ? 'rgba(76,175,80,0.9)' :
      status === 'en_route'  ? 'rgba(255,182,140,0.9)' :
      status === 'on_scene'  ? 'rgba(101,211,254,0.9)' :
      'rgba(163,140,128,0.5)'
    });" />`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

function computeBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI
  const dLng = toRad(lng2 - lng1)
  const y = Math.sin(dLng) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function DroneMarker({ drone, onSelect }: { drone: Drone; onSelect?: (id: string) => void }) {
  const markerRef = useRef<L.Marker | null>(null)
  const currentPosRef = useRef<[number, number]>([drone.lat, drone.lng])
  const rafRef = useRef<number | null>(null)
  const headingRef = useRef<number>(0)

  useEffect(() => {
    const marker = markerRef.current
    if (!marker) return

    const [startLat, startLng] = currentPosRef.current
    const targetLat = drone.lat
    const targetLng = drone.lng
    const dLat = targetLat - startLat
    const dLng = targetLng - startLng

    // Skip animation if position hasn't meaningfully changed
    if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) {
      return
    }

    // Update heading rotation toward direction of travel
    headingRef.current = computeBearing(startLat, startLng, targetLat, targetLng)
    const imgEl = marker.getElement()?.querySelector('img') as HTMLImageElement | null
    if (imgEl) {
      imgEl.style.transition = 'transform 0.4s ease-out'
      imgEl.style.transform = `rotate(${headingRef.current}deg)`
    }

    // Drive visual animation duration strictly from real distance / drone.speed_kmh
    // so faster drones visibly move faster than slower drones
    const distKm = haversineKm(startLat, startLng, targetLat, targetLng)
    const speedKmh = Math.max(drone.speed_kmh || 60, 1)
    const travelMs = (distKm / speedKmh) * 3600 * 1000
    const duration = Math.min(Math.max(travelMs, 250), 8000)

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
    }

    const animStart = performance.now()
    const step = (ts: number) => {
      const t = Math.min((ts - animStart) / duration, 1)
      const lat = startLat + dLat * t
      const lng = startLng + dLng * t
      currentPosRef.current = [lat, lng]
      marker.setLatLng([lat, lng])

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step)
      } else {
        rafRef.current = null
      }
    }

    rafRef.current = requestAnimationFrame(step)

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [drone.lat, drone.lng, drone.speed_kmh])

  return (
    <Marker
      ref={markerRef}
      position={[currentPosRef.current[0], currentPosRef.current[1]]}
      icon={makeDroneIcon(drone.status)}
      eventHandlers={{ click: () => onSelect?.(drone.id) }}
    >
      <Popup>
        <div style={{ fontFamily: 'JetBrains Mono', fontSize: 11, background: '#201f20', color: '#e5e2e3', padding: 8, minWidth: 160 }}>
          <div style={{ color: '#ffb68c', fontWeight: 700, marginBottom: 4 }}>{drone.name}</div>
          <div>Status: <span style={{ color: drone.status === 'available' ? '#4caf50' : '#ffb68c', textTransform: 'uppercase' }}>{drone.status}</span></div>
          <div>Battery: {Math.round(drone.battery_pct)}%</div>
          <div>Speed: {drone.speed_kmh} km/h</div>
        </div>
      </Popup>
    </Marker>
  )
}

const incidentIcon = (level: string) => L.divIcon({
  className: '',
  html: `<div style="
    width:16px;height:16px;
    background:${level === 'high' ? '#ff4444' : level === 'medium' ? '#ffb68c' : '#4caf50'};
    border-radius:50%;
    border:2px solid rgba(255,255,255,0.5);
    box-shadow:0 0 16px ${level === 'high' ? 'rgba(255,68,68,0.8)' : 'rgba(255,182,140,0.6)'};
    animation:pulse 2s infinite;
  "></div>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
})

function MapStyler() {
  const map = useMap()
  useEffect(() => {
    const container = map.getContainer()
    container.style.background = '#0e0e0f'
    const style = document.createElement('style')
    style.textContent = `.leaflet-tile { filter: invert(1) hue-rotate(180deg) brightness(0.7) saturate(0.5) !important; }`
    document.head.appendChild(style)
    return () => { document.head.removeChild(style) }
  }, [map])
  return null
}

interface Props {
  drones: Drone[]
  incidents: Incident[]
  dispatchLogs?: DispatchLogRecord[]
  noFlyZones?: NoFlyZone[]
  selectedDroneId?: string | null
  selectedIncidentId?: string | null
  onSelectDrone?: (id: string) => void
  onSelectIncident?: (id: string) => void
  showRoutes?: boolean
}

export default function TacticalLeafletMap({
  drones, incidents, dispatchLogs = [], noFlyZones = [], selectedDroneId, selectedIncidentId,
  onSelectDrone, onSelectIncident, showRoutes = true
}: Props) {
  // Center on Pune (where the cameras are)
  const center: [number, number] = [18.5018, 73.9357]

  const selInc = incidents.find(i => i.id === selectedIncidentId)

  return (
    <MapContainer
      center={center}
      zoom={13}
      style={{ width: '100%', height: '100%', background: '#0e0e0f' }}
      zoomControl={false}
    >
      <MapStyler />
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution=""
      />

      {/* No-fly zone polygons */}
      {noFlyZones.map(zone => {
        const positions: [number, number][] = zone.polygon.map(p => [p.lat, p.lng])
        const color = zone.reason === 'hospital' ? '#ff6b6b'
          : zone.reason === 'military' ? '#ff4444'
          : zone.reason === 'airport' ? '#ff8800'
          : zone.reason === 'stadium' ? '#ffcc00'
          : zone.reason === 'industrial' ? '#cc88ff'
          : zone.reason === 'university' ? '#44aaff'
          : '#ff4444'
        return (
          <Polygon
            key={zone.id}
            positions={positions}
            pathOptions={{
              color,
              fillColor: color,
              fillOpacity: 0.15,
              weight: 1.5,
              dashArray: '4 3',
              opacity: 0.7,
            }}
          >
            <Tooltip sticky>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: 11 }}>
                <div style={{ fontWeight: 700, color }}>{zone.name}</div>
                <div style={{ color: '#888', textTransform: 'uppercase', fontSize: 9 }}>NO-FLY: {zone.reason}</div>
              </div>
            </Tooltip>
          </Polygon>
        )
      })}

      {/* Incident markers */}
      {incidents.filter(i => i.status !== 'resolved').map(inc => (
        <Marker
          key={inc.id}
          position={[inc.lat, inc.lng]}
          icon={incidentIcon(inc.risk_level)}
          eventHandlers={{ click: () => onSelectIncident?.(inc.id) }}
        >
          <Popup className="tactical-popup">
            <div style={{ fontFamily: 'JetBrains Mono', fontSize: 11, background: '#201f20', color: '#e5e2e3', padding: 8, minWidth: 160 }}>
              <div style={{ color: '#ffb68c', fontWeight: 700, marginBottom: 4, textTransform: 'uppercase' }}>{inc.incident_type}</div>
              <div>Risk: <span style={{ color: inc.risk_level === 'high' ? '#ff4444' : '#ffb68c' }}>{(inc.risk_level ?? 'unknown').toUpperCase()}</span></div>
              <div>Score: {inc.risk_score.toFixed(4)}</div>
              <div>Confidence: {Math.round(inc.confidence * 100)}%</div>
              <div style={{ color: '#a38c80', marginTop: 4, fontSize: 9 }}>{inc.lat.toFixed(4)}°N {inc.lng.toFixed(4)}°E</div>
            </div>
          </Popup>
        </Marker>
      ))}

      {/* Pulse ring on selected incident */}
      {selInc && (
        <Circle
          center={[selInc.lat, selInc.lng]}
          radius={300}
          pathOptions={{ color: '#ffb68c', fillColor: '#ffb68c', fillOpacity: 0.05, weight: 1, dashArray: '4' }}
        />
      )}

      {/* Drone markers with PNG icon */}
      {drones.map(drone => (
        <DroneMarker key={drone.id} drone={drone} onSelect={onSelectDrone} />
      ))}

      {/* Dispatch route polylines — only the latest active log per EN_ROUTE drone */}
      {showRoutes && drones
        .filter(drone => drone.status === 'en_route')
        .map(drone => {
          const latestLog = dispatchLogs
            .filter(l => l.drone_id === drone.id && !l.arrived_at && l.route_geojson?.coordinates?.length)
            .sort((a, b) => new Date(b.dispatched_at).getTime() - new Date(a.dispatched_at).getTime())[0]

          if (!latestLog?.route_geojson?.coordinates?.length) return null

          // GeoJSON coords are [lng, lat] — Leaflet needs [lat, lng]
          const positions: [number, number][] = latestLog.route_geojson.coordinates.map(([lng, lat]) => [lat, lng])
          if (positions.length < 2) return null

          return (
            <Polyline
              key={latestLog.id}
              positions={positions}
              pathOptions={{
                color: '#ffb68c',
                weight: 2.5,
                dashArray: '8 5',
                opacity: 1,
              }}
            />
          )
        })}
    </MapContainer>
  )
}
