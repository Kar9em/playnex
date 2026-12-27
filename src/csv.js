// A leading = + - @ would run as a formula in Excel. The BOM makes Excel read the Arabic correctly.
const cell = value => { const s = String(value ?? ""); return `"${(typeof value !== "number" && /^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };

const sendCsv = (res, filename, lines) => res
  .set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` })
  .send("\ufeff" + lines.map(line => line.map(cell).join(",")).join("\r\n"));

module.exports = { sendCsv };
