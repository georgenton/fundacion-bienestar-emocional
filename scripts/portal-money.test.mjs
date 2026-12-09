import assert from "node:assert/strict";
import test from "node:test";
import { dollarCents } from "../apps/web/src/app/workspace/patient/money.ts";

test("convierte importes en dólares directamente a centavos enteros", () => {
  for (const [text, expected] of [
    ["10,00", 1000], ["10.00", 1000], [" 10 ", 1000], ["10,1", 1010],
    ["0.01", 1], ["0,29", 29], ["999999,99", 99999999], ["1000000.00", 100000000],
  ]) assert.equal(dollarCents(text), expected);
});

test("rechaza exceso de precisión, ambigüedad y valores fuera del contrato", () => {
  for (const text of [
    "", "0", "0.00", "-10", "+10", "1e1", "10,001", "1.000,00", "1,000.00",
    "USD 10", "10.", ",1", ".01", "10 00", "1000000,01", "999999999999999999999",
  ]) assert.equal(dollarCents(text), null, text);
});
