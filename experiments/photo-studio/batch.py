"""Run locally with private input photos; no upload or external image API."""
import argparse
import hashlib
import time
from pathlib import Path
from PIL import Image, ImageOps, ImageDraw, ImageFilter
from rembg import remove, new_session

def compose(cut, dark=False):
    bounds=cut.getchannel("A").getbbox()
    if not bounds:
        raise ValueError("Empty segmentation")
    cut=cut.crop(bounds)
    cut.thumbnail((1400,850),Image.Resampling.LANCZOS)
    w,h=1600,1200
    bg=Image.new("RGBA",(w,h))
    draw=ImageDraw.Draw(bg)
    for y in range(h):
        v=int(45+40*y/h if dark else 250-45*y/h)
        draw.line((0,y,w,y),fill=(v,v,v,255))
    x=(w-cut.width)//2
    y=980-cut.height
    shadow=Image.new("RGBA",(w,h))
    ImageDraw.Draw(shadow).ellipse((x+cut.width*.08,940,x+cut.width*.92,1010),fill=(0,0,0,110))
    bg.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(24)))
    bg.alpha_composite(cut,(x,y))
    return bg.convert("RGB")

def main():
    p=argparse.ArgumentParser()
    p.add_argument("photos",nargs="+",type=Path)
    p.add_argument("--out",required=True,type=Path)
    p.add_argument("--model",default="u2net",choices=["u2net","birefnet-general"])
    a=p.parse_args()
    a.out.mkdir(parents=True,exist_ok=True)
    session=new_session(a.model)
    failures=0
    for path in a.photos:
        try:
            if path.stat().st_size>20*1024*1024:
                raise ValueError("File exceeds 20 MB")
            with Image.open(path) as src:
                if src.width*src.height>30_000_000:
                    raise ValueError("Image exceeds 30 MP")
                im=ImageOps.exif_transpose(src).convert("RGB")
            im.thumbnail((2400,2400))
            t=time.perf_counter()
            cut=remove(im,session=session).convert("RGBA")
            elapsed=time.perf_counter()-t
            key=path.stem+"-"+hashlib.sha256(path.read_bytes()).hexdigest()[:10]+"-"+a.model
            cut.getchannel("A").save(a.out/(key+"-mask.png"))
            for dark in (False,True):
                compose(cut,dark).save(a.out/(key+("-dark.jpg" if dark else "-white.jpg")),quality=94)
            print(f"{path.name}: segmentation {elapsed:.3f}s; review mask and both outputs")
        except Exception as exc:
            failures+=1
            print(f"{path.name}: FAILED: {exc}")
    return int(bool(failures))

if __name__=="__main__":
    raise SystemExit(main())
