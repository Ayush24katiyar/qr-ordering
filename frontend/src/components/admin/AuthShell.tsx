// Hinglish: login/register pages ka common centered card layout. Isme koi auth logic nahi hai.

import type { ReactNode } from "react";

export default function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <div
            aria-hidden="true"
            className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-card bg-forest font-display text-xl font-semibold text-canvas"
          >
            Q
          </div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">QR Table Ordering</p>
          <h1 className="mt-1 font-display text-[32px] leading-[1.1] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </h1>
          {subtitle ? <p className="mt-2 text-sm text-muted">{subtitle}</p> : null}
        </div>
        <div className="rounded-sheet border border-line bg-surface p-5 shadow-float sm:p-7">{children}</div>
        {footer ? <div className="mt-4 text-center text-sm text-muted">{footer}</div> : null}
      </div>
    </main>
  );
}
