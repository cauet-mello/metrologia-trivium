import * as XLSX from "xlsx";

import type { Celula, Registro } from "./dados";
import { formatarData, formatarDuracao, formatarHora } from "./constantes";

export function numeroCelulaPlanilha(registro: Registro, celulas: Celula[]): number | "" {
  const celula = celulas.find((c) => c.numero === registro.celula);
  // Números negativos são referências internas de células cadastradas só pelo nome.
  return registro.celula > 0 && celula?.numero_informado !== false ? registro.celula : "";
}

export function linhasPlanilha(registros: Registro[], celulas: Celula[] = []) {
  return registros.map((r) => ({
    ID: r.id,
    CODIGO: r.modelo_codigo ?? "",
    MODELO: r.modelo,
    TURNO: r.turno,
    OPERACAO: r.operacao,
    CELULA: numeroCelulaPlanilha(r, celulas),
    OPERADOR: r.operador,
    STATUS: r.status,
    DATA: formatarData(r.hora_entrada),
    HORA_ENTRADA: formatarHora(r.hora_entrada),
    HORA_SAIDA: formatarHora(r.hora_saida),
    PERMANENCIA: r.hora_saida ? formatarDuracao(r.hora_entrada, r.hora_saida) : "EM MEDIÇÃO",
    ATRASO: r.atraso ? "SIM" : "",
    OBSERVACOES: r.observacoes ?? "",
  }));
}

export function exportarPlanilha(registros: Registro[], celulas: Celula[] = []) {
  const sheet = XLSX.utils.json_to_sheet(linhasPlanilha(registros, celulas));
  sheet["!cols"] = [
    { wch: 6 },
    { wch: 10 },
    { wch: 44 },
    { wch: 7 },
    { wch: 14 },
    { wch: 8 },
    { wch: 32 },
    { wch: 12 },
    { wch: 12 },
    { wch: 13 },
    { wch: 13 },
    { wch: 14 },
    { wch: 8 },
    { wch: 40 },
  ];

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "REGISTROS");

  // A data do arquivo deve seguir o dia local da fábrica, não a data UTC.
  const hoje = new Date().toLocaleDateString("sv-SE");
  XLSX.writeFile(book, `registros_ferrolhos_${hoje}.xlsx`);
}
