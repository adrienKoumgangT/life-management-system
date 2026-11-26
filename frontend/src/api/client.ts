export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

type StepUpHandler = () => Promise<void>;
let stepUpHandler: StepUpHandler | null = null;
export const setStepUpHandler = (h: StepUpHandler | null) => {
  stepUpHandler = h;
};

/** JSON request helper. Retries once after the user re-authenticates when the API asks for step-up. */
export async function api<T = void>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Requested-With": "life" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const code: string = data?.code ?? "error";
    if (code === "step_up_required" && stepUpHandler && !retried) {
      await stepUpHandler();
      return api<T>(method, path, body, true);
    }
    throw new ApiError(res.status, code, data?.detail ?? res.statusText);
  }
  return data as T;
}

export const get = <T,>(path: string) => api<T>("GET", path);
export const post = <T = void,>(path: string, body?: unknown) => api<T>("POST", path, body ?? {});
export const put = <T = void,>(path: string, body?: unknown) => api<T>("PUT", path, body);
export const patch = <T = void,>(path: string, body?: unknown) => api<T>("PATCH", path, body);
export const del = <T = void,>(path: string) => api<T>("DELETE", path);
