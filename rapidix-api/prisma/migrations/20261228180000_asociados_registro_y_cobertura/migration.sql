-- Centro de Asociados, etapas 2 a 4: registro, seleccion de productos y
-- cobertura (specs/05-centro-de-asociados.md, secciones 3 y 5). Todo aditivo.

-- CreateEnum
CREATE TYPE "EstadoAsociado" AS ENUM ('BORRADOR', 'PENDIENTE', 'ACTIVO', 'SUSPENDIDO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "EstadoAutorizacion" AS ENUM ('PENDIENTE', 'AUTORIZADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "EstadoCobertura" AS ENUM ('PENDIENTE', 'AUTORIZADA', 'RECHAZADA', 'REEMPLAZADA');

-- AlterTable
ALTER TABLE "configuracion_negocio" ADD COLUMN     "asociadosAutorizarCobertura" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "asociadosAutorizarProductos" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "asociados" (
    "id" TEXT NOT NULL,
    "telefono" TEXT NOT NULL,
    "estado" "EstadoAsociado" NOT NULL DEFAULT 'BORRADOR',
    "motivoEstado" TEXT,
    "nombreCompleto" TEXT,
    "nombreProveedor" TEXT,
    "correo" TEXT,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "direccion" TEXT,
    "referencia" TEXT,
    "ubicacionActualizadaEn" TIMESTAMP(3),
    "beneficiario" TEXT,
    "tarjetaToken" TEXT,
    "tarjetaEnmascarada" TEXT,
    "fechaRegistro" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "solicitadoEn" TIMESTAMP(3),
    "autorizadoEn" TIMESTAMP(3),
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asociados_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asociado_categorias" (
    "asociadoId" TEXT NOT NULL,
    "plataformaClave" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "estado" "EstadoAutorizacion" NOT NULL DEFAULT 'PENDIENTE',
    "fechaSeleccion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechaAutorizacion" TIMESTAMP(3),

    CONSTRAINT "asociado_categorias_pkey" PRIMARY KEY ("asociadoId","plataformaClave")
);

-- CreateTable
CREATE TABLE "asociado_productos" (
    "id" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "estado" "EstadoAutorizacion" NOT NULL DEFAULT 'PENDIENTE',
    "fechaSeleccion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechaAutorizacion" TIMESTAMP(3),

    CONSTRAINT "asociado_productos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coberturas_asociados" (
    "id" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "radioKm" DECIMAL(6,2),
    "centroLat" DECIMAL(10,7),
    "centroLng" DECIMAL(10,7),
    "colonias" JSONB NOT NULL DEFAULT '[]',
    "zonaIds" TEXT[],
    "poligonos" JSONB NOT NULL DEFAULT '[]',
    "estado" "EstadoCobertura" NOT NULL DEFAULT 'PENDIENTE',
    "motivo" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resueltoEn" TIMESTAMP(3),
    "resueltoPorNombre" TEXT,

    CONSTRAINT "coberturas_asociados_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zonas_cobertura" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "poligono" JSONB NOT NULL,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zonas_cobertura_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria_asociados" (
    "id" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "accion" TEXT NOT NULL,
    "detalle" TEXT,
    "actorId" TEXT NOT NULL,
    "actorNombre" TEXT NOT NULL,
    "actorRol" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_asociados_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asociados_telefono_key" ON "asociados"("telefono");

-- CreateIndex
CREATE INDEX "asociados_estado_idx" ON "asociados"("estado");

-- CreateIndex
CREATE INDEX "asociado_productos_productoId_idx" ON "asociado_productos"("productoId");

-- CreateIndex
CREATE UNIQUE INDEX "asociado_productos_asociadoId_productoId_key" ON "asociado_productos"("asociadoId", "productoId");

-- CreateIndex
CREATE INDEX "coberturas_asociados_asociadoId_creadoEn_idx" ON "coberturas_asociados"("asociadoId", "creadoEn");

-- CreateIndex
CREATE UNIQUE INDEX "zonas_cobertura_nombre_key" ON "zonas_cobertura"("nombre");

-- CreateIndex
CREATE INDEX "auditoria_asociados_asociadoId_creadoEn_idx" ON "auditoria_asociados"("asociadoId", "creadoEn");

-- AddForeignKey
ALTER TABLE "asociado_categorias" ADD CONSTRAINT "asociado_categorias_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asociado_categorias" ADD CONSTRAINT "asociado_categorias_plataformaClave_fkey" FOREIGN KEY ("plataformaClave") REFERENCES "categorias_plataforma"("clave") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asociado_productos" ADD CONSTRAINT "asociado_productos_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asociado_productos" ADD CONSTRAINT "asociado_productos_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coberturas_asociados" ADD CONSTRAINT "coberturas_asociados_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auditoria_asociados" ADD CONSTRAINT "auditoria_asociados_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Una cobertura vigente y una en espera, como mucho, por asociado.
CREATE UNIQUE INDEX "coberturas_una_autorizada" ON "coberturas_asociados"("asociadoId") WHERE "estado" = 'AUTORIZADA';
CREATE UNIQUE INDEX "coberturas_una_pendiente" ON "coberturas_asociados"("asociadoId") WHERE "estado" = 'PENDIENTE';

-- El radio va con su centro o no va.
ALTER TABLE "coberturas_asociados" ADD CONSTRAINT "coberturas_radio_check" CHECK (
  num_nonnulls("radioKm", "centroLat", "centroLng") IN (0, 3) AND ("radioKm" IS NULL OR "radioKm" > 0)
);
