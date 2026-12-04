-- Vender sin inventario en el mostrador de una tienda.
--
-- Si el cliente pide 10 y la tienda tiene 5, con el interruptor encendido se
-- le cobran los 10, se lleva 5 y la tienda le queda debiendo 5. Al entregarse
-- salen las 10 del saldo de la tienda (queda en -5) y las 5 que faltaron se
-- anotan en `pedido_pendientes`.
--
-- Todo es aditivo y nace apagado: ninguna tienda vende sin inventario hasta
-- que se lo enciendan en Configuracion -> Tiendas.

ALTER TABLE "tiendas" ADD COLUMN "permitirVentaSinInventario" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "pedidos" ADD COLUMN "vendidoSinInventario" BOOLEAN NOT NULL DEFAULT false;

-- No se usa en esta migracion, asi que puede ir dentro de su transaccion.
ALTER TYPE "EstadoPedido" ADD VALUE 'PENDIENTE_ENTREGA';

-- El saldo de una tienda que vende sin inventario puede quedar negativo: son
-- piezas cobradas que se le deben al cliente. Fuera de ese caso lo sigue
-- impidiendo el `WHERE` de `TiendasService.salir`.
ALTER TABLE "inventario_tienda" DROP CONSTRAINT "inventario_tienda_no_negativo";

CREATE TABLE "pedido_pendientes" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "registradoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registradoPorId" TEXT,
    "registradoPorNombre" TEXT NOT NULL,
    "entregadoEn" TIMESTAMP(3),
    "entregadoPorNombre" TEXT,

    CONSTRAINT "pedido_pendientes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pedido_pendientes_cantidad_positiva" CHECK ("cantidad" > 0)
);

CREATE UNIQUE INDEX "pedido_pendientes_pedidoId_productoId_key" ON "pedido_pendientes"("pedidoId", "productoId");
CREATE INDEX "pedido_pendientes_entregadoEn_idx" ON "pedido_pendientes"("entregadoEn");

ALTER TABLE "pedido_pendientes" ADD CONSTRAINT "pedido_pendientes_pedidoId_fkey"
  FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pedido_pendientes" ADD CONSTRAINT "pedido_pendientes_productoId_fkey"
  FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
