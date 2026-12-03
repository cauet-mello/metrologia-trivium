import { supabase } from "@/integrations/supabase/client";

export type Registro = {
  id: number;
  modelo: string;
  modelo_codigo: number | null;
  turno: string;
  operacao: string;
  celula: number;
  operador: string;
  status: string;
  hora_entrada: string;
  hora_saida: string | null;
  observacoes: string | null;
  atraso: boolean;
  fila: string | null;
};

type RespostaPagina<T> = { data: T[] | null; error: unknown };

/** A API retorna no máximo 1000 linhas por pedido; percorre todas sem cortar o histórico. */
export async function buscarTudo<T>(
  buscar: (de: number, ate: number) => PromiseLike<RespostaPagina<T>>,
): Promise<T[]> {
  const todos: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await buscar(de, de + 999);
    if (error) throw error;
    const pagina = data ?? [];
    todos.push(...pagina);
    if (pagina.length < 1000) return todos;
  }
}

export const operadoresQuery = {
  queryKey: ["operadores"],
  queryFn: async () =>
    buscarTudo((de, ate) =>
      supabase.from("operadores").select("id, nome").order("nome").order("id").range(de, ate),
    ),
};

export const modelosQuery = {
  queryKey: ["modelos"],
  queryFn: async () =>
    buscarTudo((de, ate) =>
      supabase.from("modelos").select("id, codigo, nome").order("nome").order("id").range(de, ate),
    ),
};

export type Celula = {
  id: string;
  numero: number;
  numero_informado: boolean;
  nome: string | null;
};

export const celulasQuery = {
  queryKey: ["celulas"],
  queryFn: async (): Promise<Celula[]> =>
    buscarTudo((de, ate) =>
      supabase
        .from("celulas")
        .select("id, numero, numero_informado, nome")
        .order("numero")
        .order("id")
        .range(de, ate),
    ),
};

export function rotuloCelula(c: {
  numero: number;
  numero_informado?: boolean;
  nome: string | null;
}) {
  const nome = c.nome?.trim();
  if (nome) return nome;
  return c.numero_informado === false || c.numero <= 0 ? "Célula sem número" : `Célula ${c.numero}`;
}

export function nomeDaCelula(celulas: Celula[] | undefined, numero: number) {
  const c = celulas?.find((x) => x.numero === numero);
  return c ? rotuloCelula(c) : numero <= 0 ? "Célula sem número" : `Célula ${numero}`;
}

export const abertosQuery = {
  queryKey: ["registros", "abertos"],
  queryFn: async (): Promise<Registro[]> =>
    buscarTudo((de, ate) =>
      supabase
        .from("registros")
        .select("*")
        .is("hora_saida", null)
        .order("hora_entrada", { ascending: true })
        .order("id", { ascending: true })
        .range(de, ate),
    ),
};

export const historicoQuery = {
  queryKey: ["registros", "historico"],
  queryFn: async (): Promise<Registro[]> =>
    buscarTudo((de, ate) =>
      supabase
        .from("registros")
        .select("*")
        .order("hora_entrada", { ascending: false })
        .order("id", { ascending: false })
        .range(de, ate),
    ),
};

export async function lancarRegistro(
  input: {
    modelo: string;
    modelo_codigo: number | null;
    turno: string;
    operacao: string;
    celula: number;
    operador: string;
    status: string;
  },
  confirmado = false,
): Promise<{ confirmacaoNecessaria: boolean; id?: number }> {
  const { data, error } = await supabase.rpc("lancar_ferrolho", {
    p_dados: input,
    p_confirmado: confirmado,
  });
  if (error) throw new Error(error.message);
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof data["confirmacaoNecessaria"] !== "boolean"
  )
    throw new Error("Não foi possível confirmar o lançamento. Tente novamente.");
  return {
    confirmacaoNecessaria: data["confirmacaoNecessaria"],
    ...(typeof data["id"] === "number" ? { id: data["id"] } : {}),
  };
}

function listaSimples(tabela: "status_opcoes" | "operacoes" | "turnos") {
  return {
    queryKey: [tabela],
    queryFn: async () =>
      buscarTudo((de, ate) =>
        supabase.from(tabela).select("id, nome").order("nome").order("id").range(de, ate),
      ),
  };
}
export const statusQuery = listaSimples("status_opcoes");
export const operacoesQuery = listaSimples("operacoes");
export const turnosQuery = listaSimples("turnos");

export const escalasQuery = {
  queryKey: ["escalas"],
  queryFn: async () => {
    const [horarios, configuracao] = await Promise.all([
      buscarTudo((de, ate) =>
        supabase
          .from("escala_horarios")
          .select("escala, turno, inicio, fim, celulas, id")
          .order("inicio")
          .order("id")
          .range(de, ate),
      ),
      supabase.from("configuracoes").select("valor").eq("chave", "escala_ativa").maybeSingle(),
    ]);
    if (configuracao.error) throw configuracao.error;
    return {
      horarios: horarios.map(({ id: _id, ...horario }) => horario),
      ativa: configuracao.data?.valor ?? "",
    };
  },
};
