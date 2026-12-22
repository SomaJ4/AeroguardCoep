# AeroGuard — AI-Powered Urban Safety & Autonomous Drone Response

**AeroGuard** converts passive CCTV feeds into an intelligent **detection-to-response pipeline**:
**CCTV Video / Stream → AI Vision Analysis → Risk & Severity Scoring → No-Fly-Zone-Aware Drone Dispatch → Live Tactical Dashboard & Emergency Alerts.**

---

## Concept & Architecture

Urban surveillance systems are typically reactive—operators watch feeds manually or review footage after an incident. AeroGuard automates the entire loop:

1. **Multi-Feed Video Ingestion & AI Vision (`vision_service`):**
   CCTV clips or streams are uploaded via the dashboard, stored in Supabase Storage, and sent to an external Computer Vision service (`POST /analyze`) that detects anomalies (`fire`, `accident`, `intrusion`, `theft`, `crowd_gathering`, `patrol`, `animal`) along with `risk_score`, `confidence`, and crowd density signals.
2. **Risk & Severity Engine (`backend/services/risk.py`, `severity.py`):**
   Detections are classified into `low`, `medium`, or `high` risk levels and enriched with severity scores.
3. **Autonomous Drone Dispatch & No-Fly Zone Avoidance (`backend/services/dispatch.py`, `geometry.py`):**
   - **High-risk** incidents automatically trigger drone dispatch; **medium-risk** incidents raise operator alerts for manual dispatch.
   - `select_drone()` evaluates available drones by checking **battery sufficiency** (including a 20% return reserve), **wind-adjusted ETA**, and **collision-free routing** around active geofenced no-fly zones (airports, military bases, hospitals, stadiums, industrial zones).
   - A background polling loop (`rerouting.py`) dynamically re-evaluates routes every 30 seconds if higher-priority incidents emerge.
4. **Emergency Response (`backend/services/twilio_notify.py`, `emergency_response.py`):**
   High-risk incidents dispatch SMS notifications via Twilio to emergency contacts.
5. **Live Tactical Command Dashboard (`dashboard/`):**
   A React + TypeScript + Leaflet interface with:
   - **Command Overview:** City-wide threat index gauge, drone readiness, and live incident feed.
   - **Tactical Map:** Real-time drone markers, active incident pulses, no-fly zone polygons, and active `en_route` flight traces.
   - **Video Upload & Analysis:** 6-slot batch CCTV uploader tied to camera coordinates.
   - **Intelligence Hub:** Incident logs, alerts, and dispatch telemetry.

---

## Repository Structure

```text
Sirvelllence/
├── .gitignore                        # Root gitignore (secrets, venvs, node_modules, build artifacts)
├── README.md                         # Project documentation
└── aeroguard/
    ├── backend/                      # FastAPI backend & dispatch engine
    │   ├── main.py                   # App entry point, routers, 30s rerouting poll
    │   ├── requirements.txt          # Python dependencies
    │   ├── .env.example              # Environment template (copy to .env)
    │   ├── db/
    │   │   ├── schema.sql            # Core Supabase PostgreSQL schema
    │   │   ├── alerts.sql            # Alerts table schema
    │   │   ├── seed.sql              # Demo cameras & 4 drones (Alpha-1..Delta-4)
    │   │   └── migrations/           # Incremental SQL migrations
    │   ├── models/                   # Pydantic schemas
    │   ├── routers/                  # API routes (/cameras, /incidents, /drones, /upload, etc.)
    │   ├── services/                 # Dispatch, geometry, risk, severity, simulation, Twilio, vision client
    │   ├── scripts/                  # Utility scripts (fresh_start, deduplicate_drones, reset_state)
    │   └── tests/                    # Pytest suite
    ├── dashboard/                    # React + Vite + TypeScript + Leaflet frontend
    │   ├── package.json
    │   ├── .env.local.example        # Frontend env template (copy to .env.local)
    │   └── src/
    │       ├── api.ts                # Axios API client
    │       ├── components/           # TacticalLeafletMap, DroneMarker, Sidebar, TopBar
    │       └── pages/                # CommandOverview, TacticalMap, VideoUpload, IntelligenceHub, Login
    └── vision_service/               # Placeholder (Om's standalone Vision Service repo)
        └── README.md                 # Integration contract & Supabase incidents schema
```

---

## Prerequisites

- **Python** 3.11+
- **Node.js** 18+ and **npm**
- **Supabase** project (PostgreSQL + Storage bucket named `Videos`)
- **OpenRouteService (ORS)** API key *(optional, for ground/route calculations)*
- **Twilio** credentials *(optional, for SMS emergency alerts)*
- **Vision Service** running on port `8001` (or an accessible URL exposing `POST /analyze`)

---

## Setup & Installation

### 1. Database Setup (Supabase)

1. Create a new project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** and run the scripts in order:
   - `aeroguard/backend/db/schema.sql`
   - `aeroguard/backend/db/alerts.sql`
   - `aeroguard/backend/db/migrations/001_severity_rerouting.sql`
   - `aeroguard/backend/db/migrations/002_emergency_notifications.sql`
   - `aeroguard/backend/db/seed.sql` *(populates demo cameras and drones)*
3. In **Supabase Storage**, create a public bucket named `Videos`.

### 2. Environment Variables (Secrets)

> **Important:** Never commit `.env` or `.env.local` files. Only `.env.example` templates are tracked in Git.

**Backend** (`aeroguard/backend/.env`):
```powershell
cd aeroguard\backend
copy .env.example .env
```
Fill in your real `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ORS_API_KEY`, `VISION_SERVICE_URL` (e.g., `http://localhost:8001`), and Twilio credentials.

**Dashboard** (`aeroguard/dashboard/.env.local`):
```powershell
cd aeroguard\dashboard
copy .env.local.example .env.local
```
Ensure `VITE_API_URL=http://localhost:8000` is set.

---

## How to Run

Start each service in its own terminal:

### 1. Backend (Port `8000`)

```powershell
cd aeroguard\backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

- Health check: `http://localhost:8000/health`
- API docs (Swagger): `http://localhost:8000/docs`

### 2. Frontend Dashboard (Port `5173`)

```powershell
cd aeroguard\dashboard
npm install
npm run dev
```

- Open `http://localhost:5173` in your browser.

### 3. Vision Service (Port `8001`)

Run the standalone vision service on port `8001` (or point `VISION_SERVICE_URL` in `aeroguard/backend/.env` to its URL/ngrok tunnel).

---

## Utility Scripts & Tests

Run from `aeroguard/backend`:

```powershell
# Clear dispatch logs, reset all drones to home & available, resolve incidents
python scripts/fresh_start.py

# Remove duplicate drones while preserving dispatch_logs references
python scripts/deduplicate_drones.py

# Run backend unit tests
pytest
```

Run from `aeroguard/dashboard`:

```powershell
# Type-check and build production bundle
npm run build
```

> **COEP Inspiron Hackathon** | **Team:** Scouts (VIT Pune)

**AeroGuard** converts passive CCTV feeds into an intelligent **detection-to-response pipeline**:
**CCTV Video / Stream → AI Vision Analysis → Risk & Severity Scoring → No-Fly-Zone-Aware Drone Dispatch → Live Tactical Dashboard & Emergency Alerts.**

---

## Concept & Architecture

Urban surveillance systems are typically reactive—operators watch feeds manually or review footage after an incident. AeroGuard automates the entire loop:

1. **Multi-Feed Video Ingestion & AI Vision (`vision_service`):**
   CCTV clips or streams are uploaded via the dashboard, stored in Supabase Storage, and sent to an external Computer Vision service (`POST /analyze`) that detects anomalies (`fire`, `accident`, `intrusion`, `theft`, `crowd_gathering`, `patrol`, `animal`) along with `risk_score`, `confidence`, and crowd density signals.
2. **Risk & Severity Engine (`backend/services/risk.py`, `severity.py`):**
   Detections are classified into `low`, `medium`, or `high` risk levels and enriched with severity scores.
3. **Autonomous Drone Dispatch & No-Fly Zone Avoidance (`backend/services/dispatch.py`, `geometry.py`):**
   - **High-risk** incidents automatically trigger drone dispatch; **medium-risk** incidents raise operator alerts for manual dispatch.
   - `select_drone()` evaluates available drones by checking **battery sufficiency** (including a 20% return reserve), **wind-adjusted ETA**, and **collision-free routing** around active geofenced no-fly zones (airports, military bases, hospitals, stadiums, industrial zones).
   - A background polling loop (`rerouting.py`) dynamically re-evaluates routes every 30 seconds if higher-priority incidents emerge.
4. **Emergency Response (`backend/services/twilio_notify.py`, `emergency_response.py`):**
   High-risk incidents dispatch SMS notifications via Twilio to emergency contacts.
5. **Live Tactical Command Dashboard (`dashboard/`):**
   A React + TypeScript + Leaflet interface with:
   - **Command Overview:** City-wide threat index gauge, drone readiness, and live incident feed.
   - **Tactical Map:** Real-time drone markers, active incident pulses, no-fly zone polygons, and active `en_route` flight traces.
   - **Video Upload & Analysis:** 6-slot batch CCTV uploader tied to camera coordinates.
   - **Intelligence Hub:** Incident logs, alerts, and dispatch telemetry.

---

## Repository Structure

```text
Sirvelllence/
├── .gitignore                        # Root gitignore (secrets, venvs, node_modules, build artifacts)
├── README.md                         # Project documentation
└── aeroguard/
    ├── backend/                      # FastAPI backend & dispatch engine
    │   ├── main.py                   # App entry point, routers, 30s rerouting poll
    │   ├── requirements.txt          # Python dependencies
    │   ├── .env.example              # Environment template (copy to .env)
    │   ├── db/
    │   │   ├── schema.sql            # Core Supabase PostgreSQL schema
    │   │   ├── alerts.sql            # Alerts table schema
    │   │   ├── seed.sql              # Demo cameras & 4 drones (Alpha-1..Delta-4)
    │   │   └── migrations/           # Incremental SQL migrations
    │   ├── models/                   # Pydantic schemas
    │   ├── routers/                  # API routes (/cameras, /incidents, /drones, /upload, etc.)
    │   ├── services/                 # Dispatch, geometry, risk, severity, simulation, Twilio, vision client
    │   ├── scripts/                  # Utility scripts (fresh_start, deduplicate_drones, reset_state)
    │   └── tests/                    # Pytest suite
    ├── dashboard/                    # React + Vite + TypeScript + Leaflet frontend
    │   ├── package.json
    │   ├── .env.local.example        # Frontend env template (copy to .env.local)
    │   └── src/
    │       ├── api.ts                # Axios API client
    │       ├── components/           # TacticalLeafletMap, DroneMarker, Sidebar, TopBar
    │       └── pages/                # CommandOverview, TacticalMap, VideoUpload, IntelligenceHub, Login
    └── vision_service/               # Placeholder (Om's standalone Vision Service repo)
        └── README.md                 # Integration contract & Supabase incidents schema
```

---

## Prerequisites

- **Python** 3.11+
- **Node.js** 18+ and **npm**
- **Supabase** project (PostgreSQL + Storage bucket named `Videos`)
- **OpenRouteService (ORS)** API key *(optional, for ground/route calculations)*
- **Twilio** credentials *(optional, for SMS emergency alerts)*
- **Vision Service** running on port `8001` (or an accessible URL exposing `POST /analyze`)

---

## Setup & Installation

### 1. Database Setup (Supabase)

1. Create a new project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** and run the scripts in order:
   - `aeroguard/backend/db/schema.sql`
   - `aeroguard/backend/db/alerts.sql`
   - `aeroguard/backend/db/migrations/001_severity_rerouting.sql`
   - `aeroguard/backend/db/migrations/002_emergency_notifications.sql`
   - `aeroguard/backend/db/seed.sql` *(populates demo cameras and drones)*
3. In **Supabase Storage**, create a public bucket named `Videos`.

### 2. Environment Variables (Secrets)

> **Important:** Never commit `.env` or `.env.local` files. Only `.env.example` templates are tracked in Git.

**Backend** (`aeroguard/backend/.env`):
```powershell
cd aeroguard\backend
copy .env.example .env
```
Fill in your real `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ORS_API_KEY`, `VISION_SERVICE_URL` (e.g., `http://localhost:8001`), and Twilio credentials.

**Dashboard** (`aeroguard/dashboard/.env.local`):
```powershell
cd aeroguard\dashboard
copy .env.local.example .env.local
```
Ensure `VITE_API_URL=http://localhost:8000` is set.

---

## How to Run

Start each service in its own terminal:

### 1. Backend (Port `8000`)

```powershell
cd aeroguard\backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

- Health check: `http://localhost:8000/health`
- API docs (Swagger): `http://localhost:8000/docs`

### 2. Frontend Dashboard (Port `5173`)

```powershell
cd aeroguard\dashboard
npm install
npm run dev
```

- Open `http://localhost:5173` in your browser.

### 3. Vision Service (Port `8001`)

Run the standalone vision service on port `8001` (or point `VISION_SERVICE_URL` in `aeroguard/backend/.env` to its URL/ngrok tunnel).

---

## Utility Scripts & Tests

Run from `aeroguard/backend`:

```powershell
# Clear dispatch logs, reset all drones to home & available, resolve incidents
python scripts/fresh_start.py

# Remove duplicate drones while preserving dispatch_logs references
python scripts/deduplicate_drones.py

# Run backend unit tests
pytest
```

Run from `aeroguard/dashboard`:

```powershell
# Type-check and build production bundle
npm run build
```
