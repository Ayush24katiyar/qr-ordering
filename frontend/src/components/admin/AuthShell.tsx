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
    <main className="flex min-h-dvh items-center justify-center bg-stone-100 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-orange-700">QR Table Ordering</p>
          <h1 className="mt-1 text-2xl font-bold text-stone-900">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-stone-500">{subtitle}</p> : null}
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6">{children}</div>
        {footer ? <div className="mt-4 text-center text-sm text-stone-600">{footer}</div> : null}
      </div>
    </main>
  );
}
