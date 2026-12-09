/** Ordens da Coleção, com o valor que vai na URL (`?ordem=`). A primeira é a padrão. */
export const COLLECTION_ORDERS = [
  { value: "recentes", label: "Recentes" },
  { value: "tombo", label: "Nº de tombo" },
  { value: "nome", label: "Nome" },
] as const;

export type CollectionOrder = (typeof COLLECTION_ORDERS)[number]["value"];

export const DEFAULT_COLLECTION_ORDER: CollectionOrder = "recentes";

/** Lê a ordem da URL; qualquer coisa desconhecida (ou ausente) cai na padrão. */
export function parseCollectionOrder(value: string | null | undefined): CollectionOrder {
  return COLLECTION_ORDERS.find((o) => o.value === value)?.value ?? DEFAULT_COLLECTION_ORDER;
}

export interface SortablePlant {
  nickname: string;
  accessionNumber: number | null;
  receivedName: string | null;
  /** Nome resolvido pela API: o do táxon ou a fórmula da cruza; null quando não determinada */
  name: string | null;
  /** Último registro no livro da planta (ou edição dela); ISO */
  lastActivityAt: string | Date | null;
}

/**
 * Data do último movimento no livro: a mais recente entre as informadas
 * (cadastro, edição, foto, ocorrência, medição, mudança de local). Ignora as nulas.
 */
export function latestActivity(...dates: (Date | string | null | undefined)[]): Date | null {
  let latest: Date | null = null;
  for (const d of dates) {
    if (d == null) continue;
    const date = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(date.getTime())) continue;
    if (!latest || date > latest) latest = date;
  }
  return latest;
}

/** O nome que a ordem "Nome" usa: o determinado, senão o da etiqueta, senão o apelido. */
export const sortNameOf = (p: SortablePlant) => (p.name ?? p.receivedName ?? p.nickname).trim();

const time = (d: string | Date | null) => (d == null ? -Infinity : new Date(d).getTime() || -Infinity);
const byAccessionDesc = (a: SortablePlant, b: SortablePlant) => (b.accessionNumber ?? -Infinity) - (a.accessionNumber ?? -Infinity);
const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

/**
 * Ordena a Coleção (sem alterar a lista recebida).
 * - recentes: último registro no livro primeiro; empate pelo tombo mais novo.
 * - tombo: o mais novo primeiro (a ordem de cadastro).
 * - nome: alfabética, sem acento nem caixa; empate pelo tombo mais novo.
 */
export function sortCollection<T extends SortablePlant>(plants: readonly T[], order: CollectionOrder): T[] {
  const list = [...plants];
  if (order === "tombo") return list.sort(byAccessionDesc);
  if (order === "nome") return list.sort((a, b) => collator.compare(sortNameOf(a), sortNameOf(b)) || byAccessionDesc(a, b));
  return list.sort((a, b) => time(b.lastActivityAt) - time(a.lastActivityAt) || byAccessionDesc(a, b));
}
