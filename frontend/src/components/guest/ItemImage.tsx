"use client";
// Hinglish: dish photo with graceful fallback — URL na ho ya image load fail ho jaye to
// neutral placeholder (dish ka pehla letter) dikhta hai, broken image icon kabhi nahi.

import { useState } from "react";

export default function ItemImage({
  src,
  name,
  className = "",
  textClass = "text-xl",
}: {
  src: string | null | undefined;
  name: string;
  className?: string;
  textClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  const url = src?.trim();

  if (!url || failed) {
    return (
      <div
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center bg-stone-100 font-bold text-stone-400 ${className} ${textClass}`}
      >
        {(name.trim().charAt(0) || "?").toUpperCase()}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- dish photos kisi bhi host se aa sakti hain, next/image config nahi chahiye
    <img
      src={url}
      alt={name}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`shrink-0 bg-stone-100 object-cover ${className}`}
    />
  );
}
