import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

// 戻る先のデータや入力値は React 内にだけ保持する。履歴には世代と深さだけを記録する。
const layers = ["sheet", "consult", "documents", "details", "page", "tabs"] as const;
type Layer = typeof layers[number];
type Entry = { count: number; back: () => void };

let generation = 0;
function navigation() {
  const session = performance.timeOrigin + "-" + (++generation);
  const entries = new Map<Layer, Entry>();
  let depth = 0;
  let mounted = false;
  let moving = false;
  function sync() {
    if (!mounted || moving) return;
    const target = [...entries.values()].reduce((n, entry) => n + entry.count, 0);
    if (depth > target) {
      // 画面のボタンで既に閉じた。popstate で二重に戻らない。
      moving = true;
      history.go(target - depth);
    } else {
      if (depth === 0 && target > 0) {
        history.replaceState({ ...history.state, doorSession: session, doorDepth: 0 }, "");
      }
      while (depth < target) history.pushState({ doorSession: session, doorDepth: ++depth }, "");
    }
  }
  function pop(event: PopStateEvent) {
    const previous = depth;
    // 前の利用者の画面を閉じた際の非同期の戻りが、切替後に届く場合がある。
    if (!event.state?.doorSession) return;
    const current = event.state.doorSession === session;
    depth = current ? event.state.doorDepth : 0;
    if (current && !moving && depth < previous) {
      // 保存中や未保存の警告で閉じなかった場合も、描画後の深さに戻す。
      const top = layers.find(layer => entries.has(layer));
      if (top) flushSync(entries.get(top)!.back);
    }
    moving = false;
    sync();
  }
  return {
    listen() {
      mounted = true;
      window.addEventListener("popstate", pop);
      queueMicrotask(sync);
      return () => {
        mounted = false;
        window.removeEventListener("popstate", pop);
      };
    },
    set(layer: Layer, entry: Entry) {
      if (entry.count) entries.set(layer, entry);
      // 遷移元の解除と遷移先の登録が両方終わってから履歴を合わせる。
      queueMicrotask(sync);
      return () => {
        if (entries.get(layer) === entry) entries.delete(layer);
        queueMicrotask(sync);
      };
    },
  };
}

const Navigation = createContext<ReturnType<typeof navigation> | null>(null);
export function PlanHistory({ children }: { children: ReactNode }) {
  const [nav] = useState(navigation);
  useLayoutEffect(nav.listen, [nav]);
  return <Navigation.Provider value={nav}>{children}</Navigation.Provider>;
}

export function useBack(layer: Layer, active: boolean | number, back: () => void) {
  const nav = useContext(Navigation);
  useLayoutEffect(() => nav?.set(layer, { count: Number(active), back }), [nav, layer, active, back]);
}
