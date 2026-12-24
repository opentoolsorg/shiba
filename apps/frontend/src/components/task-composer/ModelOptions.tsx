import { type JSX, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Star } from "lucide-react";
import { MODEL_CAPABILITIES } from "@shiba/shared";
import { useWhoami } from "../../live-status";
import { readModelFavorites, writeModelFavorites } from "../../model-favorites";
import { menuCheckClass, menuRowClass, sectionLabelClass } from "./composer-ui";

export function ModelOptions({ models, selected, onPick }: {
  models: readonly string[];
  selected: string;
  onPick: (model: string) => void;
}): JSX.Element {
  const { state } = useWhoami();
  const actor = state.kind === "data" && typeof state.data.agent === "string" ? state.data.agent.trim() : "";
  const stored = useMemo(() => actor ? readModelFavorites(actor) : [], [actor]);
  const [overrides, setOverrides] = useState<{ actor: string; ids: readonly string[] }>();
  const favorites = overrides?.actor === actor ? overrides.ids : stored;
  const prefix = useId();
  const restoreFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!restoreFocus.current) return;
    document.getElementById(restoreFocus.current)?.focus();
    restoreFocus.current = null;
  }, [favorites]);

  const renderModel = (model: string) => {
    const favorite = favorites.includes(model);
    const caps = MODEL_CAPABILITIES[model];
    const badgeId = `${prefix}-${model}-badges`;
    const starId = `${prefix}-${model}-star`;
    return (
      <div key={model} className="flex min-w-0 items-center">
        <button
          type="button"
          aria-label={model}
          aria-describedby={caps ? badgeId : undefined}
          aria-pressed={model === selected}
          className={`${menuRowClass} min-w-0 flex-1 justify-between font-mono focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)`}
          onClick={() => onPick(model)}
        >
          <span className="min-w-0">
            <span className="block break-all">{model}</span>
            {caps ? (
              <span id={badgeId} className="mt-1 flex flex-wrap gap-1 font-sans text-[11px] text-(--muted-foreground-1)">
                {caps.imageInput ? <span className="rounded-sm border border-(--border-1) px-1.5">Image input</span> : null}
                {caps.reasoning ? <span className="rounded-sm border border-(--border-1) px-1.5">Reasoning</span> : null}
              </span>
            ) : null}
          </span>
          {model === selected ? <Check aria-hidden="true" className={menuCheckClass} /> : null}
        </button>
        <button
          id={starId}
          type="button"
          aria-label={`Favorite ${model}`}
          aria-pressed={favorite}
          disabled={!actor}
          className="flex size-11 shrink-0 items-center justify-center rounded-button text-(--muted-foreground-1) hover:bg-(--secondary-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) aria-pressed:text-(--text-link) disabled:opacity-40"
          onClick={(event) => {
            if (!actor) return;
            if (document.activeElement === event.currentTarget) restoreFocus.current = starId;
            const ids = favorite ? favorites.filter((entry) => entry !== model) : [...favorites, model];
            writeModelFavorites(actor, ids);
            setOverrides({ actor, ids });
          }}
        >
          <Star aria-hidden="true" className={`size-4 ${favorite ? "fill-current" : ""}`} />
        </button>
      </div>
    );
  };
  const pinned = models.filter((model) => favorites.includes(model));
  const unpinned = models.filter((model) => !favorites.includes(model));
  return <>
    {pinned.length > 0 ? (
      <div role="group" aria-labelledby={`${prefix}-favorites`}>
        <p id={`${prefix}-favorites`} className={`px-3 pt-2 ${sectionLabelClass}`}>Favorites</p>
        {pinned.map(renderModel)}
      </div>
    ) : null}
    {unpinned.length > 0 ? (
      <div role="group" aria-labelledby={`${prefix}-models`}>
        <p id={`${prefix}-models`} className={`px-3 pt-2 ${sectionLabelClass}`}>Models</p>
        {unpinned.map(renderModel)}
      </div>
    ) : null}
  </>;
}
