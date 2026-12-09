import { useEffect, useId, useRef, useState } from "react";
import type { LocationCheck, Photo } from "../lib/api.ts";
import { usePhotoUpload } from "./PhotoCapture.tsx";
import { Icon, type IconName } from "./ui.tsx";

export interface DialAction {
  id: string;
  label: string;
  icon: IconName;
  /** "flor" pinta o ícone de lilás, como os selos de floração */
  tone?: "flor";
  onSelect: () => void;
}

interface Props {
  plantId: string;
  onPhotoSaved: (result: { photo: Photo; locationCheck: LocationCheck | null }) => void;
  /** Da mais próxima do polegar (embaixo) para a mais distante */
  actions: DialAction[];
  /** Enquanto um registro está sendo salvo, as ações ficam travadas */
  busy?: boolean;
}

/**
 * Botões flutuantes da planta, no canto do polegar, acima da barra de navegação.
 * A câmera é o botão principal (maior, em tinta) e fotografa com um toque; o
 * botão menor ao lado abre a pilha dos outros registros, cada um com rótulo.
 * Escolher uma ação, tocar fora ou apertar Esc fecha a pilha.
 */
export function ActionDial({ plantId, onPhotoSaved, actions, busy = false }: Props) {
  const [open, setOpen] = useState(false);
  const photo = usePhotoUpload(plantId, onPhotoSaved);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    // quem abriu pelo teclado cai direto na primeira ação
    const toggle = toggleRef.current;
    if (toggle && toggle === document.activeElement && toggle.matches(":focus-visible")) firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const choose = (a: DialAction) => {
    setOpen(false);
    a.onSelect();
  };

  return (
    <>
      {open && (
        <div
          aria-hidden="true"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-20 bg-[#24382a]/35 backdrop-blur-[2px] transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none"
        />
      )}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-[calc(5.9rem+env(safe-area-inset-bottom))] px-4 ${open ? "z-30" : "z-10"}`}
      >
        {/* coluna invertida: no Tab, os botões de baixo vêm antes das ações, que sobem a partir do polegar */}
        <div className="mx-auto flex max-w-2xl flex-col-reverse items-end gap-3">
          <div className="flex items-center gap-3">
            <button
              ref={toggleRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={listId}
              aria-label={open ? "Fechar registros" : "Outros registros"}
              title={open ? "Fechar" : "Registrar rega, adubação, floração…"}
              className="pointer-events-auto grid size-12 place-items-center rounded-full border border-contorno bg-folha text-tinta shadow-caderno active:bg-salvia-clara"
            >
              <Icon
                name="plus"
                className={`size-5 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-45" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                photo.open();
              }}
              disabled={photo.busy}
              aria-label={photo.busy ? "Enviando foto…" : "Fotografar"}
              title="Fotografar"
              className="pointer-events-auto grid size-16 place-items-center rounded-full bg-tinta text-folha shadow-caderno active:bg-tinta-viva disabled:opacity-60"
            >
              <Icon name="camera" className={`size-7 ${photo.busy ? "animate-pulse" : ""}`} />
            </button>
            {photo.input}
          </div>

          {open && (
            <ul id={listId} aria-label="Registrar no diário" className="flex flex-col-reverse items-end gap-2.5 pr-2">
              {actions.map((a, i) => (
                <li
                  key={a.id}
                  style={{ transitionDelay: `${i * 30}ms` }}
                  className="transition-[opacity,translate] duration-200 starting:translate-y-2 starting:opacity-0 motion-reduce:transition-none"
                >
                  <button
                    ref={i === 0 ? firstRef : undefined}
                    type="button"
                    onClick={() => choose(a)}
                    disabled={busy}
                    className="pointer-events-auto flex min-h-12 items-center gap-3 rounded-full border border-linha bg-folha py-1.5 pr-1.5 pl-4 text-[0.92rem] text-tinta shadow-caderno active:bg-salvia-clara disabled:opacity-45"
                  >
                    {a.label}
                    <span
                      className={`grid size-9 place-items-center rounded-full ${a.tone === "flor" ? "bg-lilas text-orquidea" : "bg-salvia text-tinta"}`}
                    >
                      <Icon name={a.icon} className="size-[1.1rem]" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {photo.error && (
            <p
              role="alert"
              className="pointer-events-auto max-w-xs rounded-lg border border-linha bg-folha px-3 py-2 text-[0.85rem] text-alerta shadow-caderno"
            >
              {photo.error}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
