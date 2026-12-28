// One transient message at the bottom of the screen, from anywhere on the
// client. <Toaster /> in the root layout renders it.

export type Toast = { id: number; message: string; tone: "info" | "error" };

let current: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: Toast | null) {
  current = next;
  listeners.forEach((l) => l());
}

export function toast(message: string, tone: Toast["tone"] = "info"): void {
  clearTimeout(timer);
  set({ id: nextId++, message, tone });
  // Errors stay longer: they ask for something, a confirmation doesn't.
  timer = setTimeout(() => set(null), tone === "error" ? 6000 : 2600);
}

export const toastStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => current,
  getServer: () => null,
};
