import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Box, Download } from "lucide-react";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { ButtonLink } from "@/components/app/buttons";
import { PageHeader, PageShell } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { AllergyBanner } from "@/components/clinical/allergy-banner";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { withClinic } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getRequestMeta } from "@/lib/request";
import { todayInTimeZone } from "@/lib/time";
import { getPatient } from "@/features/patients/patients.service";
import { listAllergies } from "@/features/clinical/allergies.service";
import { staffName } from "@/features/clinical/encounters.service";
import { emptyChart } from "@/features/models3d/dental-rules";
import { ORGAN_CATALOG, SHOWN_ORGAN_KEYS, isShownOrganKey } from "@/features/models3d/organ-catalog";
import { countByModel } from "@/features/models3d/point-rules";
import { readPoints } from "@/features/models3d/point-store.service";
import { AnatomyWorkspace, type AnatomyPoint } from "./AnatomyWorkspace";

export const metadata = { title: "3D organ model" };

const SEX_LABEL: Record<string, string> = { male: "Male", female: "Female", other: "Other", unknown: "Not stated" };

export default async function PatientModelPage({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ organ?: string }>;
}) {
  const ctx = await requireClinic({ permission: "model3d:read", module: "models_3d" });
  const { patientId } = await params;
  const { organ } = await searchParams;
  if (!z.uuid().safeParse(patientId).success) notFound();
  const organKey = organ && isShownOrganKey(organ) ? organ : SHOWN_ORGAN_KEYS[0];
  const today = todayInTimeZone(ctx.timezone);
  const meta = await getRequestMeta();

  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    // Row-level security: a patient of another clinic is simply not found.
    const patient = await getPatient(tx, patientId, today);
    if (!patient) return null;
    const doc = await readPoints(ctx.clinicId, patientId);
    await recordAudit(tx, {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      action: "MODEL_POINTS_VIEWED",
      targetType: "patient",
      targetId: patientId,
      patientId,
      details: { modelKey: organKey },
      meta,
    });
    const isDental = organKey === "dentistry";
    // Dental treatment often means anaesthetic, latex and antibiotics: show the allergy record.
    const allergies = isDental && can(ctx, "encounter:read") ? await listAllergies(tx, patientId) : null;
    const staffIds = [...new Set(doc.points.map((p) => p.recordedBy))].filter((id) => z.uuid().safeParse(id).success);
    const staff = staffIds.length
      ? await tx.select({ id: users.id, title: users.title, firstName: users.firstName, lastName: users.lastName }).from(users).where(inArray(users.id, staffIds))
      : [];
    return { patient, doc, allergies, names: new Map(staff.map((s) => [s.id, staffName(s)])) };
  });
  if (!data) notFound();

  const { patient, doc, allergies, names } = data;
  const counts = countByModel(doc.points);
  const entry = ORGAN_CATALOG[organKey];
  const points: AnatomyPoint[] = doc.points
    .filter((p) => p.modelKey === organKey)
    .map((p) => ({
      id: p.id,
      meshName: p.meshName,
      condition: p.condition,
      severity: p.severity,
      status: p.status,
      position: p.position,
      notes: p.notes,
      anatomy: p.anatomy,
      recordedByName: names.get(p.recordedBy) ?? "Former staff member",
      recordedAt: p.recordedAt,
      updatedAt: p.updatedAt,
    }));

  return (
    <PageShell width="wide">
      <Link href="/models-3d" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
        <ArrowLeft className="h-4 w-4" /> 3D organ models
      </Link>
      <PageHeader
        icon={Box}
        eyebrow={`${patient.mrn} · ${patient.age ?? "—"} y · ${SEX_LABEL[patient.sex] ?? patient.sex}`}
        title={patient.name}
        description="Conditions marked on shared reference models. These are annotations, not the patient's own anatomy or imaging."
        actions={
          <>
            <ButtonLink href={`/patients/${patientId}`} variant="secondary">
              Patient record
            </ButtonLink>
            <a href={`/models-3d/${patientId}/json`} className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800">
              <Download className="h-4 w-4" /> JSON
            </a>
          </>
        }
      />

      <TabNav
        label="Organ model"
        wrap
        active={organKey}
        tabs={SHOWN_ORGAN_KEYS.map((key) => ({
          key,
          label: ORGAN_CATALOG[key].displayName,
          href: `/models-3d/${patientId}?organ=${key}`,
          badge: counts[key]?.active ? <StatusBadge tone="danger">{counts[key].active}</StatusBadge> : undefined,
        }))}
      />

      {allergies && <AllergyBanner allergies={allergies} noKnownAllergiesAt={patient.noKnownAllergiesAt} timezone={ctx.timezone} />}

      <AnatomyWorkspace
        key={organKey}
        organKey={organKey}
        patientId={patientId}
        modelUrl={entry.modelFile}
        points={points}
        canWrite={can(ctx, "model3d:write")}
        patientSex={patient.sex}
        patientAge={patient.age}
        dental={organKey === "dentistry" ? (doc.dental ?? emptyChart()) : null}
      />
    </PageShell>
  );
}
