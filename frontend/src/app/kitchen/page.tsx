// Hinglish: /kitchen route — server wrapper sirf metadata ke liye; asli screen KitchenClient hai.

import type { Metadata } from "next";
import KitchenClient from "@/components/kitchen/KitchenClient";

export const metadata: Metadata = {
  title: "Kitchen",
};

export default function KitchenPage() {
  return <KitchenClient />;
}
