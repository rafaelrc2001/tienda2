-- Centro de Asociados, etapa 5: inventario del asociado
-- (specs/05-centro-de-asociados.md, seccion 6). Todo aditivo.

-- CreateEnum
CREATE TYPE "EstadoReserva" AS ENUM ('RESERVADA', 'ENTREGADA', 'LIBERADA');

-- CreateTable
CREATE TABLE "inventarios_asociados" (
    "asociadoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "reservado" INTEGER NOT NULL DEFAULT 0,
    "actualizadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventarios_asociados_pkey" PRIMARY KEY ("asociadoId","productoId"),
    -- Lo que hace imposible vender dos veces la misma pieza, pase lo que pase
    -- en el codigo.
    CONSTRAINT "inventarios_asociados_saldo_check" CHECK ("reservado" >= 0 AND "reservado" <= "total")
);

-- CreateTable
CREATE TABLE "reservas_inventario" (
    "id" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "estado" "EstadoReserva" NOT NULL DEFAULT 'RESERVADA',
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resueltoEn" TIMESTAMP(3),

    CONSTRAINT "reservas_inventario_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reservas_inventario_cantidad_check" CHECK ("cantidad" > 0)
);

-- CreateIndex
CREATE INDEX "inventarios_asociados_productoId_idx" ON "inventarios_asociados"("productoId");
CREATE INDEX "reservas_inventario_pedidoId_idx" ON "reservas_inventario"("pedidoId");
CREATE INDEX "reservas_inventario_asociadoId_productoId_idx" ON "reservas_inventario"("asociadoId", "productoId");

-- Un pedido aparta cada producto una sola vez y con un solo asociado. Las
-- liberadas no cuentan: el pedido se puede volver a asignar.
CREATE UNIQUE INDEX "reservas_inventario_una_por_pedido" ON "reservas_inventario"("pedidoId", "productoId") WHERE "estado" <> 'LIBERADA';

-- AddForeignKey
ALTER TABLE "inventarios_asociados" ADD CONSTRAINT "inventarios_asociados_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventarios_asociados" ADD CONSTRAINT "inventarios_asociados_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reservas_inventario" ADD CONSTRAINT "reservas_inventario_asociadoId_productoId_fkey" FOREIGN KEY ("asociadoId", "productoId") REFERENCES "inventarios_asociados"("asociadoId", "productoId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservas_inventario" ADD CONSTRAINT "reservas_inventario_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
