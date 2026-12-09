/**
 * Livro de registro: dia com mais de uma foto vira uma entrada só ("dia de fotos"),
 * com as fotos e as ações (eventos) daquele dia. As ações viram a legenda das fotos.
 */
export type DiaryEntry<T> =
  | { kind: "item"; item: T }
  | {
      kind: "photoDay";
      /** Dia local (a chave que `dayOf` devolveu) */
      day: string;
      /** Fotos do dia, da mais antiga para a mais recente */
      photos: T[];
      /** Ações do dia, da mais antiga para a mais recente */
      actions: T[];
    };

export interface FoldOptions<T> {
  /** Dia local do item (o mesmo dia que aparece na etiqueta) */
  dayOf: (item: T) => string;
  /** Instante do item (ISO), para ordenar dentro do dia */
  at: (item: T) => string;
  isPhoto: (item: T) => boolean;
  /** Itens que entram como legenda do dia de fotos; os demais seguem no livro como estão */
  isAction: (item: T) => boolean;
}

/**
 * Junta as fotos de cada dia que tem duas ou mais numa entrada só, levando as ações do
 * mesmo dia junto. A entrada fica onde estava o primeiro item daquele dia; a ordem dos
 * demais itens (e entre os dias) não muda. Dia com uma foto só fica como está.
 */
export function foldPhotoDays<T>(items: T[], opts: FoldOptions<T>): DiaryEntry<T>[] {
  const photosPerDay = new Map<string, number>();
  for (const it of items) {
    if (opts.isPhoto(it)) photosPerDay.set(opts.dayOf(it), (photosPerDay.get(opts.dayOf(it)) ?? 0) + 1);
  }
  const byTime = (a: T, b: T) => opts.at(a).localeCompare(opts.at(b));

  const out: DiaryEntry<T>[] = [];
  const bundles = new Map<string, Extract<DiaryEntry<T>, { kind: "photoDay" }>>();
  for (const it of items) {
    const day = opts.dayOf(it);
    const folds = (photosPerDay.get(day) ?? 0) > 1 && (opts.isPhoto(it) || opts.isAction(it));
    if (!folds) {
      out.push({ kind: "item", item: it });
      continue;
    }
    let bundle = bundles.get(day);
    if (!bundle) {
      bundle = { kind: "photoDay", day, photos: [], actions: [] };
      bundles.set(day, bundle);
      out.push(bundle);
    }
    (opts.isPhoto(it) ? bundle.photos : bundle.actions).push(it);
  }
  for (const b of bundles.values()) {
    b.photos.sort(byTime);
    b.actions.sort(byTime);
  }
  return out;
}

/**
 * Título do dia a partir dos nomes das ações, sem repetir:
 * ["Broto novo", "Rega", "Rega"] → "Broto novo e rega"; três ou mais → "Broto novo, rega e adubação".
 */
export function actionsTitle(labels: string[]): string {
  const unique = [...new Set(labels.map((l) => l.trim()).filter(Boolean))];
  const parts = unique.map((l, i) => (i === 0 ? l : l.charAt(0).toLocaleLowerCase("pt-BR") + l.slice(1)));
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}`;
}
