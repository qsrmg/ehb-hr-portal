"use client";

import { useState } from "react";
import { Alert, Card, PageHeader, Spinner, Tabs } from "@/components/ui";
import { useApi } from "@/lib/useApi";
import { ConflictRow, type ConflictFull } from "@/components/RelativesCard";

type View = "OPEN" | "RESOLVED_TRANSFER" | "ACCEPTED_EXCEPTION" | "ALL";

export default function RelativesAdminPage() {
  const [view, setView] = useState<View>("OPEN");
  const { data, loading, error, reload } = useApi<ConflictFull[]>(`/relatives/conflicts${view === "ALL" ? "" : `?status=${view}`}`);

  const options: { value: View; label: string }[] = [
    { value: "OPEN", label: "Open" },
    { value: "RESOLVED_TRANSFER", label: "Resolved by transfer" },
    { value: "ACCEPTED_EXCEPTION", label: "Accepted exceptions" },
    { value: "ALL", label: "All" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Relatives"
        subtitle="Conflicts automatically detected from declared relatives (Code of Conduct §19): a reporting-line relationship, or a new joiner in the same department as a relative. The relevant Head of Department and Head HR each confirm the resolution."
      />
      <Card>
        <Tabs value={view} onChange={setView} options={options} />
        {loading ? (
          <Spinner />
        ) : error ? (
          <Alert>{error}</Alert>
        ) : !data?.length ? (
          <p className="py-8 text-center text-sm text-slate-500">No conflicts here.</p>
        ) : (
          <ul className="space-y-2">
            {data.map((c) => (
              <ConflictRow key={c.id} conflict={c} canDecide onChanged={reload} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
