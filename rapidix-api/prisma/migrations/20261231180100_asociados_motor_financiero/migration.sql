-- Centro de Asociados, etapa 8: motor financiero por categoria
-- (specs/05-centro-de-asociados.md, seccion 9). Todo aditivo.

ALTER TABLE "ordenes_asociados"
  ADD COLUMN "cobraAsociado" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cobrado" DECIMAL(12,2),
  ADD COLUMN "claveOperacion" TEXT,
  ADD COLUMN "cuentaDestino" TEXT,
  ADD COLUMN "referenciaEjecucion" TEXT;

-- Un reintento de la misma recarga no abre otra.
CREATE UNIQUE INDEX "ordenes_asociados_claveOperacion_key" ON "ordenes_asociados"("claveOperacion");

ALTER TABLE "ordenes_asociados_lineas" ADD COLUMN "comision" DECIMAL(12,2);

-- El mismo candado de la etapa 6, con el estado nuevo.
ALTER TABLE "ordenes_asociados" DROP CONSTRAINT "ordenes_asociados_dueno_check";
ALTER TABLE "ordenes_asociados" ADD CONSTRAINT "ordenes_asociados_dueno_check" CHECK (
  CASE
    WHEN "estado" IN ('ACEPTADA', 'EN_PROCESO', 'POR_VALIDAR', 'COMPLETADA') THEN "asociadoId" IS NOT NULL
    WHEN "estado" = 'CANCELADA' THEN true
    ELSE "asociadoId" IS NULL
  END
);
