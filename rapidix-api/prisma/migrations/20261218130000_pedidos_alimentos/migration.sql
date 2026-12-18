-- Pedidos de Alimentos Preparados. Hasta ahora la orden solo salia escrita por
-- WhatsApp; desde aqui se guarda al confirmarla, con las instrucciones de cada
-- platillo. Va en tablas propias y no en `pedidos`: no paga en la app ni pasa
-- por rutas, cortes, cashback o inventario.

CREATE TYPE "ModoAlimentos" AS ENUM ('UNICO', 'SEMANA');

CREATE TABLE "pedidos_alimentos" (
    "id" TEXT NOT NULL,
    "folio" SERIAL NOT NULL,
    -- Cliente o prospecto: sin llave foranea porque puede estar en cualquiera de las dos tablas.
    "duenioId" TEXT NOT NULL,
    "nombreCliente" TEXT,
    "modo" "ModoAlimentos" NOT NULL,
    "direccion" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "referencia" TEXT,
    "recibe" TEXT,
    "horarioInicio" INTEGER NOT NULL,
    "horario" TEXT NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pedidos_alimentos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pedidos_alimentos_items" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "fecha" DATE NOT NULL,
    "productoId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "importe" DECIMAL(12,2) NOT NULL,
    "instrucciones" TEXT,

    CONSTRAINT "pedidos_alimentos_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pedidos_alimentos_folio_key" ON "pedidos_alimentos"("folio");
CREATE INDEX "pedidos_alimentos_duenioId_creadoEn_idx" ON "pedidos_alimentos"("duenioId", "creadoEn");
CREATE INDEX "pedidos_alimentos_items_pedidoId_idx" ON "pedidos_alimentos_items"("pedidoId");
CREATE INDEX "pedidos_alimentos_items_productoId_idx" ON "pedidos_alimentos_items"("productoId");

ALTER TABLE "pedidos_alimentos_items" ADD CONSTRAINT "pedidos_alimentos_items_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos_alimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RESTRICT: un platillo ya pedido no se borra de verdad, se marca `eliminadoEn` (catalogo.service).
ALTER TABLE "pedidos_alimentos_items" ADD CONSTRAINT "pedidos_alimentos_items_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
