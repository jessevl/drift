#!/bin/sh
# generate.sh — Rebuilds the HEIC edge-case fixtures next to this script with libheif's heif-enc, in a throwaway Debian
# container (nothing is installed on the host). The fixtures are tiny and committed; the thumbs tests read them.
#
#   c=$(docker create debian:trixie-slim sh /generate.sh) && docker cp generate.sh $c:/generate.sh && docker start -a $c
#   docker cp $c:/out/. .   &&   docker rm $c
#
# What each file is (see heic_edge_test.go for what Drift must do with it):
#   alpha.heic     64x48, RGBA: opaque disc on a transparent background (alpha is an auxiliary image).
#   hdr10.heic     64x48, 10-bit from a 16-bit PNG, BT.2020 primaries with the PQ transfer function.
#   depth.heic     64x48 with a depth map: the alpha auxiliary image, its URN patched from ...auxid:1 to ...auxid:2
#                  (the HEVC depth URN, same length, so no offset in the file moves). heif-enc cannot write depth.
#   sequence.heic  64x48, three frames written as an image sequence (heif-enc --sequence).
#   portrait.heic  64x48 sensor pixels with EXIF orientation 6 (turn 90 degrees clockwise): shown upright it is 48x64.
#                  heif-enc stores that as an irot transform. The sensor's top-left corner is red, the rest blue.
# The HDR and colour fixtures (heic_hdr_test.go) are 64x48 in four 16-pixel columns, top half and bottom half:
#   pq.heic        10-bit BT.2020 PQ with clli 1000,400. Top: grey at 0, 100, 203 and 1000 cd/m2. Bottom: BT.2020 red
#                  and green at 100 cd/m2, blue at 50, grey at 4000 (past the stated peak).
#   pq.avif        the same picture as AVIF (10-bit, cicp 9/16/9).
#   hlg.heic       10-bit BT.2020 HLG. Top: grey signal 0, 0.25, 0.75 (reference white) and 1.0. Bottom: red, green and
#                  blue at signal 0.6, grey 0.5.
#   p3.heic        8-bit with a Display P3 ICC profile. Top: P3 grey 128, P3 (200,120,80), P3 red, P3 green. Bottom:
#                  P3 (40,90,200), white, black, P3 (90,160,60).
#   p3.jpg         the same picture as a JPEG with the same profile and a second JPEG after it, the way an Ultra HDR
#                  JPEG carries its gain map (only the first, SDR, image is the photo).
#   grid.heic      128x96 in 64-pixel tiles (a 2x2 grid with a cropped bottom row): red, green, blue, white quadrants.
#   oriented.avif  64x48 sensor pixels, red top-left corner on blue, cropped to 60x44 at (2,2) and stored with irot 1
#                  and imir 1: shown it is 44x60.
set -eu
export OUT="${OUT:-/out}"
mkdir -p "$OUT"
if ! command -v avifenc >/dev/null; then
  apt-get update -qq >/dev/null
  apt-get install -y -qq libheif-examples libheif-plugin-x265 libavif-bin python3-pil python3-numpy imagemagick >/dev/null 2>&1
fi
work=$(mktemp -d)
cd "$work"

python3 - <<'PY'
from PIL import Image, ImageDraw
w, h = 64, 48
img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.ellipse((8, 4, 56, 44), fill=(220, 60, 40, 255))
img.save("alpha.png")
for i, colour in enumerate([(200, 40, 40), (40, 200, 40), (40, 40, 200)], start=1):
    Image.new("RGB", (w, h), colour).save("frame%d.png" % i)
sensor = Image.new("RGB", (w, h), (0, 0, 255))
ImageDraw.Draw(sensor).rectangle((0, 0, 15, 11), fill=(255, 0, 0))
exif = Image.Exif()
exif[0x0112] = 6
sensor.save("portrait.jpg", exif=exif, quality=95)
PY
convert -size 64x48 gradient:'#000000-#ffffff' -depth 16 PNG48:hdr16.png

heif-enc -q 90 alpha.png -o "$OUT/"alpha.heic
heif-enc -q 90 alpha.png -o depth.heic
python3 - <<'PY'
import os
data = bytearray(open("depth.heic", "rb").read())
at = data.find(b"urn:mpeg:hevc:2015:auxid:1")
assert at > 0, "no HEVC alpha auxiliary image found"
data[at + len(b"urn:mpeg:hevc:2015:auxid:")] = ord("2")
open("%s/depth.heic" % os.environ["OUT"], "wb").write(data)
PY
heif-enc -q 90 -b 10 --colour_primaries 9 --transfer_characteristic 16 --matrix_coefficients 9 hdr16.png -o "$OUT/"hdr10.heic
heif-enc -q 90 --sequence frame1.png frame2.png frame3.png -o "$OUT/"sequence.heic
heif-enc -q 90 portrait.jpg -o "$OUT/"portrait.heic

python3 - <<'PY'
import struct, numpy as np
from PIL import Image
w, h = 64, 48
def pq(nits):
    m1, m2, c1, c2, c3 = 2610/16384, 2523/4096*128, 3424/4096, 2413/4096*32, 2392/4096*32
    y = (nits / 10000) ** m1
    return ((c1 + c2 * y) / (1 + c3 * y)) ** m2
def raw16(cells, name):  # cells: 2 rows x 4 columns of (r, g, b) signal values in [0, 1]
    a = np.zeros((h, w, 3))
    for r, row in enumerate(cells):
        for c, v in enumerate(row):
            a[r*24:(r+1)*24, c*16:(c+1)*16] = v
    open(name, "wb").write((np.clip(a, 0, 1) * 65535 + 0.5).astype(">u2").tobytes())
g = lambda v: (v, v, v)
raw16([[g(0), g(pq(100)), g(pq(203)), g(pq(1000))],
       [(pq(100), 0, 0), (0, pq(100), 0), (0, 0, pq(50)), g(pq(4000))]], "pq.raw")
raw16([[g(0), g(0.25), g(0.75), g(1.0)], [(0.6, 0, 0), (0, 0.6, 0), (0, 0, 0.6), g(0.5)]], "hlg.raw")

# A Display P3 ICC profile (v2, matrix/TRC): P3 primaries, D65 white adapted to the D50 connection space, sRGB curve.
def xyz(x, y): return np.array([x / y, 1, (1 - x - y) / y])
prim = [xyz(0.680, 0.320), xyz(0.265, 0.690), xyz(0.150, 0.060)]
M = np.array(prim).T
M = M * np.linalg.solve(M, xyz(0.3127, 0.3290))
B = np.array([[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]])
s, d = B @ xyz(0.3127, 0.3290), B @ xyz(0.3457, 0.3585)
M50 = np.linalg.inv(B) @ np.diag(d / s) @ B @ M
s15 = lambda v: struct.pack(">i", int(round(v * 65536)))
xyzt = lambda v: b"XYZ " + b"\0" * 4 + b"".join(s15(c) for c in v)
para = b"para" + b"\0" * 4 + struct.pack(">HH", 3, 0) + b"".join(s15(v) for v in (2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045))
desc = b"desc" + b"\0" * 4 + struct.pack(">I", 11) + b"Display P3\0" + b"\0" * 12 + b"\0" * 67
tags = [(b"desc", desc), (b"wtpt", xyzt(xyz(0.3457, 0.3585))), (b"rXYZ", xyzt(M50[:, 0])), (b"gXYZ", xyzt(M50[:, 1])),
        (b"bXYZ", xyzt(M50[:, 2])), (b"rTRC", para), (b"gTRC", para), (b"bTRC", para), (b"cprt", b"text\0\0\0\0CC0\0")]
off, table, body = 128 + 4 + 12 * len(tags), b"", b""
for sig, data in tags:
    data += b"\0" * (-len(data) % 4)
    table += sig + struct.pack(">II", off + len(body), len(data))
    body += data
size = off + len(body)
header = struct.pack(">I", size) + b"none" + struct.pack(">I", 0x02100000) + b"mntrRGB XYZ " + b"\0" * 12 + b"acsp" + b"\0" * 24 + b"\0" * 4 + s15(0.9642) + s15(1.0) + s15(0.8249) + b"\0" * 48
icc = header[:128].ljust(128, b"\0") + struct.pack(">I", len(tags)) + table + body
open("p3.icc", "wb").write(icc)
cells = [[g(128), (200, 120, 80), (255, 0, 0), (0, 255, 0)], [(40, 90, 200), g(255), g(0), (90, 160, 60)]]
a = np.zeros((h, w, 3), np.uint8)
for r, row in enumerate(cells):
    for c, v in enumerate(row):
        a[r*24:(r+1)*24, c*16:(c+1)*16] = v
Image.fromarray(a).save("p3.png", icc_profile=icc)
Image.fromarray(a).save("p3-base.jpg", icc_profile=icc, quality=95, subsampling=0)
Image.new("L", (16, 12), 200).save("gainmap.jpg", quality=90)
q = np.zeros((96, 128, 3), np.uint8)
q[:48, :64], q[:48, 64:], q[48:, :64], q[48:, 64:] = (220, 30, 30), (30, 200, 30), (30, 30, 220), (240, 240, 240)
Image.fromarray(q).save("grid.png")
sensor = Image.new("RGB", (w, h), (0, 0, 255))
sensor.paste((255, 0, 0), (0, 0, 16, 12))
sensor.save("sensor.png")
PY
convert -size 64x48 -depth 16 -endian MSB rgb:pq.raw PNG48:pq.png
convert -size 64x48 -depth 16 -endian MSB rgb:hlg.raw PNG48:hlg.png
heif-enc -q 95 -b 10 --colour_primaries 9 --transfer_characteristic 16 --matrix_coefficients 9 --clli 1000,400 pq.png -o "$OUT/"pq.heic
avifenc -q 95 -d 10 --cicp 9/16/9 --clli 1000,400 pq.png -o "$OUT/"pq.avif >/dev/null
heif-enc -q 95 -b 10 --colour_primaries 9 --transfer_characteristic 18 --matrix_coefficients 9 hlg.png -o "$OUT/"hlg.heic
heif-enc -q 95 p3.png -o "$OUT/"p3.heic
cat p3-base.jpg gainmap.jpg >"$OUT/"p3.jpg
heif-enc -q 90 --cut-tiles 64 grid.png -o "$OUT/"grid.heic
avifenc -q 95 --crop 2,2,60,44 --irot 1 --imir 1 sensor.png -o "$OUT/"oriented.avif >/dev/null

cd "$OUT" && for f in *.heic; do heif-info "$f"; done || true
