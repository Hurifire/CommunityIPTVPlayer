# Parte 1 — Só TV em direto + lista de canais com qualidade medida

> Execução inline (superpowers:executing-plans). Passos com `- [ ]`.

**Goal:** A app passa a mostrar só TV em direto, com uma lista de canais no ecrã principal que junta as versões de cada canal ([HD], [FHD], LOW…) e mostra a qualidade real medida de cada uma.

**Architecture:** Funções puras testadas (`channelVariants.ts`, `streamQuality.ts`) + um endpoint novo no relay Rust (`/api/probe`) que corre `ffmpeg -c copy -f null` 8 s e devolve o stderr; o parse é feito em TypeScript. A UI nova (`LiveHome`) substitui a pesquisa como forma principal de chegar aos canais.

**Tech Stack:** React 19 + TypeScript + Tailwind, Tauri 2 (relay axum), `node --test`.

**Spec:** maquete aprovada `scratchpad/ui/maquete-qualidade.html` + medições `scratchpad/medir/out/resultados.json`.

## Global Constraints
- Texto da UI em português de Portugal.
- Nada de credenciais em cache, logs ou capturas: a chave da cache é `host + stream id`.
- Medir uma versão de cada vez e só com nada a tocar (contas de 1 ligação).
- Sem relay (web/Worker) a medição fica escondida; a lista funciona na mesma.
- Testes: `node --test "src/**/*.test.ts"`; `npm run lint`; `npm run build`; `cargo test` em `src-tauri`.

## Review Focus
1. Nomes sem etiqueta de qualidade e canais com a mesma base em países diferentes ("FR: TF1" ≠ "TF1") → grupos separados.
2. Saída do ffmpeg 6.1.1 do Android ("kB" em vez de "KiB", sem linha `[out#0/null]`) → débito ainda calculado ou `null`, nunca NaN.
3. Fornecedor responde 5xx/timeout na medição → erro mostrado, nada fica em cache como medido.
4. Playlists M3U grandes (milhares de canais) → lista virtualizada por blocos, sem bloquear.
5. Utilizador carrega num canal durante uma medição → a medição é cancelada antes de abrir o canal.

---

### Task 1: Agrupar versões (`src/utils/channelVariants.ts`)
- Produces: `parseVariantName(title): {base: string; key: string; variant: VariantTag}`; `type VariantTag = "4K"|"FHD"|"HD"|"HEVC"|"normal"|"LOW"`; `groupChannelVariants(items: PlaylistItem[]): ChannelGroup[]` com `ChannelGroup = {key, name, logo?, groups: string[], variants: {tag: VariantTag; item: PlaylistItem}[]}` (variantes ordenadas 4K, FHD, HD, HEVC, normal, LOW; ordem dos grupos = 1.ª aparição).
- Testes: `[HD]`/`[FHD]`/`[HEVC]`/`LOW`/`FHD` sem parênteses/`HD+` não é etiqueta; prefixo `PT:` mantém-se na chave; duas entradas com a mesma etiqueta ficam ambas (sufixo de índice no rótulo).

### Task 2: Ler a medição (`src/utils/streamQuality.ts`)
- Produces: `parseProbeOutput(stderr): ProbeResult | null` com `{videoCodec, profile?, width, height, fps, interlaced: boolean, audioCodec?, bitrateKbps: number|null, durationS: number|null}`; `scoreQuality(p, opts?: {phoneDecodes?: (codec)=>boolean}): {score, effectiveLines, warnings: QualityWarning[]}`; `pickRecommended(results): index|null`; `qualityLabel(p): string` (ex.: "720p 50", "1080i 25").
- Testes com as 3 fixtures (`src/utils/__fixtures__/probe-*.txt`): 1080i deteta `interlaced`, 720p50 ganha a 1080i, HEVC tem aviso de conversão no telemóvel; variante "kB".
- Cache: `src/utils/qualityCache.ts` — `getCachedQuality(item)`, `setCachedQuality(item, result)`, chave `host|xuiId` ou hash da URL sem query; 7 dias.

### Task 3: Importar só TV em direto
- `xtream.ts`: sem pedidos VOD/séries e sem duplicados catch-up. `loadPlaylistSource.ts`: M3U filtrado a `section==="live"`. Teste em `loadPlaylistSource.test.ts` ou unitário do filtro.

### Task 4: Endpoint `/api/probe` no relay + middleware vite
- `relay.rs`: `GET /api/probe?url=` → `{ok, stderr}`; mutex estático, timeout 25 s, `kill_on_drop`, UA `PLAYER_UA`. Teste cargo do parse do pedido.
- `vite.config.ts` (dev): mesmo endpoint com `ffmpeg-static` ou ffmpeg do sistema.
- Cliente: `src/utils/probeStream.ts` → `probeStream(url, signal): Promise<ProbeResult>`.

### Task 5: UI `LiveHome`
- `src/components/live/LiveHome.tsx`: cabeçalho "TV em direto", seletor de categoria com contagens, chips Todos/Favoritos/Vistos há pouco, linhas com chips de qualidade (✓ recomendado, amarelo para avisos, "ainda não medido"), botão "Medir esta categoria"/"Medir canal".
- `App.tsx`: ecrã principal = player (só com canal) + LiveHome; gestão de listas e definições numa folha "Definições".
- Distintivo no player com a qualidade real (`videoWidth/videoHeight` + medição).
- Capturas 390 px e 1440 px, antes e depois.
