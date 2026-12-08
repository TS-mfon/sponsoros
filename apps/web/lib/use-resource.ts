"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";

interface Resource<T> {
  path: string;
  data?: T;
  error?: string;
}

export function useResource<T>(path: string | null) {
  const [result, setResult] = useState<Resource<T>>();
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const replace = useCallback((data: T) => {
    if (path) setResult({ path, data });
  }, [path]);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    apiRequest<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ path, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ path, error: error instanceof Error ? error.message : "The request failed." });
        }
      },
    );
    return () => controller.abort();
  }, [path, refreshCount]);

  const current = result?.path === path ? result : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(path && !current), refresh, replace };
}
