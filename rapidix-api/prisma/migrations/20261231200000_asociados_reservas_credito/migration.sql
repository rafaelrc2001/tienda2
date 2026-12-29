-- Centro de Asociados, etapa 9: limite de deuda y reservas de credito
-- (specs/05-centro-de-asociados.md, 8.2, 12 y 15). Todo aditivo.

CREATE TYPE "EstadoReservaCredito" AS ENUM ('RESERVADA', 'APLICADA', 'LIBERADA');

-- Lo que un pedido aceptado le va a restar a la cuenta cuando se termine. Se
-- aparta al aceptar para que dos pedidos a la vez no pasen juntos del limite.
CREATE TABLE "reservas_credito" (
  "id" TEXT NOT NULL,
  "asociadoId" TEXT NOT NULL,
  "ordenId" TEXT NOT NULL,
  "monto" DECIMAL(12,2) NOT NULL,
  "estado" "EstadoReservaCredito" NOT NULL DEFAULT 'RESERVADA',
  "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resueltoEn" TIMESTAMP(3),
  CONSTRAINT "reservas_credito_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reservas_credito_monto_check" CHECK ("monto" > 0)
);
CREATE INDEX "reservas_credito_asociadoId_estado_idx" ON "reservas_credito"("asociadoId", "estado");
CREATE INDEX "reservas_credito_ordenId_idx" ON "reservas_credito"("ordenId");
-- Una viva por orden: las cerradas se quedan como historial.
CREATE UNIQUE INDEX "reservas_credito_una_por_orden" ON "reservas_credito"("ordenId")
  WHERE "estado" = 'RESERVADA';
ALTER TABLE "reservas_credito" ADD CONSTRAINT "reservas_credito_asociadoId_fkey"
  FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservas_credito" ADD CONSTRAINT "reservas_credito_ordenId_fkey"
  FOREIGN KEY ("ordenId") REFERENCES "ordenes_asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- La suma de las vivas, junto al saldo y al limite: asi las tres se leen y se
-- bloquean en una sola fila.
ALTER TABLE "cuentas_asociados" ADD COLUMN "reservado" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "cuentas_asociados" ADD CONSTRAINT "cuentas_asociados_reservado_check"
  CHECK ("reservado" >= 0);
