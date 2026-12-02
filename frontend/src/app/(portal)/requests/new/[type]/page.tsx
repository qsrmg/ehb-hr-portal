"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { AccommodationForm, AttendanceUpdateForm, LeaveForm, LetterForm, LoanForm, OvertimeForm, ResignationForm, TrainingForm } from "@/components/RequestForms";
import { ExpenseForm } from "@/components/ExpenseForm";
import { TravelForm } from "@/components/TravelForm";
import { SettlementForm } from "@/components/SettlementForm";
import { AssetRequestForm } from "@/components/AssetRequestForm";
import { PolicyLink, type PolicyTopic } from "@/components/PolicyLink";

const TITLES: Record<string, { title: string; subtitle: string; topic?: PolicyTopic }> = {
  leave: { title: "Apply for leave", subtitle: "Goes to your Line Manager (and HR for some leave types).", topic: "leave_attendance" },
  "attendance-update": { title: "Attendance update", subtitle: "Fix a missed punch or record a field visit. Up to 3 a month, within 7 days. The machine record is kept; the correction is stored alongside it.", topic: "leave_attendance" },
  letter: { title: "Letter request", subtitle: "Experience letter, salary certificate, employment verification or NOC. Approved by HR." },
  travel: { title: "Travel request", subtitle: "Business trips within Pakistan. Goes to your Line Manager and Head of Department; Admin books tickets and hotel once approved.", topic: "expense_travel" },
  settlement: { title: "Trip settlement", subtitle: "What the trip cost, after you return. Goes to your Line Manager and Finance; any advance is deducted.", topic: "expense_travel" },
  asset: { title: "Request an asset", subtitle: "Ask for a company item or account. Goes to your Line Manager, then Admin, who issues it from stock.", topic: "assets" },
  resignation: { title: "Resignation", subtitle: "Goes to your Line Manager, your Head of Department and HR. Only they can see it. You can withdraw it until HR gives final approval.", topic: "exit" },
  expense: { title: "Expense claim", subtitle: "Local expenses with receipts. Goes to your Line Manager, Head of Department and Finance; Finance pays it once approved.", topic: "expense_travel" },
  training: { title: "Training request", subtitle: "Courses, workshops, conferences and certifications. Goes to your Line Manager, Head of Department and Finance." },
  "religious-accommodation": { title: "Religious accommodation request", subtitle: "Ask HR to accommodate your attire for religious reasons. Confidential: only you and HR see this.", topic: "dress_code" },
  overtime: { title: "Log overtime", subtitle: "Goes to your Line Manager. Logged and approved only; no payroll amount is calculated here.", topic: "leave_attendance" },
  loan: { title: "Loan / salary advance", subtitle: "Up to a percentage of your monthly salary, repaid in equal monthly deductions. Goes to your Line Manager, then Finance.", topic: "loan" },
};

export default function NewRequestPage() {
  const { type } = useParams<{ type: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const meta = TITLES[type];
  const done = (id: number) => router.push(`/requests/${id}?submitted=1`);

  if (!meta) return <Alert>Unknown request type.</Alert>;
  return (
    <div className={["expense", "settlement", "travel"].includes(type) ? "max-w-4xl" : "max-w-2xl"}>
      <PageHeader title={meta.title} subtitle={meta.subtitle} actions={meta.topic ? <PolicyLink topic={meta.topic} /> : null} />
      <Card>
        {type === "leave" && <LeaveForm onDone={done} />}
        {type === "attendance-update" && <AttendanceUpdateForm onDone={done} defaultDate={search.get("date") ?? undefined} />}
        {type === "letter" && <LetterForm onDone={done} />}
        {type === "expense" && <ExpenseForm onDone={done} />}
        {type === "travel" && <TravelForm onDone={done} />}
        {type === "asset" && <AssetRequestForm onDone={done} />}
        {type === "resignation" && <ResignationForm onDone={done} />}
        {type === "training" && <TrainingForm onDone={done} />}
        {type === "religious-accommodation" && <AccommodationForm onDone={done} />}
        {type === "overtime" && <OvertimeForm onDone={done} />}
        {type === "loan" && <LoanForm onDone={done} />}
        {type === "settlement" && (search.get("travel") ? <SettlementForm travelRequestId={Number(search.get("travel"))} onDone={done} /> : <Alert>Open the trip and choose “Submit trip settlement”.</Alert>)}
      </Card>
    </div>
  );
}
