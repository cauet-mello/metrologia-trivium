import { describe, expect, it } from "vitest";

import { buscarTudo, type Celula, type Registro } from "../src/lib/dados";
import { linhasPlanilha, numeroCelulaPlanilha } from "../src/lib/exportar";

function registro(celula: number): Registro {
  return {
    id: 1,
    modelo: "FERROLHO TESTE",
    modelo_codigo: 123,
    turno: "1",
    operacao: "OP30",
    celula,
    operador: "OPERADOR TESTE",
    status: "Rota",
    hora_entrada: "2026-12-03T12:00:00.000Z",
    hora_saida: null,
    observacoes: null,
    atraso: false,
    fila: null,
  };
}

describe("consultas completas", () => {
  it("busca além de mil linhas e não descarta a última página", async () => {
    const chamadas: Array<[number, number]> = [];
    const resultado = await buscarTudo<number>(async (de, ate) => {
      chamadas.push([de, ate]);
      const total = 1001;
      const fim = Math.min(ate, total - 1);
      const data = de > fim ? [] : Array.from({ length: fim - de + 1 }, (_, i) => de + i);
      return { data, error: null };
    });

    expect(resultado).toHaveLength(1001);
    expect(resultado[1000]).toBe(1000);
    expect(chamadas).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("interrompe a consulta quando uma página falha", async () => {
    await expect(
      buscarTudo(async () => ({ data: null, error: new Error("falha") })),
    ).rejects.toThrow("falha");
  });
});

describe("células na planilha", () => {
  const semNumero: Celula = { id: "1", numero: -1, numero_informado: false, nome: "Gravadora" };

  it("deixa a célula vazia quando ela foi cadastrada somente pelo nome", () => {
    const item = registro(-1);
    expect(numeroCelulaPlanilha(item, [semNumero])).toBe("");
    expect(linhasPlanilha([item], [semNumero])[0]?.CELULA).toBe("");
  });

  it("mantém o número real das demais células", () => {
    const item = registro(47);
    const celula: Celula = { id: "2", numero: 47, numero_informado: true, nome: "Brochadeira 47" };
    expect(linhasPlanilha([item], [celula])[0]?.CELULA).toBe(47);
  });
});
