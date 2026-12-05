"""Render original photos locally with the same compositor as the Studio UI."""

import argparse
import hashlib
import time
from pathlib import Path

from PIL import Image, ImageOps

from studio import MODEL, compose, create_session, cut_vehicle, detect_contacts, visible_bounds


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("photos", nargs="+", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--model", default=MODEL, choices=["u2net", "birefnet-general", MODEL])
    parser.add_argument("--view", default="angled", choices=["angled", "side", "straight"])
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    session = create_session(args.model)
    failures = 0
    for path in args.photos:
        try:
            if path.stat().st_size > 20*1024*1024:
                raise ValueError("File exceeds 20 MB")
            with Image.open(path) as src:
                if src.width*src.height > 30_000_000:
                    raise ValueError("Image exceeds 30 MP")
                original = ImageOps.exif_transpose(src).convert("RGB")
            original.thumbnail((2400, 2400))
            started = time.monotonic()
            cut = cut_vehicle(original, session)
            bounds = visible_bounds(cut)
            if not bounds:
                raise ValueError("Empty segmentation")
            key = f"{path.stem}-{hashlib.sha256(path.read_bytes()).hexdigest()[:10]}-{args.model}"
            cut.getchannel("A").save(args.out / f"{key}-mask.png")
            cut = cut.crop(bounds)
            contacts = detect_contacts(cut, args.view)
            for style, suffix in (("Classic White", "white"), ("Dark Premium", "dark")):
                compose(cut, style, args.view, contacts).save(args.out / f"{key}-{suffix}.jpg", quality=94)
            print(f"{path.name}: {time.monotonic()-started:.1f}s, {len(contacts)} contact points")
        except (OSError, ValueError, RuntimeError) as exc:
            failures += 1
            print(f"{path.name}: FAILED: {exc}")
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(main())
