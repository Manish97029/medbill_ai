import io, os, json, base64, re, datetime
from flask import Flask, request, send_file, jsonify, send_from_directory
from openpyxl import Workbook
from openpyxl.styles import Font
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.styles import getSampleStyleSheet

app = Flask(__name__, static_folder="static")
MODEL = os.environ.get("CLAUDE_MODEL", "claude-sonnet-5-5")

PROMPT = """This is a photo of an Indian pharmacy tax invoice, bill, medicine strip or prescription.
The photo may be rotated or sideways - read it in the correct orientation. Return ONLY JSON, no markdown:
{"party":"buyer name","supplier":"seller name","invoice_no":"","date":"",
"medicines":[{"name":"","hsn":"","pack":"15 S","tabs_per_strip":15,"batch":"","expiry":"MM/YY",
"mrp":0,"rate":0,"qty":0,"free":0,"cgst":2.5,"sgst":2.5,"disc":0}]}
Rules: one entry per product row. qty = billed quantity, free = free quantity. mrp = printed MRP of one pack (GST-inclusive).
rate = selling rate per pack before GST (0 if the document has no rate column, e.g. a plain medicine strip).
tabs_per_strip = number of tablets/capsules in one pack (from '15 S' = 15); use 1 for liquids/sprays/ML/GM packs.
cgst and sgst = percentages per row; if not printed use 6 and 6 for 12% GST. disc = discount % (0 if none).
Use "" or 0 when unreadable. Never guess numbers."""

def parse_json(text):
    m = re.search(r"\{.*\}", text, re.S)
    return json.loads(m.group(0)) if m else {"medicines": []}

def n(x): return float(x or 0)

def calc_line(i):
    pack = max(n(i.get("tabs_per_strip")), 1)
    qty, free, rate, mrp = n(i.get("qty")), n(i.get("free")), n(i.get("rate")), n(i.get("mrp"))
    cg, sg, dp = n(i.get("cgst")), n(i.get("sgst")), n(i.get("disc"))
    units = (qty + free) * pack
    if rate > 0:                                   # purchase invoice: rate is before GST, GST added on top
        gross = qty * rate; disc = gross * dp / 100; taxable = gross - disc
        c, s = taxable * cg / 100, taxable * sg / 100; total = taxable + c + s
    else:                                          # retail: MRP already includes GST
        gross = qty * mrp; disc = gross * dp / 100; total = gross - disc
        g = cg + sg; taxable = total / (1 + g / 100); tax = total - taxable
        c = tax * cg / g if g else 0; s = tax * sg / g if g else 0
    margin = (mrp - rate) / mrp * 100 if rate > 0 and mrp > 0 else 0
    r = lambda v: round(v + 1e-9, 2)
    return dict(units=units, gross=r(gross), disc=r(disc), taxable=r(taxable), cgst_amt=r(c), sgst_amt=r(s),
                total=r(total), mrp_value=r(qty * mrp), per_unit=r(total / units) if units else 0, margin=r(margin))

def calc_bill(items):
    lines = [{**i, **calc_line(i)} for i in items]
    tot = {k: round(sum(l[k] for l in lines), 2) for k in ["gross", "disc", "taxable", "cgst_amt", "sgst_amt", "total", "mrp_value"]}
    tot["grand"] = round(tot["total"]); tot["round_off"] = round(tot["grand"] - tot["total"], 2)
    return lines, tot

@app.get("/")
def home(): return send_from_directory("static", "index.html")

@app.get("/api/sample")
def sample(): return send_from_directory("sample", "sample_invoice.json")

@app.post("/api/extract")
def extract():
    import anthropic
    f = request.files["photo"]
    b64 = base64.b64encode(f.read()).decode()
    msg = anthropic.Anthropic().messages.create(model=MODEL, max_tokens=3000, messages=[{"role": "user", "content": [
        {"type": "image", "source": {"type": "base64", "media_type": f.mimetype or "image/jpeg", "data": b64}},
        {"type": "text", "text": PROMPT}]}])
    return jsonify(parse_json(msg.content[0].text))

HEAD = ["#", "Medicine", "HSN", "Pack", "Batch", "Exp", "Qty", "Free", "MRP", "Rate", "Disc%", "Taxable", "CGST", "SGST", "Total", "Margin%"]

@app.post("/api/bill/<fmt>")
def bill(fmt):
    d = request.get_json()
    lines, t = calc_bill(d["items"])
    meta = [f"Party: {d.get('party','')}", f"Supplier: {d.get('supplier','')}",
            f"Invoice: {d.get('invoice_no','')}", f"Date: {d.get('date','') or datetime.date.today():%d-%m-%Y}" if not d.get('date') else f"Date: {d['date']}"]
    rows = [[k + 1, l["name"], l.get("hsn", ""), l.get("pack", ""), l.get("batch", ""), l.get("expiry", ""), l["qty"], l.get("free", 0),
             l["mrp"], l.get("rate", 0), l.get("disc", 0), l["taxable"], l["cgst_amt"], l["sgst_amt"], l["total"], l["margin"]]
            for k, l in enumerate(lines)]
    foot = [["", "TOTAL", "", "", "", "", "", "", "", "", t["disc"], t["taxable"], t["cgst_amt"], t["sgst_amt"], t["total"], ""],
            ["", "Round off", "", "", "", "", "", "", "", "", "", "", "", "", t["round_off"], ""],
            ["", "GRAND TOTAL", "", "", "", "", "", "", "", "", "", "", "", "", t["grand"], ""]]
    buf = io.BytesIO()
    if fmt == "xlsx":
        wb = Workbook(); ws = wb.active; ws.title = "Bill"
        ws.append(["Medicine Bill / Invoice Calculation"]); ws["A1"].font = Font(bold=True, size=14)
        for m in meta: ws.append([m])
        ws.append([]); ws.append(HEAD)
        for c in ws[ws.max_row]: c.font = Font(bold=True)
        for r in rows: ws.append(r)
        for r in foot: ws.append(r); [setattr(c, "font", Font(bold=True)) for c in ws[ws.max_row]]
        ws.column_dimensions["B"].width = 28
        wb.save(buf); name, mime = "bill.xlsx", None
    else:
        doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=20, rightMargin=20, topMargin=24)
        st = getSampleStyleSheet()
        w = [18, 140, 50, 34, 60, 34, 24, 26, 40, 40, 32, 48, 38, 38, 48, 40]
        tb = Table([HEAD] + rows + foot, colWidths=w, repeatRows=1)
        tb.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0a7d5a")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                                ("FONTSIZE", (0, 0), (-1, -1), 7), ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                                ("FONTNAME", (0, -3), (-1, -1), "Helvetica-Bold"), ("ALIGN", (6, 0), (-1, -1), "RIGHT")]))
        doc.build([Paragraph("Medicine Bill / Invoice Calculation", st["Title"])] +
                  [Paragraph(m, st["Normal"]) for m in meta] + [Spacer(1, 10), tb])
        name, mime = "bill.pdf", "application/pdf"
    buf.seek(0)
    return send_file(buf, as_attachment=True, download_name=name, mimetype=mime)

if __name__ == "__main__":
    app.run(debug=True)
