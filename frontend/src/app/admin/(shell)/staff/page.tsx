"use client";
// Hinglish: staff management (sirf owner) — list, add, disable/enable, role change aur password reset.
// Role check yahan sirf UI gate hai; asli owner-only enforcement backend karta hai.
// StaffManager alag isliye hai taaki non-owner ke liye koi staff API call na ho.

import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/AdminShell";
import {
  Button,
  EmptyState,
  Notice,
  OwnerOnlyNotice,
  PageHeader,
  Spinner,
  cardCls,
  cx,
  inputCls,
  labelCls,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import type { Id, Role, StaffUser } from "@/lib/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AdminStaffPage() {
  const { user } = useAdmin();
  if (user.role !== "owner") return <OwnerOnlyNotice section="Staff" />;
  return <StaffManager currentUserId={user.id} />;
}

function StaffManager({ currentUserId }: { currentUserId: Id }) {
  const [staff, setStaff] = useState<StaffUser[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Add form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("manager");
  const [adding, setAdding] = useState(false);

  // Inline password reset
  const [resetId, setResetId] = useState<Id | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<{ staff: StaffUser[] }>("/api/admin/staff");
      setStaff(res.staff);
      setError(null);
    } catch (err) {
      if (isAbortError(err)) return;
      if (silent) setActionError(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const patchStaff = async (member: StaffUser, body: Record<string, unknown>, key: string, message: string) => {
    if (busyKey) return false;
    setBusyKey(key);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await api<StaffUser>(`/api/admin/staff/${member.id}`, { method: "PATCH", body });
      setStaff((prev) =>
        prev ? prev.map((existing) => (String(existing.id) === String(updated.id) ? updated : existing)) : prev,
      );
      setNotice(message);
      return true;
    } catch (err) {
      setActionError(errorMessage(err));
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  const addStaff = async () => {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) return setActionError("Name is required.");
    if (!EMAIL_RE.test(cleanEmail)) return setActionError("Enter a valid email address.");
    if (password.length < 10) return setActionError("Password must be at least 10 characters.");
    setAdding(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await api<StaffUser>("/api/admin/staff", {
        method: "POST",
        body: { name: cleanName, email: cleanEmail, password, role },
      });
      setStaff((prev) => (prev ? [...prev, created] : [created]));
      setName("");
      setEmail("");
      setPassword("");
      setRole("manager");
      setNotice(`${created.name} added as ${created.role}.`);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const saveNewPassword = async (member: StaffUser) => {
    if (newPassword.length < 10) {
      setActionError("New password must be at least 10 characters.");
      return;
    }
    const ok = await patchStaff(
      member,
      { new_password: newPassword },
      `reset-${member.id}`,
      `Password reset for ${member.name}.`,
    );
    if (ok) {
      setResetId(null);
      setNewPassword("");
    }
  };

  return (
    <div>
      <PageHeader title="Staff" subtitle="Owner and manager accounts for this restaurant." />

      {actionError ? (
        <Notice kind="error" className="mb-3" onClose={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" className="mb-3" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      <section className={`${cardCls} mb-5 p-4 sm:p-5`} aria-label="Add staff member">
        <h2 className="font-display text-[18px] font-semibold text-ink">Add staff member</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5 xl:items-end">
          <div>
            <label htmlFor="staff-name" className={labelCls}>
              Name
            </label>
            <input
              id="staff-name"
              type="text"
              className={inputCls}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Full name"
              disabled={adding}
            />
          </div>
          <div>
            <label htmlFor="staff-email" className={labelCls}>
              Email
            </label>
            <input
              id="staff-email"
              type="email"
              autoComplete="off"
              className={inputCls}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@restaurant.in"
              disabled={adding}
            />
          </div>
          <div>
            <label htmlFor="staff-password" className={labelCls}>
              Temporary password
            </label>
            <input
              id="staff-password"
              type="password"
              autoComplete="new-password"
              className={inputCls}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 10 characters"
              disabled={adding}
            />
          </div>
          <div>
            <label htmlFor="staff-role" className={labelCls}>
              Role
            </label>
            <select
              id="staff-role"
              className={inputCls}
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
              disabled={adding}
            >
              <option value="manager">Manager</option>
              <option value="owner">Owner</option>
            </select>
          </div>
          <Button onClick={() => void addStaff()} loading={adding}>
            Add staff
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Managers can run orders, menu, tables, offers and reports. Owners can also manage staff, kitchen devices and
          settings.
        </p>
      </section>

      {loading && !staff ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
          <Spinner /> Loading staff...
        </div>
      ) : null}

      {error && !staff ? (
        <div className="space-y-3">
          <Notice kind="error">{error}</Notice>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : null}

      {staff && staff.length === 0 ? <EmptyState>No staff accounts yet.</EmptyState> : null}

      {staff && staff.length > 0 ? (
        <div className="overflow-hidden rounded-card border border-line bg-surface">
          <ul className="divide-y divide-line">
            {staff.map((member) => {
              const isSelf = String(member.id) === String(currentUserId);
              const resetting = resetId !== null && String(resetId) === String(member.id);
              const busy = busyKey !== null;
              return (
                <li key={String(member.id)} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-[200px] flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-ink">{member.name}</span>
                        <span
                          className={cx(
                            "rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em]",
                            member.role === "owner" ? "bg-tint text-accent" : "bg-canvas text-muted",
                          )}
                        >
                          {member.role}
                        </span>
                        {isSelf ? (
                          <span className="rounded-full bg-canvas px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                            You
                          </span>
                        ) : null}
                        {member.disabled ? (
                          <span className="rounded-full bg-danger-soft px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-danger">
                            Disabled
                          </span>
                        ) : (
                          <span className="rounded-full bg-mint px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-forest">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 break-all text-xs text-muted">{member.email}</p>
                    </div>

                    <div className="w-32 shrink-0">
                      <label htmlFor={`role-${member.id}`} className="sr-only">
                        Role for {member.name}
                      </label>
                      <select
                        id={`role-${member.id}`}
                        className={`${inputCls} h-9 py-1`}
                        value={member.role}
                        onChange={(event) => {
                          const nextRole = event.target.value as Role;
                          void patchStaff(member, { role: nextRole }, `role-${member.id}`, `${member.name} is now ${nextRole}.`);
                        }}
                        disabled={busy || isSelf}
                        title={isSelf ? "You cannot change your own role" : undefined}
                      >
                        <option value="manager">Manager</option>
                        <option value="owner">Owner</option>
                      </select>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => {
                          setResetId(resetting ? null : member.id);
                          setNewPassword("");
                          setActionError(null);
                        }}
                        disabled={busy}
                      >
                        {resetting ? "Cancel reset" : "Reset password"}
                      </Button>
                      <button
                        type="button"
                        className={cx(
                          "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-field px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9",
                          member.disabled ? "text-muted hover:bg-ink/5 hover:text-ink" : "text-danger hover:bg-danger-soft",
                        )}
                        onClick={() =>
                          void patchStaff(
                            member,
                            { disabled: !member.disabled },
                            `disable-${member.id}`,
                            member.disabled ? `${member.name} enabled.` : `${member.name} disabled.`,
                          )
                        }
                        disabled={busy || isSelf}
                        title={isSelf ? "You cannot disable your own account" : undefined}
                      >
                        {busyKey === `disable-${member.id}` ? <Spinner className="h-4 w-4" /> : null}
                        {member.disabled ? "Enable" : "Disable"}
                      </button>
                    </div>
                  </div>

                  {resetting ? (
                    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-field border border-line bg-canvas p-3">
                      <div className="min-w-[200px] flex-1">
                        <label htmlFor={`new-pass-${member.id}`} className={labelCls}>
                          New password for {member.name}
                        </label>
                        <input
                          id={`new-pass-${member.id}`}
                          type="password"
                          autoComplete="new-password"
                          className={inputCls}
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                          placeholder="At least 10 characters"
                          disabled={busy}
                        />
                      </div>
                      <Button
                        className="min-h-11 sm:min-h-9"
                        onClick={() => void saveNewPassword(member)}
                        loading={busyKey === `reset-${member.id}`}
                        disabled={busy}
                      >
                        Save password
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
