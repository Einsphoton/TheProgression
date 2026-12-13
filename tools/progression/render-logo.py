"""Build the app logo and platform icons. Requires Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw

desktop = Path(__file__).resolve().parents[2] / "apps/desktop"
size = 1024
mask = Image.new("L", (size, size))
ImageDraw.Draw(mask).rounded_rectangle((24, 24, 999, 999), 224, fill=255)
background = Image.new("RGBA", (size, size))
for y in range(size):
    ratio = y / (size - 1)
    color = tuple(round(top + (bottom - top) * ratio)
                  for top, bottom in zip((36, 44, 57), (12, 18, 29)))
    ImageDraw.Draw(background).line((0, y, size, y), fill=color + (255,))
background.putalpha(mask)

draw = ImageDraw.Draw(background)
draw.rounded_rectangle((25, 25, 998, 998), 223, outline="#3D4D61", width=6)
for x in (256, 512, 768):
    draw.line((x, 180, x, 844), fill="#293549", width=6)
for y in (256, 512, 768):
    draw.line((180, y, 844, y), fill="#293549", width=6)

# Three ascending piano-roll notes form a chord progression.
for x, y, color in ((204, 676, "#749FFA"), (382, 456, "#95BDFF"), (560, 236, "#C7F36B")):
    draw.rounded_rectangle((x, y, x + 260, y + 112), 32, fill=color)
    draw.rounded_rectangle((x + 22, y + 24, x + 36, y + 88), 7, fill="#233850")

resources = desktop / "resources/progression"
background.save(resources / "icon.png", optimize=True)
background.save(resources / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
background.save(resources / "icon.icns")
background.resize((256, 256), Image.Resampling.LANCZOS).save(
    desktop / "src/renderer/src/brand/logo.png", optimize=True
)
