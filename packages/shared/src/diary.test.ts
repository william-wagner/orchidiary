import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsTitle, foldPhotoDays } from "./diary.ts";

type It = { kind: "photo" | "event" | "reading"; at: string; id: string };
const opts = {
  dayOf: (i: It) => i.at.slice(0, 10),
  at: (i: It) => i.at,
  isPhoto: (i: It) => i.kind === "photo",
  isAction: (i: It) => i.kind === "event",
};
const ids = (xs: It[]) => xs.map((x) => x.id);

test("dia com duas ou mais fotos vira uma entrada com as fotos e as ações do dia", () => {
  // como no livro: da mais recente para a mais antiga
  const items: It[] = [
    { kind: "photo", at: "2026-12-09T11:45:00Z", id: "f3" },
    { kind: "event", at: "2026-12-09T11:30:00Z", id: "rega" },
    { kind: "reading", at: "2026-12-09T11:20:00Z", id: "medicao" },
    { kind: "photo", at: "2026-12-09T11:43:00Z", id: "f2" },
    { kind: "event", at: "2026-12-09T11:10:00Z", id: "broto" },
    { kind: "photo", at: "2026-12-09T11:42:00Z", id: "f1" },
    { kind: "event", at: "2026-12-05T10:00:00Z", id: "adubo" },
    { kind: "photo", at: "2026-12-02T10:00:00Z", id: "haste" },
  ];
  const out = foldPhotoDays(items, opts);
  assert.equal(out.length, 4);
  const [day, reading, adubo, haste] = out;
  assert.equal(day?.kind, "photoDay");
  if (day?.kind !== "photoDay") return;
  assert.equal(day.day, "2026-12-09");
  assert.deepEqual(ids(day.photos), ["f1", "f2", "f3"]);
  assert.deepEqual(ids(day.actions), ["broto", "rega"]);
  // medição não é ação: continua no livro, depois da entrada do dia
  assert.deepEqual(reading, { kind: "item", item: items[2] });
  assert.deepEqual(adubo, { kind: "item", item: items[6] });
  // dia com uma foto só fica como está
  assert.deepEqual(haste, { kind: "item", item: items[7] });
});

test("dia de uma foto com ações não junta nada", () => {
  const items: It[] = [
    { kind: "photo", at: "2026-12-09T11:45:00Z", id: "f1" },
    { kind: "event", at: "2026-12-09T11:30:00Z", id: "rega" },
  ];
  assert.deepEqual(foldPhotoDays(items, opts), items.map((item) => ({ kind: "item", item })));
});

test("título das ações: sem repetir, minúscula depois da primeira e 'e' no fim", () => {
  assert.equal(actionsTitle([]), "");
  assert.equal(actionsTitle(["Rega"]), "Rega");
  assert.equal(actionsTitle(["Broto novo", "Rega", "Rega"]), "Broto novo e rega");
  assert.equal(actionsTitle(["Broto novo", "Rega", "Adubação"]), "Broto novo, rega e adubação");
});
