/** Collect numeric workspace page timings without sending route or user information. */
"use client";

import { useReportWebVitals } from "next/web-vitals";
import { apiUrl } from "@/lib/api";

/** A stable callback avoids re-registering observers as the workspace changes. */
function report({
  name,
  value,
}: Parameters<Parameters<typeof useReportWebVitals>[0]>[0]) {
  if (!["CLS", "LCP", "INP", "FCP", "TTFB"].includes(name)) return;
  void fetch(apiUrl("/web-vitals"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, value }),
    keepalive: true,
    referrerPolicy: "no-referrer",
  }).catch(() => {
    // A lost performance sample does not change the state of a user operation.
  });
}

/** Mount once inside the signed-in workspace, including across client-side navigation. */
export default function WebVitals() {
  useReportWebVitals(report);
  return null;
}
