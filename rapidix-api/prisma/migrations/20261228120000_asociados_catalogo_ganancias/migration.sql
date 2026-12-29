-- Centro de Asociados, etapa 1: catalogo general y configuracion de ganancias
-- (specs/05-centro-de-asociados.md, secciones 1.3, 4 y 15).
--
-- Todo es aditivo. Los productos que ya existen quedan sin ganancia, activos y
-- con `permiteAsignacion` apagado: se siguen vendiendo y surtiendo igual.

CREATE TYPE "TipoGanancia" AS ENUM ('PORCENTAJE', 'MONTO');
CREATE TYPE "BaseCalculo" AS ENUM ('IMPORTE_OPERACION', 'PRECIO_VENTA', 'COSTO_BASE', 'IMPORTE_DEPOSITADO');
CREATE TYPE "UnidadCalculo" AS ENUM ('OPERACION', 'UNIDAD_ENTREGADA', 'PEDIDO', 'ENTREGA_COMPLETADA', 'TRAMITE');

-- Modelos financieros de la seccion 9.
CREATE TABLE "reglas_financieras" (
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 99,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "reglas_financieras_pkey" PRIMARY KEY ("clave")
);
CREATE UNIQUE INDEX "reglas_financieras_nombre_key" ON "reglas_financieras"("nombre");

INSERT INTO "reglas_financieras" ("clave", "nombre", "descripcion", "orden") VALUES
  ('VENTA_PROPIA', 'Venta del asociado', 'El asociado vende lo suyo y la plataforma le cobra una comisión sobre la venta.', 1),
  ('PREPAGO_BONIFICACION', 'Prepago con bonificación', 'El asociado deposita saldo operativo y recibe una bonificación.', 2),
  ('PAGO_SERVICIO', 'Pago de servicio', 'El asociado cobra el recibo; se le carga el recibo más la comisión de la plataforma.', 3),
  ('REMUNERACION_PRODUCTO', 'Remuneración por producto', 'El producto es de la plataforma; el asociado gana al confirmarse la entrega.', 4),
  ('REMUNERACION_ENTREGA', 'Remuneración por entrega', 'El asociado gana por cada entrega completada.', 5),
  ('TRAMITE_FONDEO', 'Trámite: fondeo más pago por gestión', 'El asociado deposita para cubrir el trámite y gana al completarlo.', 6),
  ('TRAMITE_VENTA', 'Trámite: venta a la plataforma', 'La plataforma compra el trámite terminado al precio acordado.', 7);

-- Las seis categorias de la seccion 1.3, con lo que pide cada una (6.3 y 7.1).
CREATE TABLE "categorias_plataforma" (
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "orden" INTEGER NOT NULL DEFAULT 99,
    "enTienda" BOOLEAN NOT NULL DEFAULT false,
    "requiereInventario" BOOLEAN NOT NULL DEFAULT false,
    "permiteAsignacion" BOOLEAN NOT NULL DEFAULT true,
    "requiereFondeo" BOOLEAN NOT NULL DEFAULT false,
    "modeloPorDefecto" TEXT,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "categorias_plataforma_pkey" PRIMARY KEY ("clave"),
    CONSTRAINT "categorias_plataforma_modeloPorDefecto_fkey" FOREIGN KEY ("modeloPorDefecto")
      REFERENCES "reglas_financieras"("clave") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "categorias_plataforma_nombre_key" ON "categorias_plataforma"("nombre");

INSERT INTO "categorias_plataforma"
  ("clave", "nombre", "orden", "enTienda", "requiereInventario", "permiteAsignacion", "requiereFondeo", "modeloPorDefecto", "actualizadoEn")
VALUES
  ('recargas', 'Recargas y saldos', 1, false, false, false, true, 'PREPAGO_BONIFICACION', CURRENT_TIMESTAMP),
  ('servicios', 'Pago de servicios', 2, false, false, false, true, 'PAGO_SERVICIO', CURRENT_TIMESTAMP),
  ('alimentos', 'Alimentos preparados', 3, true, true, true, false, 'REMUNERACION_PRODUCTO', CURRENT_TIMESTAMP),
  ('envios', 'Envíos y mandados', 4, false, false, true, false, 'REMUNERACION_ENTREGA', CURRENT_TIMESTAMP),
  ('tramites', 'Trámites y gestiones', 5, false, false, true, false, 'TRAMITE_FONDEO', CURRENT_TIMESTAMP),
  ('tienda', 'Tienda', 6, true, true, true, false, 'VENTA_PROPIA', CURRENT_TIMESTAMP);

-- Las familias de hoy son de Tienda, salvo la de Alimentos Preparados.
ALTER TABLE "categorias" ADD COLUMN "plataformaClave" TEXT NOT NULL DEFAULT 'tienda';
UPDATE "categorias" SET "plataformaClave" = 'alimentos' WHERE lower("nombre") = 'alimentos preparados';
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_plataformaClave_fkey"
  FOREIGN KEY ("plataformaClave") REFERENCES "categorias_plataforma"("clave") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Una familia por categoria de servicio: de ella cuelgan sus productos.
INSERT INTO "categorias" ("id", "nombre", "plataformaClave", "actualizadoEn")
SELECT gen_random_uuid()::text, "nombre", "clave", CURRENT_TIMESTAMP
FROM "categorias_plataforma" WHERE NOT "enTienda"
ON CONFLICT ("nombre") DO UPDATE SET "plataformaClave" = EXCLUDED."plataformaClave";

ALTER TABLE "productos"
  ADD COLUMN "tipoGanancia" "TipoGanancia",
  ADD COLUMN "valorGanancia" DECIMAL(12,2),
  ADD COLUMN "baseCalculo" "BaseCalculo",
  ADD COLUMN "unidadCalculo" "UnidadCalculo",
  ADD COLUMN "modeloFinanciero" TEXT,
  ADD COLUMN "tipoComisionPlataforma" "TipoGanancia",
  ADD COLUMN "valorComisionPlataforma" DECIMAL(12,2),
  ADD COLUMN "requiereInventario" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "permiteAsignacion" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requiereFondeo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "activo" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "productos" ADD CONSTRAINT "productos_modeloFinanciero_fkey"
  FOREIGN KEY ("modeloFinanciero") REFERENCES "reglas_financieras"("clave") ON DELETE RESTRICT ON UPDATE CASCADE;

-- La ganancia se configura completa o no se configura; un porcentaje exige su
-- base y un monto fijo no la lleva.
ALTER TABLE "productos" ADD CONSTRAINT "productos_ganancia_check" CHECK (
  num_nonnulls("tipoGanancia", "valorGanancia", "unidadCalculo", "modeloFinanciero") IN (0, 4)
  AND ("valorGanancia" IS NULL OR "valorGanancia" >= 0)
  AND ("tipoGanancia" IS DISTINCT FROM 'PORCENTAJE' OR ("baseCalculo" IS NOT NULL AND "valorGanancia" <= 100))
  AND ("tipoGanancia" IS NOT DISTINCT FROM 'PORCENTAJE' OR "baseCalculo" IS NULL)
);
ALTER TABLE "productos" ADD CONSTRAINT "productos_comision_plataforma_check" CHECK (
  num_nonnulls("tipoComisionPlataforma", "valorComisionPlataforma") IN (0, 2)
  AND ("valorComisionPlataforma" IS NULL OR "valorComisionPlataforma" >= 0)
  AND ("tipoComisionPlataforma" IS DISTINCT FROM 'PORCENTAJE' OR "valorComisionPlataforma" <= 100)
);

CREATE TABLE "reglas_comisiones" (
    "id" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "tipoGanancia" "TipoGanancia" NOT NULL,
    "valorGanancia" DECIMAL(12,2) NOT NULL,
    "baseCalculo" "BaseCalculo",
    "unidadCalculo" "UnidadCalculo" NOT NULL,
    "modeloFinanciero" TEXT NOT NULL,
    "tipoComisionPlataforma" "TipoGanancia",
    "valorComisionPlataforma" DECIMAL(12,2),
    "vigenteDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vigenteHasta" TIMESTAMP(3),
    "creadoPorId" TEXT NOT NULL,
    "creadoPorNombre" TEXT NOT NULL,
    CONSTRAINT "reglas_comisiones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reglas_comisiones_productoId_fkey" FOREIGN KEY ("productoId")
      REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "reglas_comisiones_productoId_version_key" ON "reglas_comisiones"("productoId", "version");
-- Una sola version vigente por producto.
CREATE UNIQUE INDEX "reglas_comisiones_una_vigente" ON "reglas_comisiones"("productoId") WHERE "vigenteHasta" IS NULL;
