"use client";

import { Printer } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";

export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={buttonClass("primary", "sm")}>
      <Printer className="h-4 w-4" /> {label}
    </button>
  );
}
