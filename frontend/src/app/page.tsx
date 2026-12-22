import { redirect } from "next/navigation";

// Koi landing page nahi hai — root seedha admin login pe bhejta hai.
export default function Home() {
  redirect("/admin/login");
}
