// v49.293 / D466：组件固化。视图把查到的图片、人名、读音、词条登记在这里；复制 / 制卡时随组件一起带走，
// 之后离线、清缓存或删除词典都按当时的样子显示。
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import type { Frozen } from "../../lib/genui/spec";

interface Store {
  data: Frozen;
}
const FrozenContext = createContext<Store | null>(null);

/** 单条上限：超长词条不固化，显示时再查 */
const ITEM_MAX = 60_000;

export function useFrozenStore(initial?: Frozen): Store {
  const seed = useMemo(() => JSON.stringify(initial ?? {}), [initial]);
  const ref = useRef<{ seed: string; store: Store } | null>(null);
  if (ref.current?.seed !== seed) ref.current = { seed, store: { data: { ...ref.current?.store.data, ...initial } } };
  return ref.current.store;
}

export const FrozenProvider = ({ store, children }: { store: Store; children: ReactNode }) => <FrozenContext.Provider value={store}>{children}</FrozenContext.Provider>;

/** 读取固化内容；keep 登记本次查到的结果 */
export function useFrozen() {
  const store = useContext(FrozenContext);
  const get = useCallback(<T,>(key: string): T | undefined => store?.data[key] as T | undefined, [store]);
  const keep = useCallback((key: string, value: unknown) => {
    if (store && value != null && JSON.stringify(value).length <= ITEM_MAX) store.data[key] = value;
  }, [store]);
  return { get, keep };
}
