import type { BadgeTone } from "@/components/app/status-badge";

export const TRANSFER_TONE: Record<string, BadgeTone> = { requested: "warning", bed_reserved: "info", ready_to_move: "accent", in_transit: "accent", sent_out: "info", completed: "success", rejected: "neutral", cancelled: "neutral" };
