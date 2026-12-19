#!/usr/bin/env python3
"""Generates the blank docx, xlsx and pptx templates embedded by backend/internal/office.

Run once and commit the output: python3 scripts/gen-office-templates.py
The files are minimal valid OOXML packages (standard library only, fixed timestamps so the output is
reproducible). They are checked by a Go test for structure; open them in the editor to prove validity.
"""
import os
import zipfile

OUT = os.path.join(os.path.dirname(__file__), "..", "backend", "internal", "office", "templates")
XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
OD = "http://schemas.openxmlformats.org/officeDocument/2006"


def rels(items):
    body = "".join(f'<Relationship Id="{i}" Type="{t}" Target="{g}"/>' for i, t, g in items)
    return f'{XML}<Relationships xmlns="{REL}">{body}</Relationships>'


def content_types(defaults, overrides):
    d = "".join(f'<Default Extension="{e}" ContentType="{c}"/>' for e, c in defaults)
    o = "".join(f'<Override PartName="{p}" ContentType="{c}"/>' for p, c in overrides)
    return f'{XML}<Types xmlns="{CT}">{d}{o}</Types>'


def write(name, files):
    os.makedirs(OUT, exist_ok=True)
    with zipfile.ZipFile(os.path.join(OUT, name), "w", zipfile.ZIP_DEFLATED) as z:
        for path, data in files:
            info = zipfile.ZipInfo(path, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)


DEFAULT_XML = ("xml", "application/xml")
DEFAULT_RELS = ("rels", "application/vnd.openxmlformats-package.relationships+xml")

# --- docx ---
write("blank.docx", [
    ("[Content_Types].xml", content_types([DEFAULT_RELS, DEFAULT_XML], [
        ("/word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")])),
    ("_rels/.rels", rels([("rId1", f"{OD}/relationships/officeDocument", "word/document.xml")])),
    ("word/document.xml", f'{XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>'
        '</w:sectPr></w:body></w:document>'),
])

# --- xlsx ---
SS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
write("blank.xlsx", [
    ("[Content_Types].xml", content_types([DEFAULT_RELS, DEFAULT_XML], [
        ("/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"),
        ("/xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")])),
    ("_rels/.rels", rels([("rId1", f"{OD}/relationships/officeDocument", "xl/workbook.xml")])),
    ("xl/workbook.xml", f'{XML}<workbook xmlns="{SS}" xmlns:r="{NS_R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    ("xl/_rels/workbook.xml.rels", rels([("rId1", f"{OD}/relationships/worksheet", "worksheets/sheet1.xml")])),
    ("xl/worksheets/sheet1.xml", f'{XML}<worksheet xmlns="{SS}"><sheetData/></worksheet>'),
])

# --- pptx ---
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
P = "http://schemas.openxmlformats.org/presentationml/2006/main"
GROUP = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
         '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')
CLR = "".join(f'<a:{n}><a:srgbClr val="{v}"/></a:{n}>' for n, v in [
    ("dk2", "44546A"), ("lt2", "E7E6E6"), ("accent1", "4472C4"), ("accent2", "ED7D31"), ("accent3", "A5A5A5"),
    ("accent4", "FFC000"), ("accent5", "5B9BD5"), ("accent6", "70AD47"), ("hlink", "0563C1"), ("folHlink", "954F72")])
FILL = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
LN = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'
THEME = (f'{XML}<a:theme xmlns:a="{A}" name="Drift"><a:themeElements>'
         f'<a:clrScheme name="Drift"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>{CLR}</a:clrScheme>'
         '<a:fontScheme name="Drift"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
         '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
         f'<a:fmtScheme name="Drift"><a:fillStyleLst>{FILL*3}</a:fillStyleLst><a:lnStyleLst>{LN*3}</a:lnStyleLst>'
         f'<a:effectStyleLst>{"<a:effectStyle><a:effectLst/></a:effectStyle>"*3}</a:effectStyleLst>'
         f'<a:bgFillStyleLst>{FILL*3}</a:bgFillStyleLst></a:fmtScheme>'
         '</a:themeElements></a:theme>')
write("blank.pptx", [
    ("[Content_Types].xml", content_types([DEFAULT_RELS, DEFAULT_XML], [
        ("/ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"),
        ("/ppt/slideMasters/slideMaster1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"),
        ("/ppt/slideLayouts/slideLayout1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"),
        ("/ppt/slides/slide1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"),
        ("/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")])),
    ("_rels/.rels", rels([("rId1", f"{OD}/relationships/officeDocument", "ppt/presentation.xml")])),
    ("ppt/presentation.xml", f'{XML}<p:presentation xmlns:a="{A}" xmlns:r="{NS_R}" xmlns:p="{P}">'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        '<p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>'
        '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'),
    ("ppt/_rels/presentation.xml.rels", rels([
        ("rId1", f"{OD}/relationships/slideMaster", "slideMasters/slideMaster1.xml"),
        ("rId2", f"{OD}/relationships/slide", "slides/slide1.xml"),
        ("rId3", f"{OD}/relationships/theme", "theme/theme1.xml")])),
    ("ppt/slideMasters/slideMaster1.xml", f'{XML}<p:sldMaster xmlns:a="{A}" xmlns:r="{NS_R}" xmlns:p="{P}">'
        f'<p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld>'
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
        'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'),
    ("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([
        ("rId1", f"{OD}/relationships/slideLayout", "../slideLayouts/slideLayout1.xml"),
        ("rId2", f"{OD}/relationships/theme", "../theme/theme1.xml")])),
    ("ppt/slideLayouts/slideLayout1.xml", f'{XML}<p:sldLayout xmlns:a="{A}" xmlns:r="{NS_R}" xmlns:p="{P}" type="blank">'
        f'<p:cSld name="Blank"><p:spTree>{GROUP}</p:spTree></p:cSld></p:sldLayout>'),
    ("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([("rId1", f"{OD}/relationships/slideMaster", "../slideMasters/slideMaster1.xml")])),
    ("ppt/slides/slide1.xml", f'{XML}<p:sld xmlns:a="{A}" xmlns:r="{NS_R}" xmlns:p="{P}"><p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld></p:sld>'),
    ("ppt/slides/_rels/slide1.xml.rels", rels([("rId1", f"{OD}/relationships/slideLayout", "../slideLayouts/slideLayout1.xml")])),
    ("ppt/theme/theme1.xml", THEME),
])
