# Ruby version of the bill calculation (same formulas as app.py / app.ts)
# Usage: ruby ruby/calc.rb sample/sample_invoice.json
require "json"
data = JSON.parse(File.read(ARGV[0] || "sample/sample_invoice.json"))
tot = Hash.new(0.0)
data["medicines"].each do |i|
  qty, rate, mrp, disc = i["qty"].to_f, i["rate"].to_f, i["mrp"].to_f, i["disc"].to_f
  cg, sg = i["cgst"].to_f, i["sgst"].to_f
  units = (qty + i["free"].to_f) * [i["tabs_per_strip"].to_f, 1].max
  if rate > 0
    taxable = qty * rate * (1 - disc / 100)
    total = taxable * (1 + (cg + sg) / 100)
  else
    total = qty * mrp * (1 - disc / 100)
    taxable = total / (1 + (cg + sg) / 100)
  end
  puts format("%-26s units %-4d taxable %9.2f  GST %7.2f  total %9.2f", i["name"], units, taxable, total - taxable, total)
  tot[:taxable] += taxable; tot[:total] += total
end
puts format("TAXABLE %.2f | CGST %.2f | SGST %.2f | GRAND TOTAL %d", tot[:taxable], (tot[:total] - tot[:taxable]) / 2, (tot[:total] - tot[:taxable]) / 2, tot[:total].round)
