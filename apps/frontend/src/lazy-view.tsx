import { type ComponentProps, type ComponentType, lazy, type ReactElement, Suspense, useState } from "react";

/**
 * Code-split a rarely-first-viewed view out of the main chunk. The returned
 * component keeps the original props and shows a quiet placeholder while its
 * chunk loads, so call sites stay a drop-in `<View … />`. `preload()` fetches
 * the chunk ahead of the first render when the view is likely to be next. A
 * view that is already loaded renders at once, without the placeholder. Pass
 * `quiet` for a piece that often shows nothing, so its load shows nothing too.
 * Pass `failed` for a piece beside the page: when its chunk does not load, this
 * shows in its place. Without it, the error page replaces the whole dashboard.
 */
export function lazyView<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
  { quiet = false, failed }: { quiet?: boolean; failed?: ComponentType<ComponentProps<T>> } = {},
): ((props: ComponentProps<T>) => ReactElement) & { preload: () => Promise<unknown>; isLoaded: () => boolean } {
  let ready: ComponentType<ComponentProps<T>> | null = null;
  const preload = async () => {
    const module = await load();
    ready = module.default as unknown as ComponentType<ComponentProps<T>>;
    return module;
  };
  const show = () => failed ? preload().catch(() => ({ default: failed })) : preload();
  const Loaded = lazy(show as typeof preload) as unknown as ComponentType<ComponentProps<T>>;
  function LazyView(props: ComponentProps<T>): ReactElement {
    // Chosen once per mount: a change of component type would drop the view's state.
    const [Ready] = useState(() => ready);
    if (Ready) return <Ready {...props} />;
    return (
      <Suspense
        fallback={quiet ? null :
          <div className="p-6 text-sm text-(--muted-foreground-2)" role="status">
            Loading…
          </div>
        }
      >
        <Loaded {...props} />
      </Suspense>
    );
  }
  return Object.assign(LazyView, { preload, isLoaded: () => ready !== null });
}

/** Runs once the browser is idle. Safari has no requestIdleCallback. */
export function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 5_000 });
    return () => window.cancelIdleCallback(id);
  }
  const timer = window.setTimeout(run, 1_000);
  return () => window.clearTimeout(timer);
}
