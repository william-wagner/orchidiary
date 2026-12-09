import { actionsTitle, type DayComfort } from "@orchidiary/shared";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Photo, photoUrl, type WeatherDay } from "../lib/api.ts";
import { chipTone, EVENT_ICON, EVENT_LABEL } from "../lib/events.ts";
import { LOCAL_TZ, typedDate } from "../lib/format.ts";
import { type Box, reducedMotion, usePinchZoom } from "../lib/usePinchZoom.ts";
import { ShareSheet, type SharePlant } from "./ShareSheet.tsx";
import { Icon } from "./ui.tsx";

/** Ação do dia que vira legenda das fotos */
export interface DayAction {
  id: string;
  type: string;
  notes: string | null;
}

/** Clima do dia das fotos, no lugar onde a planta estava */
export interface DayClimate {
  weather: WeatherDay | null;
  /** Dentro de casa, o clima coletado é o de fora: só referência */
  environment: "indoor" | "outdoor" | null;
  /** O dia contra as faixas da ficha; null sem ficha ou sem clima */
  comfort: DayComfort | null;
}

const OPEN_MS = 220;
/** Arrasto horizontal além disto troca de foto; para baixo, além de DISMISS, fecha */
const SWIPE = 50;
const DISMISS = 110;
/** Espaço entre as fotos do carrossel */
const GAP = 10;
/** Margem mínima de cada lado da foto atual, onde as vizinhas aparecem */
const SIDE = 30;
const MAX_SLIDE = 760;
/** Toque simples espera o possível segundo toque antes de esconder a legenda */
const TAP_DELAY = 280;

const hour = (at: string) => new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ });
const decimal = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

function climateCells(w: WeatherDay) {
  const cells: Array<{ label: string; value: string }> = [];
  if (w.tempMin != null || w.tempMax != null) {
    const min = w.tempMin != null ? Math.round(w.tempMin) : null;
    const max = w.tempMax != null ? Math.round(w.tempMax) : null;
    cells.push({ label: "temp.", value: min != null && max != null ? `${min}–${max}°C` : `${min ?? max}°C` });
  }
  if (w.humidityMean != null) cells.push({ label: "umidade", value: `${Math.round(w.humidityMean)}%` });
  if (w.precipitation != null) cells.push({ label: "chuva", value: `${decimal(w.precipitation)} mm` });
  if (w.vpdMean != null) cells.push({ label: "VPD", value: `${decimal(w.vpdMean)} kPa` });
  return cells;
}

function comfortText(c: DayComfort) {
  const labels = c.issues.map((i) => i.label).join(" e ");
  if (c.state === "inside") return "dentro da faixa da ficha";
  return `${c.state === "near" ? "perto do limite" : "fora da faixa"}: ${labels}`;
}

/**
 * As fotos de um dia em tela cheia, como um carrossel: a foto atual no meio com as vizinhas
 * aparecendo nas bordas, setas, contador e miniaturas para pular direto. Arrastar para os lados
 * troca de foto; para baixo, fecha. Pinça, toque duplo ou roda aproximam: com zoom, a foto
 * ocupa a tela, um dedo só a arrasta e, para trocar, usa-se a seta ou volta-se ao normal.
 * A legenda é do dia (ações, observações e clima), então fica parada enquanto as fotos trocam;
 * um toque simples a esconde ou mostra.
 */
export function DayStory({
  plantName,
  photos,
  actions,
  place,
  climate,
  sharePlant,
  startIndex = 0,
  onClose,
}: {
  plantName: string;
  /** Da mais antiga para a mais recente */
  photos: Photo[];
  actions: DayAction[];
  /** Lugar onde a planta estava no dia */
  place: string | null;
  climate: DayClimate | null;
  sharePlant?: SharePlant;
  startIndex?: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(startIndex);
  const [shown, setShown] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  /** Proporção de cada foto, vinda da miniatura, para os limites do zoom */
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [dragX, setDragX] = useState(0);
  const [dragY, setDragY] = useState(0);

  const closeButton = useRef<HTMLButtonElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const axis = useRef<"x" | "y" | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);

  const photo = photos[index]!;
  const last = photos.length - 1;
  const slideW = Math.max(0, Math.min(area.w - SIDE * 2, MAX_SLIDE));
  const side = (area.w - slideW) / 2;
  const reduced = reducedMotion();

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    window.setTimeout(onClose, reducedMotion() ? 0 : OPEN_MS);
  }, [onClose]);

  /** Onde a foto atual aparece em 1×: a caixa do slide, ajustada à proporção da foto */
  const box = (): Box | null => {
    const r = areaRef.current?.getBoundingClientRect();
    if (!r || !slideW) return null;
    const ratio = ratios[photo.id] ?? slideW / r.height;
    const width = Math.min(slideW, r.height * ratio);
    const height = width / ratio;
    return { left: r.left + side + (slideW - width) / 2, top: r.top + (r.height - height) / 2, width, height };
  };

  const zoom = usePinchZoom({
    stage,
    surface: areaRef,
    box,
    disabled: () => closing.current,
    onPan: (d, end) => {
      if (!axis.current) axis.current = Math.abs(d.x) >= Math.abs(d.y) ? "x" : "y";
      if (axis.current === "x") {
        // nas pontas, o carrossel resiste
        const atEdge = (index === 0 && d.x > 0) || (index === last && d.x < 0);
        if (!end) return setDragX(atEdge ? d.x * 0.3 : d.x);
        setDragX(0);
        if (Math.abs(d.x) > SWIPE && !atEdge) go(index + (d.x < 0 ? 1 : -1));
      } else {
        if (!end) return setDragY(Math.max(0, d.y));
        setDragY(0);
        if (d.y > DISMISS) close();
      }
      axis.current = null;
    },
    onTap: () => {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => {
        if (zoom.view.current.scale <= 1) setChromeHidden((h) => !h);
      }, TAP_DELAY);
    },
    onDoubleTap: () => window.clearTimeout(tapTimer.current),
  });
  const { zoomed, reset, zoomBy } = zoom;

  /** Trocar de foto sempre volta o zoom ao normal */
  const go = (i: number) => {
    const next = Math.min(last, Math.max(0, i));
    if (next === index) return;
    reset();
    setIndex(next);
  };

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    closeButton.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = areaRef.current;
    const observer = new ResizeObserver(([entry]) => {
      setArea({ w: Math.round(entry!.contentRect.width), h: Math.round(entry!.contentRect.height) });
    });
    if (el) {
      const r = el.getBoundingClientRect();
      setArea({ w: Math.round(r.width), h: Math.round(r.height) });
      observer.observe(el);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.clearTimeout(tapTimer.current);
      document.body.style.overflow = previous;
    };
  }, []);

  // girar a tela ou redimensionar a janela muda a caixa da foto: volta ao normal
  useEffect(() => reset(), [area.w, area.h, reset]);

  // a próxima e a anterior já vêm carregando
  useEffect(() => {
    for (const p of [photos[index + 1], photos[index - 1]]) if (p) new Image().src = photoUrl(p.id);
  }, [index, photos]);

  // a miniatura da foto atual fica à vista na fileira (só a fileira rola: scrollIntoView
  // levaria junto a tela inteira, que é mais larga por causa da trilha de fotos)
  useEffect(() => {
    const row = thumbs.current;
    const el = row?.querySelector<HTMLElement>(`[data-thumb="${index}"]`);
    if (!row || !el) return;
    const left = el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
    row.scrollTo({ left, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sharing) return; // a folha de compartilhar cuida das próprias teclas
      if (e.key === "Escape") {
        if (zoomed) reset(true);
        else close();
      } else if (e.key === "ArrowLeft") go(index - 1);
      else if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "+" || e.key === "=") zoomBy(1.5);
      else if (e.key === "-") zoomBy(1 / 1.5);
      else if (e.key === "0") reset(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const labels = actions.map((a) => EVENT_LABEL[a.type] ?? a.type);
  const title = actionsTitle(labels);
  const notes = actions.filter((a) => a.notes?.trim());
  const date = typedDate(photo.takenAt);
  const cells = climate?.weather ? climateCells(climate.weather) : [];
  const indoor = climate?.environment === "indoor";
  const comfort = !indoor && climate?.comfort ? comfortText(climate.comfort) : null;
  const chromeOff = zoomed || chromeHidden;
  const dragging = dragX !== 0;
  const trackX = side - index * (slideW + GAP) + dragX;
  const fade = reduced ? "" : "transition-[opacity,transform] duration-200";

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fotografias de ${plantName}, ${date}`}
        className="fixed inset-0 z-30 flex flex-col overflow-clip bg-[#15201a] text-[#f7f5ec] select-none"
        style={{
          opacity: shown ? 1 - Math.min(dragY / 400, 0.5) : 0,
          transform: reduced ? undefined : `translateY(${dragY}px) scale(${shown ? 1 : 0.97})`,
          transition: dragY ? "none" : `opacity ${OPEN_MS}ms ease, transform ${OPEN_MS}ms ease`,
        }}
      >
        <div className="relative z-20 flex items-center gap-2 bg-[#15201a]/60 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
          <div className="min-w-0 flex-1 pl-1">
            <p className="truncate font-serif text-[1rem]">{plantName}</p>
            <p className="typed text-[0.7rem] text-[#f7f5ec]/75">
              {date} · {hour(photo.takenAt)}
            </p>
          </div>
          <span className="typed rounded-full bg-[#f7f5ec]/15 px-2.5 py-1 text-[0.74rem] text-[#f7f5ec]" aria-hidden="true">
            {index + 1}/{photos.length}
          </span>
          {sharePlant && (
            <button
              type="button"
              onClick={() => setSharing(true)}
              aria-label="Compartilhar foto"
              className="inline-flex size-11 items-center justify-center rounded-full active:bg-[#f7f5ec]/15"
            >
              <Icon name="share" className="size-5" />
            </button>
          )}
          <button
            ref={closeButton}
            type="button"
            onClick={close}
            aria-label="Fechar"
            className="inline-flex size-11 items-center justify-center rounded-full active:bg-[#f7f5ec]/15"
          >
            <Icon name="close" className="size-[22px]" />
          </button>
        </div>

        <div
          ref={areaRef}
          {...zoom.handlers}
          className={`relative min-h-0 flex-1 touch-none ${zoomed ? "z-10 cursor-grab" : "cursor-zoom-in"}`}
        >
          {slideW > 0 && (
            <div
              className="absolute inset-y-0 left-0 flex"
              style={{
                gap: GAP,
                transform: `translateX(${trackX}px)`,
                transition: dragging || reduced ? "none" : "transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)",
              }}
            >
              {photos.map((p, i) => {
                const current = i === index;
                const near = Math.abs(i - index) <= 1;
                return (
                  <div
                    key={p.id}
                    className="relative h-full shrink-0"
                    aria-hidden={!current}
                    style={{ width: slideW, opacity: current ? 1 : zoomed ? 0 : 0.45, transition: reduced ? undefined : "opacity 200ms ease" }}
                  >
                    {near && (
                      <div ref={current ? stage : undefined} className="absolute inset-0 origin-center">
                        <img
                          src={photoUrl(p.id, "thumb")}
                          alt=""
                          draggable={false}
                          onLoad={(e) => {
                            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                            if (w && h) setRatios((r) => ({ ...r, [p.id]: w / h }));
                          }}
                          className="absolute inset-0 h-full w-full object-contain"
                        />
                        {current && (
                          <img
                            src={photoUrl(p.id)}
                            alt={`Fotografia ${i + 1} de ${photos.length} de ${plantName}${p.caption ? `: ${p.caption}` : ""}, ${date}`}
                            draggable={false}
                            onLoad={() => setLoaded((l) => ({ ...l, [p.id]: true }))}
                            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ${loaded[p.id] ? "opacity-100" : "opacity-0"}`}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!zoomed && index > 0 && (
            <button
              type="button"
              aria-label="Foto anterior"
              onClick={() => go(index - 1)}
              style={{ left: side + 8 }}
              className="absolute top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-[#15201a]/55 active:bg-[#15201a]/80"
            >
              <Icon name="chevron" className="size-5 rotate-180" />
            </button>
          )}
          {!zoomed && index < last && (
            <button
              type="button"
              aria-label="Próxima foto"
              onClick={() => go(index + 1)}
              style={{ right: side + 8 }}
              className="absolute top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-[#15201a]/55 active:bg-[#15201a]/80"
            >
              <Icon name="chevron" className="size-5" />
            </button>
          )}
        </div>

        <div
          inert={chromeOff}
          className={`${fade} ${chromeOff ? "pointer-events-none translate-y-3 opacity-0" : ""}`}
        >
          {photos.length > 1 && (
            <div ref={thumbs} className="relative overflow-x-auto px-4 pt-3 pb-1 [scrollbar-width:none]">
              <div className="mx-auto flex w-max gap-2">
                {photos.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    data-thumb={i}
                    onClick={() => go(i)}
                    aria-label={`Ver foto ${i + 1} de ${photos.length}, ${hour(p.takenAt)}`}
                    aria-current={i === index ? "true" : undefined}
                    className={`size-[52px] shrink-0 overflow-hidden rounded border-2 ${
                      i === index ? "border-[#f7f5ec] opacity-100" : "border-transparent opacity-55"
                    } ${reduced ? "" : "transition-opacity"}`}
                  >
                    <img src={photoUrl(p.id, "thumb")} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-2 max-h-[38vh] overflow-y-auto border-t border-[#f7f5ec]/12 bg-[#15201a]/92 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto max-w-[36rem]">
              {actions.length > 0 && (
                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  {[...new Set(actions.map((a) => a.type))].map((type) => (
                    <span key={type} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] ${chipTone(type)}`}>
                      <Icon name={EVENT_ICON[type] ?? "note"} className="size-3.5" />
                      {(EVENT_LABEL[type] ?? type).toLocaleLowerCase("pt-BR")}
                    </span>
                  ))}
                </div>
              )}
              {title && <p className="font-serif text-[1.45rem] leading-tight">{title}</p>}
              {notes.map((a) => (
                <p key={a.id} className="mt-1.5 text-[0.9rem] leading-relaxed text-[#f7f5ec]/85">
                  {notes.length > 1 && <span className="text-[#f7f5ec]/60">{EVENT_LABEL[a.type] ?? a.type}: </span>}
                  {a.notes}
                </p>
              ))}
              {photo.caption && <p className="mt-1.5 font-serif text-[0.95rem] text-[#f7f5ec]/85 italic">“{photo.caption}”</p>}

              {cells.length > 0 && (
                <section aria-label="Clima do dia" className={title || notes.length || photo.caption ? "mt-3.5" : ""}>
                  <p className="eyebrow text-[0.66rem] text-[#f7f5ec]/65">{indoor ? "Clima de fora no dia" : "Clima do dia"}</p>
                  <dl className="mt-1.5 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>
                    {cells.map((c) => (
                      <div key={c.label} className="rounded bg-[#f7f5ec]/8 px-2 py-1.5">
                        <dt className="typed text-[0.64rem] text-[#f7f5ec]/65">{c.label}</dt>
                        <dd className="typed mt-0.5 text-[0.78rem] whitespace-nowrap text-[#f7f5ec]">{c.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              {(place || comfort || (climate && !cells.length)) && (
                <p className="typed mt-3 text-[0.7rem] text-[#f7f5ec]/70">
                  {[place, comfort, climate && !cells.length ? "sem clima registrado no dia" : null].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
        </div>

        <p className="sr-only" aria-live="polite">
          {zoomed ? "Foto ampliada" : `Foto ${index + 1} de ${photos.length}`}
        </p>
      </div>
      {sharePlant && sharing && (
        <ShareSheet src={photoUrl(photo.id)} photo={{ ...sharePlant, date, caption: photo.caption }} onClose={() => setSharing(false)} />
      )}
    </>,
    document.body,
  );
}
