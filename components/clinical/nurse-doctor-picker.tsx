"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";

/** Cookie holding the doctor a nurse is working with. A view preference only: it grants nothing. */
export const NURSE_DOCTOR_COOKIE = "nurse_doctor";

/**
 * The nurse picks the doctor they are assisting; their triage list then shows
 * that doctor's patients plus walk-ins for any doctor. Kept in this browser.
 */
export function NurseDoctorPicker({
  doctors,
  selected,
}: {
  doctors: { id: string; name: string; specialty: string | null }[];
  selected: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function choose(id: string) {
    document.cookie = id
      ? `${NURSE_DOCTOR_COOKIE}=${id}; path=/; max-age=${60 * 60 * 24 * 180}; samesite=lax`
      : `${NURSE_DOCTOR_COOKIE}=; path=/; max-age=0; samesite=lax`;
    startTransition(() => router.refresh());
  }

  return (
    <label className="flex flex-wrap items-center gap-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
      Working with
      <select
        value={selected ?? ""}
        onChange={(e) => choose(e.target.value)}
        disabled={pending}
        aria-label="Doctor you are working with"
        className={cn(inputClass, "h-10 w-64")}
      >
        <option value="">All doctors</option>
        {doctors.map((d) => (
          <option key={d.id} value={d.id}>
            {d.specialty ? `${d.name} · ${d.specialty}` : d.name}
          </option>
        ))}
      </select>
    </label>
  );
}
