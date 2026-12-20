#!/usr/bin/env python3
"""Build Bidfold's local, same-origin Help Centre media from verified browser captures.

No production data or network service is used. Narration MP3s are generated separately from
scripts/help_media/videos.json. FFmpeg is discovered through FFMPEG, imageio_ffmpeg, PATH,
or the Playwright cache (the Playwright build itself may lack H.264/AAC, so imageio is preferred).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "worker"
ASSETS = WORKER / "assets"
SHOTS_OUT = ASSETS / "guides" / "shots"
VIDEOS_OUT = ASSETS / "videos"
SPEC_PATH = ROOT / "scripts" / "help_media" / "videos.json"
FONT_REG = str(ROOT / "press" / "fonts" / "DejaVuSans.ttf")
FONT_BOLD = str(ROOT / "press" / "fonts" / "DejaVuSans-Bold.ttf")
NAVY = "#0d1426"
INK = "#18233b"
MUTED = "#64748b"
PURPLE = "#6366f1"
TEAL = "#0d9488"
AMBER = "#d97706"
COLORS = [PURPLE, TEAL, AMBER, "#db2777", "#2563eb", "#059669"]

ANNOTATIONS = {
    "annotated-start.png": {
        "shot": "01b-start.png", "title": "Create your free desk", "crop": [".auth-card"],
        "callouts": [("#f-desk", "Choose your desk", "Tender, customs or DMC"), ("#f-firm", "Enter your firm", "Use the trading name"), ("#f-email", "Use your work email", "The private link goes here"), ("#f-country", "Select your country", "Your city is optional"), ("#start-form button[type=submit]", "Email me my desk", "No card is required")],
    },
    "annotated-tender_esg.png": {
        "shot": "02-desk-signals-initial.png", "title": "Tender workspace", "crop": [".app-sidebar", "#feed-prefs", "#signals-tools", "#signals"],
        "callouts": [(".app-sidebar", "Workspace navigation", "Every tool stays one click away"), ("#feed-prefs", "Regions and sources", "Choose the coverage you need"), ("#signals-tools", "Add or score", "Manual items and optional AI"), ("#signals", "Review the pipeline", "Source, deadline, score and status")],
    },
    "annotated-customs_ip.png": {
        "shot": "09-sample-customs.png", "title": "Customs, freight & IP workspace", "crop": [".app-sidebar", "[data-pane=signals]"],
        "callouts": [(".app-sidebar", "Workspace navigation", "Signals, calculators and guides"), ("[data-pane=signals]", "Manual signals", "No automatic feed is claimed")],
    },
    "annotated-dmc_b2b.png": {
        "shot": "08-sample-dmc.png", "title": "DMC & safari workspace", "crop": [".app-sidebar", "[data-pane=signals]"],
        "callouts": [(".app-sidebar", "Workspace navigation", "Signals, calculators and guides"), ("[data-pane=signals]", "Manual signals", "Add enquiries and work items")],
    },
    "annotated-calculators.png": {
        "shot": "03-calculators.png", "title": "Calculators with visible arithmetic", "crop": [".app-sidebar", "#calcs .calc"],
        "callouts": [(".app-sidebar", "Desk navigation", "Switch tools without losing context"), ("#calcs .calc", "Enter your inputs", "Use your own rates and units"), ("#calcs .calc .outs", "Read live results", "Outputs update as you type"), ("#calcs .calc .f", "Inspect the formula", "No hidden arithmetic")],
    },
    "annotated-profile.png": {
        "shot": "04-profile.png", "title": "Assets and keywords", "crop": ["#profile"],
        "callouts": [("#p-assets", "What we offer", "Services, routes and registrations"), ("#p-kw", "Keywords", "Comma-separated context"), ("#profile button", "Save your profile", "Used by optional scoring")],
    },
    "annotated-ai.png": {
        "shot": "05-ai.png", "title": "Optional customer-owned AI", "crop": ["#ai"],
        "callouts": [("#a-prov", "Choose a provider", "Gemini, Groq or OpenRouter"), ("#a-key", "Paste your own key", "Stored encrypted; never shared"), ("#ai .btn-row", "Save, test or remove", "No key means no scoring")],
    },
    "annotated-awards.png": {
        "shot": "02b-awards.png", "title": "Award Radar", "crop": ["#awards"],
        "callouts": [("#awards", "Contract outcomes", "Separate from open tenders"), ("#awards table", "Inspect the evidence", "Winner, price and bidder count")],
    },
    "annotated-help.png": {
        "shot": "10-help.png", "title": "Help Centre", "crop": ["[data-help-search]", ".video-grid"],
        "callouts": [("[data-help-search]", "Search this page", "Guides, videos and answers"), (".video-grid", "Watch and download", "Narrated MP4 and WebVTT captions")],
    },
    "annotated-support.png": {
        "shot": "10-help.png", "title": "Prepare a support request", "crop": ["[data-support-form]"],
        "callouts": [("[data-support-subject]", "Add a clear subject", "Say what you need help with"), ("[data-support-message]", "Describe the evidence", "Screen, action, time and expected result"), ("[data-support-form] button[type=submit]", "Review before sending", "Your email app opens a draft")],
    },
}


def specs() -> dict:
    return json.loads(SPEC_PATH.read_text(encoding="utf-8"))


def narration(spec: dict) -> str:
    return " ".join(s["narration"].strip() for s in spec["slides"]).strip()


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REG, size)


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, width: int) -> list[str]:
    words = text.split()
    lines, current = [], ""
    for word in words:
        candidate = (current + " " + word).strip()
        if current and draw.textbbox((0, 0), candidate, font=fnt)[2] > width:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines


def ffmpeg() -> str:
    if os.environ.get("FFMPEG"):
        return os.environ["FFMPEG"]
    try:
        import imageio_ffmpeg  # type: ignore
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    found = shutil.which("ffmpeg")
    if found:
        return found
    candidates = sorted(Path.home().glob(".deps/imageio_ffmpeg/binaries/ffmpeg-*"), reverse=True)
    if candidates:
        return str(candidates[0])
    raise RuntimeError("Full FFmpeg not found; set FFMPEG or install imageio-ffmpeg")


def run(cmd: list[str], quiet: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL if quiet else None, stderr=subprocess.DEVNULL if quiet else None)


def duration(media: Path) -> float:
    result = subprocess.run([ffmpeg(), "-i", str(media)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, check=False)
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", result.stderr)
    if not match:
        raise RuntimeError(f"Could not read media duration: {media}")
    return int(match.group(1)) * 3600 + int(match.group(2)) * 60 + float(match.group(3))


def load_manifest(shots: Path) -> dict:
    path = shots / "shot-manifest.json"
    if not path.exists():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    # browser-check keys captures by their basename without the extension, while
    # media specs refer to the actual PNG filename. Normalize both forms here.
    return {(value.get("file") or (key if key.endswith(".png") else key + ".png")): value for key, value in raw.items()}


def target(meta: dict, selector: str) -> dict | None:
    for item in meta.get("targets", []):
        if item.get("selector") == selector and not item.get("missing"):
            return item
    return None


def crop_box(image: Image.Image, meta: dict, selectors: list[str], margin: int = 55) -> tuple[int, int, int, int]:
    sx = image.width / max(1, meta.get("width", image.width))
    sy = image.height / max(1, meta.get("height", image.height))
    boxes = []
    for selector in selectors:
        t = target(meta, selector)
        if t:
            boxes.append((t["x"] * sx, t["y"] * sy, (t["x"] + t["width"]) * sx, (t["y"] + t["height"]) * sy))
    if not boxes:
        return (0, 0, image.width, min(image.height, max(720, int(image.width * 0.72))))
    x0 = max(0, math.floor(min(b[0] for b in boxes) - margin))
    y0 = max(0, math.floor(min(b[1] for b in boxes) - margin))
    x1 = min(image.width, math.ceil(max(b[2] for b in boxes) + margin))
    y1 = min(image.height, math.ceil(max(b[3] for b in boxes) + margin))
    if x1 - x0 < 300:
        x0, x1 = 0, image.width
    if y1 - y0 < 240:
        y1 = min(image.height, y0 + 240)
    return (x0, y0, x1, y1)


def base_canvas(width: int, height: int, title: str, kicker: str) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    im = Image.new("RGB", (width, height), NAVY)
    d = ImageDraw.Draw(im)
    d.ellipse((width - 360, -220, width + 140, 280), fill="#1e1b4b")
    d.ellipse((-180, height - 240, 220, height + 160), fill="#134e4a")
    d.rounded_rectangle((28, 22, 250, 58), radius=10, fill=PURPLE)
    d.text((44, 31), "BIDFOLD", font=font(18, True), fill="white")
    d.text((272, 31), kicker.upper(), font=font(15, True), fill="#a5b4fc")
    d.text((28, 76), title, font=font(32, True), fill="white")
    return im, d


def render_poster(spec: dict, key: str, shots: Path, manifest: dict, out: Path) -> None:
    slide = spec["slides"][0]
    source = shots / slide["shot"]
    if not source.exists():
        source = shots / "1-landing.png"
    im, d = base_canvas(1280, 720, spec["title"], "Narrated Help Centre walkthrough")
    d.text((30, 132), spec["description"], font=font(19), fill="#cbd5e1")
    if source.exists():
        with Image.open(source) as raw:
            meta = manifest.get(source.name, {})
            box = crop_box(raw.convert("RGB"), meta, slide.get("selectors", []), 30)
            crop = raw.convert("RGB").crop(box)
            fitted = ImageOps.contain(crop, (690, 440), Image.Resampling.LANCZOS)
            x, y = 550 + (690 - fitted.width) // 2, 190 + (440 - fitted.height) // 2
            d.rounded_rectangle((538, 178, 1252, 652), radius=20, fill="#fff", outline="#6366f1", width=3)
            im.paste(fitted, (x, y))
    d.rounded_rectangle((30, 250, 500, 314), radius=14, fill="#172554")
    d.text((50, 270), "NARRATED  •  CAPTIONED  •  MP4", font=font(17, True), fill="#99f6e4")
    bullets = spec["slides"][0].get("bullets", [])
    for i, bullet in enumerate(bullets):
        y = 360 + i * 62
        d.ellipse((34, y, 58, y + 24), fill=TEAL)
        d.text((41, y + 2), str(i + 1), font=font(13, True), fill="white")
        d.text((74, y - 2), bullet, font=font(19, True), fill="white")
    d.text((30, 672), "DEMONSTRATION WORKSPACE  •  FICTIONAL DATA  •  NO PRODUCTION CUSTOMER DATA", font=font(14, True), fill="#94a3b8")
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "PNG", optimize=True)


def render_annotation(out: Path, config: dict, shots: Path, manifest: dict, strict: bool = True) -> None:
    source = shots / config["shot"]
    if not source.exists():
        raise FileNotFoundError(source)
    meta = manifest.get(source.name, {})
    required = [c[0] for c in config["callouts"]] + config.get("crop", [])
    missing = sorted({selector for selector in required if not target(meta, selector)})
    if missing and strict:
        raise ValueError(f"Missing capture targets for {out.name}: {', '.join(missing)}")
    with Image.open(source) as raw:
        raw = raw.convert("RGB")
        crop_selectors = config.get("crop") or [c[0] for c in config["callouts"]]
        box = crop_box(raw, meta, crop_selectors, 70)
        crop = raw.crop(box)
        sx = raw.width / max(1, meta.get("width", raw.width))
        sy = raw.height / max(1, meta.get("height", raw.height))
        im, d = base_canvas(1600, 1100, config["title"], "Annotated product guide")
        area = (30, 155, 1170, 1010)
        fitted = ImageOps.contain(crop, (area[2] - area[0], area[3] - area[1]), Image.Resampling.LANCZOS)
        scale = fitted.width / crop.width
        ox = area[0] + (area[2] - area[0] - fitted.width) // 2
        oy = area[1] + (area[3] - area[1] - fitted.height) // 2
        d.rounded_rectangle((18, 143, 1182, 1022), radius=18, fill="#fff", outline="#cbd5e1", width=2)
        im.paste(fitted, (ox, oy))
        panel_x = 1210
        d.rounded_rectangle((panel_x, 145, 1572, 1022), radius=18, fill="#111c33", outline="#334155", width=2)
        for i, (selector, heading, detail) in enumerate(config["callouts"]):
            color = COLORS[i % len(COLORS)]
            box_y = 170 + i * 164
            d.rounded_rectangle((panel_x + 18, box_y, 1554, box_y + 142), radius=14, fill="#1e293b")
            d.ellipse((panel_x + 34, box_y + 18, panel_x + 70, box_y + 54), fill=color)
            d.text((panel_x + 45, box_y + 23), str(i + 1), font=font(16, True), fill="white")
            d.text((panel_x + 84, box_y + 17), heading, font=font(19, True), fill="white")
            for j, line in enumerate(wrap(d, detail, font(16), 405)[:3]):
                d.text((panel_x + 34, box_y + 68 + j * 23), line, font=font(16), fill="#cbd5e1")
            t = target(meta, selector)
            if t:
                x0 = (t["x"] * sx - box[0]) * scale + ox
                y0 = (t["y"] * sy - box[1]) * scale + oy
                x1 = ((t["x"] + t["width"]) * sx - box[0]) * scale + ox
                y1 = ((t["y"] + t["height"]) * sy - box[1]) * scale + oy
                x0, y0 = max(area[0], x0), max(area[1], y0)
                x1, y1 = min(area[2], x1), min(area[3], y1)
                if x1 > x0 and y1 > y0:
                    d.rounded_rectangle(tuple(round(v) for v in (x0, y0, x1, y1)), radius=10, outline=color, width=5)
                    cx, cy = max(area[0] + 20, x0 + 8), max(area[1] + 20, y0 + 8)
                    end_y = box_y + 71
                    d.line((cx + 18, cy, panel_x - 12, end_y), fill=color, width=4)
                    d.polygon([(panel_x - 12, end_y), (panel_x - 28, end_y - 9), (panel_x - 28, end_y + 9)], fill=color)
                    d.ellipse((cx - 18, cy - 18, cx + 18, cy + 18), fill=color, outline="white", width=3)
                    d.text((cx - 6, cy - 11), str(i + 1), font=font(16, True), fill="white")
        d.text((30, 1050), "DEMONSTRATION WORKSPACE  •  FICTIONAL DATA  •  OPEN THE IMAGE FOR A CLOSER LOOK", font=font(16, True), fill="#94a3b8")
        out.parent.mkdir(parents=True, exist_ok=True)
        im.save(out, "PNG", optimize=True)


def placeholder_image(out: Path, title: str) -> None:
    im, d = base_canvas(1600, 1100, title, "Annotated product guide")
    d.rounded_rectangle((70, 190, 1530, 960), radius=24, fill="#f8fafc", outline="#6366f1", width=3)
    d.text((110, 240), "Verified product capture is being inserted.", font=font(34, True), fill=INK)
    d.text((110, 300), "This temporary build image is replaced before release.", font=font(23), fill=MUTED)
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "PNG", optimize=True)


def render_slide(spec: dict, slide: dict, index: int, shots: Path, manifest: dict, out: Path) -> None:
    source = shots / slide["shot"]
    if not source.exists():
        raise FileNotFoundError(source)
    meta = manifest.get(source.name, {})
    im, d = base_canvas(1280, 720, slide["title"], f"Step {index + 1} of {len(spec['slides'])}")
    with Image.open(source) as raw:
        raw = raw.convert("RGB")
        selectors = slide.get("selectors", [])
        missing = [selector for selector in selectors if not target(meta, selector)]
        if missing:
            raise ValueError(f"Missing slide targets for {source.name}: {', '.join(missing)}")
        box = crop_box(raw, meta, selectors, 45)
        crop = raw.crop(box)
        sx = raw.width / max(1, meta.get("width", raw.width))
        sy = raw.height / max(1, meta.get("height", raw.height))
        area = (28, 165, 882, 652)
        fitted = ImageOps.contain(crop, (area[2] - area[0], area[3] - area[1]), Image.Resampling.LANCZOS)
        scale = fitted.width / crop.width
        ox = area[0] + (area[2] - area[0] - fitted.width) // 2
        oy = area[1] + (area[3] - area[1] - fitted.height) // 2
        d.rounded_rectangle((18, 155, 892, 662), radius=16, fill="#fff", outline="#475569", width=2)
        im.paste(fitted, (ox, oy))
        for i, selector in enumerate(selectors):
            t = target(meta, selector)
            if not t:
                continue
            color = COLORS[i % len(COLORS)]
            x0 = (t["x"] * sx - box[0]) * scale + ox
            y0 = (t["y"] * sy - box[1]) * scale + oy
            x1 = ((t["x"] + t["width"]) * sx - box[0]) * scale + ox
            y1 = ((t["y"] + t["height"]) * sy - box[1]) * scale + oy
            x0, y0 = max(area[0], x0), max(area[1], y0)
            x1, y1 = min(area[2], x1), min(area[3], y1)
            if x1 > x0 and y1 > y0:
                d.rounded_rectangle(tuple(round(v) for v in (x0, y0, x1, y1)), radius=9, outline=color, width=4)
    d.rounded_rectangle((910, 155, 1252, 662), radius=16, fill="#111c33", outline="#334155", width=2)
    d.text((934, 180), "IN THIS STEP", font=font(15, True), fill="#a5b4fc")
    for i, bullet in enumerate(slide.get("bullets", [])):
        y = 230 + i * 112
        d.ellipse((934, y, 966, y + 32), fill=COLORS[i % len(COLORS)])
        d.text((943, y + 5), str(i + 1), font=font(15, True), fill="white")
        for j, line in enumerate(wrap(d, bullet, font(19, True), 260)[:3]):
            d.text((982, y - 2 + j * 27), line, font=font(19, True), fill="white")
    d.rounded_rectangle((910, 584, 1252, 642), radius=12, fill="#134e4a")
    d.text((930, 600), "FICTIONAL DEMONSTRATION DATA", font=font(14, True), fill="#99f6e4")
    d.text((28, 682), "BIDFOLD HELP CENTRE  •  NARRATED & CAPTIONED  •  NO PRODUCTION CUSTOMER DATA", font=font(14, True), fill="#94a3b8")
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "PNG", optimize=True)


def vtt_time(seconds: float) -> str:
    ms = max(0, round(seconds * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def write_vtt(path: Path, slides: list[dict], total: float) -> None:
    weights = [max(1, len(s["narration"].split())) for s in slides]
    sum_weights = sum(weights)
    lines = ["WEBVTT", ""]
    start = 0.0
    for i, (slide, weight) in enumerate(zip(slides, weights), 1):
        end = total if i == len(slides) else start + total * weight / sum_weights
        wrapped = textwrap.wrap(slide["narration"], width=46, break_long_words=False, break_on_hyphens=False)
        lines += [str(i), f"{vtt_time(start)} --> {vtt_time(end)}", "\n".join(wrapped), ""]
        start = end
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines), encoding="utf-8")


def encode_video(key: str, spec: dict, shots: Path, manifest: dict, audio_dir: Path, build: Path) -> dict:
    audio = audio_dir / spec["audio"]
    if not audio.exists():
        raise FileNotFoundError(f"Narration audio missing: {audio}")
    total = duration(audio)
    if total < 20:
        raise RuntimeError(f"Narration too short for a real walkthrough: {audio} ({total:.2f}s)")
    slide_dir = build / key
    slide_dir.mkdir(parents=True, exist_ok=True)
    slides = []
    weights = []
    for i, slide in enumerate(spec["slides"]):
        out = slide_dir / f"slide-{i + 1:02d}.png"
        render_slide(spec, slide, i, shots, manifest, out)
        slides.append(out)
        weights.append(max(1, len(slide["narration"].split())))
    concat = slide_dir / "concat.txt"
    sum_weights = sum(weights)
    lines = []
    for slide, weight in zip(slides, weights):
        lines += [f"file '{slide}'", f"duration {total * weight / sum_weights:.3f}"]
    lines.append(f"file '{slides[-1]}'")
    concat.write_text("\n".join(lines) + "\n", encoding="utf-8")
    output = VIDEOS_OUT / spec["output"]
    output.parent.mkdir(parents=True, exist_ok=True)
    run([ffmpeg(), "-y", "-f", "concat", "-safe", "0", "-i", str(concat), "-i", str(audio), "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "6", "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-ar", "24000", "-t", f"{total:.3f}", "-movflags", "+faststart", str(output)])
    actual = duration(output)
    if abs(actual - total) > 2.0:
        raise RuntimeError(f"Audio/video duration mismatch for {key}: audio {total:.2f}s, video {actual:.2f}s")
    vtt = output.with_suffix(".vtt")
    write_vtt(vtt, spec["slides"], actual)
    poster = SHOTS_OUT / spec["poster"]
    shutil.copyfile(slides[0], poster)
    return {"id": key, "title": spec["title"], "description": spec["description"], "file": output.name, "captions": vtt.name, "poster": "/guides/shots/" + poster.name, "duration_seconds": round(actual, 3), "size_bytes": output.stat().st_size, "sha256": hashlib.sha256(output.read_bytes()).hexdigest(), "narration_sha256": hashlib.sha256(narration(spec).encode()).hexdigest(), "slides": len(slides)}


def placeholder_videos(all_specs: dict) -> None:
    VIDEOS_OUT.mkdir(parents=True, exist_ok=True)
    for key, spec in all_specs.items():
        output = VIDEOS_OUT / spec["output"]
        run([ffmpeg(), "-y", "-f", "lavfi", "-i", "color=c=0x0d1426:s=1280x720:d=1:r=6", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(output)])
        write_vtt(output.with_suffix(".vtt"), spec["slides"], max(5, len(spec["slides"]) * 5))


def validate(all_specs: dict) -> None:
    manifest_path = VIDEOS_OUT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert len(manifest["videos"]) == len(all_specs) == 4
    for key, spec in all_specs.items():
        text = narration(spec).lower()
        assert "demonstration" in text or "fictional" in text, key + " lacks a demonstration-data disclaimer"
    def seconds(stamp: str) -> float:
        hours, minutes, secs = stamp.split(":")
        return int(hours) * 3600 + int(minutes) * 60 + float(secs)
    for item in manifest["videos"]:
        spec = all_specs[item["id"]]
        video = VIDEOS_OUT / item["file"]
        assert video.exists() and item["duration_seconds"] >= 20, item["file"]
        assert item["size_bytes"] > 50_000, item["file"]
        assert hashlib.sha256(video.read_bytes()).hexdigest() == item["sha256"]
        assert hashlib.sha256(narration(spec).encode()).hexdigest() == item["narration_sha256"], item["file"]
        assert abs(duration(video) - item["duration_seconds"]) < 0.02, item["file"] + " duration differs from manifest"
        assert (ASSETS / item["poster"].lstrip("/")).is_file(), item["file"] + " poster is missing"
        captions = video.with_suffix(".vtt")
        assert captions.is_file(), item["file"] + " captions are missing"
        blocks = captions.read_text(encoding="utf-8").strip().split("\n\n")
        assert blocks[0] == "WEBVTT" and len(blocks) == len(spec["slides"]) + 1, item["file"] + " cue count differs from slides"
        previous = 0.0
        for index, (block, slide) in enumerate(zip(blocks[1:], spec["slides"]), 1):
            lines = block.splitlines()
            assert lines[0] == str(index), item["file"] + " cue numbering is not sequential"
            start_text, end_text = lines[1].split(" --> ")
            start, end = seconds(start_text), seconds(end_text)
            assert start >= previous - 0.002 and end > start, item["file"] + " cue timing is not monotonic"
            actual_text = " ".join(" ".join(lines[2:]).split())
            expected_text = " ".join(slide["narration"].split())
            assert actual_text == expected_text, item["file"] + f" cue {index} text differs from narration"
            previous = end
        assert abs(previous - item["duration_seconds"]) < 0.02, item["file"] + " final cue differs from duration"
        probe = subprocess.run([ffmpeg(), "-i", str(video)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, check=False).stderr
        assert "Video:" in probe and "Audio:" in probe, item["file"] + " lacks audio or video stream"
    print(json.dumps({"ok": True, "videos": len(manifest["videos"]), "total_seconds": round(sum(v["duration_seconds"] for v in manifest["videos"]), 3)}, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["posters", "annotate", "placeholder", "video", "validate", "all"])
    parser.add_argument("--shots", type=Path, required=True)
    parser.add_argument("--audio-dir", type=Path)
    parser.add_argument("--build-dir", type=Path, default=ROOT.parent / "help-media-build")
    parser.add_argument("--allow-placeholders", action="store_true")
    args = parser.parse_args()
    all_specs = specs()
    manifest = load_manifest(args.shots)
    SHOTS_OUT.mkdir(parents=True, exist_ok=True)
    VIDEOS_OUT.mkdir(parents=True, exist_ok=True)
    if args.command in ("posters", "placeholder", "all"):
        for key, spec in all_specs.items():
            render_poster(spec, key, args.shots, manifest, SHOTS_OUT / spec["poster"])
    if args.command in ("annotate", "placeholder", "all"):
        strict = not args.allow_placeholders and args.command != "placeholder"
        for filename, config in ANNOTATIONS.items():
            out = SHOTS_OUT / filename
            try:
                if args.command == "placeholder" and not manifest:
                    raise ValueError("No capture manifest; using temporary images")
                render_annotation(out, config, args.shots, manifest, strict)
            except (FileNotFoundError, ValueError):
                if strict:
                    raise
                placeholder_image(out, config["title"])
    if args.command == "placeholder":
        placeholder_videos(all_specs)
    if args.command in ("video", "all"):
        if not args.audio_dir:
            parser.error("--audio-dir is required for narrated video builds")
        items = []
        for key, spec in all_specs.items():
            text = narration(spec)
            if len(text) > 1500:
                raise RuntimeError(f"Narration exceeds speech-tool limit for {key}: {len(text)}")
            print(f"Building {key}: {len(spec['slides'])} slides, {len(text)} narration characters")
            items.append(encode_video(key, spec, args.shots, manifest, args.audio_dir, args.build_dir))
        (VIDEOS_OUT / "manifest.json").write_text(json.dumps({"ok": True, "videos": items}, indent=2) + "\n", encoding="utf-8")
    if args.command in ("validate", "all"):
        validate(all_specs)


if __name__ == "__main__":
    main()
