-- Centro de Asociados, etapa 6: ordenes y asignacion
-- (specs/05-centro-de-asociados.md, seccion 7). Todo aditivo.

CREATE TYPE "EstadoOrden" AS ENUM ('NUEVA', 'DISPONIBLE', 'ACEPTADA', 'EN_PROCESO', 'COMPLETADA', 'CANCELADA', 'RECHAZADA', 'VENCIDA');
CREATE TYPE "EstadoAsignacion" AS ENUM ('CANDIDATO', 'ACEPTADA', 'RECHAZADA', 'RETIRADA');

-- Disponibilidad y capacidad de atencion (7.4). Sin tope hasta que el asociado
-- lo ponga.
ALTER TABLE "asociados"
  ADD COLUMN "disponible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "maxOrdenes" INTEGER;

ALTER TABLE "configuracion_negocio" ADD COLUMN "asociadosMinutosAceptar" INTEGER NOT NULL DEFAULT 60;

-- Los pedidos de hoy los surte bodega o una tienda.
ALTER TABLE "pedidos" ADD COLUMN "surteAsociado" BOOLEAN NOT NULL DEFAULT false;

CREATE SEQUENCE "ordenes_asociados_folio_seq";

CREATE TABLE "ordenes_asociados" (
    "id" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "plataformaClave" TEXT NOT NULL,
    "pedidoId" TEXT,
    "estado" "EstadoOrden" NOT NULL DEFAULT 'NUEVA',
    "asociadoId" TEXT,
    "contactoNombre" TEXT,
    "contactoTelefono" TEXT,
    "direccion" TEXT NOT NULL,
    "colonia" TEXT,
    "cp" TEXT,
    "referencias" TEXT,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "instrucciones" TEXT,
    "tiempoEstimado" TEXT,
    "ganancia" DECIMAL(12,2),
    "motivo" TEXT,
    "venceEn" TIMESTAMP(3),
    "aceptadaEn" TIMESTAMP(3),
    "iniciadaEn" TIMESTAMP(3),
    "completadaEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ordenes_asociados_pkey" PRIMARY KEY ("id"),
    -- Una orden tomada siempre tiene un solo dueno, y una sin tomar ninguno.
    CONSTRAINT "ordenes_asociados_dueno_check" CHECK (
      CASE
        WHEN "estado" IN ('ACEPTADA', 'EN_PROCESO', 'COMPLETADA') THEN "asociadoId" IS NOT NULL
        WHEN "estado" = 'CANCELADA' THEN true
        ELSE "asociadoId" IS NULL
      END
    )
);

CREATE TABLE "ordenes_asociados_lineas" (
    "id" TEXT NOT NULL,
    "ordenId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(25,15) NOT NULL,
    "instrucciones" TEXT,
    "reglaId" TEXT,
    "ganancia" DECIMAL(12,2),

    CONSTRAINT "ordenes_asociados_lineas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ordenes_asociados_lineas_cantidad_check" CHECK ("cantidad" > 0)
);

CREATE TABLE "asignaciones_pedidos" (
    "ordenId" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "estado" "EstadoAsignacion" NOT NULL DEFAULT 'CANDIDATO',
    "distanciaKm" DECIMAL(8,2),
    "motivo" TEXT,
    "asignadoPorNombre" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resueltoEn" TIMESTAMP(3),

    CONSTRAINT "asignaciones_pedidos_pkey" PRIMARY KEY ("ordenId","asociadoId")
);

CREATE UNIQUE INDEX "ordenes_asociados_folio_key" ON "ordenes_asociados"("folio");
CREATE UNIQUE INDEX "ordenes_asociados_pedidoId_key" ON "ordenes_asociados"("pedidoId");
CREATE INDEX "ordenes_asociados_estado_creadoEn_idx" ON "ordenes_asociados"("estado", "creadoEn");
CREATE INDEX "ordenes_asociados_asociadoId_estado_idx" ON "ordenes_asociados"("asociadoId", "estado");
CREATE INDEX "ordenes_asociados_lineas_ordenId_idx" ON "ordenes_asociados_lineas"("ordenId");
CREATE INDEX "ordenes_asociados_lineas_productoId_idx" ON "ordenes_asociados_lineas"("productoId");
CREATE INDEX "asignaciones_pedidos_asociadoId_idx" ON "asignaciones_pedidos"("asociadoId");
-- Un mismo pedido no puede quedar aceptado por dos asociados (7.4).
CREATE UNIQUE INDEX "asignaciones_pedidos_una_aceptada" ON "asignaciones_pedidos"("ordenId") WHERE "estado" = 'ACEPTADA';

ALTER TABLE "ordenes_asociados" ADD CONSTRAINT "ordenes_asociados_plataformaClave_fkey" FOREIGN KEY ("plataformaClave") REFERENCES "categorias_plataforma"("clave") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ordenes_asociados" ADD CONSTRAINT "ordenes_asociados_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ordenes_asociados" ADD CONSTRAINT "ordenes_asociados_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ordenes_asociados_lineas" ADD CONSTRAINT "ordenes_asociados_lineas_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "ordenes_asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ordenes_asociados_lineas" ADD CONSTRAINT "ordenes_asociados_lineas_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ordenes_asociados_lineas" ADD CONSTRAINT "ordenes_asociados_lineas_reglaId_fkey" FOREIGN KEY ("reglaId") REFERENCES "reglas_comisiones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asignaciones_pedidos" ADD CONSTRAINT "asignaciones_pedidos_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "ordenes_asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "asignaciones_pedidos" ADD CONSTRAINT "asignaciones_pedidos_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
