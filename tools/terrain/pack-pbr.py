#!/usr/bin/env python3
"""Download and pack 7 CC0 Poly Haven photogrammetry terrain materials into
two opaque RGB WebP 7-layer vertical strips under public/textures/terrain/:

  - albedo.webp : sRGB diffuse albedo (7 layers stacked vertically, W x 7W)
  - normal.webp : R = tangent normal X, G = tangent normal Y, B = cavity/height
                  (7 layers stacked vertically, W x 7W)

Layers:
  0: rock_face_03      (alpine granite/slate cliff bedrock)
  1: aerial_rocks_04   (alpine scree / talus / mossy boulders)
  2: forrest_ground_01 (boreal forest moss, twigs, conifer litter)
  3: aerial_ground_rock (alluvial silt, gravel, dry tundra lichen bench)
  4: snow_field_aerial (wind-scoured alpine snowfield with sastrugi)
  5: rocks_ground_01   (angular scree and fines underfoot)
  6: mossy_rock        (lichen-covered granite, boulders and close cliffs)

All source assets are CC0 1.0 Public Domain from Poly Haven (https://polyhaven.com).
"""
import json
import os
import subprocess
import sys
import urllib.request
from PIL import Image
import numpy as np

ASSETS = [
    ("rock_face_03", "Alpine granite and slate cliff face"),
    ("aerial_rocks_04", "Alpine scree, talus, and mossy rock"),
    ("forrest_ground_01", "Boreal forest floor moss and needle litter"),
    ("aerial_ground_rock", "Alluvial gravel, silt, and dry tundra bench"),
    ("snow_field_aerial", "Wind-packed aerial alpine snowfield"),
    ("rocks_ground_01", "Angular alpine scree and fines underfoot"),
    ("mossy_rock", "Lichen-covered granite for boulders and close cliff faces"),
]

SIZE = int(sys.argv[1]) if len(sys.argv) > 1 else 1024
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "public", "textures", "terrain")
CACHE_DIR = "/tmp/ph-pbr-cache"
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(CACHE_DIR, exist_ok=True)


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "gravel-and-gasoline-asset-builder/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def download(url: str, dest: str):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    req = urllib.request.Request(url, headers={"User-Agent": "gravel-and-gasoline-asset-builder/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        with open(dest, "wb") as f:
            f.write(r.read())
    return dest


def load_rgb(files_json, asset_id: str, key: str) -> Image.Image:
    entry = files_json[key]["1k"]
    ext = "png" if "png" in entry else "jpg"
    url = entry[ext]["url"]
    dest = os.path.join(CACHE_DIR, f"{asset_id}_{key}.{ext}")
    download(url, dest)
    im = Image.open(dest).convert("RGB")
    if im.size != (SIZE, SIZE):
        im = im.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    return im


def load_gray01(files_json, asset_id: str, key: str) -> np.ndarray:
    entry = files_json[key]["1k"]
    ext = "png" if "png" in entry else "jpg"
    url = entry[ext]["url"]
    dest = os.path.join(CACHE_DIR, f"{asset_id}_{key}.{ext}")
    download(url, dest)
    im = Image.open(dest)
    if im.mode.startswith("I;16") or im.mode == "I":
        arr = np.asarray(im, dtype=np.float32) / 65535.0
        im8 = Image.fromarray(np.clip(arr * 255.0, 0.0, 255.0).astype(np.uint8), mode="L")
    else:
        im8 = im.convert("L")
    if im8.size != (SIZE, SIZE):
        im8 = im8.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    return np.asarray(im8, dtype=np.float32) / 255.0


def main():
    albedo_strip = Image.new("RGB", (SIZE, SIZE * len(ASSETS)))
    normal_strip = Image.new("RGB", (SIZE, SIZE * len(ASSETS)))

    for idx, (asset_id, desc) in enumerate(ASSETS):
        print(f"[{idx+1}/{len(ASSETS)}] {asset_id} ({desc})...")
        files = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
        diff = load_rgb(files, asset_id, "Diffuse")
        nor = load_rgb(files, asset_id, "nor_gl")
        ao_arr = load_gray01(files, asset_id, "AO")
        disp_arr = load_gray01(files, asset_id, "Displacement")

        nor_arr = np.asarray(nor, dtype=np.float32)
        d_lo, d_hi = np.percentile(disp_arr, [2, 98])
        if d_hi > d_lo + 1e-3:
            disp_norm = np.clip((disp_arr - d_lo) / (d_hi - d_lo), 0.0, 1.0)
        else:
            disp_norm = disp_arr
        a_lo, a_hi = np.percentile(ao_arr, [1, 99])
        if a_hi > a_lo + 1e-3:
            ao_norm = np.clip((ao_arr - a_lo) / (a_hi - a_lo), 0.0, 1.0)
        else:
            ao_norm = ao_arr
        cavity = np.clip((0.50 * ao_norm + 0.50 * disp_norm) * 255.0, 0.0, 255.0)

        packed_norm = np.stack([nor_arr[:, :, 0], nor_arr[:, :, 1], cavity], axis=-1).astype(np.uint8)
        albedo_strip.paste(diff, (0, idx * SIZE))
        normal_strip.paste(Image.fromarray(packed_norm, mode="RGB"), (0, idx * SIZE))

    albedo_png = os.path.join(CACHE_DIR, f"albedo_{SIZE}.png")
    normal_png = os.path.join(CACHE_DIR, f"normal_{SIZE}.png")
    albedo_strip.save(albedo_png)
    normal_strip.save(normal_png)

    albedo_webp = os.path.join(OUT_DIR, "albedo.webp")
    normal_webp = os.path.join(OUT_DIR, "normal.webp")
    subprocess.check_call(["magick", albedo_png, "-quality", "88", "-define", "webp:method=6", albedo_webp])
    subprocess.check_call(["magick", normal_png, "-quality", "92", "-define", "webp:method=6", normal_webp])

    lic = os.path.join(OUT_DIR, "LICENSE.txt")
    with open(lic, "w") as f:
        f.write("Terrain PBR Textures - CC0 1.0 Universal (Public Domain)\n")
        f.write("Source: Poly Haven (https://polyhaven.com/license)\n\n")
        f.write("Packed into albedo.webp (RGB sRGB albedo) and normal.webp (RG tangent normal, B cavity/height):\n")
        for idx, (asset_id, desc) in enumerate(ASSETS):
            f.write(f"  Layer {idx}: {asset_id} - {desc} (https://polyhaven.com/a/{asset_id})\n")

    a_kb = os.path.getsize(albedo_webp) / 1024
    n_kb = os.path.getsize(normal_webp) / 1024
    print(f"Done ({SIZE}x{SIZE} x {len(ASSETS)}): albedo.webp={a_kb:.1f} KB, normal.webp={n_kb:.1f} KB (total {a_kb+n_kb:.1f} KB)")


if __name__ == "__main__":
    main()
