export type AcaoContaInspetor = "editar o nome de" | "trocar a senha de" | "remover";

export function garantirContaPropria(
  inspetorId: string,
  contaId: string,
  acao: AcaoContaInspetor,
) {
  if (inspetorId !== contaId) {
    throw new Error(`Você só pode ${acao} sua própria conta de inspetor.`);
  }
}
