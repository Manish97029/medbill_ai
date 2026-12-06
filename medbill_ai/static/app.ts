interface Item { name: string; hsn: string; pack: string; tabs_per_strip: number; batch: string; expiry: string;
  mrp: number; rate: number; qty: number; free: number; cgst: number; sgst: number; disc: number }
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const inp = (id: string) => $(id) as HTMLInputElement;
let items: Item[] = [];
let photo: Blob | null = null;
let rot = 0;

const blank = (): Item => ({ name: "", hsn: "", pack: "10 S", tabs_per_strip: 10, batch: "", expiry: "",
  mrp: 0, rate: 0, qty: 1, free: 0, cgst: 6, sgst: 6, disc: 0 });
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const r2 = (n: number) => (Math.round((n + 1e-9) * 100) / 100).toFixed(2);

// Same formulas as app.py. Rate > 0: GST added on top of rate (purchase invoice). Rate = 0: MRP already includes GST.
function line(i: Item) {
  const pack = Math.max(i.tabs_per_strip || 1, 1), units = (i.qty + i.free) * pack;
  let gross: number, disc: number, taxable: number, cgst: number, sgst: number, total: number;
  if (i.rate > 0) {
    gross = i.qty * i.rate; disc = gross * i.disc / 100; taxable = gross - disc;
    cgst = taxable * i.cgst / 100; sgst = taxable * i.sgst / 100; total = taxable + cgst + sgst;
  } else {
    gross = i.qty * i.mrp; disc = gross * i.disc / 100; total = gross - disc;
    const g = i.cgst + i.sgst; taxable = total / (1 + g / 100); const tax = total - taxable;
    cgst = g ? tax * i.cgst / g : 0; sgst = g ? tax * i.sgst / g : 0;
  }
  const margin = i.rate > 0 && i.mrp > 0 ? (i.mrp - i.rate) / i.mrp * 100 : 0;
  return { units, gross, disc, taxable, cgst_amt: cgst, sgst_amt: sgst, total, mrp_value: i.qty * i.mrp, per_unit: units ? total / units : 0, margin };
}

const fields: [keyof Item, string, string][] = [
  ["name", "Medicine", "text"], ["hsn", "HSN", "text"], ["pack", "Pack", "text"], ["tabs_per_strip", "Tabs / pack", "number"],
  ["batch", "Batch", "text"], ["expiry", "Expiry", "text"], ["mrp", "MRP / pack ₹", "number"], ["rate", "Rate (ex-GST) ₹", "number"],
  ["qty", "Qty", "number"], ["free", "Free", "number"], ["cgst", "CGST %", "number"], ["sgst", "SGST %", "number"], ["disc", "Disc %", "number"]];

function render() {
  $("items").innerHTML = items.map((it, k) => `<div class="card"><div class="g">` +
    fields.map(([f, label, type]) => `<div><label>${label}</label><input data-n="${k}" data-k="${f}" type="${type}" step="any" value="${esc(it[f])}"></div>`).join("") +
    `</div><div class="ln" id="ln${k}"></div><button class="del" data-del="${k}">Remove</button></div>`).join("");
  totals();
}

function totals() {
  const keys = ["gross", "disc", "taxable", "cgst_amt", "sgst_amt", "total", "mrp_value"] as const;
  const sum: Record<string, number> = {}; keys.forEach(k => sum[k] = 0);
  items.forEach((it, k) => {
    const l = line(it);
    $("ln" + k).textContent = `${l.units} units | ₹${r2(l.per_unit)}/unit incl. GST | Taxable ₹${r2(l.taxable)} + GST ₹${r2(l.cgst_amt + l.sgst_amt)} = ₹${r2(l.total)}` +
      (l.margin ? ` | Margin ${r2(l.margin)}%` : "");
    keys.forEach(x => sum[x] += l[x]);
  });
  const grand = Math.round(sum.total);
  keys.filter(x => x !== "total").forEach(x => $("t_" + x).textContent = "₹" + r2(sum[x]));
  $("t_round_off").textContent = "₹" + r2(grand - sum.total);
  $("t_grand").textContent = "₹" + grand.toFixed(2);
}

$("items").addEventListener("input", e => {
  const t = e.target as HTMLInputElement, k = +t.dataset.n!, f = t.dataset.k as keyof Item;
  (items[k] as any)[f] = t.type === "number" ? +t.value || 0 : t.value;
  totals();
});
$("items").addEventListener("click", e => {
  const d = (e.target as HTMLElement).dataset.del;
  if (d !== undefined) { items.splice(+d, 1); render(); }
});
$("add").addEventListener("click", () => { items.push(blank()); render(); });

function shrink(f: File, deg: number, max = 2000): Promise<Blob> {   // resize + rotate before upload
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height)), w = img.width * s, h = img.height * s, swap = deg % 180 !== 0;
      const c = document.createElement("canvas"); c.width = swap ? h : w; c.height = swap ? w : h;
      const x = c.getContext("2d")!; x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(img, -w / 2, -h / 2, w, h);
      c.toBlob(b => res(b!), "image/jpeg", 0.88);
    };
    img.src = URL.createObjectURL(f);
  });
}

async function preview() {
  const f = inp("photo").files?.[0]; if (!f) return;
  photo = await shrink(f, rot);
  const p = $("preview") as HTMLImageElement; p.src = URL.createObjectURL(photo); p.classList.remove("hidden");
}
inp("photo").addEventListener("change", () => { rot = 0; preview(); });
$("rotate").addEventListener("click", () => { rot = (rot + 90) % 360; preview(); });

function fill(data: any) {
  inp("party").value = data.party ?? ""; inp("supplier").value = data.supplier ?? "";
  inp("invoice_no").value = data.invoice_no ?? ""; inp("date").value = data.date ?? "";
  items = ((data.medicines ?? []) as Partial<Item>[]).map(m => ({ ...blank(), ...m }));
  if (!items.length) items = [blank()];
  $("form").classList.remove("hidden"); render();
  $("form").scrollIntoView({ behavior: "smooth" });
}

$("sample").addEventListener("click", async () => {
  fill(await (await fetch("/api/sample")).json());
  $("status").textContent = "Sample invoice loaded (no AI needed).";
});

$("read").addEventListener("click", async () => {
  if (!inp("photo").files?.[0]) { alert("Select a photo first"); return; }
  await preview();
  $("status").textContent = "AI is reading the photo...";
  const fd = new FormData(); fd.append("photo", photo!, "photo.jpg");
  try {
    const r = await fetch("/api/extract", { method: "POST", body: fd });
    if (!r.ok) throw new Error(await r.text());
    fill(await r.json());
    $("status").textContent = `Found ${items.length} medicine(s). Check against the photo, then edit if needed.`;
  } catch (err) {
    fill({ medicines: [] }); $("status").textContent = "AI read failed - fill manually. " + err;
  }
});

async function download(fmt: "pdf" | "xlsx") {
  if (!items.length) { alert("Add a medicine first"); return; }
  const r = await fetch("/api/bill/" + fmt, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ party: inp("party").value, supplier: inp("supplier").value, invoice_no: inp("invoice_no").value, date: inp("date").value, items }) });
  const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob());
  a.download = "medicine_bill." + fmt; a.click();
}
$("pdf").addEventListener("click", () => download("pdf"));
$("xlsx").addEventListener("click", () => download("xlsx"));
