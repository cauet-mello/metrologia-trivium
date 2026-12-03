import { describe, expect, it } from "vitest";

import { garantirContaPropria } from "../src/lib/inspetor-acesso";

const INSPETOR_CONECTADO = "11111111-1111-4111-8111-111111111111";
const OUTRO_INSPETOR = "22222222-2222-4222-8222-222222222222";

describe("proteção da conta do inspetor", () => {
  it("impede editar o nome de outro inspetor", () => {
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, OUTRO_INSPETOR, "editar o nome de"))
      .toThrow("Você só pode editar o nome de sua própria conta de inspetor.");
  });

  it("impede trocar a senha de outro inspetor", () => {
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, OUTRO_INSPETOR, "trocar a senha de"))
      .toThrow("Você só pode trocar a senha de sua própria conta de inspetor.");
  });

  it("impede remover a conta de outro inspetor", () => {
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, OUTRO_INSPETOR, "remover"))
      .toThrow("Você só pode remover sua própria conta de inspetor.");
  });

  it("permite que o inspetor gerencie a própria conta", () => {
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, INSPETOR_CONECTADO, "editar o nome de")).not.toThrow();
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, INSPETOR_CONECTADO, "trocar a senha de")).not.toThrow();
    expect(() => garantirContaPropria(INSPETOR_CONECTADO, INSPETOR_CONECTADO, "remover")).not.toThrow();
  });
});
