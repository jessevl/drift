/**
 * @file generate.mjs
 * @description Writes the preview fixtures that need no external tool: a PNG, an SVG with a script, a small PDF and a 200-page PDF (the text "needle-150" is on page 150), text, JSON, Markdown (one with an HTML payload), CSV, XLSX, DOCX, ZIP, CBZ, a WAV and two files nothing can play or render. Run it from this folder with `node generate.mjs`.
 *
 * Not produced here, committed as made once: `photo.jpg`, `image.gif` and `photo.heic` (macOS `sips` from `image.png`), `photo.webp` and `photo.avif` (the Go encoders in backend/go.mod), `clip.webm` (a one-second VP8 recording from Chromium's MediaRecorder).
 */
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as XLSX from "xlsx";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name, data) => writeFileSync(join(here, name), data);

/** A PNG: a gradient with a bar, `size` pixels square. */
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const at = y * (size * 4 + 1) + 1 + x * 4;
      const bar = y > size * 0.4 && y < size * 0.6;
      raw[at] = bar ? 232 : Math.round((x / size) * 200);
      raw[at + 1] = bar ? 112 : Math.round((y / size) * 200);
      raw[at + 2] = bar ? 95 : 180;
      raw[at + 3] = 255;
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A minimal zip writer (stored entries). */
function zip(entries) {
  const files = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(body), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    files.push(local, nameBytes, body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc32(body), 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(body.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, directory, end]);
}

/** A PDF with one line of text per page. `lines(n)` gives the text of page n. */
function pdf(pageCount, lines) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add("");
  const pages = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (let n = 1; n <= pageCount; n++) {
    const stream = `BT /F1 24 Tf 72 700 Td (${lines(n)}) Tj ET`;
    const content = add(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objects[pages - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${pageCount} >>`;
  let body = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** A 0.3 second 440 Hz tone as 8-bit mono WAV. */
function wav() {
  const rate = 8000;
  const samples = Buffer.alloc(Math.round(rate * 0.3));
  samples.forEach(
    (_, i) =>
      (samples[i] =
        128 + Math.round(60 * Math.sin((2 * Math.PI * 440 * i) / rate))),
  );
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

out("image.png", png(240));
out(
  "vector.svg",
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120"><script>window.__svgRan = true; alert("svg-xss");</script><rect width="200" height="120" fill="#e8705f"/><circle cx="100" cy="60" r="36" fill="#fff" onload="alert(\'svg-onload\')"/></svg>\n',
);
out(
  "small.pdf",
  pdf(2, (n) => `Small fixture page ${n}`),
);
out(
  "long.pdf",
  pdf(200, (n) =>
    n === 150
      ? "Page 150 holds the needle-150 marker"
      : `Filler text on page ${n}`,
  ),
);
out(
  "notes.txt",
  "Plain text fixture\nSecond line with the marker text-fixture-marker\n",
);
out(
  "data.json",
  JSON.stringify(
    { name: "json-fixture", items: [1, 2, 3], nested: { ok: true } },
    null,
    2,
  ) + "\n",
);
out(
  "readme.md",
  "# Markdown fixture\n\nSome **bold** text and a [link](https://example.com).\n\n- first\n- second\n",
);
out(
  "unsafe.md",
  '# Unsafe markdown\n\nSafe paragraph.\n\n<img src="x" onerror="window.__mdRan = true; alert(\'md-onerror\')">\n\n<script>window.__mdRan = true; alert("md-script")</script>\n\n[bad link](javascript:alert("md-link"))\n',
);
out(
  "table.csv",
  "name,qty,price\nwidget,4,2.50\ngadget,9,13.00\nsprocket,1,99.99\n",
);

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(
  book,
  XLSX.utils.aoa_to_sheet([
    ["item", "total"],
    ["xlsx-cell-alpha", 12],
    ["beta", 30],
  ]),
  "Budget",
);
XLSX.utils.book_append_sheet(
  book,
  XLSX.utils.aoa_to_sheet([["second"], ["sheet-two-cell"]]),
  "Second",
);
out("book.xlsx", XLSX.write(book, { type: "buffer", bookType: "xlsx" }));

out(
  "letter.docx",
  zip([
    [
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    [
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello from the docx-fixture</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
    ],
  ]),
);

out(
  "bundle.zip",
  zip([
    ["docs/", ""],
    ["docs/guide.txt", "guide"],
    ["docs/deep/readme.md", "# readme"],
    ["top.txt", "top level file"],
    ["archive-entry-marker.txt", "x".repeat(2048)],
  ]),
);
const page = (shade) => png(40 + shade * 20);
out(
  "comic.cbz",
  zip([
    ["page10.png", page(3)],
    ["page2.png", page(2)],
    ["page1.png", page(1)],
    ["notes.txt", "not a page"],
  ]),
);
out("tone.wav", wav());
out(
  "broken.mov",
  Buffer.from(
    "this is not video data, only text pretending to be a movie file\n".repeat(
      40,
    ),
  ),
);
out(
  "opaque.bin",
  Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 250, 251, 252, 253, 254, 255]),
);
