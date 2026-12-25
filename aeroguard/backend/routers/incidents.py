from fastapi import APIRouter, HTTPException, BackgroundTasks
from db.supabase import supabase
from models.schemas import IncidentCreate, IncidentOut, StatusUpdate
from services.risk import classify_risk
from services.dispatch import dispatch_drone

router = APIRouter(prefix="/incidents", tags=["incidents"])


@router.get("", response_model=list[IncidentOut])
def get_incidents():
    resp = supabase.table("incidents").select("*").order("created_at", desc=True).execute()
    return resp.data


@router.post("", response_model=IncidentOut, status_code=201)
async def create_incident(body: IncidentCreate, background_tasks: BackgroundTasks):
    risk_level = classify_risk(body.risk_score)
    data = body.model_dump()
    data["risk_level"] = risk_level
    resp = supabase.table("incidents").insert(data).execute()
    incident = resp.data[0]

    # Compute initial severity
    from services.severity import update_incident_severity
    update_incident_severity(incident["id"], incident)

    if risk_level == "high":
        background_tasks.add_task(dispatch_drone, incident["id"])
        background_tasks.add_task(
            _emergency_response_bg,
            incident["id"], body.incident_type, risk_level, body.lat, body.lng
        )
    return incident


async def _emergency_response_bg(
    incident_id: str, incident_type: str, risk_level: str, lat: float, lng: float
):
    from services.emergency_response import handle_emergency_response
    await handle_emergency_response(incident_id, incident_type, risk_level, lat, lng)


@router.patch("/{incident_id}/status", response_model=IncidentOut)
async def update_incident_status(incident_id: str, body: StatusUpdate):
    existing = supabase.table("incidents").select("*").eq("id", incident_id).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Incident not found")
    resp = supabase.table("incidents").update({"status": body.status}).eq("id", incident_id).execute()
    incident = resp.data[0]
    if body.status == "resolved":
        log_resp = (
            supabase.table("dispatch_logs")
            .select("id, drone_id, arrived_at")
            .eq("incident_id", incident_id)
            .order("dispatched_at", desc=True)
            .limit(1)
            .execute()
        )
        if log_resp.data:
            active_log = log_resp.data[0]
            drone_id = active_log["drone_id"]

            # 1. Cancel any active forward simulation immediately
            from services.rerouting import get_cancel_flag, reset_cancel_flag
            get_cancel_flag(drone_id).set()

            # 2. Mark dispatch log as completed so trace disappears & rerouting skips it
            if active_log.get("arrived_at") is None:
                supabase.table("dispatch_logs").update({"arrived_at": "now()"}).eq("id", active_log["id"]).execute()

            # 3. Free the drone immediately (status -> available) and fly it back home
            drone_resp = supabase.table("drones").select("lat, lng, home_lat, home_lng, speed_kmh").eq("id", drone_id).single().execute()
            drone = drone_resp.data or {}
            home_lat = drone.get("home_lat", drone.get("lat", 0))
            home_lng = drone.get("home_lng", drone.get("lng", 0))
            supabase.table("drones").update({"status": "available"}).eq("id", drone_id).execute()

            # Register a fresh flag for the return simulation
            return_cancel_flag = reset_cancel_flag(drone_id)
            from services.simulation import simulate_drone_return
            import asyncio
            asyncio.create_task(simulate_drone_return(
                drone_id,
                home_lat,
                home_lng,
                drone.get("speed_kmh", 60.0),
                cancel_flag=return_cancel_flag,
            ))
    return incident
