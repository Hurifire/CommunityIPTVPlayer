import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Check, Gauge, Loader2, Search, Settings, Square, Star, X } from "lucide-react";
import type { PlaylistItem } from "../../types/models";
import { useInfiniteList } from "../../hooks/useInfiniteList";
import type { QualityMeasurements } from "../../hooks/useQualityMeasurements";
import { groupChannelVariants, type ChannelGroup, type ChannelVariant } from "../../utils/channelVariants";
import {
  formatMbps,
  pickRecommended,
  qualityShort,
  qualitySummary,
  scoreQuality,
  type ProbeResult,
} from "../../utils/streamQuality";

type Filter = "all" | "favorites" | "recents";
const ALL = "__all__";
const CATEGORY_KEY = "ctv.liveCategory";
/** Seconds one measurement takes, connection included (for the estimate). */
const SECONDS_PER_PROBE = 12;
const MEASURE_ALL_LIMIT = 60;

export interface LiveHomeProps {
  items: PlaylistItem[];
  favoriteSet: Set<string>;
  recentsItems: PlaylistItem[];
  currentItem: PlaylistItem | null;
  /** Size of the picture actually on screen, from the <video> element. */
  playingSize: { width: number; height: number } | null;
  canMeasure: boolean;
  quality: QualityMeasurements;
  settingsAttention?: boolean;
  onPlay: (item: PlaylistItem) => void;
  onStop: () => void;
  onToggleFavorite: (item: PlaylistItem) => void;
  onRemoveFavorites: (itemIds: string[]) => void;
  onOpenSettings: () => void;
  onAddPlaylist: () => void;
}

const normalise = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function initials(name: string): string {
  const words = name.replace(/^[A-Z]{2}\s*:\s*/, "").split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

function readCategory(): string {
  try {
    return localStorage.getItem(CATEGORY_KEY) ?? ALL;
  } catch {
    return ALL;
  }
}

/** Measured result per version plus the index of the recommended one. */
function useGroupQuality(group: ChannelGroup, quality: QualityMeasurements) {
  const results = group.variants.map((v) => quality.get(v.item)?.result ?? null);
  const recommended = group.variants.length > 1 ? pickRecommended(results) : null;
  return { results, recommended };
}

export const LiveHome = ({
  items,
  favoriteSet,
  recentsItems,
  currentItem,
  playingSize,
  canMeasure,
  quality,
  settingsAttention,
  onPlay,
  onStop,
  onToggleFavorite,
  onRemoveFavorites,
  onOpenSettings,
  onAddPlaylist,
}: LiveHomeProps) => {
  const [category, setCategoryState] = useState<string>(readCategory);
  const [filter, setFilter] = useState<Filter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => groupChannelVariants(items), [items]);
  const searchNames = useMemo(() => new Map(groups.map((g) => [g.key, normalise(g.name)])), [groups]);
  const deferredQuery = useDeferredValue(query);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of groups) for (const c of g.groups) counts.set(c, (counts.get(c) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt"));
  }, [groups]);

  const activeCategory = category === ALL || categories.some(([c]) => c === category) ? category : ALL;
  const setCategory = (value: string) => {
    setCategoryState(value);
    try {
      localStorage.setItem(CATEGORY_KEY, value);
    } catch {
      /* private mode */
    }
  };

  const visibleGroups = useMemo(() => {
    const q = normalise(deferredQuery.trim());
    if (q) return groups.filter((g) => searchNames.get(g.key)!.includes(q));
    if (filter === "favorites") {
      return groups.filter((g) => g.variants.some((v) => favoriteSet.has(v.item.id)));
    }
    if (filter === "recents") {
      const order = new Map(recentsItems.map((item, i) => [item.id, i]));
      return groups
        .map((g) => ({ g, rank: Math.min(...g.variants.map((v) => order.get(v.item.id) ?? Infinity)) }))
        .filter((x) => x.rank !== Infinity)
        .sort((a, b) => a.rank - b.rank)
        .map((x) => x.g);
    }
    if (activeCategory === ALL) return groups;
    return groups.filter((g) => g.groups.includes(activeCategory));
  }, [groups, searchNames, deferredQuery, filter, favoriteSet, recentsItems, activeCategory]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [activeCategory, filter, query]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const { visibleCount, hasMore, sentinelRef } = useInfiniteList(visibleGroups.length, {
    initialCount: 60,
    step: 60,
  });

  // A channel from another list (or one no longer in this one) still gets
  // its card, so "Parar" never disappears while something plays.
  const currentGroup = useMemo(() => {
    if (!currentItem) return null;
    return (
      groups.find((g) => g.variants.some((v) => v.item.id === currentItem.id)) ??
      groupChannelVariants([currentItem])[0]
    );
  }, [groups, currentItem]);

  // Offer "measure all" only for short lists; stop counting past the limit so
  // a 3000-channel "Todas" view stays cheap on every render.
  const unmeasured: PlaylistItem[] = [];
  // Each version needs a cache lookup; skip the scan for very long lists.
  if (canMeasure && visibleGroups.length <= MEASURE_ALL_LIMIT) {
    outer: for (const g of visibleGroups) {
      for (const v of g.variants) {
        if (quality.get(v.item)) continue;
        unmeasured.push(v.item);
        if (unmeasured.length > MEASURE_ALL_LIMIT) break outer;
      }
    }
  }

  const measuring = quality.measuringId !== null;
  const measureBlockedReason = currentItem ? "Pára o canal para medir: o fornecedor só deixa uma ligação." : null;

  // App's play handler stops any measurement before the stream starts.
  const play = onPlay;

  return (
    <section className="flex h-full min-h-0 flex-col gap-2" aria-label="TV em direto">
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-lg font-semibold text-slate-50">TV em direto</h1>
        <button
          type="button"
          className="btn h-11 w-11 justify-center p-0"
          aria-label={searchOpen ? "Fechar pesquisa" : "Procurar canal"}
          aria-pressed={searchOpen}
          onClick={() => {
            setSearchOpen((open) => !open);
            setQuery("");
          }}
        >
          {searchOpen ? <X size={18} /> : <Search size={18} />}
        </button>
        <button
          type="button"
          className="btn relative h-11 w-11 justify-center p-0"
          aria-label="Definições e listas"
          onClick={onOpenSettings}
        >
          <Settings size={18} />
          {settingsAttention ? (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950" aria-hidden />
          ) : null}
        </button>
      </div>

      {currentItem && currentGroup ? (
        <NowPlaying
          group={currentGroup}
          currentItem={currentItem}
          playingSize={playingSize}
          quality={quality}
          onPlay={play}
          onStop={onStop}
        />
      ) : null}

      {searchOpen ? (
        <input
          ref={searchRef}
          className="input h-11"
          type="search"
          placeholder="Nome do canal"
          aria-label="Nome do canal"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm text-slate-400">
            <span className="shrink-0">Categoria:</span>
            <select
              className="input h-11 min-w-0 flex-1 py-0 font-medium text-slate-100"
              value={activeCategory}
              onChange={(e) => {
                setCategory(e.target.value);
                setFilter("all");
              }}
            >
              <option value={ALL}>Todas ({groups.length})</option>
              {categories.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2" role="group" aria-label="Mostrar">
            {(
              [
                ["all", "Todos"],
                ["favorites", "Favoritos"],
                ["recents", "Vistos há pouco"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                className={clsx(
                  "h-9 rounded-full border px-3.5 text-sm transition",
                  filter === id
                    ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-100"
                    : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]",
                )}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      {canMeasure && unmeasured.length > 0 && unmeasured.length <= MEASURE_ALL_LIMIT && !measuring ? (
        <button
          type="button"
          className="btn h-10 justify-center text-sm"
          disabled={measureBlockedReason !== null}
          title={measureBlockedReason ?? undefined}
          onClick={() => quality.measure(unmeasured)}
        >
          <Gauge size={16} />
          Medir {unmeasured.length} {unmeasured.length === 1 ? "versão" : "versões"} (~
          {Math.max(1, Math.round((unmeasured.length * SECONDS_PER_PROBE) / 60))} min)
        </button>
      ) : null}
      {measuring ? (
        <div className="flex items-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-sm text-cyan-100" role="status">
          <Loader2 size={16} className="animate-spin" />
          <span className="flex-1">
            A medir… {quality.pending === 1 ? "falta 1 versão" : `faltam ${quality.pending} versões`}
          </span>
          <button type="button" className="btn h-8 px-3 py-0 text-xs" onClick={quality.cancel}>
            Parar
          </button>
        </div>
      ) : null}

      <div ref={listRef} className="panel panel-scroll min-h-0 flex-1 overflow-y-auto p-0">
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm text-slate-400">
            <p>Ainda não há canais. Junta a tua lista do fornecedor.</p>
            <button type="button" className="btn btn-primary h-11" onClick={onAddPlaylist}>
              Juntar lista
            </button>
          </div>
        ) : visibleGroups.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-slate-400">
            {filter === "favorites"
              ? "Ainda não tens favoritos. Toca na estrela de um canal."
              : filter === "recents"
                ? "Ainda não viste nenhum canal."
                : "Nenhum canal com esse nome."}
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {visibleGroups.slice(0, visibleCount).map((group) => (
              <ChannelRow
                key={group.key}
                group={group}
                currentItemId={currentItem?.id}
                favorite={group.variants.some((v) => favoriteSet.has(v.item.id))}
                quality={quality}
                canMeasure={canMeasure}
                measureBlockedReason={measureBlockedReason}
                onPlay={play}
                onToggleFavorite={() => {
                  const favs = group.variants.filter((v) => favoriteSet.has(v.item.id));
                  if (favs.length > 0) onRemoveFavorites(favs.map((v) => v.item.id));
                  else onToggleFavorite(group.variants[0].item);
                }}
              />
            ))}
          </ul>
        )}
        {hasMore ? (
          <div ref={sentinelRef} className="px-3 py-3 text-center text-xs text-slate-500">
            A carregar mais canais…
          </div>
        ) : null}
      </div>
    </section>
  );
};

interface ChannelRowProps {
  group: ChannelGroup;
  currentItemId?: string;
  favorite: boolean;
  quality: QualityMeasurements;
  canMeasure: boolean;
  measureBlockedReason: string | null;
  onPlay: (item: PlaylistItem) => void;
  onToggleFavorite: () => void;
}

const ChannelRow = ({
  group,
  currentItemId,
  favorite,
  quality,
  canMeasure,
  measureBlockedReason,
  onPlay,
  onToggleFavorite,
}: ChannelRowProps) => {
  const { results, recommended } = useGroupQuality(group, quality);
  const missing = group.variants.filter((_, i) => !results[i]).map((v) => v.item);
  const playing = group.variants.some((v) => v.item.id === currentItemId);
  return (
    <li className={clsx("px-3 py-3", playing && "bg-gradient-to-r from-cyan-500/12 via-sky-500/6 to-transparent")}>
      <div className="flex items-center gap-3">
        {group.logo ? (
          <img
            src={group.logo}
            alt=""
            className="h-10 w-10 shrink-0 rounded-xl bg-slate-950 object-contain ring-1 ring-white/10"
            loading="lazy"
          />
        ) : (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-700 to-slate-900 text-sm font-semibold text-slate-300 ring-1 ring-white/10">
            {initials(group.name)}
          </div>
        )}
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => onPlay(group.variants[recommended ?? 0].item)}
        >
          <span className="line-clamp-1 font-medium text-slate-100">{group.name}</span>
        </button>
        {canMeasure && missing.length > 0 ? (
          <button
            type="button"
            className="btn h-10 shrink-0 px-2.5 py-0 text-xs"
            disabled={measureBlockedReason !== null || missing.some((m) => m.id === quality.measuringId)}
            title={measureBlockedReason ?? "Medir a qualidade real destas versões"}
            aria-label={`Medir ${group.name}`}
            onClick={() => quality.measure(missing)}
          >
            <Gauge size={15} />
            Medir
          </button>
        ) : null}
        <button
          type="button"
          className="btn h-10 w-10 shrink-0 justify-center p-0"
          aria-label={favorite ? `Tirar ${group.name} dos favoritos` : `Juntar ${group.name} aos favoritos`}
          aria-pressed={favorite}
          onClick={onToggleFavorite}
        >
          <Star size={16} className={favorite ? "fill-amber-300 text-amber-300" : "text-slate-400"} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 pl-[3.25rem] sm:grid-cols-3">
        {group.variants.map((variant, i) => (
          <VariantChip
            key={variant.item.id}
            variant={variant}
            result={results[i]}
            recommended={recommended === i}
            active={variant.item.id === currentItemId}
            measuring={quality.measuringId === variant.item.id}
            error={quality.errorFor(variant.item)}
            onPlay={() => onPlay(variant.item)}
          />
        ))}
      </div>
    </li>
  );
};

interface VariantChipProps {
  variant: ChannelVariant;
  result: ProbeResult | null;
  recommended: boolean;
  active: boolean;
  measuring: boolean;
  error: string | null;
  onPlay: () => void;
}

const VariantChip = ({ variant, result, recommended, active, measuring, error, onPlay }: VariantChipProps) => {
  const warn = result ? scoreQuality(result).warnings.length > 0 : false;
  let detail: string;
  if (measuring) detail = "a medir…";
  else if (result) detail = qualitySummary(result);
  else if (error) detail = error;
  else detail = "ainda não medido";
  return (
    <button
      type="button"
      onClick={onPlay}
      title={error ?? undefined}
      aria-label={`Ver versão ${variant.label}: ${detail}${recommended ? ", recomendada" : ""}`}
      className={clsx(
        "min-h-11 rounded-xl border px-2.5 py-1.5 text-left transition",
        active
          ? "border-cyan-400/70 bg-cyan-500/15"
          : recommended
            ? "border-emerald-400/50 bg-emerald-500/10 hover:bg-emerald-500/15"
            : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]",
      )}
    >
      <span className="flex items-center gap-1 text-sm font-semibold text-slate-100">
        {recommended ? <Check size={14} className="text-emerald-300" aria-hidden /> : null}
        {variant.label}
      </span>
      <span
        className={clsx(
          "block text-xs leading-snug",
          measuring
            ? "animate-pulse text-cyan-200"
            : error && !result
              ? "text-rose-300"
              : warn
                ? "text-amber-300"
                : result
                  ? "text-slate-300"
                  : "text-slate-500",
        )}
      >
        {detail}
      </span>
    </button>
  );
};

interface NowPlayingProps {
  group: ChannelGroup;
  currentItem: PlaylistItem;
  playingSize: { width: number; height: number } | null;
  quality: QualityMeasurements;
  onPlay: (item: PlaylistItem) => void;
  onStop: () => void;
}

const codecName = (codec?: string) =>
  codec ? ({ h264: "H.264", hevc: "HEVC (H.265)", aac: "AAC", ac3: "AC-3", eac3: "E-AC-3", mp2: "MP2", mp3: "MP3" } as Record<string, string>)[codec] ?? codec.toUpperCase() : null;

const NowPlaying = ({ group, currentItem, playingSize, quality, onPlay, onStop }: NowPlayingProps) => {
  const { results, recommended } = useGroupQuality(group, quality);
  const index = group.variants.findIndex((v) => v.item.id === currentItem.id);
  const variant = group.variants[index];
  const result = results[index];
  const score = result ? scoreQuality(result) : null;
  const recommendedVariant = recommended !== null && recommended !== index ? group.variants[recommended] : null;
  const shrunk = result && playingSize && playingSize.height > 0 && playingSize.height < result.height - 8;

  const rows: Array<[string, string]> = [];
  if (result) {
    rows.push(["Imagem", `${result.width}×${result.height}, ${result.interlaced === null ? "varrimento desconhecido" : result.interlaced ? "entrelaçada" : "progressiva"}`]);
    if (result.fps) rows.push(["Fluidez", `${result.fps} imagens/s`]);
    if (result.bitrateKbps !== null) rows.push(["Débito médio", formatMbps(result.bitrateKbps)]);
    const formats = [codecName(result.videoCodec), codecName(result.audioCodec)].filter(Boolean).join(" + ");
    rows.push(["Formato", formats]);
    rows.push([
      "Convertido pelo telemóvel",
      score?.warnings.includes("converted") ? "Sim (mais lento, pode falhar)" : "Não (melhor imagem)",
    ]);
  } else if (playingSize) {
    rows.push(["Imagem no ecrã", `${playingSize.width}×${playingSize.height}`]);
  }

  return (
    <div className="panel space-y-2 p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">A ver agora</p>
          <p className="line-clamp-1 font-semibold text-slate-50">
            {group.name} · versão {variant?.label ?? "?"}
          </p>
          {result ? <p className="text-xs text-slate-400">{qualitySummary(result)}</p> : null}
        </div>
        <button type="button" className="btn h-10 shrink-0 px-3 py-0 text-sm" onClick={onStop}>
          <Square size={14} />
          Parar
        </button>
      </div>
      {rows.length > 0 ? (
        <details className="group rounded-xl bg-white/[0.03] text-xs">
          <summary className="cursor-pointer list-none px-2.5 py-2 text-slate-300 marker:hidden">
            Qualidade real desta versão <span className="text-slate-500 group-open:hidden">▸</span>
            <span className="hidden text-slate-500 group-open:inline">▾</span>
          </summary>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2.5 pb-2.5">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-slate-400">{k}</dt>
                <dd className="text-slate-100">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : (
        <p className="text-xs text-slate-500">Esta versão ainda não foi medida. Pára o canal e carrega em «Medir».</p>
      )}
      {shrunk ? (
        <p className="text-xs text-amber-300">
          O telemóvel está a converter esta versão para {playingSize.height} linhas.
        </p>
      ) : null}
      {score?.warnings.includes("interlaced") ? (
        <p className="text-xs text-amber-300">
          Esta versão vem entrelaçada: em movimento rápido (desporto) pode ter riscas.
          {recommendedVariant ? ` A ${recommendedVariant.label} costuma ficar mais limpa.` : ""}
        </p>
      ) : null}
      {group.variants.length > 1 ? (
        <div>
          <p className="mb-1 text-xs text-slate-400">Mudar de versão</p>
          <div className="flex flex-wrap gap-2">
            {group.variants.map((v, i) => (
              <button
                key={v.item.id}
                type="button"
                aria-pressed={i === index}
                className={clsx(
                  "inline-flex h-9 items-center gap-1 rounded-full border px-3 text-sm",
                  i === index
                    ? "border-cyan-400/70 bg-cyan-500/15 text-cyan-50"
                    : recommended === i
                      ? "border-emerald-400/50 text-emerald-100"
                      : "border-white/10 text-slate-200 hover:bg-white/[0.07]",
                )}
                onClick={() => i !== index && onPlay(v.item)}
              >
                {recommended === i ? <Check size={13} aria-hidden /> : null}
                {v.label}
                {results[i] ? <span className="text-slate-400">{qualityShort(results[i]!)}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
