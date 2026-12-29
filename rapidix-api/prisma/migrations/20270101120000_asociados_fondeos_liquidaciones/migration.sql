-- Centro de Asociados, etapa 10: fondeos y liquidaciones
-- (specs/05-centro-de-asociados.md, 9.2, 13 y 15). Todo aditivo.

CREATE TYPE "EstadoFondeo" AS ENUM ('SOLICITADO', 'VALIDADO', 'RECHAZADO', 'REVERTIDO');
CREATE TYPE "EstadoLiquidacion" AS ENUM ('SOLICITADA', 'EN_REVISION', 'APROBADA', 'EN_PROCESO', 'PAGADA', 'RECHAZADA');

CREATE TABLE "fondeos" (
  "id" TEXT NOT NULL,
  "asociadoId" TEXT NOT NULL,
  "productoId" TEXT NOT NULL,
  "monto" DECIMAL(12,2) NOT NULL,
  "referencia" TEXT NOT NULL,
  "estado" "EstadoFondeo" NOT NULL DEFAULT 'SOLICITADO',
  "motivo" TEXT,
  "clave" TEXT NOT NULL,
  "resueltoPorNombre" TEXT,
  "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resueltoEn" TIMESTAMP(3),
  CONSTRAINT "fondeos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fondeos_monto_check" CHECK ("monto" > 0)
);
CREATE UNIQUE INDEX "fondeos_clave_key" ON "fondeos"("clave");
CREATE INDEX "fondeos_estado_creadoEn_idx" ON "fondeos"("estado", "creadoEn");
CREATE INDEX "fondeos_asociadoId_creadoEn_idx" ON "fondeos"("asociadoId", "creadoEn");
ALTER TABLE "fondeos" ADD CONSTRAINT "fondeos_asociadoId_fkey"
  FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fondeos" ADD CONSTRAINT "fondeos_productoId_fkey"
  FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Los depositos que ya registro el administrador en la etapa 8.
INSERT INTO "fondeos" ("id", "asociadoId", "productoId", "monto", "referencia", "estado", "clave", "resueltoPorNombre", "creadoEn", "resueltoEn")
SELECT gen_random_uuid()::text, m."asociadoId", m."productoId", m."monto", m."referencia",
  CASE WHEN r."id" IS NULL THEN 'VALIDADO' ELSE 'REVERTIDO' END::"EstadoFondeo",
  split_part(m."claveIdempotencia", ':', 2), m."actorNombre", m."fecha", m."fecha"
FROM "movimientos_billetera" m
LEFT JOIN "movimientos_billetera" r ON r."movimientoOrigenId" = m."id"
WHERE m."etiqueta" = 'FONDEO' AND m."productoId" IS NOT NULL AND m."referencia" IS NOT NULL
  AND m."claveIdempotencia" LIKE 'deposito:%:deposito';

CREATE SEQUENCE "liquidaciones_folio_seq";
CREATE TABLE "liquidaciones" (
  "id" TEXT NOT NULL,
  "folio" TEXT NOT NULL,
  "asociadoId" TEXT NOT NULL,
  "monto" DECIMAL(12,2) NOT NULL,
  "estado" "EstadoLiquidacion" NOT NULL DEFAULT 'SOLICITADA',
  "beneficiario" TEXT NOT NULL,
  "tarjetaEnmascarada" TEXT,
  "clave" TEXT NOT NULL,
  "referencia" TEXT,
  "motivo" TEXT,
  "autorizadaPorNombre" TEXT,
  "autorizadaEn" TIMESTAMP(3),
  "pagadaPorNombre" TEXT,
  "pagadaEn" TIMESTAMP(3),
  "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "liquidaciones_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "liquidaciones_monto_check" CHECK ("monto" > 0),
  -- Ningun pago sin su referencia (13).
  CONSTRAINT "liquidaciones_pagada_check" CHECK (
    "estado" <> 'PAGADA' OR ("referencia" IS NOT NULL AND "pagadaEn" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "liquidaciones_folio_key" ON "liquidaciones"("folio");
CREATE UNIQUE INDEX "liquidaciones_clave_key" ON "liquidaciones"("clave");
CREATE INDEX "liquidaciones_estado_creadoEn_idx" ON "liquidaciones"("estado", "creadoEn");
CREATE INDEX "liquidaciones_asociadoId_creadoEn_idx" ON "liquidaciones"("asociadoId", "creadoEn");
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_asociadoId_fkey"
  FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Aparte de `imagenes`, que se sirve sin sesion: esto solo lo ven el asociado y
-- el panel.
CREATE TABLE "comprobantes_liquidaciones" (
  "liquidacionId" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "datos" BYTEA NOT NULL,
  "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comprobantes_liquidaciones_pkey" PRIMARY KEY ("liquidacionId")
);
ALTER TABLE "comprobantes_liquidaciones" ADD CONSTRAINT "comprobantes_liquidaciones_liquidacionId_fkey"
  FOREIGN KEY ("liquidacionId") REFERENCES "liquidaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lo solicitado y sin pagar: sigue en el saldo, pero ya no se puede usar.
ALTER TABLE "cuentas_asociados" ADD COLUMN "porLiquidar" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "cuentas_asociados" ADD CONSTRAINT "cuentas_asociados_porLiquidar_check"
  CHECK ("porLiquidar" >= 0);
