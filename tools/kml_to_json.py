#!/usr/bin/env python3
"""
Merge a Google My Maps export (KML or KMZ) into site/data/places.json.

  python tools/kml_to_json.py "Christmas WARSAW.kmz"

* Every layer (folder) in the map becomes a day. A layer named like 21/12/2026
  becomes 2026-12-21; any other name is kept as the day's label.
* Places are matched to existing ones by distance (<= 80 m) so the written
  content, ids and recordings are kept; coordinates, day and order come from
  the map.
* New places are added with empty content and listed at the end, so you know
  what still needs a summary + script.
* Places that are no longer on the map are kept unless --drop-missing.

Only the standard library is used.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import unicodedata
import zipfile
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
PLACES = ROOT / "site" / "data" / "places.json"
MATCH_METRES = 80
HE_WEEKDAYS = ["ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳", "א׳"]  # Monday=0


def read_kml(path: Path) -> ET.Element:
    if path.suffix.lower() == ".kmz":
        with zipfile.ZipFile(path) as z:
            name = next(n for n in z.namelist() if n.lower().endswith(".kml"))
            return ET.fromstring(z.read(name))
    return ET.parse(path).getroot()


def strip_ns(root: ET.Element) -> ET.Element:
    for el in root.iter():
        if "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    return root


def parse_layers(root: ET.Element) -> list[tuple[str, list[dict]]]:
    layers = []
    folders = root.findall(".//Folder") or [root.find(".//Document")]
    for folder in folders:
        title = (folder.findtext("name") or "").strip()
        points = []
        for pm in folder.findall("Placemark"):
            coords = pm.findtext(".//Point/coordinates")
            if not coords:
                continue  # lines / polygons are ignored
            lng, lat, *_ = (float(v) for v in coords.strip().split(","))
            points.append({
                "name": (pm.findtext("name") or "").strip(),
                "description": re.sub(r"<[^>]+>", " ", pm.findtext("description") or "").strip(),
                "lat": round(lat, 6), "lng": round(lng, 6),
            })
        if points:
            layers.append((title, points))
    return layers


def day_from_title(title: str, index: int) -> dict:
    m = re.search(r"(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", title)
    if m:
        d, mth, y = (int(x) for x in m.groups())
        y = y + 2000 if y < 100 else y
        dt = date(y, mth, d)
        return {"id": dt.isoformat(), "label": f"{HE_WEEKDAYS[dt.weekday()]} · {dt.day:02d}.{dt.month:02d}", "title": title}
    return {"id": f"day-{index + 1}", "label": title or f"יום {index + 1}", "title": title}


def slugify(text: str, taken: set[str]) -> str:
    text = text.replace("ł", "l").replace("Ł", "L")
    ascii_ = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    base = re.sub(r"[^a-z0-9]+", "-", ascii_.lower()).strip("-")[:48] or "place"
    slug, n = base, 2
    while slug in taken:
        slug, n = f"{base}-{n}", n + 1
    taken.add(slug)
    return slug


def metres(a: dict, b: dict) -> float:
    r = 6371000
    p1, p2 = math.radians(a["lat"]), math.radians(b["lat"])
    dp, dl = p2 - p1, math.radians(b["lng"] - a["lng"])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def match(points: list[dict], existing: list[dict]) -> dict[int, dict]:
    """Greedy one-to-one matching, closest pairs first."""
    pairs = sorted(
        ((metres(p, e), i, e["id"]) for i, p in enumerate(points) for e in existing),
        key=lambda t: t[0],
    )
    used_pts, used_ids, result = set(), set(), {}
    by_id = {e["id"]: e for e in existing}
    for d, i, eid in pairs:
        if d > MATCH_METRES:
            break
        if i in used_pts or eid in used_ids:
            continue
        used_pts.add(i); used_ids.add(eid); result[i] = by_id[eid]
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("kml", type=Path, help="KML or KMZ exported from Google My Maps")
    ap.add_argument("--drop-missing", action="store_true", help="remove places that are not on the map any more")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    guide = json.loads(PLACES.read_text(encoding="utf-8"))
    existing = guide["places"]
    layers = parse_layers(strip_ns(read_kml(args.kml)))
    if not layers:
        print("No points found in the file.", file=sys.stderr)
        return 1

    all_points = [dict(p, _layer=li, _order=oi + 1) for li, (_, pts) in enumerate(layers) for oi, p in enumerate(pts)]
    matched = match(all_points, existing)
    taken = {e["id"] for e in existing}
    old_days = {d["id"]: d for d in guide["days"]}
    days = [old_days.get(d["id"], d) for d in (day_from_title(title, i) for i, (title, _) in enumerate(layers))]

    out, new, seen = [], [], set()
    for i, pt in enumerate(all_points):
        day = days[pt["_layer"]]["id"]
        if i in matched:
            place = dict(matched[i])
            seen.add(place["id"])
        else:
            pid = slugify(pt["name"], taken)
            place = {
                "id": pid, "name": pt["name"], "localName": pt["name"], "category": "place",
                "summary": pt["description"][:240], "script": "", "audio": f"audio/{pid}.mp3", "duration": None,
            }
            new.append(place)
        place.update(day=day, order=pt["_order"], lat=pt["lat"], lng=pt["lng"])
        out.append(place)

    missing = [e for e in existing if e["id"] not in seen]
    if not args.drop_missing:
        # keep them, numbered after the map's own stops of the same day
        last = {}
        for p in out:
            last[p["day"]] = max(last.get(p["day"], 0), p["order"])
        for e in sorted(missing, key=lambda x: (x["day"], x["order"])):
            last[e["day"]] = last.get(e["day"], 0) + 1
            out.append(dict(e, order=last[e["day"]]))

    guide["days"] = days + [d for d in guide["days"] if d["id"] not in {x["id"] for x in days} and any(p["day"] == d["id"] for p in out)]
    guide["places"] = out

    print(f"Layers: {', '.join(t or '(untitled)' for t, _ in layers)}")
    print(f"Matched: {len(matched)} · New: {len(new)} · Not on map: {len(missing)}{' (removed)' if args.drop_missing else ' (kept)'}")
    for p in new:
        print(f"  + NEW, needs content: {p['id']}  ({p['name']})")
    for p in missing:
        print(f"  ? not on map: {p['id']}  ({p['name']})")
    no_content = [p for p in out if not p.get("script")]
    if no_content:
        print("\nPlaces without a script (send this list to Claude to write them):")
        for p in no_content:
            print(f"  - {p['name']}  [{p['lat']}, {p['lng']}]  day {p['day']}")

    if not args.dry_run:
        PLACES.write_text(json.dumps(guide, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"\nWrote {PLACES.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
