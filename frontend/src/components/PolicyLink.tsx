"use client";

import { Info } from "lucide-react";
import { download } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { fmtDate } from "@/lib/format";

export type PolicyTopic =
  | "leave_attendance" | "expense_travel" | "loan" | "exit" | "assets" | "performance" | "promotion_increment"
  | "hiring_eligibility" | "internship" | "code_of_conduct" | "cybersecurity" | "email_communication"
  | "dress_code" | "anti_harassment" | "other";

type PolicyLinkInfo = { id: number; title: string; fileName: string; createdAt: string } | null;

/** Human label per topic, for the "Applies to" badge/picker on the Policies page. */
export const POLICY_TOPIC_LABELS: Record<PolicyTopic, string> = {
  leave_attendance: "Leave & Attendance",
  expense_travel: "Expense & Travel",
  loan: "Loan / Salary Advance",
  exit: "Resignation & Exit",
  assets: "Assets",
  performance: "Performance",
  promotion_increment: "Promotion & Increment",
  hiring_eligibility: "Hiring Eligibility",
  internship: "Internship",
  code_of_conduct: "Code of Conduct",
  cybersecurity: "Cybersecurity",
  email_communication: "Email & Communication",
  dress_code: "Dress Code",
  anti_harassment: "Anti-Harassment",
  other: "Other",
};

/**
 * The reusable "Policy" link: an info icon and "Policy", placed wherever a page enforces a rule from an
 * uploaded policy. Opens the file the same way Download does elsewhere, and shows the policy's title and
 * upload date on hover. Renders nothing at all if HR has not tagged (or not yet uploaded) a policy for this
 * topic — never a broken link, and never an extra "no policy" message cluttering the page.
 */
export function PolicyLink({ topic, className = "" }: { topic: PolicyTopic; className?: string }) {
  const { data } = useApi<PolicyLinkInfo>(`/documents/policy-link/${topic}`);
  if (!data) return null;

  return (
    <button
      type="button"
      onClick={() => download(`/documents/${data.id}/download`, data.fileName)}
      title={`${data.title} — uploaded ${fmtDate(data.createdAt)}`}
      className={`inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline ${className}`}
    >
      <Info className="h-4 w-4" aria-hidden="true" />
      Policy
    </button>
  );
}
