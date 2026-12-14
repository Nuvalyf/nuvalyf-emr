import { Loader2 } from "lucide-react";
import { PageShell } from "@/components/app/page";

/** Shown at once while a cohort's page loads (e.g. straight after creating it). */
export default function CohortLoading() {
  return (
    <PageShell>
      <div className="flex items-center gap-2 py-16 text-sm text-zinc-500" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading cohort...
      </div>
    </PageShell>
  );
}
