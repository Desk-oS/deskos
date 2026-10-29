// Minimal multi-page PDF writer (Helvetica / Helvetica-Bold, A4, word-wrapped). Pure JS, no deps.
// blocks: [{ h: "Heading" } | { p: "Paragraph" } | { li: "Bullet" }]
const W = 595, H = 842, M = 54;

function esc(s) {
  return String(s || "")
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/\u00b7/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrap(textIn, size) {
  const max = Math.floor((W - 2 * M) / (size * 0.5)); // Helvetica averages ~0.5em per char
  const words = String(textIn).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max) { if (cur) lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export function buildPdf(title, blocks) {
  const pages = [];
  let ops = [], y = H - M;
  const newPage = () => { if (ops.length) pages.push(ops.join("\n")); ops = []; y = H - M; };
  const line = (s, font, size, indent = 0, gap = 1.35) => {
    if (y - size * gap < M) newPage();
    y -= size * gap;
    ops.push(`BT /${font} ${size} Tf ${M + indent} ${y.toFixed(1)} Td (${esc(s)}) Tj ET`);
  };
  for (const l of wrap(title, 17)) line(l, "F2", 17);
  y -= 6;
  for (const b of blocks) {
    if (b.h) { y -= 8; for (const l of wrap(b.h, 12.5)) line(l, "F2", 12.5); y -= 2; }
    else if (b.li) { wrap(b.li, 10).forEach((l, i) => line((i ? "   " : "-  ") + l, "F1", 10, 6)); }
    else if (b.p) { for (const l of wrap(b.p, 10)) line(l, "F1", 10); y -= 4; }
  }
  newPage();

  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const catalog = add(""), pagesId = add(""), f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"), f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const kids = [];
  pages.forEach((content, i) => {
    const footer = `BT /F1 8 Tf ${M} 28 Td (${esc(title)} - page ${i + 1} of ${pages.length}) Tj ET`;
    const stream = `${content}\n${footer}`;
    const c = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${c} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> >>`));
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
