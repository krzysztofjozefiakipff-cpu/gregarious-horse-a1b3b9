"""Vehicle matting, tire contacts and composition for the Studio UI and batch tool."""

from pathlib import Path
from threading import Lock

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from scipy import ndimage, signal

MODEL = "birefnet-general-lite"
INFERENCE_LOCK = Lock()
STUDIO_SIZE = (1600, 1200)


def create_session(name=MODEL):
    import onnxruntime as ort
    ort.disable_telemetry_events()
    from rembg.sessions import sessions_class
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    session_class = next((cls for cls in sessions_class if cls.name() == name), None)
    if session_class is None:
        raise ValueError(f"Nieznany model segmentacji: {name}")
    return session_class(name, options, ["CPUExecutionProvider"])


def cut_vehicle(original, session):
    with INFERENCE_LOCK:
        mask = session.predict(original)[0]
    alpha = np.asarray(mask, dtype=np.float32) / 255
    labels, count = ndimage.label(alpha >= 0.13)
    if not count:
        raise ValueError("Nie wykryto pojazdu.")
    areas = np.bincount(labels.ravel())
    areas[0] = 0
    alpha = np.clip((alpha - 0.13) / 0.74, 0, 1)
    mask = Image.fromarray(np.uint8(np.where(labels == areas.argmax(), alpha, 0) * 255))
    cut = original.convert("RGBA")
    cut.putalpha(mask)
    return cut


def visible_bounds(cut):
    return cut.getchannel("A").point(lambda value: 255 if value >= 32 else 0).getbbox()


def detect_contacts(cut, view):
    """Return left-to-right points relative to the cropped vehicle."""
    if view == "straight":
        return ()
    opaque = np.asarray(cut.getchannel("A")) >= 145
    height, width = opaque.shape
    bottom = np.where(opaque.any(axis=0), height-1-np.argmax(opaque[::-1],axis=0), 0)
    profile = ndimage.gaussian_filter1d(bottom.astype(float), max(1, width * .006))
    peaks, properties = signal.find_peaks(
        profile, prominence=height * .010, height=height * .55,
        distance=max(1, round(width * .12)),
    )
    if not len(peaks):
        return ()
    prominence = properties["prominences"]
    first = int(prominence.argmax())
    near = int(peaks[first])
    other = np.flatnonzero(np.arange(len(peaks)) != first)
    if view == "angled":
        # The farther tire is typically higher in the frame than bumper peaks.
        higher = other[profile[near] - profile[peaks[other]] >= height * .14]
        if len(higher):
            other = higher
        else:
            other = other[(abs(peaks[other] - near) >= width * .35)
                          & (prominence[other] >= height * .035)]
    else:
        other = other[(abs(peaks[other] - near) >= width * .28)
                      & (prominence[other] >= height * .025)]
    selected = [near]
    if len(other):
        selected.append(int(peaks[other[prominence[other].argmax()]]))
    return tuple((x / max(1, width-1), int(bottom[x]) / max(1, height-1))
                 for x in sorted(selected))


def annotate_contacts(cut, contacts):
    source = cut.copy()
    source.thumbnail((760, 500), Image.Resampling.LANCZOS)
    preview = Image.new("RGBA", source.size, (85, 88, 98, 255))
    preview.alpha_composite(source)
    draw = ImageDraw.Draw(preview)
    for index, (x, y) in enumerate(contacts, 1):
        cx = round(x * (preview.width-1))
        cy = round(y * (preview.height-1))
        draw.ellipse((cx-8, cy-8, cx+8, cy+8), fill="#ffb02e", outline="#181c24", width=2)
        draw.text((cx+11, max(0, cy-16)), str(index), fill="white", stroke_width=2, stroke_fill="#181c24")
    return preview.convert("RGB")


def background(style):
    if style == "CARVAMO":
        path = Path(__file__).with_name("showroom.png")
        with Image.open(path) as source:
            return source.convert("RGBA"), .675
    width, height = STUDIO_SIZE
    canvas = Image.new("RGBA", STUDIO_SIZE)
    draw = ImageDraw.Draw(canvas)
    for y in range(height):
        t = y / (height-1)
        level = round(32+22*t if style == "Dark Premium" else 252-29*t)
        draw.line((0,y,width,y), fill=(level, level+1, level+2, 255))
    return canvas, .65


def compose(cut, style, view, contacts):
    canvas, floor_ratio = background(style)
    width, height = canvas.size
    floor = round(height * floor_ratio)
    # With one or no detected tires, keep the shadow conservative until corrected.
    references = contacts or ((.50, .98),)
    min_y = min(y for _,y in references)
    max_y = max(y for _,y in references)
    max_scale = min(width * .85 / cut.width, height * .68 / cut.height, 1.5)
    roof = round(height * (.295 if style == "CARVAMO" else .095))
    max_scale = min(max_scale, (height - roof - height*.035) / cut.height)
    floor_y = floor + round(height*.055)
    if min_y < 1:
        max_scale = min(max_scale, (height*.965-floor_y) / max(1, (1-min_y)*cut.height))
    car = cut.resize((max(1,round(cut.width*max_scale)),max(1,round(cut.height*max_scale))),
                     Image.Resampling.LANCZOS)
    cw,ch = car.size
    x = (width-cw)//2
    y = round(max(roof, height*.87-max_y*ch, floor_y-min_y*ch))
    y = min(y,height-ch-round(height*.035))
    points = [(x+round(px*(cw-1)), y+round(py*(ch-1))) for px,py in contacts]
    diffuse = Image.new("L", canvas.size)
    draw = ImageDraw.Draw(diffuse)
    if len(points) == 2:
        left,right = points
        far,near = sorted(points,key=lambda point: point[1])
        if view == "angled" and near[1]-far[1] > ch*.10:
            direction = 1 if far[0] < near[0] else -1
            inset = round(cw*.49) * direction
            spread = round(ch*.05)
            draw.polygon([far,near,(near[0]+inset,near[1]+spread//3),
                          (far[0]+inset,far[1]-spread)], fill=150)
        else:
            draw.polygon([(left[0]-cw*.08,left[1]-ch*.06),(right[0]+cw*.08,right[1]-ch*.06),
                          (right[0]+cw*.08,right[1]+ch*.029),(left[0]-cw*.08,left[1]+ch*.029)],fill=145)
    else:
        base_y = max(floor, y+ch-round(ch*.02))
        draw.ellipse((x+cw*.12,base_y-ch*.045,x+cw*.88,base_y+ch*.045),
                     fill=100 if view == "straight" else 55)
    diffuse = diffuse.filter(ImageFilter.GaussianBlur(max(9,round(width*.012))))
    tight = Image.new("L", canvas.size)
    draw = ImageDraw.Draw(tight)
    for cx,cy in points:
        radius = max(10,round(cw*.028))
        draw.ellipse((cx-radius,cy-5,cx+radius,cy+13),fill=215)
    tight = tight.filter(ImageFilter.GaussianBlur(max(3,round(width*.0025))))
    floor_mask = Image.new("L",canvas.size)
    ImageDraw.Draw(floor_mask).rectangle((0,floor,width,height),fill=255)
    shadow = Image.new("RGBA",canvas.size)
    shadow.putalpha(ImageChops.multiply(ImageChops.lighter(diffuse,tight),floor_mask))
    canvas.alpha_composite(shadow)
    canvas.alpha_composite(car,(x,y))
    return canvas.convert("RGB")
