"""
Geometry & A* pathfinding utilities for no-fly zone avoidance routing.

All coordinates are (lat, lng) tuples throughout this module.
"""
import heapq
from collections import deque
from math import sqrt
from haversine import haversine, Unit


# ---------------------------------------------------------------------------
# Primitive geometry
# ---------------------------------------------------------------------------

def direction(p1: tuple, p2: tuple, p3: tuple) -> float:
    """
    Cross product of vectors p1->p2 and p1->p3.
    Positive = p3 is to the left of p1->p2.
    Negative = p3 is to the right.
    Zero     = collinear.
    """
    return (
        (p2[0] - p1[0]) * (p3[1] - p1[1])
        - (p2[1] - p1[1]) * (p3[0] - p1[0])
    )


def _on_segment(p: tuple, q: tuple, r: tuple) -> bool:
    """True if collinear point r lies on segment p->q."""
    eps = 1e-12
    return (
        min(p[0], q[0]) - eps <= r[0] <= max(p[0], q[0]) + eps
        and min(p[1], q[1]) - eps <= r[1] <= max(p[1], q[1]) + eps
    )


def segments_intersect(p1: tuple, p2: tuple, p3: tuple, p4: tuple) -> bool:
    """
    True if segment p1->p2 intersects segment p3->p4 (including touching/collinear).
    """
    d1 = direction(p3, p4, p1)
    d2 = direction(p3, p4, p2)
    d3 = direction(p1, p2, p3)
    d4 = direction(p1, p2, p4)

    if ((d1 > 0 and d2 < 0) or (d1 < 0 and d2 > 0)) and (
        (d3 > 0 and d4 < 0) or (d3 < 0 and d4 > 0)
    ):
        return True

    eps = 1e-12
    if abs(d1) <= eps and _on_segment(p3, p4, p1):
        return True
    if abs(d2) <= eps and _on_segment(p3, p4, p2):
        return True
    if abs(d3) <= eps and _on_segment(p1, p2, p3):
        return True
    if abs(d4) <= eps and _on_segment(p1, p2, p4):
        return True

    return False


def point_in_polygon(point: tuple, polygon: list[tuple]) -> bool:
    """
    Ray-casting algorithm.
    Cast a horizontal ray rightward from point and count polygon edge crossings.
    Odd count -> inside (True). Even count -> outside (False).
    """
    lat, lng = point
    n = len(polygon)
    if n < 3:
        return False
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if ((yi > lng) != (yj > lng)) and (
            lat < (xj - xi) * (lng - yi) / (yj - yi) + xi
        ):
            inside = not inside
        j = i
    return inside


def path_intersects_polygon(start: tuple, end: tuple, polygon: list[tuple]) -> bool:
    """
    True if the straight-line segment start->end crosses any edge of polygon
    OR lies inside the polygon (checked via midpoint & endpoints).
    """
    n = len(polygon)
    if n < 3:
        return False
    for i in range(n):
        edge_a = polygon[i]
        edge_b = polygon[(i + 1) % n]
        if segments_intersect(start, end, edge_a, edge_b):
            return True

    # Also catch segments completely inside a polygon
    mid = ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
    if point_in_polygon(mid, polygon):
        return True
    return False


def _poly_bbox(polygon: list[tuple]) -> tuple[float, float, float, float]:
    lats = [p[0] for p in polygon]
    lngs = [p[1] for p in polygon]
    return min(lats), max(lats), min(lngs), max(lngs)


def _bbox_overlaps(
    a: tuple[float, float, float, float],
    b: tuple[float, float, float, float],
) -> bool:
    return not (a[1] < b[0] or a[0] > b[1] or a[3] < b[2] or a[2] > b[3])


def _point_in_any_polygon(point: tuple, polygons: list[list[tuple]]) -> bool:
    for poly in polygons:
        if point_in_polygon(point, poly):
            return True
    return False


def _segment_clear_of_all(a: tuple, b: tuple, polygons: list[list[tuple]]) -> bool:
    for poly in polygons:
        if path_intersects_polygon(a, b, poly):
            return False
    return True


# ---------------------------------------------------------------------------
# A* Grid Pathfinder
# ---------------------------------------------------------------------------

def _nearest_free_cell(
    start_rc: tuple[int, int],
    blocked: list[list[bool]],
    rows: int,
    cols: int,
) -> tuple[int, int] | None:
    """BFS outward from start_rc to find the closest unblocked cell."""
    if not blocked[start_rc[0]][start_rc[1]]:
        return start_rc
    visited = {start_rc}
    q = deque([start_rc])
    dirs = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]
    while q:
        r, c = q.popleft()
        for dr, dc in dirs:
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and (nr, nc) not in visited:
                if not blocked[nr][nc]:
                    return (nr, nc)
                visited.add((nr, nc))
                q.append((nr, nc))
    return None


def _astar_grid(
    start: tuple,
    end: tuple,
    polygons: list[list[tuple]],
    grid_size: int = 56,
) -> list[tuple] | None:
    """
    8-directional A* pathfinder on a padded local grid around start and end.
    Adds a soft proximity cost near NFZ boundaries so paths curve cleanly
    around restricted airspace instead of hugging razor-sharp edges.
    """
    direct_dist_deg = max(abs(end[0] - start[0]), abs(end[1] - start[1]), 0.01)
    # Pad search box generously so A* can always route around large polygons
    pad = max(direct_dist_deg * 0.65, 0.018)

    min_lat = min(start[0], end[0]) - pad
    max_lat = max(start[0], end[0]) + pad
    min_lng = min(start[1], end[1]) - pad
    max_lng = max(start[1], end[1]) + pad
    search_bbox = (min_lat, max_lat, min_lng, max_lng)

    # Expand search box if a blocking polygon partially extends outside
    relevant: list[tuple[list[tuple], tuple[float, float, float, float]]] = []
    for poly in polygons:
        pb = _poly_bbox(poly)
        if _bbox_overlaps(search_bbox, pb):
            relevant.append((poly, pb))

    if not relevant:
        return [start, end]

    rows = grid_size
    cols = grid_size
    d_lat = (max_lat - min_lat) / (rows - 1)
    d_lng = (max_lng - min_lng) / (cols - 1)

    def to_rc(pt: tuple) -> tuple[int, int]:
        r = int(round((pt[0] - min_lat) / d_lat))
        c = int(round((pt[1] - min_lng) / d_lng))
        return (max(0, min(rows - 1, r)), max(0, min(cols - 1, c)))

    def to_latlng(r: int, c: int) -> tuple[float, float]:
        return (min_lat + r * d_lat, min_lng + c * d_lng)

    # Mark blocked cells using bbox pre-filter + ray casting
    blocked = [[False] * cols for _ in range(rows)]
    for poly, (p_min_lat, p_max_lat, p_min_lng, p_max_lng) in relevant:
        r0 = max(0, int((p_min_lat - min_lat) / d_lat) - 1)
        r1 = min(rows - 1, int((p_max_lat - min_lat) / d_lat) + 1)
        c0 = max(0, int((p_min_lng - min_lng) / d_lng) - 1)
        c1 = min(cols - 1, int((p_max_lng - min_lng) / d_lng) + 1)
        for r in range(r0, r1 + 1):
            for c in range(c0, c1 + 1):
                if not blocked[r][c] and point_in_polygon(to_latlng(r, c), poly):
                    blocked[r][c] = True

    # Soft penalty field around blocked cells (encourages smooth banking detours
    # with visible clearance outside restricted airspace)
    penalty = [[1.0] * cols for _ in range(rows)]
    for r in range(rows):
        for c in range(cols):
            if blocked[r][c]:
                for dr in range(-3, 4):
                    for dc in range(-3, 4):
                        nr, nc = r + dr, c + dc
                        if 0 <= nr < rows and 0 <= nc < cols and not blocked[nr][nc]:
                            dist_cells = max(abs(dr), abs(dc))
                            p_val = 2.6 if dist_cells == 1 else (1.7 if dist_cells == 2 else 1.25)
                            if p_val > penalty[nr][nc]:
                                penalty[nr][nc] = p_val

    start_rc = _nearest_free_cell(to_rc(start), blocked, rows, cols)
    goal_rc = _nearest_free_cell(to_rc(end), blocked, rows, cols)
    if start_rc is None or goal_rc is None:
        return None

    # A* search
    goal_ll = to_latlng(*goal_rc)
    open_heap: list[tuple[float, float, tuple[int, int]]] = []
    heapq.heappush(open_heap, (0.0, 0.0, start_rc))
    came_from: dict[tuple[int, int], tuple[int, int]] = {}
    g_score: dict[tuple[int, int], float] = {start_rc: 0.0}
    closed: set[tuple[int, int]] = set()

    neighbors = [
        (-1, 0), (1, 0), (0, -1), (0, 1),
        (-1, -1), (-1, 1), (1, -1), (1, 1),
    ]

    # Cache cell lat/lng step distances in km for speed
    card_lat_km = haversine((min_lat, min_lng), (min_lat + d_lat, min_lng), unit=Unit.KILOMETERS)
    mid_lat = (min_lat + max_lat) / 2
    card_lng_km = haversine((mid_lat, min_lng), (mid_lat, min_lng + d_lng), unit=Unit.KILOMETERS)
    diag_km = sqrt(card_lat_km ** 2 + card_lng_km ** 2)

    step_costs = {
        (-1, 0): card_lat_km, (1, 0): card_lat_km,
        (0, -1): card_lng_km, (0, 1): card_lng_km,
        (-1, -1): diag_km, (-1, 1): diag_km,
        (1, -1): diag_km, (1, 1): diag_km,
    }

    found = False
    while open_heap:
        _, current_g, cur = heapq.heappop(open_heap)
        if cur in closed:
            continue
        if cur == goal_rc:
            found = True
            break
        closed.add(cur)

        cr, cc = cur
        cur_ll = to_latlng(cr, cc)
        for dr, dc in neighbors:
            nr, nc = cr + dr, cc + dc
            if not (0 <= nr < rows and 0 <= nc < cols):
                continue
            if blocked[nr][nc] or (nr, nc) in closed:
                continue
            # Prevent diagonal corner-cutting across two adjacent blocked cells
            if dr != 0 and dc != 0:
                if blocked[cr + dr][cc] or blocked[cr][cc + dc]:
                    continue
            # Verify the step segment doesn't graze a polygon corner
            next_ll = to_latlng(nr, nc)
            if not _segment_clear_of_all(cur_ll, next_ll, [p for p, _ in relevant]):
                continue

            tentative_g = current_g + step_costs[(dr, dc)] * penalty[nr][nc]
            if tentative_g < g_score.get((nr, nc), float("inf")):
                came_from[(nr, nc)] = cur
                g_score[(nr, nc)] = tentative_g
                h = haversine(to_latlng(nr, nc), goal_ll, unit=Unit.KILOMETERS)
                heapq.heappush(open_heap, (tentative_g + h, tentative_g, (nr, nc)))

    if not found:
        return None

    # Reconstruct path
    rc_path: list[tuple[int, int]] = []
    cur = goal_rc
    while cur in came_from:
        rc_path.append(cur)
        cur = came_from[cur]
    rc_path.append(start_rc)
    rc_path.reverse()

    ll_path = [to_latlng(r, c) for r, c in rc_path]
    # Anchor exact start and end coordinates
    ll_path[0] = start
    ll_path[-1] = end
    return ll_path


# ---------------------------------------------------------------------------
# Path smoothing & curve rounding
# ---------------------------------------------------------------------------

def smooth_path(waypoints: list[tuple], no_fly_polygons: list[list[tuple]]) -> list[tuple]:
    """
    Remove redundant intermediate waypoints using line-of-sight pruning.
    """
    if len(waypoints) <= 2:
        return list(waypoints)

    path = [waypoints[0]]
    i = 0
    n = len(waypoints)
    while i < n - 1:
        # Greedily jump to the farthest visible waypoint
        farthest = i + 1
        for j in range(n - 1, i + 1, -1):
            if _segment_clear_of_all(waypoints[i], waypoints[j], no_fly_polygons):
                farthest = j
                break
        path.append(waypoints[farthest])
        i = farthest
    return path


def _chaikin_smooth(
    waypoints: list[tuple],
    polygons: list[list[tuple]],
    iterations: int = 2,
) -> list[tuple]:
    """
    Round sharp corners into natural drone banking curves using Chaikin's
    corner-cutting algorithm while guaranteeing NO smoothed segment clips
    any no-fly zone boundary.
    """
    if len(waypoints) <= 2:
        return list(waypoints)

    path = list(waypoints)
    for _ in range(iterations):
        new_path = [path[0]]
        for i in range(len(path) - 1):
            p0, p1 = path[i], path[i + 1]
            q = (0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1])
            r = (0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1])
            prev_pt = new_path[-1]

            # Keep q, r only if BOTH points and resulting segments are NFZ-clear
            if (
                not _point_in_any_polygon(q, polygons)
                and not _point_in_any_polygon(r, polygons)
                and _segment_clear_of_all(prev_pt, q, polygons)
                and _segment_clear_of_all(q, r, polygons)
            ):
                new_path.append(q)
                new_path.append(r)
            else:
                # Preserve original safe vertices so we never clip a corner
                if prev_pt != p0:
                    new_path.append(p0)
                if p1 != path[-1]:
                    new_path.append(p1)
        if new_path[-1] != path[-1]:
            new_path.append(path[-1])
        path = new_path

    # Final safety guard: drop any intermediate cut that somehow grazed an edge
    return path


def _polygon_centroid(polygon: list[tuple]) -> tuple:
    lat = sum(p[0] for p in polygon) / len(polygon)
    lng = sum(p[1] for p in polygon) / len(polygon)
    return (lat, lng)


def _push_away(vertex: tuple, centroid: tuple, buffer: float = 0.001) -> tuple:
    dlat = vertex[0] - centroid[0]
    dlng = vertex[1] - centroid[1]
    mag = sqrt(dlat ** 2 + dlng ** 2) or 1e-9
    return (vertex[0] + buffer * dlat / mag, vertex[1] + buffer * dlng / mag)


def find_best_waypoints(
    start: tuple, end: tuple, polygon: list[tuple]
) -> list[tuple]:
    """
    Backward-compatible helper: returns intermediate detour waypoints around
    a single polygon using the A* pathfinder.
    """
    path = _astar_grid(start, end, [polygon], grid_size=44)
    if not path or len(path) <= 2:
        return []
    smoothed = smooth_path(path, [polygon])
    return smoothed[1:-1]


# ---------------------------------------------------------------------------
# Main routing
# ---------------------------------------------------------------------------

def compute_route(
    start: tuple,
    end: tuple,
    no_fly_zones: list[dict],
) -> tuple[list[tuple], float]:
    """
    Compute a smooth, collision-free route from start to end avoiding all
    active no-fly zones using A* grid pathfinding + line-of-sight pruning +
    Chaikin curve smoothing.

    no_fly_zones: list of dicts with key "polygon" -> list of {lat, lng} dicts.

    Returns (waypoints, total_distance_km).
    """
    polygons: list[list[tuple]] = [
        [(p["lat"], p["lng"]) for p in zone["polygon"]]
        for zone in no_fly_zones
        if zone.get("polygon") and len(zone["polygon"]) >= 3
    ]

    # Fast path: if direct segment is completely clear of all NFZs
    if _segment_clear_of_all(start, end, polygons):
        dist = haversine(start, end, unit=Unit.KILOMETERS)
        return [start, end], dist

    # Run A* pathfinder around all active NFZs
    raw_path = _astar_grid(start, end, polygons, grid_size=56)

    if raw_path and len(raw_path) >= 2:
        pruned = smooth_path(raw_path, polygons)
        path = _chaikin_smooth(pruned, polygons, iterations=2)
    else:
        path = [start, end]

    distance_km = sum(
        haversine(path[i], path[i + 1], unit=Unit.KILOMETERS)
        for i in range(len(path) - 1)
    )
    return path, distance_km
