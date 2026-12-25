from fastapi import APIRouter, HTTPException
from db.supabase import supabase
from models.schemas import DroneCreate, DroneUpdate, DroneOut, DispatchRequest, DispatchOut, StatusUpdate
from services.dispatch import dispatch_drone

router = APIRouter(prefix="/drones", tags=["drones"])


@router.get("", response_model=list[DroneOut])
def get_drones():
    resp = supabase.table("drones").select("*").order("name").execute()
    return resp.data


@router.post("", response_model=DroneOut, status_code=201)
def create_drone(body: DroneCreate):
    # Prevent duplicate drone names even if DB unique constraint isn't added yet
    dup = supabase.table("drones").select("id").eq("name", body.name).execute()
    if dup.data:
        raise HTTPException(status_code=409, detail=f"Drone '{body.name}' already exists")

    data = body.model_dump(exclude_none=True)
    if "home_lat" not in data:
        data["home_lat"] = data["lat"]
    if "home_lng" not in data:
        data["home_lng"] = data["lng"]

    try:
        resp = supabase.table("drones").insert(data).execute()
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    return resp.data[0]


@router.patch("/{drone_id}", response_model=DroneOut)
def update_drone(drone_id: str, body: DroneUpdate):
    existing = supabase.table("drones").select("id, name").eq("id", drone_id).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Drone not found")

    updates = body.model_dump(exclude_unset=True, exclude_none=True)
    if not updates:
        resp = supabase.table("drones").select("*").eq("id", drone_id).single().execute()
        return resp.data

    if "name" in updates and updates["name"] != existing.data[0]["name"]:
        dup = supabase.table("drones").select("id").eq("name", updates["name"]).execute()
        if dup.data:
            raise HTTPException(status_code=409, detail=f"Drone '{updates['name']}' already exists")

    resp = supabase.table("drones").update(updates).eq("id", drone_id).execute()
    return resp.data[0]


@router.delete("/{drone_id}", status_code=204)
def delete_drone(drone_id: str):
    existing = supabase.table("drones").select("id").eq("id", drone_id).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Drone not found")

    # Cancel any running simulation for this drone
    from services.rerouting import get_cancel_flag
    get_cancel_flag(drone_id).set()

    # Remove dispatch_logs referencing this drone so FK constraint doesn't block deletion
    supabase.table("dispatch_logs").delete().eq("drone_id", drone_id).execute()
    supabase.table("drones").delete().eq("id", drone_id).execute()
    return None


@router.post("/dispatch", response_model=DispatchOut)
async def dispatch(body: DispatchRequest):
    try:
        result = await dispatch_drone(body.incident_id, body.drone_id)
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    return result


@router.patch("/{drone_id}/status", response_model=DroneOut)
def update_drone_status(drone_id: str, body: StatusUpdate):
    existing = supabase.table("drones").select("id").eq("id", drone_id).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Drone not found")
    resp = supabase.table("drones").update({"status": body.status}).eq("id", drone_id).execute()
    return resp.data[0]


@router.get("/dispatch/logs")
def get_dispatch_logs():
    resp = (
        supabase.table("dispatch_logs")
        .select("*")
        .order("dispatched_at", desc=True)
        .limit(50)
        .execute()
    )
    return resp.data


@router.get("/no-fly-zones")
def get_no_fly_zones():
    resp = supabase.table("no_fly_zones").select("*").eq("is_active", True).execute()
    return resp.data
