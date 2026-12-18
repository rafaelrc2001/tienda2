-- Los pedidos de Alimentos entran al flujo de Operaciones. Cada dia del pedido
-- es una entrega con su propio paso (en "Toda la semana" cada dia avanza por
-- su lado), asi que el estado vive aqui y no en `pedidos_alimentos`.

CREATE TYPE "EstadoAlimentos" AS ENUM ('CONFIRMADO', 'EN_PREPARACION', 'PREPARADO', 'LISTO_PARA_ENTREGA', 'ENTREGADO');

CREATE TABLE "entregas_alimentos" (
    "pedidoId" TEXT NOT NULL,
    "fecha" DATE NOT NULL,
    "estado" "EstadoAlimentos" NOT NULL DEFAULT 'CONFIRMADO',
    "actualizadoPor" TEXT,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "entregas_alimentos_pkey" PRIMARY KEY ("pedidoId","fecha")
);

CREATE INDEX "entregas_alimentos_estado_fecha_idx" ON "entregas_alimentos"("estado", "fecha");

ALTER TABLE "entregas_alimentos" ADD CONSTRAINT "entregas_alimentos_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos_alimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los pedidos guardados antes de esta migracion tambien salen en Operaciones:
-- una entrega por cada dia que tienen platillos, todavia por preparar.
INSERT INTO "entregas_alimentos" ("pedidoId", "fecha", "actualizadoEn")
SELECT DISTINCT "pedidoId", "fecha", CURRENT_TIMESTAMP
FROM "pedidos_alimentos_items";
