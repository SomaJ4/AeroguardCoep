import { useEffect, useRef, useState } from 'react'
import { getDrones, getIncidents, dispatchDrone, getDispatchLogs, getNoFlyZones, createDrone, updateDrone, deleteDrone, type Drone, type Incident, type DispatchLogRecord, type NoFlyZone } from '../api'
import TacticalLeafletMap from '../components/TacticalLeafletMap'

export default function TacticalMap() {
  const [drones, setDrones] = useState<Drone[]>([])
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [dispatchLogs, setDispatchLogs] = useState<DispatchLogRecord[]>([])
  const [noFlyZones, setNoFlyZones] = useState<NoFlyZone[]>([])
  const [selectedDrone, setSelectedDrone] = useState<string | null>(null)
  const [selectedIncident, setSelectedIncident] = useState<string | null>(null)
  const [dispatching, setDispatching] = useState(false)
  const [log, setLog] = useState<string[]>(['[SYSTEM] TACTICAL MAP ONLINE', '[SYSTEM] AWAITING DISPATCH COMMAND'])
  const [showDroneModal, setShowDroneModal] = useState(false)
  const [editingDrone, setEditingDrone] = useState<Drone | null>(null)
  const [droneForm, setDroneForm] = useState({
    name: '',
    lat: '18.5074',
    lng: '73.9286',
    battery_pct: '100',
    speed_kmh: '60',
    status: 'available' as Drone['status'],
  })
  const [savingDrone, setSavingDrone] = useState(false)

  const failCount = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const scheduleNext = (delay: number) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(load, delay)
  }

  const load = () => {
    Promise.all([
      getDrones(),
      getIncidents(),
      getDispatchLogs(),
    ]).then(([d, i, logs]) => {
      failCount.current = 0
      setDrones(d)
      if (!selectedDrone && d.find(x => x.status === 'available')) setSelectedDrone(d.find(x => x.status === 'available')!.id)
      setIncidents(i)
      if (!selectedIncident && i.find(x => x.status !== 'resolved')) setSelectedIncident(i.find(x => x.status !== 'resolved')!.id)
      setDispatchLogs(logs)
      const anyEnRoute = d.some(x => x.status === 'en_route')
      scheduleNext(anyEnRoute ? 2000 : 5000)
    }).catch(() => {
      failCount.current += 1
      // Back off: 5s → 10s → 20s → 40s → cap at 60s
      const delay = Math.min(5000 * Math.pow(2, failCount.current - 1), 60000)
      scheduleNext(delay)
    })
  }

  useEffect(() => {
    getNoFlyZones().then(setNoFlyZones).catch(() => {})
    load()
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [])

  const handleDispatch = async () => {
    if (!selectedIncident) return
    setDispatching(true)
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
    setLog(l => [...l, `[${ts}] INITIATING DISPATCH...`])
    try {
      const result = await dispatchDrone(selectedIncident, selectedDrone || undefined)
      setLog(l => [...l, `[${ts}] DRONE DISPATCHED — ETA: ${result.eta_seconds}s`])
      load()
    } catch (e: any) {
      setLog(l => [...l, `[${ts}] DISPATCH FAILED: ${e?.response?.data?.detail || e.message}`])
    }
    setDispatching(false)
  }

  const availableDrones = drones.filter(d => d.status === 'available')
  const activeIncidents = incidents.filter(i => i.status !== 'resolved')
  const selDrone = drones.find(d => d.id === selectedDrone)
  const selInc = incidents.find(i => i.id === selectedIncident)

  const openCreateDrone = () => {
    setEditingDrone(null)
    setDroneForm({ name: '', lat: '18.5074', lng: '73.9286', battery_pct: '100', speed_kmh: '60', status: 'available' })
    setShowDroneModal(true)
  }

  const openEditDrone = (drone: Drone, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingDrone(drone)
    setDroneForm({
      name: drone.name,
      lat: String(drone.lat),
      lng: String(drone.lng),
      battery_pct: String(Math.round(drone.battery_pct)),
      speed_kmh: String(drone.speed_kmh),
      status: drone.status,
    })
    setShowDroneModal(true)
  }

  const handleSaveDrone = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!droneForm.name.trim()) return
    setSavingDrone(true)
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
    try {
      const payload = {
        name: droneForm.name.trim(),
        lat: parseFloat(droneForm.lat),
        lng: parseFloat(droneForm.lng),
        battery_pct: parseFloat(droneForm.battery_pct),
        speed_kmh: parseFloat(droneForm.speed_kmh),
        status: droneForm.status,
      }
      if (editingDrone) {
        await updateDrone(editingDrone.id, payload)
        setLog(l => [...l, `[${ts}] DRONE UPDATED: ${payload.name}`])
      } else {
        await createDrone({ ...payload, home_lat: payload.lat, home_lng: payload.lng })
        setLog(l => [...l, `[${ts}] DRONE DEPLOYED: ${payload.name}`])
      }
      setShowDroneModal(false)
      load()
    } catch (err: any) {
      setLog(l => [...l, `[${ts}] DRONE SAVE FAILED: ${err?.response?.data?.detail || err.message}`])
    }
    setSavingDrone(false)
  }

  const handleDeleteDrone = async (drone: Drone, e: React.MouseEvent) => {
    e.stopPropagation()
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
    if (!window.confirm(`Remove drone "${drone.name}"?`)) return
    try {
      await deleteDrone(drone.id)
      if (selectedDrone === drone.id) setSelectedDrone(null)
      setLog(l => [...l, `[${ts}] DRONE REMOVED: ${drone.name}`])
      load()
    } catch (err: any) {
      setLog(l => [...l, `[${ts}] DRONE DELETE FAILED: ${err?.response?.data?.detail || err.message}`])
    }
  }

  const statusColor = (s: string) => ({ available: '#4caf50', en_route: '#ffb68c', on_scene: '#65d3fe', charging: '#a38c80' }[s] || '#a38c80')

  return (
    <div style={{ display: 'flex', height: '100%' }}>
      {/* Left: Drone list */}
      <section style={{ width: 300, background: '#1c1b1c', borderRight: '1px solid rgba(85,67,57,0.1)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px', borderBottom: '1px solid rgba(85,67,57,0.2)', background: 'rgba(14,14,15,0.5)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ fontFamily: 'Space Grotesk', fontSize: 11, letterSpacing: '0.2em', color: '#dcc1b4', textTransform: 'uppercase', fontWeight: 700 }}>Drone Units</h2>
            <button onClick={openCreateDrone} style={{ background: 'rgba(218,118,53,0.2)', border: '1px solid rgba(255,182,140,0.5)', color: '#ffb68c', fontFamily: 'JetBrains Mono', fontSize: 9, padding: '3px 8px', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.1em' }}>+ ADD</button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
            <span style={{ fontSize: 10, fontFamily: 'JetBrains Mono', color: 'rgba(220,193,180,0.4)' }}>TOTAL: {drones.length}</span>
            <span style={{ fontSize: 10, fontFamily: 'JetBrains Mono', color: '#ffb68c' }}>AVAIL: {availableDrones.length}</span>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {drones.map(drone => (
            <div key={drone.id} onClick={() => drone.status === 'available' && setSelectedDrone(drone.id)}
              style={{
                background: selectedDrone === drone.id ? 'rgba(255,182,140,0.1)' : '#201f20',
                borderLeft: `2px solid ${selectedDrone === drone.id ? '#ffb68c' : 'transparent'}`,
                padding: 12, cursor: drone.status === 'available' ? 'pointer' : 'default',
                opacity: drone.status === 'available' ? 1 : 0.7, transition: 'all 0.2s'
              }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, fontWeight: 700, color: selectedDrone === drone.id ? '#ffb68c' : '#e5e2e3' }}>
                    {drone.name}
                    {selectedDrone === drone.id && <span style={{ marginLeft: 8, fontSize: 9, background: 'rgba(255,182,140,0.2)', padding: '1px 6px', border: '1px solid rgba(255,182,140,0.3)', color: '#ffb68c' }}>SELECTED</span>}
                  </div>
                  <div style={{ fontSize: 9, fontFamily: 'Space Grotesk', letterSpacing: '0.1em', color: '#dcc1b4', marginTop: 4, textTransform: 'uppercase' }}>X-4 SCOUT</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: drone.battery_pct > 50 ? '#4caf50' : '#ffb68c' }}>{Math.round(drone.battery_pct)}%</div>
                  <div style={{ fontSize: 9, fontFamily: 'JetBrains Mono', color: 'rgba(220,193,180,0.4)' }}>BATTERY</div>
                </div>
              </div>
              <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
                <div>
                  <div style={{ fontSize: 9, color: 'rgba(220,193,180,0.6)', fontFamily: 'JetBrains Mono' }}>STATUS</div>
                  <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', color: statusColor(drone.status), textTransform: 'uppercase' }}>{drone.status}</div>
                </div>
                <div>
                  <div style={{ fontSize: 9, color: 'rgba(220,193,180,0.6)', fontFamily: 'JetBrains Mono' }}>SPEED</div>
                  <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono' }}>{drone.speed_kmh} km/h</div>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button onClick={(e) => openEditDrone(drone, e)} title="Edit drone" style={{ background: 'transparent', border: '1px solid rgba(220,193,180,0.25)', color: '#dcc1b4', fontSize: 9, padding: '2px 5px', cursor: 'pointer', fontFamily: 'JetBrains Mono' }}>EDIT</button>
                  <button onClick={(e) => handleDeleteDrone(drone, e)} title="Delete drone" style={{ background: 'transparent', border: '1px solid rgba(255,68,68,0.35)', color: '#ff4444', fontSize: 9, padding: '2px 5px', cursor: 'pointer', fontFamily: 'JetBrains Mono' }}>DEL</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Center: Map */}
      <section style={{ flex: 1, position: 'relative', background: '#0e0e0f', overflow: 'hidden' }}>
        <TacticalLeafletMap
          drones={drones}
          incidents={incidents}
          dispatchLogs={dispatchLogs}
          noFlyZones={noFlyZones}
          selectedDroneId={selectedDrone}
          selectedIncidentId={selectedIncident}
          onSelectDrone={setSelectedDrone}
          onSelectIncident={setSelectedIncident}
          showRoutes={true}
        />
      </section>

      {/* Right: AI Decision + Dispatch */}
      <section style={{ width: 360, background: '#1c1b1c', borderLeft: '1px solid rgba(85,67,57,0.1)', display: 'flex', flexDirection: 'column', padding: 24, gap: 24 }}>
        <div>
          <h2 style={{ fontFamily: 'Space Grotesk', fontSize: 11, letterSpacing: '0.2em', color: '#dcc1b4', textTransform: 'uppercase', fontWeight: 700, marginBottom: 16 }}>Select Incident</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeIncidents.slice(0, 4).map(inc => (
              <div key={inc.id} onClick={() => setSelectedIncident(inc.id)} style={{
                background: selectedIncident === inc.id ? 'rgba(255,182,140,0.1)' : '#201f20',
                borderLeft: `2px solid ${selectedIncident === inc.id ? '#ffb68c' : inc.risk_level === 'high' ? '#ff4444' : '#a38c80'}`,
                padding: '10px 12px', cursor: 'pointer', transition: 'all 0.2s'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: '#ffb68c', textTransform: 'uppercase' }}>{inc.incident_type}</span>
                  <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: inc.risk_level === 'high' ? '#ff4444' : '#ffb68c', fontWeight: 700 }}>{(inc.risk_level ?? 'unknown').toUpperCase()}</span>
                </div>
                <div style={{ fontFamily: 'JetBrains Mono', fontSize: 9, color: '#a38c80', marginTop: 4 }}>Score: {inc.risk_score.toFixed(4)}</div>
              </div>
            ))}
            {activeIncidents.length === 0 && (
              <div style={{ padding: 16, textAlign: 'center', fontFamily: 'JetBrains Mono', fontSize: 10, color: '#4caf50' }}>NO ACTIVE INCIDENTS</div>
            )}
          </div>
        </div>

        {/* AI metrics */}
        <div>
          <h2 style={{ fontFamily: 'Space Grotesk', fontSize: 11, letterSpacing: '0.2em', color: '#dcc1b4', textTransform: 'uppercase', fontWeight: 700, marginBottom: 16 }}>AI Decision Logic</h2>
          {[
            { label: 'Distance Weight', value: 92 },
            { label: 'Battery Level', value: selDrone ? Math.round(selDrone.battery_pct) : 0 },
            { label: 'Airspace Verified', value: 100 },
            { label: 'Risk Score', value: selInc ? Math.round(selInc.risk_score * 100) : 0 },
          ].map(m => (
            <div key={m.label} style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, fontFamily: 'JetBrains Mono', marginBottom: 4 }}>
                <span style={{ color: 'rgba(220,193,180,0.6)', textTransform: 'uppercase' }}>{m.label}</span>
                <span style={{ color: '#ffb68c' }}>{m.value}%</span>
              </div>
              <div style={{ height: 4, background: '#353436' }}>
                <div style={{ height: '100%', background: '#ffb68c', width: `${m.value}%`, transition: 'width 0.5s ease' }} />
              </div>
            </div>
          ))}
        </div>

        <div style={{ flex: 1 }} />

        {/* Dispatch button */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button onClick={handleDispatch} disabled={dispatching || !selectedIncident || availableDrones.length === 0}
            style={{
              width: '100%', background: dispatching ? 'rgba(218,118,53,0.3)' : '#da7635',
              color: '#481d00', padding: '16px', fontFamily: 'Space Grotesk',
              textTransform: 'uppercase', letterSpacing: '0.2em', fontSize: 13, fontWeight: 700,
              border: '1px solid rgba(255,182,140,0.5)', cursor: dispatching ? 'wait' : 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              transition: 'all 0.2s', opacity: (!selectedIncident || availableDrones.length === 0) ? 0.5 : 1
            }}>
            <span className="material-symbols-outlined">send</span>
            {dispatching ? 'DISPATCHING...' : 'CONFIRM DRONE DISPATCH'}
          </button>
        </div>

        {/* Command log */}
        <div style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.2)', padding: 12, maxHeight: 120, overflowY: 'auto' }}>
          {log.slice(-6).map((l, i) => (
            <div key={i} style={{ fontFamily: 'JetBrains Mono', fontSize: 9, color: l.includes('FAILED') ? '#ff4444' : l.includes('DISPATCHED') || l.includes('DEPLOYED') || l.includes('UPDATED') ? '#4caf50' : 'rgba(220,193,180,0.5)', marginBottom: 2 }}>{l}</div>
          ))}
        </div>
      </section>

      {/* Drone Create/Edit Modal */}
      {showDroneModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000 }}>
          <form onSubmit={handleSaveDrone} style={{ width: 340, background: '#1c1b1c', border: '1px solid rgba(255,182,140,0.35)', padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontFamily: 'Space Grotesk', fontSize: 12, letterSpacing: '0.2em', color: '#ffb68c', textTransform: 'uppercase' }}>{editingDrone ? 'EDIT DRONE UNIT' : 'ADD DRONE UNIT'}</h3>
              <button type="button" onClick={() => setShowDroneModal(false)} style={{ background: 'transparent', border: 'none', color: '#a38c80', cursor: 'pointer', fontSize: 16 }}>×</button>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
              NAME
              <input required value={droneForm.name} onChange={e => setDroneForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Echo-5"
                style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
                LATITUDE
                <input required type="number" step="any" value={droneForm.lat} onChange={e => setDroneForm(f => ({ ...f, lat: e.target.value }))}
                  style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
                LONGITUDE
                <input required type="number" step="any" value={droneForm.lng} onChange={e => setDroneForm(f => ({ ...f, lng: e.target.value }))}
                  style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }} />
              </label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
                BATTERY (%)
                <input required type="number" min="0" max="100" value={droneForm.battery_pct} onChange={e => setDroneForm(f => ({ ...f, battery_pct: e.target.value }))}
                  style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
                SPEED (km/h)
                <input required type="number" min="1" value={droneForm.speed_kmh} onChange={e => setDroneForm(f => ({ ...f, speed_kmh: e.target.value }))}
                  style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }} />
              </label>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontFamily: 'JetBrains Mono', fontSize: 10, color: '#dcc1b4' }}>
              STATUS
              <select value={droneForm.status} onChange={e => setDroneForm(f => ({ ...f, status: e.target.value as Drone['status'] }))}
                style={{ background: '#0e0e0f', border: '1px solid rgba(85,67,57,0.4)', color: '#e5e2e3', padding: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }}>
                <option value="available">AVAILABLE</option>
                <option value="charging">CHARGING</option>
                <option value="en_route">EN_ROUTE</option>
                <option value="on_scene">ON_SCENE</option>
              </select>
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" onClick={() => setShowDroneModal(false)} style={{ flex: 1, background: 'transparent', border: '1px solid rgba(85,67,57,0.4)', color: '#a38c80', padding: 10, fontFamily: 'Space Grotesk', fontSize: 10, cursor: 'pointer', textTransform: 'uppercase' }}>Cancel</button>
              <button type="submit" disabled={savingDrone} style={{ flex: 1, background: '#da7635', border: '1px solid rgba(255,182,140,0.5)', color: '#481d00', padding: 10, fontFamily: 'Space Grotesk', fontSize: 10, fontWeight: 700, cursor: 'pointer', textTransform: 'uppercase' }}>{savingDrone ? 'SAVING...' : editingDrone ? 'SAVE CHANGES' : 'CREATE DRONE'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
