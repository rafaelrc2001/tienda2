-- Alimentos Preparados entra al flujo normal: cada dia de un pedido de
-- Alimentos es un `pedido` a domicilio que aparta ATP y pasa por Operaciones,
-- Rutas, cortes y cashback. `pedidos_alimentos` queda como la cabecera que
-- agrupa los dias y da el folio corto de WhatsApp.
--
-- Los pedidos de Alimentos anteriores no se migran: viven en sus tablas
-- (`pedidos_alimentos_items`, `entregas_alimentos`) y Operaciones los sigue
-- mostrando en su bloque aparte hasta que se entreguen.

ALTER TABLE "pedidos"
    ADD COLUMN "pedidoAlimentosId" TEXT,
    ADD COLUMN "fechaEntrega" DATE,
    ADD COLUMN "horarioInicio" INTEGER,
    ADD COLUMN "horarioEntrega" TEXT;

CREATE INDEX "pedidos_pedidoAlimentosId_idx" ON "pedidos"("pedidoAlimentosId");

-- SET NULL: borrar la cabecera no puede llevarse pedidos con dinero e inventario.
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_pedidoAlimentosId_fkey" FOREIGN KEY ("pedidoAlimentosId") REFERENCES "pedidos_alimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Las "Instrucciones especiales" de cada platillo.
ALTER TABLE "pedido_items" ADD COLUMN "instrucciones" TEXT;
