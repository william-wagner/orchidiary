import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Box, clamp, reducedMotion, usePinchZoom, ZOOM_EASE } from "../lib/usePinchZoom.ts";
import { ShareSheet, type SharePhoto } from "./ShareSheet.tsx";
import { Icon } from "./ui.tsx";

const GAP = 16; // margem da foto ampliada até a borda da tela
const OPEN_MS = 340;
const CLOSE_MS = 280;
const EASE = ZOOM_EASE;
/** Arrastar para baixo (sem zoom) além disto fecha a foto */
const DISMISS_DISTANCE = 110;


/** Caixa da foto ampliada: o maior tamanho que cabe na tela mantendo a proporção. */
function fitBox(ratio: number): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = vw - GAP * 2;
  const maxH = vh - GAP * 2;
  const width = Math.min(maxW, maxH * ratio);
  const height = width / ratio;
  return { left: (vw - width) / 2, top: (vh - height) / 2, width, height };
}

const OPEN_CLIP = "inset(0px 0px 0px 0px round 2px)";

/**
 * Quadro que leva a caixa ampliada de volta para cima da foto de origem.
 * "cover": a origem recorta a foto (capa), então o quadro encolhe até cobrir
 * a origem e o excedente é cortado; "contain": a foto inteira cabe na origem.
 */
function originFrame(source: HTMLElement, box: Box, fit: "contain" | "cover") {
  const r = source.getBoundingClientRect();
  // offsetWidth ignora a leve rotação do porta-retrato; o centro vem do retângulo visível
  const w = source.offsetWidth || r.width;
  const h = source.offsetHeight || r.height;
  const scale = (fit === "cover" ? Math.max : Math.min)(w / box.width, h / box.height);
  const dx = r.left + r.width / 2 - (box.left + box.width / 2);
  const dy = r.top + r.height / 2 - (box.top + box.height / 2);
  const rotate = source.closest(".-rotate-1") ? -1 : 0;
  const ix = fit === "cover" ? Math.max(0, (box.width - w / scale) / 2) : 0;
  const iy = fit === "cover" ? Math.max(0, (box.height - h / scale) / 2) : 0;
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(${rotate}deg)`,
    clipPath: `inset(${iy}px ${ix}px ${iy}px ${ix}px round 2px)`,
  };
}

/**
 * Foto ampliada: sai da miniatura e vem para perto (como quem traz a foto
 * presa no caderno até os olhos). Pinça, duplo toque ou roda do mouse
 * aproximam; arrastar para baixo, tocar fora, Esc ou o X devolvem a foto.
 */
export function PhotoViewer({
  source,
  thumbSrc,
  fullSrc,
  alt,
  fit = "contain",
  share,
  onClose,
}: {
  /** A miniatura clicada: ponto de partida e de volta da animação */
  source: HTMLImageElement;
  thumbSrc: string;
  fullSrc: string;
  alt: string;
  /** Como a origem mostra a foto (o object-fit dela) */
  fit?: "contain" | "cover";
  /** Com os dados da foto, aparece o botão de compartilhar */
  share?: SharePhoto;
  onClose: () => void;
}) {
  const ratio = source.naturalWidth && source.naturalHeight ? source.naturalWidth / source.naturalHeight : source.offsetWidth / source.offsetHeight || 1;
  const [box, setBox] = useState(() => fitBox(ratio));
  const [fullLoaded, setFullLoaded] = useState(false);
  const [sharing, setSharing] = useState(false);

  const backdrop = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null); // animação de abrir/fechar
  const stage = useRef<HTMLDivElement>(null); // zoom e arrasto
  const closing = useRef(false);

  const zoom = usePinchZoom({
    stage,
    surface: backdrop,
    box: () => box,
    disabled: () => closing.current,
    // arrastando para baixo sem zoom: o fundo clareia para mostrar que vai fechar
    onChange: (v, animate) => {
      const el = backdrop.current;
      if (!el || v.scale !== 1) return;
      el.style.transition = animate ? `opacity 220ms ${ZOOM_EASE}` : "none";
      el.style.opacity = String(1 - clamp(Math.abs(v.y) / 320, 0, 0.6));
    },
    onPan: (d, end) => {
      if (!end) {
        zoom.view.current = { scale: 1, x: 0, y: d.y };
        zoom.apply();
      } else if (Math.abs(d.y) > DISMISS_DISTANCE) close();
      else zoom.settle();
    },
    // toque fora da foto, sem zoom, devolve a foto ao livro
    onTap: (p) => {
      const outside = p.x < box.left || p.x > box.left + box.width || p.y < box.top || p.y > box.top + box.height;
      if (outside && zoom.view.current.scale <= 1) close();
    },
  });
  const { zoomed } = zoom;

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const done = () => onClose();
    if (reducedMotion() || !frame.current || !stage.current) return done();
    const { scale, x, y } = zoom.view.current;
    stage.current.animate(
      [{ transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transform: "translate(0, 0) scale(1)" }],
      { duration: CLOSE_MS, easing: EASE, fill: "forwards" },
    );
    backdrop.current?.animate([{ opacity: backdrop.current.style.opacity || 1 }, { opacity: 0 }], {
      duration: CLOSE_MS,
      easing: EASE,
      fill: "forwards",
    });
    frame.current
      .animate(
        [
          { transform: "none", clipPath: OPEN_CLIP, boxShadow: "0 24px 60px #0000004d" },
          { ...originFrame(source, box, fit), boxShadow: "0 1px 2px #0000001a" },
        ],
        { duration: CLOSE_MS, easing: EASE, fill: "forwards" },
      )
      .finished.then(done, done);
  }, [box, fit, onClose, source, zoom.view]);

  // Abrir: parte de cima da miniatura e vem para perto
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    frame.current?.animate(
      [
        { ...originFrame(source, box, fit), boxShadow: "0 1px 2px #0000001a" },
        { transform: "none", clipPath: OPEN_CLIP, boxShadow: "0 24px 60px #0000004d" },
      ],
      { duration: OPEN_MS, easing: EASE },
    );
    backdrop.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS, easing: EASE });
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { reset } = zoom;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onResize = () => {
      setBox(fitBox(ratio));
      reset();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      document.body.style.overflow = overflow;
    };
  }, [close, ratio, reset]);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={alt} className="fixed inset-0 z-30">
      <div
        ref={backdrop}
        className="absolute inset-0 touch-none overscroll-none bg-[#15201a]/88 backdrop-blur-[3px] select-none"
        {...zoom.handlers}
        style={{ cursor: zoomed ? "grab" : "zoom-in" }}
      />
      <div
        ref={frame}
        className="pointer-events-none absolute overflow-hidden rounded-sm bg-folha"
        style={{ ...box, boxShadow: "0 24px 60px #0000004d" }}
      >
        <div ref={stage} className="relative h-full w-full origin-center">
          <img src={thumbSrc} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
          <img
            src={fullSrc}
            alt={alt}
            draggable={false}
            onLoad={() => setFullLoaded(true)}
            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ${fullLoaded ? "opacity-100" : "opacity-0"}`}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={close}
        aria-label="Fechar foto"
        className="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3 inline-flex size-11 items-center justify-center rounded-full bg-[#15201a]/60 text-[#f7f5ec] active:bg-[#15201a]/80"
      >
        <Icon name="close" className="size-5" />
      </button>
      {share && !zoomed && (
        <button
          type="button"
          onClick={() => setSharing(true)}
          aria-label="Compartilhar foto"
          className="absolute top-[max(0.75rem,env(safe-area-inset-top))] left-3 inline-flex size-11 items-center justify-center rounded-full bg-[#15201a]/60 text-[#f7f5ec] active:bg-[#15201a]/80"
        >
          <Icon name="share" className="size-5" />
        </button>
      )}
      {share && sharing && <ShareSheet src={fullSrc} photo={share} onClose={() => setSharing(false)} />}
      {!zoomed && (
        <p className="typed pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] text-center text-[0.68rem] text-[#f7f5ec]/70">
          pince ou toque duas vezes para aproximar
        </p>
      )}
    </div>,
    document.body,
  );
}
