#!/usr/bin/env python3
"""
Build the "no internet" backup pack, to send as files in WhatsApp.

  pip install pillow            # for the map image (optional but recommended)
  python tools/build_offline.py

Creates in dist/ for every day:
  Warsaw-<day>.html      one self-contained file: map image, stops, summaries,
                         recordings (embedded) and full texts. Opens with no internet.
  Warsaw-<day>-MP3.zip   numbered MP3 files ("03 - עמוד זיגמונט.mp3"), the most
                         reliable way to listen on an iPhone without the site.

Run it after tools/gen_audio.py. Needs internet once, to download the map tiles.
"""
from __future__ import annotations

import argparse
import base64
import html
import io
import json
import math
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
DIST = ROOT / "dist"
TILE = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
TILE_PX = 256
PAD = 0.0035
UA = {"User-Agent": "warsaw-audio-guide/1.0 (personal trip, offline pack)"}

try:
    from PIL import Image
except ImportError:
    Image = None


# ---------- map image ----------
def world_px(lat: float, lng: float, z: int) -> tuple[float, float]:
    n = 2 ** z * TILE_PX
    x = (lng + 180) / 360 * n
    r = math.radians(lat)
    y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
    return x, y


def pick_zoom(s, w, n, e, max_w=1400, max_h=2000) -> int:
    for z in range(16, 11, -1):
        x0, y0 = world_px(n, w, z)
        x1, y1 = world_px(s, e, z)
        if x1 - x0 <= max_w and y1 - y0 <= max_h:
            return z
    return 12


def fetch_tile(z: int, x: int, y: int) -> "Image.Image":
    req = urllib.request.Request(TILE.format(z=z, x=x, y=y), headers=UA)
    with urllib.request.urlopen(req, timeout=20) as r:
        return Image.open(io.BytesIO(r.read())).convert("RGB")


def build_map(places: list[dict]) -> tuple[str | None, list[tuple[float, float]], tuple]:
    lats = [p["lat"] for p in places]; lngs = [p["lng"] for p in places]
    s, w, n, e = min(lats) - PAD, min(lngs) - PAD * 1.6, max(lats) + PAD, max(lngs) + PAD * 1.6
    z = pick_zoom(s, w, n, e)
    x0, y0 = world_px(n, w, z)
    x1, y1 = world_px(s, e, z)
    W, H = int(x1 - x0), int(y1 - y0)
    pins = [((world_px(p["lat"], p["lng"], z)[0] - x0) / W * 100, (world_px(p["lat"], p["lng"], z)[1] - y0) / H * 100) for p in places]
    bbox = (s, w, n, e)
    if Image is None:
        print("  (Pillow not installed: building without a map image)")
        return None, pins, bbox
    canvas = Image.new("RGB", (W, H), (236, 239, 232))
    try:
        for tx in range(int(x0 // TILE_PX), int(x1 // TILE_PX) + 1):
            for ty in range(int(y0 // TILE_PX), int(y1 // TILE_PX) + 1):
                canvas.paste(fetch_tile(z, tx, ty), (int(tx * TILE_PX - x0), int(ty * TILE_PX - y0)))
    except Exception as ex:
        print(f"  (could not download map tiles: {ex}; building without a map image)")
        return None, pins, bbox
    buf = io.BytesIO()
    canvas.save(buf, "JPEG", quality=78, optimize=False)
    return base64.b64encode(buf.getvalue()).decode(), pins, bbox


# ---------- html ----------
CSS = """
*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#1b1b1f;background:#fff}
header{background:#c8102e;color:#fff;padding:18px 18px 16px}header h1{margin:0;font-size:28px;line-height:1.1}header p{margin:4px 0 0;color:#ffd6dc}
.map{position:relative;background:#ecefe8;border-bottom:1px solid #ddd}.map img{display:block;width:100%;height:auto}
.map .noimg{aspect-ratio:3/4}
.pin{position:absolute;transform:translate(-50%,-50%);width:28px;height:28px;border-radius:50%;background:#fff;border:3px solid #c8102e;color:#c8102e;font:700 12px/22px system-ui,sans-serif;text-align:center;text-decoration:none;box-shadow:0 1px 3px rgba(0,0,0,.3)}
.me{position:absolute;transform:translate(-50%,-50%);width:16px;height:16px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 8px rgba(37,99,235,.2);display:none}
.note{font-size:13px;color:#6b6b73;padding:6px 18px}
main{padding:8px 14px 40px;max-width:680px;margin:0 auto}
.stop{border:1px solid #e4e4e7;border-radius:16px;padding:14px;margin:12px 0;scroll-margin-top:10px}
.stop h2{margin:0;font-size:20px;display:flex;gap:10px;align-items:center}.num{flex:none;width:32px;height:32px;border-radius:50%;background:#c8102e;color:#fff;font-size:15px;display:flex;align-items:center;justify-content:center}
.local{color:#6b6b73;font-size:14px;margin:2px 0 8px}.sum{margin:0 0 10px}
audio{width:100%;margin:4px 0}
details summary{cursor:pointer;font-weight:700;padding:6px 0}details p{margin:0 0 10px;line-height:1.7}
.nav{display:inline-block;margin-top:6px;font-size:14px;color:#c8102e}
"""

JS = """
(function(){
  var box=document.getElementById('map'),me=document.getElementById('me');
  if(!box||!navigator.geolocation)return;
  var s=+box.dataset.s,w=+box.dataset.w,n=+box.dataset.n,e=+box.dataset.e;
  function y(lat){var r=lat*Math.PI/180;return Math.log(Math.tan(r)+1/Math.cos(r));}
  navigator.geolocation.watchPosition(function(p){
    var lat=p.coords.latitude,lng=p.coords.longitude;
    if(lat<s||lat>n||lng<w||lng>e){me.style.display='none';return;}
    me.style.left=((lng-w)/(e-w)*100)+'%';me.style.top=((y(n)-y(lat))/(y(n)-y(s))*100)+'%';me.style.display='block';
  },function(){}, {enableHighAccuracy:true,maximumAge:5000});
  var players=document.querySelectorAll('audio');
  players.forEach(function(a){a.addEventListener('play',function(){players.forEach(function(b){if(b!==a)b.pause();});});});
})();
"""


def esc(s: str) -> str:
    return html.escape(s or "", quote=True)


def page(guide: dict, day: dict, places: list[dict]) -> tuple[str, int]:
    img, pins, (s, w, n, e) = build_map(places)
    missing = 0
    cards = []
    for p in places:
        mp3 = SITE / p["audio"].split("?")[0] if p.get("audio") else None
        if mp3 and mp3.is_file():
            audio = f'<audio controls preload="none" src="data:audio/mpeg;base64,{base64.b64encode(mp3.read_bytes()).decode()}"></audio>'
        else:
            missing += 1
            audio = '<p class="local">אין עדיין הקלטה לתחנה הזו. אפשר לקרוא את הטקסט.</p>' if p.get("script") else ""
        script = "".join(f"<p>{esc(t)}</p>" for t in re.split(r"\n\n+", p.get("script", "")) if t.strip())
        nav = f'https://www.google.com/maps/dir/?api=1&destination={p["lat"]},{p["lng"]}&travelmode=walking'
        cards.append(f"""
<section class="stop" id="s{p['order']}">
  <h2><span class="num">{p['order']}</span>{esc(p['name'])}</h2>
  <div class="local">{esc(p.get('localName', ''))}</div>
  <p class="sum">{esc(p.get('summary', ''))}</p>
  {audio}
  {f'<details><summary>הטקסט המלא</summary>{script}</details>' if script else ''}
  <a class="nav" href="{nav}">ניווט (כשיש אינטרנט)</a>
</section>""")
    pins_html = "".join(f'<a class="pin" href="#s{p["order"]}" style="left:{x:.2f}%;top:{y:.2f}%">{p["order"]}</a>' for p, (x, y) in zip(places, pins))
    map_img = f'<img src="data:image/jpeg;base64,{img}" alt="מפת התחנות">' if img else '<div class="noimg"></div>'
    doc = f"""<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(guide['title'])} · {esc(day['label'])}</title>
<style>{CSS}</style></head><body>
<header><h1>{esc(day.get('title') or day['label'])}</h1><p>{esc(guide['title'])} · {esc(day['label'])} · גרסה ללא אינטרנט</p></header>
<div class="map" id="map" data-s="{s}" data-w="{w}" data-n="{n}" data-e="{e}">{map_img}{pins_html}<div class="me" id="me"></div></div>
<div class="note">לחצו על מספר במפה כדי לקפוץ לתחנה. הנקודה הכחולה היא המיקום שלכם, אם הטלפון מאשר. מפה: © OpenStreetMap contributors</div>
<main>{''.join(cards)}</main>
<script>{JS}</script>
</body></html>"""
    return doc, missing


def safe(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|׳״]', "", name).strip()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--day", nargs="*", help="day ids (default: all)")
    args = ap.parse_args()

    guide = json.loads((SITE / "data" / "places.json").read_text(encoding="utf-8"))
    DIST.mkdir(exist_ok=True)
    for i, day in enumerate(guide["days"], 1):
        if args.day and day["id"] not in args.day:
            continue
        places = sorted((p for p in guide["places"] if p["day"] == day["id"]), key=lambda p: p["order"])
        if not places:
            continue
        tag = f"Day{i}-{day['id']}"
        print(f"{day['label']}: {len(places)} stops")
        doc, missing = page(guide, day, places)
        out = DIST / f"Warsaw-{tag}.html"
        out.write_text(doc, encoding="utf-8")
        print(f"  {out.name}  {out.stat().st_size / 1e6:.1f} MB" + (f"  ({missing} without a recording)" if missing else ""))

        zpath = DIST / f"Warsaw-{tag}-MP3.zip"
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as z:
            for p in places:
                mp3 = SITE / p["audio"].split("?")[0] if p.get("audio") else None
                if mp3 and mp3.is_file():
                    z.write(mp3, f"{p['order']:02d} - {safe(p['name'])}.mp3")
        if zipfile.ZipFile(zpath).namelist():
            print(f"  {zpath.name}  {zpath.stat().st_size / 1e6:.1f} MB")
        else:
            zpath.unlink()
    print(f"\nFiles are in {DIST}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
