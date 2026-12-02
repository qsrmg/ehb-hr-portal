"use client";

import { useRef, useState } from "react";
import { Alert, Button } from "@/components/ui";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";

/** JPG/PNG/WebP, max 2 MB, uploaded as the employee's own photo or by HR for someone else. */
export function PhotoUpload({ employeeId, fullName, hasPhoto, self, onChanged }: {
  employeeId: number; fullName: string; hasPhoto: boolean; self: boolean; onChanged: () => void;
}) {
  const { photoVersion, bumpPhotoVersion } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("photo", file);
      await post(self ? "/employees/me/photo" : `/employees/${employeeId}/photo`, fd);
      bumpPhotoVersion();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="flex items-center gap-4">
      <Avatar src={hasPhoto ? `/employees/${employeeId}/photo` : null} fullName={fullName} size="lg" refreshKey={photoVersion} />
      <div>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload(file);
          }}
        />
        <Button size="sm" variant="secondary" loading={busy} onClick={() => inputRef.current?.click()}>
          {hasPhoto ? "Change photo" : "Upload photo"}
        </Button>
        <p className="mt-1 text-xs text-slate-500">JPG, PNG or WebP, up to 2 MB.</p>
        {error && <div className="mt-1 max-w-xs"><Alert>{error}</Alert></div>}
      </div>
    </div>
  );
}
