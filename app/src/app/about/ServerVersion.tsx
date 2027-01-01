"use client";

/** The same static export can be deployed at more than one server version. */
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** Only the About page reads public build metadata. Keep the page usable offline. */
export default function ServerVersion() {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    api<{ version?: string }>("/health/live", { signal: controller.signal })
      .then((build) => setVersion(build.version))
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return version && version !== "development" ? (
    <span className="text-muted-foreground">Server v{version}</span>
  ) : null;
}
