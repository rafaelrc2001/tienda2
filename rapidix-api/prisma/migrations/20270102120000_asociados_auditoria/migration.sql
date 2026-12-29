-- Centro de Asociados, etapa 12: auditoria y controles (spec 05, 15 y 16).

-- Las zonas, las reglas, las categorias y los productos no son de ningun
-- asociado, y sus cambios tambien se auditan. `numero` da el orden exacto: dos
-- cambios de una misma transaccion pueden llevar la misma hora.
ALTER TABLE "auditoria_asociados" ALTER COLUMN "asociadoId" DROP NOT NULL;
ALTER TABLE "auditoria_asociados" ADD COLUMN "numero" SERIAL NOT NULL;
CREATE UNIQUE INDEX "auditoria_asociados_numero_key" ON "auditoria_asociados"("numero");
CREATE INDEX "auditoria_asociados_creadoEn_idx" ON "auditoria_asociados"("creadoEn");

-- Borrar a un asociado no puede llevarse su historial.
ALTER TABLE "auditoria_asociados" DROP CONSTRAINT "auditoria_asociados_asociadoId_fkey";
ALTER TABLE "auditoria_asociados" ADD CONSTRAINT "auditoria_asociados_asociadoId_fkey"
  FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Como el libro: lo que paso no se edita ni se borra, tampoco desde la base.
CREATE FUNCTION "auditoria_asociados_inalterable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La auditoria no se modifica ni se elimina';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "auditoria_asociados_inalterable" BEFORE UPDATE OR DELETE ON "auditoria_asociados"
  FOR EACH ROW EXECUTE FUNCTION "auditoria_asociados_inalterable"();

-- El historial de condiciones (4.3): una version solo se cierra, una vez.
CREATE FUNCTION "reglas_comisiones_historial"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."vigenteHasta" IS NULL AND NEW."vigenteHasta" IS NOT NULL
     AND to_jsonb(NEW) - 'vigenteHasta' = to_jsonb(OLD) - 'vigenteHasta' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Las condiciones de un producto no se modifican: se crea otra version';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "reglas_comisiones_historial" BEFORE UPDATE OR DELETE ON "reglas_comisiones"
  FOR EACH ROW EXECUTE FUNCTION "reglas_comisiones_historial"();
