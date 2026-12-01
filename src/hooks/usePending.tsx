import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { NO_PENDING, type PendingSnapshot, type PendingStore } from "../data/pending";
import type { DesktopApi } from "../data/desktop";

// The one store of what waits for the person, shared by every screen (see data/pending.ts). A screen rendered without a provider
// (a test, an embedded view) gets "nothing has said anything", which makes no claim in either direction.
interface Ctx { store: PendingStore | null; desktop: DesktopApi | null }
const PendingContext = createContext<Ctx>({ store: null, desktop: null });
const noSubscribe = () => () => {};

export function PendingProvider({ store, desktop, children }: { store: PendingStore | null; desktop: DesktopApi | null; children: ReactNode }) {
  useEffect(() => (store ? store.start() : undefined), [store]);       // the one polling loop of the whole app
  return <PendingContext.Provider value={{ store, desktop }}>{children}</PendingContext.Provider>;
}

export function usePending(): { pending: PendingSnapshot; store: PendingStore | null; desktop: DesktopApi | null } {
  const { store, desktop } = useContext(PendingContext);
  const pending = useSyncExternalStore(store ? store.subscribe : noSubscribe, store ? store.getSnapshot : () => NO_PENDING, () => NO_PENDING);
  return { pending, store, desktop };
}

/** The store's snapshot, for the one component that owns the store (and so cannot read it through its own provider). */
export function useSnapshot(store: PendingStore | null): PendingSnapshot {
  return useSyncExternalStore(store ? store.subscribe : noSubscribe, store ? store.getSnapshot : () => NO_PENDING, () => NO_PENDING);
}
