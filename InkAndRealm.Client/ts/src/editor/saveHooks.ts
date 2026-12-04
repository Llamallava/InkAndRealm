// Saving when the page is hidden or closed (SaveService.cs). Hidden: C# flushes normally. Closing:
// C# builds the PATCH and it goes out with fetch(keepalive), which survives the page unloading.

interface DotNetSync {
  invokeMethod<T>(method: string, ...args: unknown[]): T;
  invokeMethodAsync<T>(method: string, ...args: unknown[]): Promise<T>;
}

interface KeepalivePayload {
  url: string;
  token: string | null;
  body: string;
}

export function installSaveHooks(dotnet: DotNetSync): { dispose(): void } {
  const onVisibility = () => {
    if (document.visibilityState === "hidden") void dotnet.invokeMethodAsync("OnHidden").catch(() => {});
  };
  const onPageHide = () => {
    let payload: KeepalivePayload | null = null;
    try {
      payload = dotnet.invokeMethod<KeepalivePayload | null>("BuildKeepalivePayload");
    } catch {
      return;
    }
    if (!payload) return;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (payload.token) headers.Authorization = `Bearer ${payload.token}`;
    void fetch(payload.url, { method: "PATCH", body: payload.body, headers, keepalive: true }).catch(() => {});
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  return {
    dispose() {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    },
  };
}
