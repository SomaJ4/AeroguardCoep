import axios from 'axios'

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000' })

export interface Drone {
  id: string
  name: string
  lat: number
  lng: number
  home_lat: number
  home_lng: number
  battery_pct: number
  status: 'available' | 'en_route' | 'on_scene' | 'charging'
  speed_kmh: number
  stream_url: string | null
}

export interface Incident {
  id: string
  camera_id: string
  incident_type: string
  risk_score: number
  confidence: number
  risk_level: string | null
  lat: number
  lng: number
  snapshot_url: string | null
  status: string
  created_at: string
}

export interface DispatchLog {
  dispatch_log_id: string
  drone_id: string
  incident_id: string
  eta_seconds: number
  route_geojson: { type: string; coordinates: [number, number][] } | null
}

export interface DispatchLogRecord {
  id: string
  drone_id: string
  incident_id: string
  eta_seconds: number
  route_geojson: { type: string; coordinates: [number, number][] } | null
  dispatched_at: string
  arrived_at: string | null
}

export interface Camera {
  id: string
  name: string
  lat: number
  lng: number
  stream_url: string | null
}

export interface NoFlyZone {
  id: string
  name: string
  reason: string
  polygon: { lat: number; lng: number }[]
  is_active: boolean
}

const toArray = <T>(data: unknown): T[] => (Array.isArray(data) ? data : [])

export const getCameras = () => api.get<Camera[]>('/cameras').then(r => toArray<Camera>(r.data))
export const getDrones = () => api.get<Drone[]>('/drones').then(r => toArray<Drone>(r.data))
export const getIncidents = () => api.get<Incident[]>('/incidents').then(r => toArray<Incident>(r.data))
export const getDispatchLogs = () => api.get<DispatchLogRecord[]>('/drones/dispatch/logs').then(r => toArray<DispatchLogRecord>(r.data))
export const getNoFlyZones = () => api.get<NoFlyZone[]>('/drones/no-fly-zones').then(r => toArray<NoFlyZone>(r.data))
export const dispatchDrone = (incident_id: string, drone_id?: string) =>
  api.post<DispatchLog>('/drones/dispatch', { incident_id, drone_id }).then(r => r.data)
export const updateIncidentStatus = (id: string, status: string) =>
  api.patch(`/incidents/${id}/status`, { status }).then(r => r.data)
export interface DronePayload {
  name: string
  lat: number
  lng: number
  home_lat?: number
  home_lng?: number
  battery_pct?: number
  status?: 'available' | 'en_route' | 'on_scene' | 'charging'
  speed_kmh?: number
  stream_url?: string | null
}

export const createDrone = (body: DronePayload) =>
  api.post<Drone>('/drones', body).then(r => r.data)
export const updateDrone = (id: string, body: Partial<DronePayload>) =>
  api.patch<Drone>(`/drones/${id}`, body).then(r => r.data)
export const deleteDrone = (id: string) =>
  api.delete(`/drones/${id}`)
export const updateDroneStatus = (id: string, status: string) =>
  api.patch(`/drones/${id}/status`, { status }).then(r => r.data)
