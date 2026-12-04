import { type ComponentProps, type ComponentType, lazy, type ReactElement, Suspense } from "react";

/**
 * Code-split a rarely-first-viewed view out of the main chunk. The returned
 * component keeps the original props and shows a quiet placeholder while its
 * chunk loads, so call sites stay a drop-in `<View … />`.
 */
export function lazyView<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): (props: ComponentProps<T>) => ReactElement {
  const Loaded = lazy(load) as unknown as ComponentType<ComponentProps<T>>;
  return function LazyView(props: ComponentProps<T>): ReactElement {
    return (
      <Suspense
        fallback={
          <div className="p-6 text-sm text-[var(--muted-foreground-2)]" role="status">
            Loading…
          </div>
        }
      >
        <Loaded {...props} />
      </Suspense>
    );
  };
}
