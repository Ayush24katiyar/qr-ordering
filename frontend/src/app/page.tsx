// Hinglish: root public guest entry hai — guest table number daal ke apna menu kholta hai.
// Admin login /admin/login pe hai aur guest QR routes /t/[token] pe; root ab admin pe redirect nahi karta.

import type { Metadata } from "next";
import TableEntryClient from "@/components/guest/TableEntryClient";

export const metadata: Metadata = {
  title: "Order at your table",
};

export default function Home() {
  return <TableEntryClient />;
}
