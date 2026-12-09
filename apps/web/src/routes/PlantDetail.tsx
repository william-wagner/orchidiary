import { type ComfortRanges, dayComfort, type DiaryEntry, foldPhotoDays, formatLocality, joinsBatch, toLocalDate } from "@orchidiary/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ActionDial, type DialAction } from "../components/ActionDial.tsx";
import { ClimatePanel } from "../components/ClimatePanel.tsx";
import { CoverSheet } from "../components/CoverSheet.tsx";
import { type DayAction, type DayClimate, DayStory } from "../components/DayStory.tsx";
import { MovePrompt } from "../components/MovePrompt.tsx";
import { PhotoViewer } from "../components/PhotoViewer.tsx";
import { OriginFlag } from "../components/OriginFlag.tsx";
import { type BatchAction, PlaceBatchSheet } from "../components/PlaceBatchSheet.tsx";
import type { SharePhoto, SharePlant } from "../components/ShareSheet.tsx";
import { ancestorsLabel, PlantFormula, plantNameParts, PlantTaxon, plantOrigin } from "../components/Taxon.tsx";
import { CareLink, ParentsList, ReceivedName } from "../components/PlantIdentity.tsx";
import { useToast } from "../components/Toast.tsx";
import { BackLink, Button, ErrorText, Field, Icon, type IconName, Input, PressedOrchid } from "../components/ui.tsx";
import {
  api,
  type CollectionPlant,
  illustrationUrl,
  type LocationCheck,
  type Photo,
  photoUrl,
  type PlantComfort,
  type PlantLocation,
  type Timeline,
} from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import { coverOf } from "../lib/cover.ts";
import { chipTone, EVENT_ICON, EVENT_LABEL, STAMPED, stampTone } from "../lib/events.ts";
import { accession, coords, environmentLabel, LOCAL_TZ, monthHeading, typedDate } from "../lib/format.ts";

const QUICK_EVENTS = ["watering", "fertilizing", "bloom_start", "new_growth"] as const;

/** Depois destes, o toast oferece o mesmo registro para as outras plantas do lugar */
const BATCH_SHORTCUT: Partial<Record<string, BatchAction>> = { watering: "watering", fertilizing: "fertilizing" };

type Item =
  | { kind: "photo"; at: string; photo: Photo }
  | {
      kind: "event";
      at: string;
      id: string;
      type: string;
      notes: string | null;
      /** Registro em lote: tamanho e o lugar onde a planta estava na data */
      batch: { size: number; placeName: string | null } | null;
    }
  | { kind: "reading"; at: string; id: string; temperature: number | null; humidity: number | null; placeName: string | null };

/** Lugar onde a planta estava num instante (o período cobre [validFrom, validTo)). */
function locationAt(locations: PlantLocation[], at: string) {
  const t = Date.parse(at);
  return locations.find((l) => Date.parse(l.validFrom) <= t && (l.validTo === null || t < Date.parse(l.validTo)));
}

function placeNameAt(locations: PlantLocation[], at: string) {
  return locationAt(locations, at)?.placeName ?? null;
}

/** Faixas da ficha, de qualquer janela do painel de clima já carregada (são as mesmas em todas) */
function cachedRanges(qc: QueryClient, plantId: string): Partial<ComfortRanges> | null {
  for (const [, data] of qc.getQueriesData<PlantComfort>({ queryKey: ["comfort", plantId] })) {
    if (data?.status === "ok") return Object.fromEntries(data.dimensions.map((d) => [d.dimension, d.range]));
  }
  return null;
}

/** Clima do dia das fotos, no lugar onde a planta estava, e o dia contra a ficha */
function dayClimate(t: Timeline, at: string, ranges: Partial<ComfortRanges> | null): DayClimate {
  const date = toLocalDate(new Date(at), LOCAL_TZ);
  const weather = t.weather.findLast((w) => w.date === date) ?? null;
  return {
    weather,
    environment: locationAt(t.locations, at)?.environment ?? null,
    comfort: weather && ranges ? dayComfort(weather, ranges) : null,
  };
}

type EventItem = Extract<Item, { kind: "event" }>;

/** Dia com duas ou mais fotos vira uma entrada só, com as ações do dia como legenda */
const foldDays = (items: Item[]) =>
  foldPhotoDays(items, {
    dayOf: (it) => typedDate(it.at),
    at: (it) => it.at,
    isPhoto: (it) => it.kind === "photo",
    isAction: (it) => it.kind === "event",
  });

const entryAt = (en: DiaryEntry<Item>) => (en.kind === "item" ? en.item.at : en.photos[0]!.at);
const entryKey = (en: DiaryEntry<Item>) =>
  en.kind === "photoDay" ? `dia-${en.day}` : `${en.item.kind}-${en.item.kind === "photo" ? en.item.photo.id : en.item.id}`;
const photosOf = (items: Item[]) => items.flatMap((it) => (it.kind === "photo" ? [it.photo] : []));
const actionsOf = (items: Item[]) => items.filter((it): it is EventItem => it.kind === "event");

function itemIcon(it: Item): IconName {
  if (it.kind === "photo") return "camera";
  if (it.kind === "reading") return "thermometer";
  return EVENT_ICON[it.type] ?? "note";
}

/** Capa: a foto escolhida ou, na falta dela, a primeira (a timeline vem da mais recente para a mais antiga). */
function coverPhoto(t: Timeline | undefined): Photo | undefined {
  return t && coverOf(t.plant, t.photos);
}

export function PlantDetail() {
  const { id } = useParams();
  // vindo do tombo: a planta foi salva, mas a foto de capa não subiu
  const photoError = (useLocation().state as { photoError?: string } | null)?.photoError;
  const qc = useQueryClient();
  const timeline = useQuery({
    queryKey: ["timeline", id],
    queryFn: () => api.get<Timeline>(`/plants/${id}/timeline`),
    // enquanto a prancha da capa está sendo desenhada, confere de tempos em tempos
    refetchInterval: (q) => (coverPhoto(q.state.data)?.illustrationStatus === "pending" ? 15_000 : false),
  });
  // a coleção (já em cache) diz quem mais está no mesmo lugar, para o atalho do lote
  const collection = useQuery({ queryKey: ["plants"], queryFn: () => api.get<CollectionPlant[]>("/plants") });
  const toast = useToast();
  const me = useMe();
  const [pendingMove, setPendingMove] = useState<{ check: LocationCheck; takenAt: string } | null>(null);
  const [showReading, setShowReading] = useState(false);
  const [changingCover, setChangingCover] = useState(false);
  /** A exsicata abre recolhida, só com a capa: o dia a dia é o diário, não a etiqueta */
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Fotos de um dia abertas em tela cheia, com as ações do dia como legenda */
  const [story, setStory] = useState<{
    photos: Photo[];
    actions: DayAction[];
    place: string | null;
    climate: DayClimate;
    start: number;
  } | null>(null);
  const [batch, setBatch] = useState<{ place: { id: string; name: string }; action: BatchAction } | null>(null);
  /** Foto ampliada: a capa ("capa") ou uma foto do livro (o id dela) */
  const [viewing, setViewing] = useState<{
    id: string;
    source: HTMLImageElement;
    thumbSrc: string;
    fullSrc: string;
    alt: string;
    fit: "contain" | "cover";
    share?: SharePhoto;
  } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["timeline", id] });
    qc.invalidateQueries({ queryKey: ["plants"] });
    qc.invalidateQueries({ queryKey: ["comfort", id] });
    qc.invalidateQueries({ queryKey: ["occurrences", id] });
  };

  const current = timeline.data?.locations.find((l) => l.validTo === null);
  const neighbors = (collection.data ?? []).filter((p) => current?.placeId && p.currentLocation?.placeId === current.placeId);

  const addEvent = useMutation({
    mutationFn: (type: string) => api.post(`/plants/${id}/events`, { type }),
    onSuccess: (_, type) => {
      refresh();
      const action = BATCH_SHORTCUT[type];
      const others = neighbors.filter((p) => p.id !== id && joinsBatch(p.status)).length;
      // o botão flutuante fecha ao escolher: o aviso confirma o que entrou no diário
      if (!action || !current?.placeId || !current.placeName || others === 0) {
        toast({ message: `Registrado no diário: ${(EVENT_LABEL[type] ?? type).toLocaleLowerCase("pt-BR")}.` });
        return;
      }
      const place = { id: current.placeId, name: current.placeName };
      toast({
        message: `${EVENT_LABEL[type]} registrada. Fazer o mesmo ${others === 1 ? "na outra planta" : `nas outras ${others} plantas`} de ${place.name}?`,
        duration: 9000,
        actions: [{ label: "Ver lote", run: () => setBatch({ place, action }) }],
      });
    },
  });

  const items = useMemo<Item[]>(() => {
    const t = timeline.data;
    if (!t) return [];
    return [
      ...t.photos.map((p): Item => ({ kind: "photo", at: p.takenAt, photo: p })),
      ...t.events.map(
        (e): Item => ({
          kind: "event",
          at: e.occurredAt,
          id: e.id,
          type: e.type,
          notes: e.notes,
          batch: e.batchId ? { size: e.batchSize ?? 1, placeName: placeNameAt(t.locations, e.occurredAt) } : null,
        }),
      ),
      ...t.readings.map(
        (r): Item => ({
          kind: "reading",
          at: r.measuredAt,
          id: r.id,
          temperature: r.temperature,
          humidity: r.humidity,
          placeName: r.placeId ? (r.placeName ?? "lugar sem nome") : null,
        }),
      ),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }, [timeline.data]);

  // Agrupa o livro de registro por mês; dentro do mês, junta as fotos de um mesmo dia
  const groups = useMemo(() => {
    const out: Array<{ month: string; items: Item[] }> = [];
    for (const it of items) {
      const month = monthHeading(it.at);
      const last = out.at(-1);
      if (last?.month === month) last.items.push(it);
      else out.push({ month, items: [it] });
    }
    return out.map((g) => ({ month: g.month, entries: foldDays(g.items) }));
  }, [items]);

  if (!timeline.data) return <p className="typed p-6">Abrindo a exsicata…</p>;
  const { plant, locations, weather } = timeline.data;
  const first = locations[0];
  const cover = coverPhoto(timeline.data);
  const plate = cover?.illustrationStatus === "ready" && cover.illustrationUpdatedAt ? cover.illustrationUpdatedAt : null;
  /** O que vai escrito na foto compartilhada; a data e a legenda são de cada foto */
  const sharePlant: SharePlant = {
    nickname: plant.nickname,
    name: plantNameParts(plant),
    accession: accession(plant.accessionNumber),
    grower: me.data?.name ?? null,
  };
  const shareOf = (p: Pick<Photo, "takenAt" | "caption">): SharePhoto => ({ ...sharePlant, date: typedDate(p.takenAt), caption: p.caption });
  /** Amplia a capa a partir da imagem tocada (a prancha, quando pronta, ou a foto) */
  const zoomCover = (button: HTMLElement, id: "capa" | "capa-mini") => {
    const img = button.querySelector("img");
    if (!cover || !img) return;
    const src = plate ? illustrationUrl(cover.id, plate) : photoUrl(cover.id);
    setViewing({ id, source: img, thumbSrc: src, fullSrc: src, alt: img.alt, fit: plate ? "contain" : "cover", share: shareOf(cover) });
  };

  return (
    <main className="px-5 pt-3 pb-8">
      <div className="flex items-center justify-between">
        <Link to="/">
          <BackLink>Voltar à coleção</BackLink>
        </Link>
        <Link to={`/plantas/${plant.id}/editar`} className="inline-flex min-h-11 items-center text-[0.9rem] text-orquidea">
          Editar
        </Link>
      </div>

      {/* A exsicata: recolhida, a capa (prancha ou foto) como polaroide; aberta, a prancha presa na página e a etiqueta */}
      <section className="cartao mt-2 px-4 py-4 shadow-caderno" aria-label="Exsicata">
        <h1>
          <button
            type="button"
            onClick={() => setSheetOpen((o) => !o)}
            aria-expanded={sheetOpen}
            aria-controls={`exsicata-${plant.id}`}
            className="flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-left"
          >
            <span className="flex min-w-0 items-center gap-1.5 font-serif text-[1.3rem] leading-tight">
              <Icon name="chevron" className={`size-4 shrink-0 self-center transition-transform ${sheetOpen ? "rotate-90" : ""}`} />
              <span className="[overflow-wrap:anywhere]">{plant.nickname}</span>
            </span>
            <span className="typed text-[0.62rem] whitespace-nowrap">{accession(plant.accessionNumber)}</span>
          </button>
        </h1>

        {!sheetOpen ? (
          <div id={`exsicata-${plant.id}`}>
            <div className="fixada mx-1 mt-3.5 -rotate-[0.6deg] border border-linha bg-folha p-2 pb-2.5 shadow-sm">
              {cover ? (
                <button
                  type="button"
                  aria-label={plate ? "Ampliar prancha botânica" : "Ampliar foto de capa"}
                  className={`flex aspect-[4/3] w-full cursor-zoom-in items-center justify-center overflow-hidden ${plate ? "bg-prancha" : ""}`}
                  onClick={(e) => zoomCover(e.currentTarget, "capa-mini")}
                >
                  {plate ? (
                    // como na coleção: zoom de 30% na prancha, que tem muita margem de papel
                    <img
                      src={illustrationUrl(cover.id, plate)}
                      alt={`Prancha botânica de ${plant.nickname}`}
                      className={`h-[130%] w-[130%] max-w-none shrink-0 object-contain ${viewing?.id === "capa-mini" ? "invisible" : ""}`}
                    />
                  ) : (
                    <img
                      src={photoUrl(cover.id)}
                      alt={`Foto de capa de ${plant.nickname}`}
                      className={`h-full w-full object-cover ${viewing?.id === "capa-mini" ? "invisible" : ""}`}
                    />
                  )}
                </button>
              ) : (
                <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 bg-salvia-clara/60 text-[0.85rem] text-musgo">
                  <PressedOrchid className="h-24 w-14" />
                  Sem foto de capa
                </div>
              )}
              <p className="typed mt-2 flex justify-between gap-2 px-0.5 text-[0.68rem]">
                <span className="truncate">
                  {current ? [current.placeName, environmentLabel(current.environment)].filter(Boolean).join(" · ") : ""}
                </span>
                {cover && <span className="shrink-0">{typedDate(cover.takenAt)}</span>}
              </p>
            </div>
            <p className="mt-3.5 font-serif text-[1.15rem] leading-snug [overflow-wrap:anywhere]">
              <PlantTaxon plant={plant} /> <OriginFlag origin={plantOrigin(plant)} />
            </p>
            <PlantFormula plant={plant} className="mt-0.5 block font-serif text-[0.95rem] leading-snug text-folhagem [overflow-wrap:anywhere]" />
          </div>
        ) : (
          <div id={`exsicata-${plant.id}`} className="mt-4 overflow-hidden rounded-lg border border-linha sm:grid sm:grid-cols-2">
            <div className={`fixada flex h-72 items-center justify-center p-5 ${plate ? "bg-prancha" : "bg-salvia-clara/60"}`}>
              {cover ? (
                <button
                  type="button"
                  aria-label={plate ? "Ampliar prancha botânica" : "Ampliar foto de capa"}
                  className="block h-full w-full cursor-zoom-in"
                  onClick={(e) => zoomCover(e.currentTarget, "capa")}
                >
                  {plate ? (
                    // prancha inteira, sem corte: o fundo do container é o mesmo papel da ilustração
                    <img
                      src={illustrationUrl(cover.id, plate)}
                      alt={`Prancha botânica de ${plant.nickname}`}
                      className={`h-full w-full object-contain ${viewing?.id === "capa" ? "invisible" : ""}`}
                    />
                  ) : (
                    <img
                      src={photoUrl(cover.id)}
                      alt={`Foto mais recente de ${plant.nickname}`}
                      className={`h-full w-full rounded-sm object-cover ${viewing?.id === "capa" ? "invisible" : ""}`}
                    />
                  )}
                </button>
              ) : (
                <PressedOrchid className="h-40 w-24" />
              )}
              {cover?.illustrationStatus === "pending" && !plate && (
                <span className="selo selo-ocre absolute bottom-3 left-3 z-[2]">Desenhando a prancha…</span>
              )}
              <button
                type="button"
                onClick={() => setChangingCover(true)}
                className="absolute right-3 bottom-3 z-[2] inline-flex min-h-11 items-center gap-2 rounded-full border border-contorno bg-folha px-3.5 text-[0.85rem] font-medium text-tinta shadow-sm active:bg-salvia-clara"
              >
                <Icon name="image" className="size-4" />
                Trocar capa
              </button>
            </div>
            <div className="border-t border-linha px-5 py-5 sm:border-t-0 sm:border-l">
              <div className="typed mb-3 flex justify-between gap-2 border-b border-contorno pb-2.5 text-[0.68rem] tracking-[0.06em] uppercase">
                <span>Herbário Orchidiary</span>
                <span>{accession(plant.accessionNumber)}</span>
              </div>
              {plant.taxon && plant.taxon.lineage.length > 1 && (
                <p className="typed text-[0.7rem] leading-relaxed">{ancestorsLabel(plant.taxon.lineage)}</p>
              )}
              <p className="mt-1 font-serif text-[1.5rem] leading-tight [overflow-wrap:anywhere]">
                <PlantTaxon plant={plant} /> <OriginFlag origin={plantOrigin(plant)} />
              </p>
              <PlantFormula plant={plant} className="mt-1 block font-serif text-[1.05rem] leading-snug text-folhagem [overflow-wrap:anywhere]" />
              <ParentsList plant={plant} />
              <ReceivedName plant={plant} />
              <ul className="mt-4 grid gap-2 text-[0.88rem]">
                {current && (
                  <DataRow icon="pin">
                    {current.placeName ? `${current.placeName}, ` : ""}
                    {environmentLabel(current.environment)}
                    {formatLocality(current) && <span className="block">{formatLocality(current)}</span>}
                    <span className="typed block text-[0.75rem] text-musgo">{coords(current)}</span>
                  </DataRow>
                )}
                {first && <DataRow icon="sprout">Na coleção desde {typedDate(plant.acquiredAt ?? first.validFrom)}</DataRow>}
                {locations.length > 1 && <DataRow icon="arrow-right">Já passou por {locations.length} lugares</DataRow>}
              </ul>
              <CareLink plant={plant} />
            </div>
          </div>
        )}
      </section>

      <ClimatePanel plantId={plant.id} plantName={plant.nickname} sharePlant={sharePlant} locations={locations} weather={weather} />

      {photoError && !cover && (
        <p className="mt-6 text-[0.9rem] text-alerta">
          A planta foi tombada, mas a foto de capa não foi enviada ({photoError}). Tente de novo pelo botão da câmera.
        </p>
      )}

      <ActionDial
        plantId={plant.id}
        busy={addEvent.isPending}
        onPhotoSaved={({ photo, locationCheck }) => {
          refresh();
          if (locationCheck?.mismatch) setPendingMove({ check: locationCheck, takenAt: photo.takenAt });
        }}
        actions={[
          ...QUICK_EVENTS.map(
            (t): DialAction => ({
              id: t,
              label: EVENT_LABEL[t] ?? t,
              icon: EVENT_ICON[t] ?? "note",
              tone: t === "bloom_start" ? "flor" : undefined,
              onSelect: () => addEvent.mutate(t),
            }),
          ),
          { id: "reading", label: "Temperatura e umidade", icon: "thermometer", onSelect: () => setShowReading(true) },
        ]}
      />

      <section className="mt-9 pb-16" aria-label="Livro de registro">
        <h2 className="border-b border-linha pb-3 text-[1.75rem] tracking-[-0.02em]">Livro de registro</h2>
        {items.length === 0 && (
          <p className="mt-4 rounded-lg bg-salvia-clara/70 px-4 py-4 text-[0.9rem] text-musgo">
            Nenhum registro ainda. Fotografe a planta para abrir o livro dela.
          </p>
        )}
        {groups.map((g) => (
          <div key={g.month}>
            <h3 className="mt-6 mb-4 font-serif text-[1.05rem] text-musgo italic first-letter:uppercase">{g.month}</h3>
            <ol>
              {g.entries.map((en, i) => {
                const at = entryAt(en);
                const prev = g.entries[i - 1];
                const it = en.kind === "item" ? en.item : null;
                return (
                <Fragment key={entryKey(en)}>
                {/* separador entre um dia e o seguinte (mesma data de etiqueta que aparece na linha) */}
                {prev && typedDate(entryAt(prev)) !== typedDate(at) && (
                  <li role="separator" className="mb-5 border-t-[1.5px] border-dotted border-contorno" />
                )}
                <li className="group grid grid-cols-[4.6rem_1.25rem_minmax(0,1fr)] gap-x-2">
                  <span className="typed pt-1 text-[0.68rem]">{typedDate(at)}</span>
                  <span className="relative flex justify-center pt-0.5 text-folhagem">
                    <Icon name={it ? itemIcon(it) : "camera"} className="size-4" />
                    <span className="absolute top-6 -bottom-1 w-px bg-linha group-last:hidden" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 pb-6 pl-1">
                    {en.kind === "photoDay" && (
                      <PhotoDay
                        photos={photosOf(en.photos)}
                        actions={actionsOf(en.actions)}
                        onOpen={(start) =>
                          setStory({
                            photos: photosOf(en.photos),
                            actions: actionsOf(en.actions),
                            place: placeNameAt(locations, at),
                            climate: dayClimate(timeline.data!, at, cachedRanges(qc, plant.id)),
                            start,
                          })
                        }
                      />
                    )}
                    {it?.kind === "photo" && (
                      <>
                        <p className="font-serif text-[1.1rem]">Fotografia{it.photo.caption ? `: ${it.photo.caption}` : ""}</p>
                        <div className="fixada mt-3 max-w-[15rem] -rotate-1 border border-linha bg-folha p-2 pb-3 shadow-sm">
                          <button
                            type="button"
                            aria-label="Ampliar fotografia"
                            className="block w-full cursor-zoom-in"
                            onClick={(e) => {
                              const img = e.currentTarget.querySelector("img");
                              const { id: photoId, caption, takenAt } = it.photo;
                              if (img)
                                setViewing({
                                  id: photoId,
                                  source: img,
                                  thumbSrc: photoUrl(photoId, "thumb"),
                                  fullSrc: photoUrl(photoId),
                                  alt: `Fotografia de ${plant.nickname}${caption ? `: ${caption}` : ""}, ${typedDate(takenAt)}`,
                                  fit: "contain",
                                  share: shareOf(it.photo),
                                });
                            }}
                          >
                            {/* enquanto ampliada, a foto "sai" do porta-retrato e só a moldura fica na página */}
                            <img
                              src={photoUrl(it.photo.id, "thumb")}
                              alt=""
                              loading="lazy"
                              className={`w-full ${viewing?.id === it.photo.id ? "invisible" : ""}`}
                            />
                          </button>
                        </div>
                      </>
                    )}
                    {it?.kind === "event" && (
                      <div>
                        <p className="flex flex-wrap items-center gap-2 font-serif text-[1.1rem]">
                          {EVENT_LABEL[it.type] ?? it.type}
                          {STAMPED[it.type] && <span className={`selo ${stampTone(it.type)}`}>{STAMPED[it.type]}</span>}
                        </p>
                        {it.notes && <p className="mt-1 text-[0.85rem] leading-relaxed text-musgo">{it.notes}</p>}
                        {it.batch && (
                          <p className="typed mt-1 flex items-center gap-1.5 text-[0.7rem]">
                            <Icon name="layers" className="size-3.5" />
                            {it.batch.size > 1
                              ? `com outras ${it.batch.size - 1 === 1 ? "planta" : `${it.batch.size - 1} plantas`}`
                              : "registro em lote"}
                            {it.batch.placeName ? ` · ${it.batch.placeName}` : ""}
                          </p>
                        )}
                      </div>
                    )}
                    {it?.kind === "reading" && (
                      <div>
                        <p className="font-serif text-[1.1rem]">
                          Medição:{" "}
                          <span className="typed text-[0.85rem]">
                            {[
                              it.temperature != null ? `${it.temperature}°C` : null,
                              it.humidity != null ? `${it.humidity}%` : null,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </p>
                        {it.placeName && (
                          <p className="typed mt-1 flex items-center gap-1.5 text-[0.7rem]">
                            <Icon name="pin" className="size-3.5" />
                            medição do local · {it.placeName}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </li>
                </Fragment>
                );
              })}
            </ol>
          </div>
        ))}
      </section>

      {pendingMove && (
        <MovePrompt
          plantId={plant.id}
          check={pendingMove.check}
          takenAt={pendingMove.takenAt}
          onDone={() => {
            setPendingMove(null);
            refresh();
          }}
        />
      )}

      {viewing && (
        <PhotoViewer
          source={viewing.source}
          thumbSrc={viewing.thumbSrc}
          fullSrc={viewing.fullSrc}
          alt={viewing.alt}
          fit={viewing.fit}
          share={viewing.share}
          onClose={() => setViewing(null)}
        />
      )}

      {story && (
        <DayStory
          plantName={plant.nickname}
          photos={story.photos}
          actions={story.actions}
          place={story.place}
          climate={story.climate}
          sharePlant={sharePlant}
          startIndex={story.start}
          onClose={() => setStory(null)}
        />
      )}

      {changingCover && (
        <CoverSheet
          plant={plant}
          photos={timeline.data.photos}
          onClose={() => setChangingCover(false)}
          onUploaded={({ photo, locationCheck }) => {
            if (locationCheck?.mismatch) setPendingMove({ check: locationCheck, takenAt: photo.takenAt });
          }}
        />
      )}

      {showReading && (
        <ReadingSheet
          plantId={plant.id}
          plantName={plant.nickname}
          onClose={() => setShowReading(false)}
          onSaved={() => {
            setShowReading(false);
            refresh();
            toast({ message: "Medição anotada no diário." });
          }}
        />
      )}

      {batch && (
        <PlaceBatchSheet
          place={batch.place}
          plants={neighbors}
          initialAction={batch.action}
          onClose={() => setBatch(null)}
        />
      )}
    </main>
  );
}

/**
 * Dia com mais de uma foto no livro: um mosaico (uma grande e duas pequenas, "+N" quando
 * há mais) e, embaixo, as ações do dia como legenda. Tocar numa foto abre o dia em tela cheia.
 */
function PhotoDay({ photos, actions, onOpen }: { photos: Photo[]; actions: EventItem[]; onOpen: (index: number) => void }) {
  const shown = photos.slice(0, 3);
  const extra = photos.length - shown.length;
  const types = [...new Set(actions.map((a) => a.type))];
  const notes = actions.filter((a) => a.notes?.trim());
  return (
    <>
      <p className="font-serif text-[1.1rem]">Fotografias do dia</p>
      <div className="fixada mt-3 max-w-[22rem] -rotate-[0.6deg] border border-linha bg-folha p-2 pb-2.5 shadow-sm">
        <div className={`grid h-44 gap-[3px] ${shown.length === 2 ? "grid-cols-2" : "grid-cols-[2fr_1fr] grid-rows-2"}`}>
          {shown.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={`Ver fotografia ${i + 1} de ${photos.length}${p.caption ? `: ${p.caption}` : ""}`}
              onClick={() => onOpen(i)}
              className={`relative block cursor-zoom-in overflow-hidden bg-salvia-clara ${shown.length > 2 && i === 0 ? "row-span-2" : ""}`}
            >
              <img src={photoUrl(p.id, "thumb")} alt="" loading="lazy" className="h-full w-full object-cover" />
              {extra > 0 && i === shown.length - 1 && (
                <span className="absolute inset-0 flex items-center justify-center bg-[#15201a]/45 font-serif text-[1.25rem] text-[#f7f5ec]">
                  +{extra}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {types.map((t) => (
            <span key={t} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] ${chipTone(t)}`}>
              <Icon name={EVENT_ICON[t] ?? "note"} className="size-3.5" />
              {(EVENT_LABEL[t] ?? t).toLocaleLowerCase("pt-BR")}
            </span>
          ))}
          <span className="typed ml-auto text-[0.68rem]">{photos.length} fotos</span>
        </div>
        {notes.map((a) => (
          <p key={a.id} className="mt-1.5 text-[0.82rem] leading-relaxed text-musgo">
            {a.notes}
          </p>
        ))}
      </div>
    </>
  );
}

function DataRow({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-folhagem">
      <Icon name={icon} className="mt-0.5 size-4 text-musgo" />
      <span>{children}</span>
    </li>
  );
}

/** Painel de baixo para anotar temperatura e umidade, aberto pelo botão flutuante */
function ReadingSheet({
  plantId,
  plantName,
  onClose,
  onSaved,
}: {
  plantId: string;
  plantName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-20 flex items-end bg-[#24382a]/40 backdrop-blur-[3px]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reading-title"
        onClick={(e) => e.stopPropagation()}
        className="pagina mx-auto w-full max-w-2xl rounded-t-2xl border border-b-0 border-linha bg-folha px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-caderno"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">{plantName}</p>
            <h2 id="reading-title" className="mt-1 text-[1.75rem] tracking-[-0.02em]">
              Temperatura e umidade
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="grid size-11 shrink-0 place-items-center rounded-full text-musgo active:bg-salvia-clara">
            <Icon name="close" className="size-5" />
          </button>
        </div>
        <ReadingForm plantId={plantId} onSaved={onSaved} />
      </div>
    </div>
  );
}

function ReadingForm({ plantId, onSaved }: { plantId: string; onSaved: () => void }) {
  const save = useMutation({
    mutationFn: (body: unknown) => api.post(`/plants/${plantId}/readings`, body),
    onSuccess: onSaved,
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (f.get(k) === "" ? null : Number(f.get(k)));
    save.mutate({ temperature: num("temperature"), humidity: num("humidity") });
  }
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Temperatura (°C)">
          <Input name="temperature" type="number" step="0.1" inputMode="decimal" autoFocus />
        </Field>
        <Field label="Umidade (%)">
          <Input name="humidity" type="number" step="1" min="0" max="100" inputMode="numeric" />
        </Field>
      </div>
      <ErrorText error={save.error} />
      <Button type="submit" disabled={save.isPending} className="w-full">
        Anotar medição
      </Button>
    </form>
  );
}
