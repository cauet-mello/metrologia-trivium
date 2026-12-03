CREATE OR REPLACE FUNCTION public.mover_fila_ferrolho(p_id bigint, p_fila text, p_inspetor text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE reg public.registros%ROWTYPE; fila_anterior text;
BEGIN
 IF p_fila NOT IN ('Zeiss 1', 'Zeiss 2') THEN RAISE EXCEPTION 'Fila inválida.'; END IF;
 SELECT * INTO reg FROM public.registros WHERE id = p_id FOR UPDATE;
 IF NOT FOUND OR reg.hora_saida IS NOT NULL THEN RAISE EXCEPTION 'Registro não encontrado ou já fechado. Atualize a lista.'; END IF;
 fila_anterior := CASE WHEN reg.fila IN ('Zeiss 1', 'Zeiss 2') THEN reg.fila WHEN reg.status = 'Frequência' THEN 'Zeiss 1' ELSE 'Zeiss 2' END;
 IF fila_anterior = p_fila THEN RETURN; END IF;
 UPDATE public.registros SET fila = p_fila WHERE id = p_id;
 INSERT INTO public.alteracoes (registro_id, inspetor, perfil, tipo, anterior, novo) VALUES (p_id, p_inspetor, 'Inspetor', 'Fila', fila_anterior, p_fila);
END;
$$;
REVOKE ALL ON FUNCTION public.mover_fila_ferrolho(bigint,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mover_fila_ferrolho(bigint,text,text) TO service_role;

DROP POLICY IF EXISTS "Qualquer um pode lancar registro" ON public.registros;
REVOKE INSERT ON public.registros FROM anon, authenticated;