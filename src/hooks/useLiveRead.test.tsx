import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveRead } from "./useLiveRead";

type Tick = { rev: number; readAt: number | null };
const hook = <T,>(read: () => Promise<T>) => renderHook(({ tick }: { tick: Tick }) => useLiveRead<T>(read, tick), { initialProps: { tick: { rev: 0, readAt: null } as Tick } });
const pass = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a projection kept live while its screen stays open", () => {
  it("is read again when what waits changes, and on the slow timer", async () => {
    const read = vi.fn(async () => 1);
    const h = hook(read); await pass();
    expect(read).toHaveBeenCalledTimes(1);
    h.rerender({ tick: { rev: 1, readAt: 1 } }); await pass();
    expect(read).toHaveBeenCalledTimes(2);
    h.rerender({ tick: { rev: 1, readAt: 2 } }); await pass();                       // the same answer again: nothing to re-read
    expect(read).toHaveBeenCalledTimes(2);
    await pass(30_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("an older answer that arrives late does not replace a newer one", async () => {
    const waiting: ((v: string) => void)[] = [];
    const read = vi.fn(() => new Promise<string>((r) => waiting.push(r)));
    const h = hook(read); await pass();
    h.rerender({ tick: { rev: 1, readAt: 1 } }); await pass();
    await act(async () => { waiting[1]("after the decision"); }); await pass();
    await act(async () => { waiting[0]("before the decision"); }); await pass();
    expect(h.result.current.data).toBe("after the decision");
  });

  it("keeps what it last read when a read fails, says so, and tries again at the store's next reading until one succeeds", async () => {
    let up = true; let n = 0;
    const read = vi.fn(async () => { if (!up) throw new Error("no"); return ++n; });
    const h = hook(read); await pass();
    up = false; h.rerender({ tick: { rev: 1, readAt: 1 } }); await pass();
    expect([h.result.current.data, h.result.current.failed]).toEqual([1, true]);
    h.rerender({ tick: { rev: 1, readAt: 2 } }); await pass();
    expect(read).toHaveBeenCalledTimes(3);
    up = true; h.rerender({ tick: { rev: 1, readAt: 3 } }); await pass();
    expect([h.result.current.data, h.result.current.failed]).toEqual([2, false]);
  });

  it("shows nothing from before when asked to read something else", async () => {
    const first = async () => "A", second = () => new Promise<string>(() => {});
    const h = renderHook(({ read }) => useLiveRead<string>(read, { rev: 0, readAt: null }), { initialProps: { read: first as () => Promise<string> } });
    await pass();
    expect(h.result.current.data).toBe("A");
    h.rerender({ read: second }); await pass();
    expect(h.result.current.data).toBeNull();
  });
});
