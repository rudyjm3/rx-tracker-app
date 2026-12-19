import { colors, dateLabel, reportRows, scale, titleFor, yTicks, type Report } from "./wellbeing";

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
// A standalone print document. No remote resources, app navigation or clipped scroll containers.
export function reportHtml(report: Report) {
  const { trend: t, scope, options: o } = report;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 364 186" style="width:100%;font-size:9px">
 ${yTicks.map((y) => `<text x="4" y="${18 + (10 - y) * 16}">${y}</text><path stroke="#cedceb" d="M26 ${14 + (10 - y) * 16}h312"/>`).join("")}
 ${t.ticks.map((tick) => `<text x="${tick.x}" y="177" text-anchor="middle">${escape(tick.label)}</text>`).join("")}
 ${o.changes && !t.single ? t.changes.map((c) => `<path d="M${c.x} 8V158" stroke="#8053ad" stroke-dasharray="2 3"/>`).join("") : ""}
 ${t.series
   .map(
     (s) => `<g stroke="${colors[s.metric]}" fill="${colors[s.metric]}">
 ${s.points.length > 1 ? `<polyline fill="none" points="${s.line}" stroke-width="1.7" stroke-dasharray="${s.metric === "mood" ? "6 4" : "none"}"/>` : ""}
 ${s.points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="2.7"/>`).join("")}</g>`,
   )
   .join("")}
 </svg>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>RxTracker report</title><style>
 @page { size:letter; margin: 0.55in; @bottom-center {content:"RxTracker    •    " counter(page) " / " counter(pages);font-size:9pt;} }
 body{font:10pt/1.45 sans-serif;color:#172033;overflow-wrap:anywhere}
 h1,h2,b{color:#102b57} h1{font-size:21pt;margin:0} h2{font-size:14pt;break-after:avoid}
 section,tr{break-inside:avoid} table{border-collapse:collapse;width:100%;table-layout:fixed}
 th,td{text-align:left;vertical-align:top;border-bottom:1px solid #bdcde0;padding:7px 3px}
 th{color:#0754a8;border-top:2px solid #0754a8} small{font-size:9pt;white-space:pre-wrap}
 </style></head><body><b>RxTracker · Generated ${escape(new Date().toLocaleDateString())}</b>
 <h1>${titleFor(t.mode)} report</h1>
 <b>${escape(t.patient)} · ${escape(scope)}</b><br>
 ${dateLabel(t.start)} – ${dateLabel(t.end)} · ${t.rows.length} entries
 ${o.summary ? t.series.map((s) => `<p><b>${s.stat}</b></p>`).join("") : ""}
 ${o.graph ? `<section><p>${t.explanation}</p>${svg}${t.series.map((s) => `<b style="color:${colors[s.metric]}">${s.metric === "pain" ? "Solid" : "Dashed"} · ${scale(s.metric)}</b>`).join(" &nbsp; ")}</section>` : ""}
 ${o.insights && t.insights ? `<p>${t.insights}</p>` : ""}
 ${o.changes && t.changes.length ? `<h2>Medication changes</h2>${t.changes.map((c) => dateLabel(c.date) + " · " + escape(c.label)).join("<br>")}` : ""}
 ${
   o.history
     ? `<h2>Detailed history</h2><table><thead><tr><th style="width:25%">Date and time</th><th>Medication and entry</th><th style="width:22%">Level</th></tr></thead><tbody>
 ${reportRows(report)
   .map(
     (r) =>
       `<tr><td>${escape(r.when)}</td><td><b>${escape(r.label)}</b>${r.details ? `<br><small>${escape(r.details)}</small>` : ""}</td><td>${escape(r.scores)}</td></tr>`,
   )
   .join("")}
 </tbody></table>`
     : ""
 }</body></html>`;
}
