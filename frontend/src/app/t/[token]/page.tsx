"use client";
// Hinglish: guest ordering route /t/[token]. Token hi table ka qr_token hai; saara kaam GuestMenuClient karta hai.
// Yahan koi server-side data fetch nahi hai taaki QR scan pe page static shell ki tarah turant khule.

import { useParams } from "next/navigation";
import GuestMenuClient from "@/components/guest/GuestMenuClient";

export default function GuestTablePage() {
  const params = useParams();
  const rawToken = (params as { token?: string | string[] } | null)?.token;
  const token = Array.isArray(rawToken) ? (rawToken[0] ?? "") : (rawToken ?? "");
  return <GuestMenuClient token={token} />;
}
