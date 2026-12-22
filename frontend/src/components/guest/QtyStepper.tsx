"use client";
// Hinglish: guest ke liye 44px tap-target wala quantity stepper (item sheet + cart lines dono me).

export default function QtyStepper({
  value,
  onChange,
  min = 1,
  max = 99,
  label = "Quantity",
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  label?: string;
}) {
  return (
    <div
      className="inline-flex shrink-0 items-center rounded-full border border-stone-300 bg-white"
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label="Decrease quantity"
        className="flex h-11 w-11 items-center justify-center rounded-full text-xl font-semibold text-stone-700 disabled:opacity-35"
      >
        −
      </button>
      <span className="w-7 text-center text-base font-bold tabular-nums text-stone-900" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label="Increase quantity"
        className="flex h-11 w-11 items-center justify-center rounded-full text-xl font-semibold text-stone-700 disabled:opacity-35"
      >
        +
      </button>
    </div>
  );
}
