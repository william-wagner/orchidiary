import { actionsTitle } from "@orchidiary/shared";
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Photo, photoUrl } from "../lib/api.ts";
import { chipTone, EVENT_ICON, EVENT_LABEL } from "../lib/events.ts";
import { LOCAL_TZ, typedDate } from "../lib/format.ts";
import { ShareSheet, type SharePlant } from "./ShareSheet.tsx";
import { Icon } from "./ui.tsx";

/** Ação do dia que vira legenda das fotos */
export interface DayAction {
  id: string;
  type: string;
  notes: string | null;
}

const OPEN_MS = 220;
/** Arrasto horizontal além disto troca de foto; para baixo, além de DISMISS, fecha */
const SWIPE = 50;
const DISMISS = 110;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const hour = (at: string) => new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ });

/**
 * As fotos de um dia em tela cheia, como stories: barrinhas de progresso no alto, toque à
 * direita (ou arrastar) para a próxima e à esquerda para a anterior, e as ações do dia
 * como legenda embaixo — a legenda é do dia, então fica parada enquanto as fotos trocam.
 */
export function DayStory({
  plantName,
  photos,
  actions,
  place,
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
  sharePlant?: SharePlant;
  startIndex?: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(startIndex);
  const [shown, setShown] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const closeButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  /** O gesto que acabou de trocar de foto não vale também como toque */
  const swiped = useRef(false);

  const photo = photos[index]!;
  const last = photos.length - 1;
  const go = (i: number) => setIndex(Math.min(last, Math.max(0, i)));

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    window.setTimeout(onClose, reducedMotion() ? 0 : OPEN_MS);
  };

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    closeButton.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previous;
    };
  }, []);

  // a próxima e a anterior já vêm carregando
  useEffect(() => {
    for (const p of [photos[index + 1], photos[index - 1]]) if (p) new Image().src = photoUrl(p.id);
  }, [index, photos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sharing) return; // a folha de compartilhar cuida das próprias teclas
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (e.key === "ArrowRight") go(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onPointerDown = (e: PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    swiped.current = false;
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y;
    if (dy > 0 && Math.abs(dy) > Math.abs(e.clientX - d.x)) setDragY(dy);
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    setDragY(0);
    if (dy > DISMISS && dy > Math.abs(dx)) {
      swiped.current = true;
      close();
    } else if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)) {
      swiped.current = true;
      go(index + (dx < 0 ? 1 : -1));
    }
  };
  const tap = (step: number) => () => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    go(index + step);
  };

  const labels = actions.map((a) => EVENT_LABEL[a.type] ?? a.type);
  const title = actionsTitle(labels);
  const notes = actions.filter((a) => a.notes?.trim());
  const reduced = reducedMotion();
  const date = typedDate(photo.takenAt);
  const alt = `Fotografia ${index + 1} de ${photos.length} de ${plantName}${photo.caption ? `: ${photo.caption}` : ""}, ${date}`;

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fotografias de ${plantName}, ${date}`}
        className="fixed inset-0 z-30 touch-none overflow-hidden bg-[#15201a] text-[#f7f5ec] select-none"
        style={{
          opacity: shown ? 1 - Math.min(dragY / 400, 0.5) : 0,
          transform: reduced ? undefined : `translateY(${dragY}px) scale(${shown ? 1 : 0.97})`,
          transition: dragY ? "none" : `opacity ${OPEN_MS}ms ease, transform ${OPEN_MS}ms ease`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
          setDragY(0);
        }}
      >
        {/* a miniatura aparece na hora; a foto inteira entra por cima quando chega */}
        <img src={photoUrl(photo.id, "thumb")} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
        <img
          key={photo.id}
          src={photoUrl(photo.id)}
          alt={alt}
          draggable={false}
          onLoad={() => setLoaded((l) => ({ ...l, [photo.id]: true }))}
          className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ${loaded[photo.id] ? "opacity-100" : "opacity-0"}`}
        />

        <button type="button" aria-label="Foto anterior" disabled={index === 0} onClick={tap(-1)} className="absolute inset-y-0 left-0 w-[35%] cursor-w-resize disabled:cursor-default" />
        <button type="button" aria-label="Próxima foto" disabled={index === last} onClick={tap(1)} className="absolute inset-y-0 right-0 w-[65%] cursor-e-resize disabled:cursor-default" />

        <div className="absolute inset-x-0 top-0 bg-[#15201a]/55 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-1.5">
          <div className="flex gap-1" aria-hidden="true">
            {photos.map((p, i) => (
              <span key={p.id} className={`h-[3px] flex-1 rounded-full ${i <= index ? "bg-[#f7f5ec]" : "bg-[#f7f5ec]/30"}`} />
            ))}
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="min-w-0 flex-1 pl-1">
              <p className="truncate font-serif text-[1rem]">{plantName}</p>
              <p className="typed text-[0.7rem] text-[#f7f5ec]/75">
                {date} · {hour(photo.takenAt)} · {index + 1} de {photos.length}
              </p>
            </div>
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
        </div>

        {(title || photo.caption || place) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-[#15201a]/88 px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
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
              {place && <p className="typed mt-3 text-[0.7rem] text-[#f7f5ec]/70">{place}</p>}
            </div>
          </div>
        )}

      </div>
      {sharePlant && sharing && (
        <ShareSheet src={photoUrl(photo.id)} photo={{ ...sharePlant, date, caption: photo.caption }} onClose={() => setSharing(false)} />
      )}
    </>,
    document.body,
  );
}
