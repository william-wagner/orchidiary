import { type PointerEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type Point = { x: number; y: number };
/** Retângulo na tela, em px */
export type Box = { left: number; top: number; width: number; height: number };
export type View = { scale: number; x: number; y: number };

export const MAX_SCALE = 5;
export const DOUBLE_TAP_SCALE = 2.5;
export const ZOOM_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** Movimento menor que isto ainda é toque */
const TAP_SLOP = 6;
const DOUBLE_TAP_MS = 300;

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Deslocamento permitido num eixo para a imagem ampliada: maior que a tela, ela não
 * deixa borda vazia; menor, volta para onde estava em 1×.
 */
function clampAxis(offset: number, start: number, size: number, scale: number, viewport: number) {
  const scaled = size * scale;
  if (scaled <= viewport) return 0;
  const center = start + size / 2;
  return clamp(offset, viewport - center - scaled / 2, scaled / 2 - center);
}

const REST: View = { scale: 1, x: 0, y: 0 };

type Gesture = View & {
  dist: number;
  mid: Point;
  moved: boolean;
  /** Teve dois dedos em algum momento */
  pinched: boolean;
  /** Arrasto de um dedo em 1×: quem decide é o componente (onPan) */
  restPan: boolean;
  last: Point;
};

export interface PinchZoomOptions {
  /** Elemento que recebe o transform (centro dele = centro da imagem) */
  stage: RefObject<HTMLElement | null>;
  /** Elemento que recebe a roda do mouse */
  surface: RefObject<HTMLElement | null>;
  /** Onde a imagem aparece em 1×, em coordenadas da tela */
  box: () => Box | null;
  /** Arrasto de um dedo sem zoom (trocar de foto, arrastar para fechar). `end` no último. */
  onPan?: (delta: Point, end: boolean) => void;
  /** Toque simples (o primeiro de um duplo também chega aqui) */
  onTap?: (p: Point) => void;
  /** Depois do toque duplo, que já aproximou ou afastou */
  onDoubleTap?: () => void;
  /** A cada mudança aplicada */
  onChange?: (view: View, animate: boolean) => void;
  /** Ignora gestos novos (ex.: durante a animação de fechar) */
  disabled?: () => boolean;
}

/**
 * Pinça, toque duplo e roda do mouse para aproximar uma imagem; com zoom, um dedo arrasta
 * a imagem dentro dos limites da tela. O estado do gesto fica fora do React: cada movimento
 * escreve o transform direto no elemento. Usado pelo PhotoViewer e pelas fotos do dia.
 */
export function usePinchZoom(options: PinchZoomOptions) {
  const opts = useRef(options);
  useLayoutEffect(() => {
    opts.current = options;
  });

  const view = useRef<View>({ ...REST });
  const [zoomed, setZoomed] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ t: number; p: Point } | null>(null);

  const apply = useCallback((animate = false) => {
    const anim = animate && !reducedMotion();
    const v = view.current;
    const el = opts.current.stage.current;
    if (el) {
      el.style.transition = anim ? `transform 220ms ${ZOOM_EASE}` : "none";
      el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
    }
    setZoomed(v.scale > 1.01);
    opts.current.onChange?.(v, anim);
  }, []);

  /** Não deixa a imagem ampliada sair da tela; abaixo de 1× volta ao tamanho normal. */
  const settle = useCallback(() => {
    const v = view.current;
    const box = opts.current.box();
    if (v.scale <= 1 || !box) {
      view.current = { ...REST };
    } else {
      v.x = clampAxis(v.x, box.left, box.width, v.scale, window.innerWidth);
      v.y = clampAxis(v.y, box.top, box.height, v.scale, window.innerHeight);
    }
    apply(true);
  }, [apply]);

  /** Aproxima mantendo parado o ponto da tela sob os dedos (ou o cursor). */
  const zoomAt = useCallback((scale: number, at: Point, from: View = view.current) => {
    const box = opts.current.box();
    if (!box) return;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const px = (at.x - cx - from.x) / from.scale;
    const py = (at.y - cy - from.y) / from.scale;
    view.current = { scale, x: at.x - cx - scale * px, y: at.y - cy - scale * py };
  }, []);

  const reset = useCallback(
    (animate = false) => {
      view.current = { ...REST };
      apply(animate);
    },
    [apply],
  );

  /** Para o teclado: aproxima ou afasta pelo centro da imagem. */
  const zoomBy = useCallback(
    (factor: number) => {
      const box = opts.current.box();
      if (!box) return;
      zoomAt(clamp(view.current.scale * factor, 1, MAX_SCALE), { x: box.left + box.width / 2, y: box.top + box.height / 2 });
      settle();
    },
    [settle, zoomAt],
  );

  // Roda do mouse / pinça do trackpad (precisa de listener não passivo para o preventDefault)
  useEffect(() => {
    const el = options.surface.current;
    if (!el) return;
    let timer: number | undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (opts.current.disabled?.()) return;
      const scale = clamp(view.current.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 1, MAX_SCALE);
      zoomAt(scale, { x: e.clientX, y: e.clientY });
      apply();
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 150);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
    };
  }, [apply, settle, zoomAt, options.surface]);

  function startGesture() {
    const [a, b] = [...pointers.current.values()];
    const prev = gesture.current;
    if (!a) return void (gesture.current = null);
    gesture.current = {
      ...view.current,
      dist: b ? Math.hypot(b.x - a.x, b.y - a.y) : 0,
      mid: b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a,
      moved: prev?.moved ?? false,
      pinched: (prev?.pinched ?? false) || !!b,
      restPan: false,
      last: { x: 0, y: 0 },
    };
  }

  function tap(p: Point) {
    const now = performance.now();
    const prev = lastTap.current;
    if (prev && now - prev.t < DOUBLE_TAP_MS && Math.hypot(p.x - prev.p.x, p.y - prev.p.y) < 30) {
      lastTap.current = null;
      if (view.current.scale > 1) view.current = { ...REST };
      else zoomAt(DOUBLE_TAP_SCALE, p);
      settle();
      opts.current.onDoubleTap?.();
      return;
    }
    lastTap.current = { t: now, p };
    opts.current.onTap?.(p);
  }

  function onPointerDown(e: PointerEvent) {
    // botões dentro da superfície (setas) cuidam do próprio clique
    if ((e.target as Element).closest("button, a")) return;
    if (opts.current.disabled?.() || pointers.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) gesture.current = null;
    else if (gesture.current?.restPan) opts.current.onPan?.({ x: 0, y: 0 }, true); // virou pinça: o arrasto volta
    startGesture();
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const [a, b] = [...pointers.current.values()];
    if (!g || !a) return;
    if (b) {
      // pinça: escala pela distância entre os dedos, segue o ponto médio
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      zoomAt(clamp((g.scale * dist) / (g.dist || dist), 0.6, MAX_SCALE), g.mid, g);
      view.current.x += mid.x - g.mid.x;
      view.current.y += mid.y - g.mid.y;
      g.moved = true;
      apply();
      return;
    }
    const delta = { x: a.x - g.mid.x, y: a.y - g.mid.y };
    if (!g.moved && Math.hypot(delta.x, delta.y) < TAP_SLOP) return;
    g.moved = true;
    if (g.scale > 1 || g.pinched) {
      view.current = { scale: g.scale, x: g.x + delta.x, y: g.y + delta.y };
      apply();
    } else if (opts.current.onPan) {
      g.restPan = true;
      g.last = delta;
      opts.current.onPan(delta, false);
    }
  }

  function end(e: PointerEvent, cancelled: boolean) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size > 0) {
      // um dedo saiu da pinça: o outro continua arrastando dali
      startGesture();
      return;
    }
    gesture.current = null;
    if (g?.restPan) return opts.current.onPan?.(g.last, true);
    if (!g?.moved) {
      if (!cancelled) tap({ x: e.clientX, y: e.clientY });
      return;
    }
    settle();
  }

  return {
    view,
    zoomed,
    apply,
    settle,
    reset,
    zoomBy,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: PointerEvent) => end(e, false),
      onPointerCancel: (e: PointerEvent) => end(e, true),
    },
  };
}
