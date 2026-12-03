import { createServerFn } from "@tanstack/react-start";
import { useSession as getServerSession } from "@tanstack/react-start/server";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";
import { garantirContaPropria } from "@/lib/inspetor-acesso";

type Evento = Database["public"]["Tables"]["alteracoes"]["Row"];

type InspetorSession = { inspetorId?: string; nome?: string };

function sessionConfig() {
  return {
    password: process.env["SESSION_SECRET"]!,
    name: "trivium-inspetor-v2",
    maxAge: 60 * 60 * 12,
    cookie: { httpOnly: true, secure: true, sameSite: "none" as const, path: "/", partitioned: true },
  };
}

function gerarHash(senha: string) {
  const sal = randomBytes(16).toString("hex");
  return `${sal}:${scryptSync(senha, sal, 64).toString("hex")}`;
}

function senhaConfere(senha: string, hash: string) {
  const [sal, h] = hash.split(":");
  if (!sal || !h) return false;
  const a = scryptSync(senha, sal, 64);
  const b = Buffer.from(h, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function inspetorAtual() {
  const session = await getServerSession<InspetorSession>(sessionConfig());
  if (!session.data.inspetorId || !session.data.nome) return null;
  const db = await admin();
  const { data: atual, error } = await db
    .from("inspetores")
    .select("id, nome, ativo")
    .eq("id", session.data.inspetorId)
    .maybeSingle();
  if (error) throw new Error("Não foi possível validar seu acesso. Tente novamente.");
  if (!atual || !atual.ativo) {
    await session.clear();
    return null;
  }
  return atual;
}

async function exigirInspetorAtual() {
  const atual = await inspetorAtual();
  if (!atual) throw new Error("Área restrita ao inspetor. Informe sua senha.");
  return atual;
}

async function exigirInspetor(): Promise<string> {
  const atual = await exigirInspetorAtual();
  return atual.nome;
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function registrarAlteracao(
  inspetor: string,
  tipo: string,
  registroId: number | null,
  anterior: string | null,
  novo: string | null,
) {
  const db = await admin();
  await db.from("alteracoes").insert({
    inspetor,
    perfil: "Inspetor",
    tipo,
    registro_id: registroId,
    anterior,
    novo,
  });
}

export const statusInspetor = createServerFn({ method: "GET" }).handler(async () => {
  const atual = await inspetorAtual();
  return { liberado: atual !== null, id: atual?.id ?? null, nome: atual?.nome ?? null };
});

export const entrarInspetor = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({
    nome: z.string().trim().min(3).max(200),
    senha: z.string().min(1).max(200),
  }).parse(input))
  .handler(async ({ data }) => {
    const db = await admin();
    const { data: insp } = await db
      .from("inspetores")
      .select("id, nome, senha_hash, ativo")
      .eq("nome", data.nome.toUpperCase())
      .maybeSingle();
    if (!insp || !insp.ativo || !senhaConfere(data.senha ?? "", insp.senha_hash))
      return { ok: false as const };
    const session = await getServerSession<InspetorSession>(sessionConfig());
    await session.update({ inspetorId: insp.id, nome: insp.nome });
    return { ok: true as const };
  });

export const sairInspetor = createServerFn({ method: "POST" }).handler(async () => {
  const session = await getServerSession<InspetorSession>(sessionConfig());
  await session.clear();
  return { ok: true as const };
});

export const fecharRegistro = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.number().int().positive(), observacoes: z.string().max(10000).optional(), atraso: z.boolean().optional() }).parse(input))
  .handler(async ({ data }) => {
    const nome = await exigirInspetor();
    const db = await admin();
    const { error } = await db.rpc("fechar_ferrolho", {
      p_id: data.id,
      p_inspetor: nome,
      p_observacoes: data.observacoes ?? "",
      p_atraso: data.atraso === true,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const moverFila = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({
    id: z.number().int().positive(),
    fila: z.enum(["Zeiss 1", "Zeiss 2"]),
  }).parse(input))
  .handler(async ({ data }) => {
    const nome = await exigirInspetor();
    const db = await admin();
    const { error } = await db.rpc("mover_fila_ferrolho", {
      p_id: data.id,
      p_fila: data.fila,
      p_inspetor: nome,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const alterarSaida = createServerFn({ method: "POST" })
  .inputValidator((data: { id: number; hora_saida: string }) => data)
  .handler(async ({ data }) => {
    const nome = await exigirInspetor();
    const nova = new Date(data.hora_saida);
    if (Number.isNaN(nova.getTime())) throw new Error("Horário inválido.");
    const db = await admin();
    const { data: reg, error: e1 } = await db
      .from("registros")
      .select("hora_entrada, hora_saida")
      .eq("id", data.id)
      .single();
    if (e1) throw new Error(e1.message);
    if (nova.getTime() < new Date(reg.hora_entrada).getTime())
      throw new Error("A saída não pode ser antes da entrada.");
    const { error } = await db
      .from("registros")
      .update({ hora_saida: nova.toISOString() })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await registrarAlteracao(nome, "Horário de saída", data.id, reg.hora_saida, nova.toISOString());
    return { ok: true as const };
  });

export const listarAlteracoes = createServerFn({ method: "GET" }).handler(async () => {
  await exigirInspetor();
  const db = await admin();
  // Traz todo o histórico de alterações (o servidor limita 1000 linhas por pedido).
  const eventos: Evento[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db
      .from("alteracoes")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(de, de + 999);
    if (error) throw new Error(error.message);
    eventos.push(...(data as Evento[]));
    if (data.length < 1000) break;
  }
  const data = eventos;
  // Recover legacy UUID-only references from safe snapshots, without changing audit rows.
  const nomes = new Map<string, string>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [...data].reverse().map((evento) => {
    const tabela = evento.tipo.startsWith("Remoção em ") || evento.tipo.startsWith("Edição em ")
      ? evento.tipo.split(" em ")[1] : evento.tipo === "Troca de senha de inspetor" ? "inspetores" : null;
    if (!tabela) return evento;
    for (const valor of [evento.anterior, evento.novo]) {
      if (!valor?.startsWith("{")) continue;
      try {
        const snapshot = JSON.parse(valor);
        if (snapshot && typeof snapshot.id === "string" &&
          (typeof snapshot.nome === "string" || typeof snapshot.numero === "number")) {
          nomes.set(`${tabela}:${snapshot.id}`, JSON.stringify({ nome: snapshot.nome, numero: snapshot.numero }));
        }
      } catch { /* Preserve legacy plain-text entries. */ }
    }
    const resolver = (valor: string | null) => valor && uuid.test(valor)
      ? nomes.get(`${tabela}:${valor}`) ?? "Cadastro antigo · nome indisponível" : valor;
    return { ...evento, anterior: resolver(evento.anterior), novo: resolver(evento.novo) };
  }).reverse();
});

// ---------- Cadastros ----------

function erroDuplicado(error: { code?: string; message: string }, msg: string) {
  return new Error(error.code === "23505" ? msg : error.message);
}

export const salvarOperador = createServerFn({ method: "POST" })
  .inputValidator((data: { nome: string }) => data)
  .handler(async ({ data }) => {
    await exigirInspetor();
    const nome = data.nome.trim().toUpperCase();
    if (nome.length < 3) throw new Error("Informe o nome completo do operador.");
    const db = await admin();
    const { error } = await db.from("operadores").insert({ nome });
    if (error) throw erroDuplicado(error, "Esse operador já está cadastrado.");
    return { ok: true as const };
  });

export const salvarModelo = createServerFn({ method: "POST" })
  .inputValidator((data: { codigo: number; nome: string }) => data)
  .handler(async ({ data }) => {
    await exigirInspetor();
    const nome = data.nome.trim().toUpperCase();
    if (!Number.isInteger(data.codigo) || data.codigo <= 0) throw new Error("Código inválido.");
    if (nome.length < 3) throw new Error("Informe a descrição do modelo.");
    const db = await admin();
    const { error } = await db.from("modelos").insert({ codigo: data.codigo, nome });
    if (error) throw erroDuplicado(error, "Esse código já existe.");
    return { ok: true as const };
  });

export const salvarCelula = createServerFn({ method: "POST" })
  .inputValidator((data: { numero?: number | null; nome?: string }) => data)
  .handler(async ({ data }) => {
    await exigirInspetor();
    const semNumero = data.numero == null;
    if (!semNumero && (!Number.isInteger(data.numero) || (data.numero as number) <= 0)) throw new Error("Número inválido.");
    const nome = (data.nome ?? "").trim();
    if (nome.length > 60) throw new Error("O nome da célula deve ter no máximo 60 caracteres.");
    if (semNumero && !nome) throw new Error("Informe o nome ou o número da célula.");
    const db = await admin();
    const { error } = await db.from("celulas").insert({ numero: semNumero ? 0 : (data.numero as number), numero_informado: !semNumero, nome: nome || null });
    if (error) throw erroDuplicado(error, "Essa célula já existe.");
    return { ok: true as const };
  });

const TABELAS_SIMPLES = ["status_opcoes", "operacoes", "turnos"] as const;
type TabelaSimples = (typeof TABELAS_SIMPLES)[number];

export const salvarItemSimples = createServerFn({ method: "POST" })
  .inputValidator((data: { tabela: TabelaSimples; nome: string }) => {
    if (!TABELAS_SIMPLES.includes(data.tabela)) throw new Error("Cadastro inválido.");
    return data;
  })
  .handler(async ({ data }) => {
    await exigirInspetor();
    const nome = data.nome.trim();
    if (!nome) throw new Error("Informe o nome.");
    const db = await admin();
    const { error } = await db.from(data.tabela).insert({ nome });
    if (error) throw erroDuplicado(error, "Esse item já está cadastrado.");
    return { ok: true as const };
  });

const TABELAS_REMOVIVEIS = [
  "operadores",
  "modelos",
  "celulas",
  "status_opcoes",
  "operacoes",
  "turnos",
  "inspetores",
] as const;

export const editarCadastro = createServerFn({ method: "POST" })
  .inputValidator((input) => z.discriminatedUnion("tabela", [
    z.object({ tabela: z.literal("operadores"), id: z.string().uuid(), nome: z.string().trim().min(3).max(200) }),
    z.object({ tabela: z.literal("modelos"), id: z.string().uuid(), nome: z.string().trim().min(3).max(200), codigo: z.number().int().positive() }),
    z.object({ tabela: z.literal("celulas"), id: z.string().uuid(), numero: z.number().int(), nome: z.string().trim().max(60) }),
    z.object({ tabela: z.enum(["status_opcoes", "operacoes", "turnos"]), id: z.string().uuid(), nome: z.string().trim().min(1).max(200) }),
    z.object({ tabela: z.literal("inspetores"), id: z.string().uuid(), nome: z.string().trim().min(3).max(200) }),
  ]).parse(input))
  .handler(async ({ data }) => {
    const atual = await exigirInspetorAtual();
    if (data.tabela === "inspetores") {
      garantirContaPropria(atual.id, data.id, "editar o nome de");
    }
    const quem = atual.nome;
    const db = await admin();
    const colunas = data.tabela === "modelos" ? "id, nome, codigo" : data.tabela === "celulas" ? "id, numero, nome" : "id, nome";
    const { data: anterior, error: leitura } = await db.from(data.tabela).select(colunas).eq("id", data.id).single();
    if (leitura || !anterior) throw new Error("Cadastro não encontrado. Atualize a página e tente novamente.");
    const resultado = data.tabela === "celulas"
      ? await db.from("celulas").update(data.numero > 0 ? { numero: data.numero, numero_informado: true, nome: data.nome.trim() || null } : { numero_informado: false, nome: data.nome.trim() || null }).eq("id", data.id).select("id, numero, nome").single()
      : data.tabela === "modelos"
        ? await db.from("modelos").update({ nome: data.nome.toUpperCase(), codigo: data.codigo }).eq("id", data.id).select("id, nome, codigo").single()
        : await db.from(data.tabela).update({ nome: ["operadores", "inspetores"].includes(data.tabela) ? data.nome.toUpperCase() : data.nome }).eq("id", data.id).select("id, nome").single();
    const { data: novo, error } = resultado;
    if (error) throw erroDuplicado(error, "Já existe um cadastro com esse nome, código ou número.");
    await registrarAlteracao(quem, `Edição em ${data.tabela}`, null, JSON.stringify(anterior), JSON.stringify(novo));
    if (data.tabela === "inspetores") {
      const session = await getServerSession<InspetorSession>(sessionConfig());
      if (session.data.inspetorId === data.id) await session.update({ nome: data.nome.toUpperCase() });
    }
    return { ok: true as const };
  });

export const removerItem = createServerFn({ method: "POST" })
  .inputValidator((data: { tabela: (typeof TABELAS_REMOVIVEIS)[number]; id: string }) => {
    if (!TABELAS_REMOVIVEIS.includes(data.tabela)) throw new Error("Cadastro inválido.");
    return data;
  })
  .handler(async ({ data }) => {
    const atual = await exigirInspetorAtual();
    if (data.tabela === "inspetores") {
      garantirContaPropria(atual.id, data.id, "remover");
    }
    const nome = atual.nome;
    const db = await admin();
    if (data.tabela === "inspetores") {
      const { count } = await db
        .from("inspetores")
        .select("id", { count: "exact", head: true })
        .eq("ativo", true);
      if ((count ?? 0) <= 1) throw new Error("Mantenha pelo menos um inspetor cadastrado.");
    }
    const colunas = data.tabela === "modelos" ? "id, nome, codigo" : data.tabela === "celulas" ? "id, numero, nome" : "id, nome";
    const { data: anterior, error: leitura } = await db.from(data.tabela).select(colunas).eq("id", data.id).single();
    if (leitura || !anterior) throw new Error("Cadastro não encontrado. Atualize a página e tente novamente.");
    const { error } = await db.from(data.tabela).delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    await registrarAlteracao(nome, `Remoção em ${data.tabela}`, null, JSON.stringify(anterior), null);
    return { ok: true as const };
  });

export const listarInspetores = createServerFn({ method: "GET" }).handler(async () => {
  await exigirInspetor();
  const db = await admin();
  const { data, error } = await db.from("inspetores").select("id, nome, ativo").order("nome");
  if (error) throw new Error(error.message);
  return data;
});

export const salvarInspetor = createServerFn({ method: "POST" })
  .inputValidator((data: { nome: string; senha: string }) => data)
  .handler(async ({ data }) => {
    const quem = await exigirInspetor();
    const nome = data.nome.trim().toUpperCase();
    if (nome.length < 3) throw new Error("Informe o nome do inspetor.");
    if ((data.senha ?? "").length < 6) throw new Error("A senha precisa ter ao menos 6 caracteres.");
    const db = await admin();
    const { error } = await db.from("inspetores").insert({ nome, senha_hash: gerarHash(data.senha) });
    if (error) throw erroDuplicado(error, "Esse inspetor já está cadastrado.");
    await registrarAlteracao(quem, "Novo inspetor", null, null, nome);
    return { ok: true as const };
  });

export const trocarSenhaInspetor = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({
    id: z.string().uuid(),
    senha: z.string().min(6).max(200),
  }).parse(input))
  .handler(async ({ data }) => {
    const atual = await exigirInspetorAtual();
    garantirContaPropria(atual.id, data.id, "trocar a senha de");
    const quem = atual.nome;
    const db = await admin();
    const { data: inspetor, error: leitura } = await db.from("inspetores").select("id, nome").eq("id", data.id).single();
    if (leitura || !inspetor) throw new Error("Inspetor não encontrado.");
    const { error } = await db
      .from("inspetores")
      .update({ senha_hash: gerarHash(data.senha) })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await registrarAlteracao(quem, "Troca de senha de inspetor", null, JSON.stringify(inspetor), null);
    return { ok: true as const };
  });

export const definirEscalaAtiva = createServerFn({ method: "POST" })
  .inputValidator((data: { escala: string }) => data)
  .handler(async ({ data }) => {
    const quem = await exigirInspetor();
    const db = await admin();
    const { data: atual } = await db
      .from("configuracoes")
      .select("valor")
      .eq("chave", "escala_ativa")
      .maybeSingle();
    const { error } = await db
      .from("configuracoes")
      .upsert({ chave: "escala_ativa", valor: data.escala });
    if (error) throw new Error(error.message);
    await registrarAlteracao(quem, "Escala ativa", null, atual?.valor ?? null, data.escala || null);
    return { ok: true as const };
  });
