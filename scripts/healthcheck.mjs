// Internal Docker liveness probe: only a local HTTP health route is queried.
// No credentials, database reads, external network or user data.
const port = Number(process.env.PORT ?? "8000");
try {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid PORT");
  }
  const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });
  if (response.status !== 200 || (await response.json())?.status !== "ok") {
    throw new Error("Unhealthy response");
  }
} catch {
  process.exitCode = 1;
}
