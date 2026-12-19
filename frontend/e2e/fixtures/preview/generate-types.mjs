/**
 * @file generate-types.mjs
 * @description Writes the fixtures of the common file types that need no external tool: code, minified JSON, a semicolon CSV, Markdown with task lists, footnotes and a relative image, and a transparent SVG, Office and OpenDocument files with and without an embedded thumbnail. Run it from this folder with `node generate-types.mjs`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as XLSX from "xlsx";
import { png, zip } from "./fixture-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name, data) => writeFileSync(join(here, name), data);

// 35b · text family
out(
  "code.rs",
  `// rust-fixture-marker
use std::collections::HashMap;

fn main() {
    let mut counts: HashMap<&str, u32> = HashMap::new();
    for word in "a b a".split(' ') {
        *counts.entry(word).or_insert(0) += 1;
    }
    println!("{:?}", counts);
}
`,
);
out(
  "minified.json",
  JSON.stringify({
    marker: "minified-json-fixture",
    items: Array.from({ length: 12 }, (_, i) => ({ id: i, name: `item-${i}`, tags: ["a", "b"] })),
  }),
);
out("semi.csv", "name;qty;note\nwidget;4;plain\nsprocket;12;\"has; a semicolon\"\ngear;7;ok\n");
out(
  "tasks.md",
  `# Tasks fixture

- [x] shipped item
- [ ] open item

A claim[^1] with a second note[^two].

![Pixel](image.png)

![Missing](nothing-here.png)

[^1]: First footnote text.
[^two]: Second footnote text.
`,
);
out(
  "alpha.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><circle cx="60" cy="40" r="28" fill="#6b5b95"/><!-- svg-source-marker --></svg>
`,
);

// 35c · Office outlines and embedded thumbnails
const photo = readFileSync(join(here, "photo.jpg"));
const picture = readFileSync(join(here, "image.png"));
const NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const sp = (ph, text) => `<p:sp><p:nvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const slide = (title, lines, extra = "") =>
  `<p:sld ${NS_P}><p:cSld><p:spTree>${sp('<p:ph type="title"/>', title)}${lines.map((l) => sp('<p:ph idx="1"/>', l)).join("")}${extra}</p:spTree></p:cSld></p:sld>`;
const contentTypes = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
const rels = (items) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;

function deck({ thumbnail }) {
  return zip([
    ["[Content_Types].xml", contentTypes],
    ["ppt/presentation.xml", `<p:presentation ${NS_P}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst></p:presentation>`],
    ["ppt/_rels/presentation.xml.rels", rels([["rId1", "slide", "slides/slide1.xml"], ["rId2", "slide", "slides/slide2.xml"], ["rId3", "slide", "slides/slide3.xml"]])],
    ["ppt/slides/slide1.xml", slide("Deck title slide", ["deck-fixture-marker", "Second point"], '<p:pic><p:blipFill><a:blip r:embed="rId5"/></p:blipFill></p:pic>')],
    ["ppt/slides/_rels/slide1.xml.rels", rels([["rId5", "image", "../media/image1.png"], ["rId6", "notesSlide", "../notesSlides/notesSlide1.xml"]])],
    ["ppt/media/image1.png", picture],
    ["ppt/notesSlides/notesSlide1.xml", `<p:notes ${NS_P}><p:cSld><p:spTree>${sp('<p:ph type="body" idx="1"/>', "speaker note text")}</p:spTree></p:cSld></p:notes>`],
    ["ppt/slides/slide2.xml", slide("Middle slide", ["Only text here"])],
    ["ppt/slides/slide3.xml", slide("Closing slide", ["Thanks"])],
    ...(thumbnail ? [["docProps/thumbnail.jpeg", photo]] : []),
  ]);
}
out("deck.pptx", deck({ thumbnail: true }));
out("plain.pptx", deck({ thumbnail: false }));

const NS_ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const odf = (mime, body, extra = []) =>
  zip([["mimetype", mime], ["content.xml", `<office:document-content ${NS_ODF}><office:automatic-styles><style:style style:name="T1"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles><office:body>${body}</office:body></office:document-content>`], ...extra]);

out(
  "letter.odt",
  odf(
    "application/vnd.oasis.opendocument.text",
    `<office:text><text:h text:outline-level="1">Letter heading</text:h><text:p>odt-fixture-marker with <text:span text:style-name="T1">bold words</text:span>.</text:p>` +
      `<text:list><text:list-item><text:p>First item</text:p></text:list-item><text:list-item><text:p>Second item</text:p></text:list-item></text:list>` +
      `<table:table><table:table-row><table:table-cell><text:p>cell-a</text:p></table:table-cell><table:table-cell><text:p>cell-b</text:p></table:table-cell></table:table-row></table:table>` +
      `<text:p><text:a xlink:href="https://example.com/">safe link</text:a> and <text:a xlink:href="javascript:window.__odtRan=true">script link</text:a></text:p>` +
      `<text:p><draw:frame><draw:image xlink:href="Pictures/inline.png"/></draw:frame></text:p></office:text>`,
    [["Pictures/inline.png", png(40, 24)], ["Thumbnails/thumbnail.png", png(128, 181, [232, 112, 95])]],
  ),
);
out(
  "talk.odp",
  odf(
    "application/vnd.oasis.opendocument.presentation",
    `<office:presentation><draw:page draw:name="one"><draw:frame presentation:class="title"><draw:text-box><text:p>Talk opening</text:p></draw:text-box></draw:frame>` +
      `<draw:frame presentation:class="outline"><draw:text-box><text:list><text:list-item><text:p>odp-fixture-marker</text:p></text:list-item></text:list></draw:text-box></draw:frame>` +
      `<presentation:notes><draw:frame presentation:class="notes"><draw:text-box><text:p>odp speaker note</text:p></draw:text-box></draw:frame></presentation:notes></draw:page>` +
      `<draw:page draw:name="two"><draw:frame presentation:class="title"><draw:text-box><text:p>Talk closing</text:p></draw:text-box></draw:frame></draw:page></office:presentation>`,
    [["Thumbnails/thumbnail.png", png(200, 112, [107, 91, 149])]],
  ),
);

// Word and Excel files that carry the thumbnail Office writes with "save preview".
out(
  "thumb.docx",
  zip([
    ["[Content_Types].xml", contentTypes],
    ["word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>docx-thumb-fixture</w:t></w:r></w:p></w:body></w:document>'],
    ["docProps/thumbnail.jpeg", photo],
  ]),
);
const sheetXml = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>xlsx-thumb-fixture</t></is></c></row></sheetData></worksheet>';
out(
  "thumb.xlsx",
  zip([
    ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ["_rels/.rels", rels([["rId1", "officeDocument", "xl/workbook.xml"]])],
    ["xl/workbook.xml", `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", rels([["rId1", "worksheet", "worksheets/sheet1.xml"]])],
    ["xl/worksheets/sheet1.xml", sheetXml],
    ["docProps/thumbnail.jpeg", photo],
  ]),
);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["name", "qty"], ["ods-cell-alpha", 3], ["gear", 5]]), "Sheet1");
out("sheet.ods", XLSX.write(book, { bookType: "ods", type: "buffer" }));

// 35d · camera raws. The files are synthetic: a TIFF container (like NEF, ARW, DNG) holding the camera facts and the JPEG preview of photo.jpg.
function tiffRaw({ withPreview, orientation = 1 }) {
  const ascii = (s) => Buffer.from(`${s}\0`);
  const rational = (n, d) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(n, 0);
    b.writeUInt32LE(d, 4);
    return b;
  };
  const ifd0Entries = 4 + (withPreview ? 2 : 0); // make, model, orientation, the Exif pointer, and the preview's offset and length
  const exifEntries = 5;
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + ifd0Entries * 12 + 4;
  const dataAt = exifAt + 2 + exifEntries * 12 + 4;
  const data = [];
  let dataSize = 0;
  const store = (buffer) => {
    const at = dataAt + dataSize;
    data.push(buffer);
    dataSize += buffer.length;
    return at;
  };
  const entry = (tag, type, count, value) => {
    const b = Buffer.alloc(12);
    b.writeUInt16LE(tag, 0);
    b.writeUInt16LE(type, 2);
    b.writeUInt32LE(count, 4);
    if (type === 3) b.writeUInt16LE(value, 8);
    else b.writeUInt32LE(value, 8);
    return b;
  };
  const textEntry = (tag, text) => entry(tag, 2, Buffer.byteLength(text) + 1, store(ascii(text)));
  const ifd = (entries) => {
    const head = Buffer.alloc(2);
    head.writeUInt16LE(entries.length);
    return Buffer.concat([head, ...entries, Buffer.alloc(4)]);
  };
  const exif = ifd([
    entry(0x829a, 5, 1, store(rational(1, 250))),
    entry(0x829d, 5, 1, store(rational(28, 10))),
    entry(0x8827, 3, 1, 400),
    entry(0x920a, 5, 1, store(rational(50, 1))),
    textEntry(0xa434, "Fixture 50mm f/2.8"),
  ]);
  const jpegAt = dataAt + dataSize + 400; // after the text and rationals stored below, with room to spare
  const ifd0 = ifd([
    textEntry(0x010f, "Fixture Co"),
    textEntry(0x0110, "Fixture Co Model One"),
    entry(0x0112, 3, 1, orientation),
    ...(withPreview ? [entry(0x0201, 4, 1, jpegAt), entry(0x0202, 4, 1, photo.length)] : []),
    entry(0x8769, 4, 1, exifAt),
  ]);
  const header = Buffer.from("II*\0\b\0\0\0", "latin1");
  const body = Buffer.concat([header, ifd0, exif, ...data]);
  if (!withPreview) return body;
  if (body.length > jpegAt) throw new Error("raw fixture layout overlaps the preview");
  return Buffer.concat([body, Buffer.alloc(jpegAt - body.length), photo]);
}
out("shot.nef", tiffRaw({ withPreview: true }));
out("nopreview.dng", tiffRaw({ withPreview: false }));

// 35e/35f · books, music and models
const chapter = (title, body) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
out(
  "story.epub",
  zip([
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    [
      "OEBPS/content.opf",
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">drift-fixture-book</dc:identifier><dc:title>Fixture Story</dc:title><dc:language>en</dc:language></metadata>` +
        `<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/></manifest>` +
        `<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    ],
    ["OEBPS/nav.xhtml", '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">First chapter</a></li><li><a href="ch2.xhtml">Second chapter</a></li></ol></nav></body></html>'],
    ["OEBPS/ch1.xhtml", chapter("First chapter", "<p>epub-chapter-one-marker. It was a quiet morning.</p><script>window.__epubRan = true; alert('epub-script');</script><img src=\"x\" onerror=\"alert('epub-onerror')\"/>")],
    ["OEBPS/ch2.xhtml", chapter("Second chapter", "<p>epub-chapter-two-marker. The story went on.</p>")],
    ["OEBPS/cover.png", png(200, 300, [232, 112, 95])],
  ]),
);

// A silent MP3 (MPEG-1 layer III frames of zeros decode as silence) with ID3v2 tags and a cover picture.
const frames = (n, header) => Buffer.concat(Array.from({ length: n }, () => Buffer.concat([header, Buffer.alloc(417 - header.length)])));
const id3Frame = (id, body) => {
  const head = Buffer.alloc(10);
  head.write(id, 0, "latin1");
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
};
const cover = png(300, 300, [107, 91, 149]);
const id3Body = Buffer.concat([
  id3Frame("TIT2", Buffer.concat([Buffer.from([0]), Buffer.from("Fixture Song")])),
  id3Frame("TPE1", Buffer.concat([Buffer.from([0]), Buffer.from("Fixture Band")])),
  id3Frame("TALB", Buffer.concat([Buffer.from([0]), Buffer.from("Fixture Album")])),
  id3Frame("TYER", Buffer.concat([Buffer.from([0]), Buffer.from("2021")])),
  id3Frame("APIC", Buffer.concat([Buffer.from([0]), Buffer.from("image/png\0"), Buffer.from([3, 0]), cover])),
]);
const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
out("song.mp3", Buffer.concat([Buffer.from("ID3\x03\x00\x00", "latin1"), syncsafe(id3Body.length), id3Body, frames(40, Buffer.from([0xff, 0xfb, 0x90, 0x00]))]));

// A silent FLAC (constant sub-frames) with Vorbis comments and a picture.
function crc(data, poly, width) {
  let value = 0;
  const top = 1 << (width - 1);
  const mask = (1 << width) - 1;
  for (const byte of data) {
    value ^= width === 16 ? byte << 8 : byte;
    for (let bit = 0; bit < 8; bit++) value = value & top ? ((value << 1) ^ poly) & mask : (value << 1) & mask;
  }
  return value;
}
function flac() {
  const block = (type, last, body) => Buffer.concat([Buffer.from([(last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]), body]);
  const info = Buffer.alloc(34);
  info.writeUInt16BE(256, 0);
  info.writeUInt16BE(256, 2);
  let packed = (8000n << 44n) | (0n << 41n) | (7n << 36n) | 8192n; // rate (20 bits), channels-1 (3), bits-1 (5), samples (36)
  for (let i = 0; i < 8; i++) info[10 + i] = Number((packed >> BigInt(56 - i * 8)) & 0xffn);
  packed = 0n;
  const text = (s) => {
    const b = Buffer.from(s);
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length);
    return Buffer.concat([len, b]);
  };
  const comments = ["TITLE=Fixture Lossless", "ARTIST=Fixture Band", "ALBUM=Fixture Album", "DATE=2022"];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(comments.length);
  const vorbis = Buffer.concat([text("drift"), count, ...comments.map(text)]);
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const picture = Buffer.concat([u32(3), u32(9), Buffer.from("image/png"), u32(0), u32(300), u32(300), u32(24), u32(0), u32(cover.length), cover]);
  const audio = [];
  for (let n = 0; n < 32; n++) {
    const header = Buffer.from([0xff, 0xf8, 0x64, 0x00, n, 255]); // sync, 8-bit block size, 8 kHz, mono, stream bit depth; frame number; 256 samples
    const withCrc = Buffer.concat([header, Buffer.from([crc(header, 0x07, 8)])]);
    const body = Buffer.concat([withCrc, Buffer.from([0x00, 0x00])]); // constant sub-frame of value 0
    const sum = Buffer.alloc(2);
    sum.writeUInt16BE(crc(body, 0x8005, 16));
    audio.push(body, sum);
  }
  return Buffer.concat([Buffer.from("fLaC"), block(0, false, info), block(4, false, vorbis), block(6, true, picture), ...audio]);
}
out("song.flac", flac());

// A minimal MP4 with a movie header and no tracks: the container and its duration are real, but no browser can play it.
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const mvhd = Buffer.alloc(100);
mvhd.writeUInt32BE(1000, 12); // timescale
mvhd.writeUInt32BE(3000, 16); // duration: 3 s
mvhd.writeUInt32BE(0x00010000, 20);
out("clip.mp4", Buffer.concat([box("ftyp", Buffer.from("isom"), Buffer.alloc(4), Buffer.from("isomiso2")), box("moov", box("mvhd", mvhd)), box("mdat", Buffer.alloc(64))]));

// A cube as a binary STL (20 mm) and as a 3MF with a thumbnail.
const cubeVertices = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
const cubeTriangles = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const stl = Buffer.alloc(84 + cubeTriangles.length * 50);
stl.write("drift fixture cube", 0);
stl.writeUInt32LE(cubeTriangles.length, 80);
cubeTriangles.forEach((tri, i) => {
  const at = 84 + i * 50;
  tri.forEach((v, j) => (cubeVertices[v] ?? []).forEach((c, k) => stl.writeFloatLE(c, at + 12 + j * 12 + k * 4)));
});
out("cube.stl", stl);
out(
  "cube.3mf",
  zip([
    ["[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="png" ContentType="image/png"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/><Relationship Target="/Metadata/thumbnail.png" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>'],
    [
      "3D/3dmodel.model",
      `<?xml version="1.0"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>${cubeVertices.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("")}</vertices><triangles>${cubeTriangles.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join("")}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`,
    ],
    ["Metadata/thumbnail.png", png(256, 256, [232, 112, 95])],
  ]),
);

// A zip whose entries are marked as encrypted (general purpose flag bit 0), so the viewer reports a password-protected archive.
const locked = zip([["secret/plan.txt", "locked content"]]);
for (let i = locked.indexOf("PK\x01\x02"); i !== -1; i = locked.indexOf("PK\x01\x02", i + 4)) locked[i + 8] |= 1;
out("locked.zip", locked);
