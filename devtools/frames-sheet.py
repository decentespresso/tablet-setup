#!/usr/bin/env python3
"""What the camera saw between two times, as one picture: frames/rHHMMSS.jpg from FROM to TO.
   python3 frames-sheet.py 092135 092310 out.jpg [DIR]
   python3 frames-sheet.py --sharp X Y W H FILE...   sharpness (edge variance) of that part of each frame,
                                                     to compare the focus values of camera.sh sweep
Needs Pillow."""
import os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageStat

if sys.argv[1] == "--sharp":
    x, y, w, h = map(int, sys.argv[2:6])
    for f in sys.argv[6:]:
        g = Image.open(f).convert("L").crop((x, y, x + w, y + h))
        print(f, round(ImageStat.Stat(g.filter(ImageFilter.FIND_EDGES)).var[0]), "mean", round(ImageStat.Stat(g).mean[0]))
    sys.exit()

a, b, out = sys.argv[1:4]
d = sys.argv[4] if len(sys.argv) > 4 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "frames")
fs = sorted(f for f in os.listdir(d) if f.startswith("r") and a <= f[1:7] <= b)
cols, w, h = 4, 480, 270
c = Image.new("RGB", (cols * w, max(1, (len(fs) + cols - 1) // cols) * h))
for i, f in enumerate(fs):
    im = Image.open(os.path.join(d, f)).resize((w, h)); ImageDraw.Draw(im).text((8, 8), f[1:7], fill=(255, 0, 0))
    c.paste(im, (w * (i % cols), h * (i // cols)))
c.save(out); print(len(fs), "frames ->", out)
