import { test } from "node:test";
import assert from "node:assert/strict";
import { latestActivity, parseCollectionOrder, sortCollection, type SortablePlant } from "./collectionOrder.ts";

const plant = (accessionNumber: number, extra: Partial<SortablePlant> = {}): SortablePlant => ({
  nickname: "",
  accessionNumber,
  receivedName: null,
  name: null,
  lastActivityAt: null,
  ...extra,
});
const tombos = (list: SortablePlant[]) => list.map((p) => p.accessionNumber);

test("a ordem vem da URL; desconhecida ou ausente cai em Recentes", () => {
  assert.equal(parseCollectionOrder("nome"), "nome");
  assert.equal(parseCollectionOrder("tombo"), "tombo");
  assert.equal(parseCollectionOrder(null), "recentes");
  assert.equal(parseCollectionOrder("qualquer"), "recentes");
});

test("latestActivity pega a data mais recente e ignora as nulas", () => {
  const d = latestActivity(null, "2026-10-01T10:00:00Z", new Date("2026-12-01T08:00:00Z"), undefined, "2026-11-30T00:00:00Z");
  assert.equal(d?.toISOString(), "2026-12-01T08:00:00.000Z");
  assert.equal(latestActivity(null, undefined), null);
});

test("Recentes: último registro primeiro, empate e sem registro pelo tombo mais novo", () => {
  const list = [
    plant(1, { lastActivityAt: "2026-12-08T12:00:00Z" }),
    plant(2, { lastActivityAt: "2026-11-01T12:00:00Z" }),
    plant(3, { lastActivityAt: "2026-12-08T12:00:00Z" }),
    plant(4),
    plant(5, { lastActivityAt: "2026-12-09T09:00:00Z" }),
  ];
  assert.deepEqual(tombos(sortCollection(list, "recentes")), [5, 3, 1, 2, 4]);
});

test("Nº de tombo: o mais novo primeiro", () => {
  assert.deepEqual(tombos(sortCollection([plant(2), plant(10), plant(7)], "tombo")), [10, 7, 2]);
});

test("Nome: alfabética sem acento nem caixa; usa etiqueta e apelido quando não determinada", () => {
  const list = [
    plant(1, { name: "Vanda coerulea" }),
    plant(2, { receivedName: "brassavola da feira" }),
    plant(3, { nickname: "Zebrinha" }),
    plant(4, { name: "Ângraecum sesquipedale" }),
    plant(5, { name: "Vanda coerulea" }),
  ];
  assert.deepEqual(tombos(sortCollection(list, "nome")), [4, 2, 5, 1, 3]);
});

test("não altera a lista recebida", () => {
  const list = [plant(1), plant(2)];
  sortCollection(list, "tombo");
  assert.deepEqual(tombos(list), [1, 2]);
});
