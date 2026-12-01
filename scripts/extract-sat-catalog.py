"""Extract public SAT CFDI catalogs; never processes customer documents."""
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, "node_modules/.cache/purchase-qa/python")
import xlrd

source = Path(sys.argv[1])
book = xlrd.open_workbook(source)
def date(value):
    return xlrd.xldate_as_datetime(value, book.datemode).date().isoformat() if isinstance(value, (int, float)) and value > 0 else None
def rows(sheet, pattern):
    result = []
    for i in range(sheet.nrows):
        row = sheet.row_values(i)
        code = str(int(row[0])) if isinstance(row[0], (int, float)) else str(row[0]).strip()
        if not re.fullmatch(pattern, code):
            continue
        entry = {"code": code, "name": str(row[1]).strip(), "physical": str(row[2]).strip().lower() in ("sí", "si"), "moral": str(row[3]).strip().lower() in ("sí", "si"), "from": date(row[4]), "until": date(row[5])}
        if len(row) > 6:
            entry["regimes"] = re.findall(r"\d{3}", str(row[6]))
        result.append(entry)
    return result
data = {"source": "http://omawww.sat.gob.mx/tramitesyservicios/Paginas/documentos/" + source.name, "downloaded": "2026-11-24", "sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "uses": rows(book.sheet_by_name("c_UsoCFDI"), r"[A-Z]{1,2}\d{2}"), "regimes": rows(book.sheet_by_name("c_RegimenFiscal"), r"\d{3}")}
target = Path("data/sat-cfdi.json")
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({"uses": len(data["uses"]), "regimes": len(data["regimes"])}))
