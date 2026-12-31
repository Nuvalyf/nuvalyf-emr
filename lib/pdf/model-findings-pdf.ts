import "server-only";

// The 3D findings report (any organ model) on the clinic letterhead: the
// patient, a picture of the 3D view with the numbered markers (when the
// browser sent one), and every finding with its exact anatomical location.
import { formatDateTime } from "@/lib/format";
import type { ModelPoint, PatientSnapshot } from "@/features/models3d/point-rules";
import { toothLabel } from "@/features/models3d/dental-anatomy";
import { PERIO_SITES, POCKET_MM, PROCEDURE_PLAIN, hasDentalData, perioStats, plainFindings, planTarget, type DentalChart } from "@/features/models3d/dental-rules";
import { structureWithSide, type SideChoice } from "@/features/models3d/organ-profiles";
import { ACCENT, INK, Letter, MARGIN, MUTED, type Letterhead } from "./letter";
import { rgb } from "pdf-lib";

const SEX: Record<string, string> = { male: "Male", female: "Female", other: "Other", unknown: "Not stated" };
const SEVERITY_RGB = { Low: rgb(0.05, 0.65, 0.91), Moderate: rgb(0.96, 0.62, 0.04), High: rgb(0.86, 0.15, 0.15) } as const;
const RESOLVED_RGB = rgb(0.61, 0.64, 0.69);

export type ModelFindingsReport = {
  patient: PatientSnapshot;
  points: ModelPoint[];
  names: Map<string, string>;
  preparedBy: string;
  organName: string;
  /** Where the millimetre origin is for this organ's model. */
  coordinateNote: string;
  /** Licence line of the organ's model. */
  credit: string;
  /** How the organ writes a side (eye: "Right eye, OD"). */
  sideLabels?: Partial<Record<SideChoice, string>>;
  /** JPEG or PNG of the current 3D view, with marker numbers drawn on it. */
  image: { bytes: Uint8Array; type: "jpeg" | "png" } | null;
  /** The condition picture on screen and its explanation for the patient (condition models). */
  picture?: { caption: string; plain: string; help?: string[] } | null;
  /** The dental chart around the findings (dentistry only). */
  dental?: DentalChart | null;
};

export async function renderModelFindingsPdf(r: ModelFindingsReport, clinic: Letterhead, timezone: string): Promise<Uint8Array> {
  const pdf = await Letter.create({ title: `3D findings ${r.patient.mrn}`, author: clinic.name });
  pdf.letterhead(clinic);
  pdf.text(`3D ${r.organName.toUpperCase()} FINDINGS`, { size: 16, font: pdf.bold, color: ACCENT, gap: 8 });

  pdf.text(r.patient.name, { size: 12, font: pdf.bold, gap: 3 });
  pdf.text(`PID ${r.patient.mrn} · ${r.patient.age !== null ? `${r.patient.age} years` : "Age not stated"} · ${SEX[r.patient.sex] ?? r.patient.sex}`, { size: 9, color: MUTED, gap: 3 });
  const active = r.points.filter((p) => p.status === "Active").length;
  pdf.text(`Report generated ${formatDateTime(new Date(), timezone)} by ${r.preparedBy} · ${r.points.length} finding${r.points.length === 1 ? "" : "s"} (${active} active, ${r.points.length - active} resolved)`, { size: 9, color: MUTED, gap: 3 });
  pdf.rule(14);

  if (r.dental && (r.dental.alerts.length || r.dental.alertNotes)) {
    pdf.text(`Medical alerts: ${[r.dental.alerts.join(", "), r.dental.alertNotes].filter(Boolean).join(". ")}`, { size: 9.5, font: pdf.bold, color: SEVERITY_RGB.High, gap: 6 });
  }

  if (r.image) {
    const img = r.image.type === "png" ? await pdf.doc.embedPng(r.image.bytes) : await pdf.doc.embedJpg(r.image.bytes);
    const maxW = pdf.contentWidth;
    const maxH = 330;
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    pdf.ensure(h + 24);
    pdf.page.drawImage(img, { x: MARGIN + (maxW - w) / 2, y: pdf.y - h, width: w, height: h });
    pdf.y -= h + 4;
    pdf.text("3D view as shown on screen when the report was made. Numbers match the findings below.", { size: 7.5, color: MUTED, gap: 8 });
    if (r.picture) {
      pdf.text(r.picture.caption, { size: 10, font: pdf.bold, gap: 3 });
      pdf.text(r.picture.plain, { size: 9.5, gap: 3 });
      if (r.picture.help?.length) pdf.text(`What usually helps: ${r.picture.help.join("; ")}.`, { size: 9.5, gap: 3 });
      pdf.text("An illustration of the condition, not the patient's own scan.", { size: 7.5, color: MUTED, gap: 10 });
    }
  }

  if (r.points.length === 0) {
    pdf.text("No findings have been marked on this model.", { size: 10, color: MUTED });
  }

  const labelX = MARGIN + 22;
  const valueX = MARGIN + 110;
  const row = (label: string, value: string) => {
    if (!value) return;
    const lines = pdf.wrap(value, 9, pdf.contentWidth - (valueX - MARGIN));
    pdf.ensure(12 * lines.length + 2);
    pdf.page.drawText(label, { x: labelX, y: pdf.y - 9, size: 8, font: pdf.bold, color: MUTED });
    for (const line of lines) {
      pdf.page.drawText(line, { x: valueX, y: pdf.y - 9, size: 9, font: pdf.regular, color: INK });
      pdf.y -= 12;
    }
  };

  for (const p of r.points) {
    pdf.ensure(110);
    pdf.y -= 6;
    const no = p.id.replace(/^P/, "");
    const colour = p.status === "Resolved" ? RESOLVED_RGB : SEVERITY_RGB[p.severity];
    pdf.page.drawCircle({ x: MARGIN + 8, y: pdf.y - 7, size: 8, color: colour });
    const noText = pdf.safe(no, pdf.bold);
    pdf.page.drawText(noText, { x: MARGIN + 8 - pdf.bold.widthOfTextAtSize(noText, 8) / 2, y: pdf.y - 10, size: 8, font: pdf.bold, color: p.severity === "Moderate" && p.status === "Active" ? INK : rgb(1, 1, 1) });
    const top = pdf.y;
    pdf.text(p.condition, { size: 11, font: pdf.bold, x: labelX, gap: 3 });
    pdf.right(`${p.severity} severity · ${p.status}`, top - 10, { size: 8.5, font: pdf.bold, color: colour });
    const a = p.anatomy;
    if (a) {
      row("Structure", structureWithSide({ sideLabels: r.sideLabels }, a.structure, a.side));
      if (a.region) row("Region", a.region);
      row("Layer", `${a.tissue}${a.onCutSurface ? " · marked on a cross-section cut surface" : ""}`);
      row("Position", `x ${a.coordinatesMm.x.toFixed(1)}, y ${a.coordinatesMm.y.toFixed(1)}, z ${a.coordinatesMm.z.toFixed(1)} mm`);
    } else {
      row("Location", p.meshName ?? p.organ);
      row("Position", `x ${p.position.x.toFixed(4)}, y ${p.position.y.toFixed(4)}, z ${p.position.z.toFixed(4)} (model units)`);
    }
    row("Notes", p.notes);
    row("Recorded", `${r.names.get(p.recordedBy) ?? "Former staff member"} · ${formatDateTime(p.recordedAt, timezone)}`);
    if (p.updatedAt) row("Last updated", `${r.names.get(p.updatedBy ?? "") ?? "Staff member"} · ${formatDateTime(p.updatedAt, timezone)}`);
    if (p.resolvedAt) row("Resolved", formatDateTime(p.resolvedAt, timezone));
    pdf.rule(10);
  }

  if (hasDentalData(r.dental ?? null)) dentalSections(pdf, r.dental!, r.points);

  pdf.y -= 4;
  pdf.text(
    `Positions are in millimetres (origin: ${r.coordinateNote}); +X towards the patient's left, +Y superior, +Z anterior. ` +
      `Findings are marked on a shared reference anatomy model${r.credit ? ` (${r.credit.replace(/^Anatomy: /, "")})` : ""}; they are annotations, not the patient's own imaging.`,
    { size: 7.5, color: MUTED },
  );
  return pdf.finish(clinic.footerText, `3D-${r.patient.mrn}`);
}

/** Gum measurements, bite, treatment plan and the patient's summary. */
function dentalSections(pdf: Letter, chart: DentalChart, points: ModelPoint[]) {
  const heading = (title: string) => {
    pdf.ensure(60);
    pdf.y -= 8;
    pdf.text(title, { size: 12, font: pdf.bold, color: ACCENT, gap: 6 });
  };

  const perio = Object.entries(chart.perio).sort(([a], [b]) => Number(a) - Number(b));
  if (perio.length) {
    heading("Gum measurements");
    const stats = perioStats(perio.map(([, p]) => p.depths));
    if (stats.average !== null) pdf.text(`Average pocket ${stats.average.toFixed(1)} mm; ${stats.pockets} site(s) of ${POCKET_MM} mm or more. A dash means not probed.`, { size: 8.5, color: MUTED, gap: 6 });
    const columns = ["Tooth", ...PERIO_SITES.map((s) => s.replace("Buccal", "Buc.").replace("Lingual", "Ling.")), "Bleeding", "Mobility", "Recession"];
    const width = pdf.contentWidth / columns.length;
    const line = (cells: string[], bold: (i: number) => boolean, size: number) => {
      pdf.ensure(14);
      cells.forEach((c, i) => pdf.page.drawText(pdf.safe(c), { x: MARGIN + i * width, y: pdf.y - 9, size, font: bold(i) ? pdf.bold : pdf.regular, color: size < 8 ? MUTED : INK }));
      pdf.y -= 14;
    };
    line(columns, () => true, 6.5);
    for (const [tooth, p] of perio) {
      line([tooth, ...p.depths.map((d) => (d ? String(d) : "-")), p.bleeding ? "Yes" : "No", String(p.mobility), p.recession ? `${p.recession} mm` : "-"], (i) => i === 0 || (i <= 6 && p.depths[i - 1] >= POCKET_MM), 9);
    }
  }

  if (chart.occlusion) {
    const o = chart.occlusion;
    heading("Bite");
    pdf.text([o.molar, o.overbite !== null ? `overbite ${o.overbite} mm` : "", o.overjet !== null ? `overjet ${o.overjet} mm` : "", `midline ${o.midline.toLowerCase()}`].filter(Boolean).join(" · "), { size: 9.5 });
    if (o.notes) pdf.text(o.notes, { size: 9, color: MUTED });
  }

  if (chart.plan.length) {
    heading("Treatment plan");
    for (const p of chart.plan) pdf.text(`${planTarget(p)}: ${p.procedure}${p.detail ? ` (${p.detail})` : ""} · ${p.status}`, { size: 9.5 });
  }

  const plain = plainFindings(points);
  if (plain.length || chart.plan.length) {
    heading("Summary for the patient");
    for (const f of plain) pdf.text(`${toothLabel(f.tooth)}: ${f.text}.`, { size: 9.5 });
    for (const p of chart.plan) pdf.text(`${planTarget(p)}: ${p.procedure} (${p.status.toLowerCase()}). ${PROCEDURE_PLAIN[p.procedure] ?? ""}`, { size: 9.5 });
  }
  pdf.rule(12);
}
