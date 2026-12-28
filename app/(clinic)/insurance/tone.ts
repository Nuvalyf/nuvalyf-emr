import type { BadgeTone } from "@/components/app/status-badge";

export const CASE_TONE: Record<string, BadgeTone> = {
  checking: "info",
  eligible: "success",
  not_eligible: "danger",
  failed: "warning",
  draft: "neutral",
  submitted: "info",
  approved: "success",
  partly_approved: "warning",
  query_raised: "warning",
  replied: "info",
  rejected: "danger",
  enhancement_sent: "info",
  final_sent: "info",
  final_approved: "success",
  payment_pending: "warning",
  settled: "success",
  partly_settled: "warning",
  resubmitted: "info",
  cancelled: "neutral",
};
