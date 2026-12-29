-- Centro de Asociados, etapa 8: motor financiero (specs/05, seccion 9).
-- El trabajo esta hecho o pedido y falta que la plataforma lo valide: un
-- tramite que compra (9.6 B), una recarga o un recibo por ejecutar (9.2, 9.3).
-- Va en su propia migracion: Postgres no deja usar un valor de enum en la misma
-- transaccion que lo crea.
ALTER TYPE "EstadoOrden" ADD VALUE 'POR_VALIDAR' AFTER 'EN_PROCESO';
