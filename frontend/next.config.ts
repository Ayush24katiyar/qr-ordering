import type { NextConfig } from "next";

// Hinglish: browser se saare /api calls isi app ke origin pe jaate hain aur Next unhe
// BACKEND_URL (FastAPI) pe proxy karta hai — isse cookies same-origin rehti hain, CORS ki zarurat nahi padti.
const backendUrl = process.env.BACKEND_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
