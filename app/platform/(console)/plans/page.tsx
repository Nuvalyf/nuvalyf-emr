import { Layers } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { listPlans } from "@/features/platform/plans.service";
import { MODULE_GROUPS, MODULES, OFFERED_MODULE_KEYS, isModuleKey } from "@/lib/access/modules";
import { roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import { CreatePlanDialog, EditPlanDialog } from "./PlanForms";

export const metadata = { title: "Plans · Operations console" };

export default async function PlansPage() {
  const operator = await requireOperator();
  const plans = await withPlatform((db) => listPlans(db));
  const canEdit = operator.role === "platform_admin";


  return (
    <PageShell>
      <PageHeader
        icon={Layers}
        title="Plans"
        description="Which optional modules each plan includes, and how many staff accounts per role. A clinic with no plan has every optional module off and no account limits."
        actions={canEdit ? <CreatePlanDialog /> : undefined}
      />

      {plans.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title="No plans yet"
            description={canEdit ? "Create a plan before onboarding clinics." : "A Platform Admin needs to create plans."}
          />
        </Panel>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <Panel
              key={plan.id}
              title={
                <span className="flex items-center gap-2">
                  {plan.name}
                  {!plan.isActive && <StatusBadge tone="neutral">Retired</StatusBadge>}
                </span>
              }
              description={`${plan.clinicCount} clinic${plan.clinicCount === 1 ? "" : "s"}`}
              actions={
                canEdit ? (
                  <EditPlanDialog
                    plan={{ id: plan.id, name: plan.name, description: plan.description, isActive: plan.isActive, modules: plan.modules, seatLimits: plan.seatLimits }}
                  />
                ) : undefined
              }
            >
              {plan.description && <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">{plan.description}</p>}
              <div className="space-y-5">
                {MODULE_GROUPS.map((group) => (
                  <section key={group.key}>
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{group.name}</h3>
                    <ul className="space-y-2 text-sm">
                      {group.key === "cms" && (
                        <li className="flex items-center justify-between">
                          <span className="text-zinc-700 dark:text-zinc-300">Core clinic features</span>
                          <StatusBadge tone="success">Included</StatusBadge>
                        </li>
                      )}
                      {OFFERED_MODULE_KEYS.filter((key) => MODULES[key].group === group.key).map((key) => {
                        const included = plan.modules.filter(isModuleKey).includes(key);
                        const replaced = key === "inpatient" && included && plan.modules.includes("hms_inpatient");
                        return (
                          <li key={key} className="flex items-center justify-between">
                            <span className={included ? "text-zinc-700 dark:text-zinc-300" : "text-zinc-400"}>{MODULES[key].name}</span>
                            {replaced ? <StatusBadge tone="neutral">HMS used</StatusBadge> : included ? <StatusBadge tone="accent">On</StatusBadge> : <span className="text-xs text-zinc-400">Off</span>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
              <p className="mt-5 mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Staff accounts</p>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                {SEAT_ROLE_KEYS.map((key) => (
                  <li key={key} className="flex items-center justify-between">
                    <span className="text-zinc-700 dark:text-zinc-300">{roleName(key)}</span>
                    <span className={plan.seatLimits[key] === undefined ? "text-xs text-zinc-400" : "font-medium tabular-nums text-zinc-900 dark:text-zinc-100"}>
                      {plan.seatLimits[key] ?? "No limit"}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}
    </PageShell>
  );
}
