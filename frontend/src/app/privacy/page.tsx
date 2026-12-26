// Hinglish: guest consent line se linked simple privacy page (DPDP-style plain text, koi marketing design nahi).

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
};

export default function PrivacyPage() {
  return (
    <main className="min-h-dvh bg-canvas text-ink">
      <article className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-display text-[32px] font-semibold leading-[1.1] tracking-[-0.01em] text-ink">
          Privacy notice for guests
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          How this restaurant handles the details you enter when you order from your table.
        </p>

        <div className="mt-6 space-y-5 text-[14px] leading-relaxed text-muted">
          <section>
            <h2 className="font-display text-[18px] font-semibold text-ink">What we collect</h2>
            <p className="mt-1">
              Your name, your mobile number, the items you order, any notes you add for the kitchen, and the table
              you are sitting at. We also keep basic timestamps such as when an order was placed, prepared, served
              and paid.
            </p>
          </section>

          <section>
            <h2 className="font-display text-[18px] font-semibold text-ink">Why we use it</h2>
            <p className="mt-1">
              Only to prepare and serve your order, verify your mobile number with a one-time password, and keep a
              bill for the restaurant&apos;s records. We do not sell your data.
            </p>
          </section>

          <section>
            <h2 className="font-display text-[18px] font-semibold text-ink">Marketing messages</h2>
            <p className="mt-1">
              We send offers or updates only if you tick the optional marketing checkbox at checkout. It is
              unchecked by default and you can skip it and still place your order. You can ask the restaurant to
              stop sending these messages at any time.
            </p>
          </section>

          <section>
            <h2 className="font-display text-[18px] font-semibold text-ink">How long we keep it</h2>
            <p className="mt-1">
              Order details are kept for about 30 to 90 days. The restaurant may keep basic bill records for longer
              where tax rules require it. After that, the data is deleted or anonymised.
            </p>
          </section>

          <section>
            <h2 className="font-display text-[18px] font-semibold text-ink">Your choices</h2>
            <p className="mt-1">
              You can ask the restaurant to show, correct or delete the details linked to your mobile number, or
              withdraw marketing consent. Contact the restaurant at the counter or on the phone number printed on
              your bill.
            </p>
          </section>
        </div>

        <p className="mt-8 border-t border-line pt-4 text-[14px] leading-relaxed text-muted">
          Questions about this notice? Please speak to the restaurant staff.
        </p>
      </article>
    </main>
  );
}
