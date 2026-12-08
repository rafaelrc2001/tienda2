-- Rutas CXC: rutas de cobranza.
--
-- Un cobrador del personal de Ruta sale a cobrar cuentas por cobrar. Sigue la
-- logica de las entregas de ruta sin camion: se le asignan pedidos con saldo,
-- registra abonos (`pagos_pedido.rutaCxcId`) y al cerrar la ruta nace un corte
-- (`cortes`) que Finanzas acepta por el mismo camino que el de un reparto.
--
-- Todo es aditivo.

-- Folio de cobranza, RCX000123. Sin guion, como el de reparto.
CREATE SEQUENCE IF NOT EXISTS rutas_cxc_folio_seq START WITH 1 INCREMENT BY 1;

CREATE TYPE "SalidaRutaCxc" AS ENUM ('QUITADO', 'PAGADO_EN_TIENDA', 'COBRADO', 'NO_COBRADO');

CREATE TABLE "rutas_cxc" (
    "id" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "nombre" TEXT,
    "responsableId" TEXT NOT NULL,
    "creadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cerradaEn" TIMESTAMP(3),
    "corteId" TEXT,

    CONSTRAINT "rutas_cxc_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "rutas_cxc_pedidos" (
    "id" TEXT NOT NULL,
    "rutaCxcId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "asignadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "salidaEn" TIMESTAMP(3),
    "motivo" "SalidaRutaCxc",

    CONSTRAINT "rutas_cxc_pedidos_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "pagos_pedido" ADD COLUMN "rutaCxcId" TEXT;

CREATE UNIQUE INDEX "rutas_cxc_folio_key" ON "rutas_cxc"("folio");
CREATE UNIQUE INDEX "rutas_cxc_corteId_key" ON "rutas_cxc"("corteId");
CREATE INDEX "rutas_cxc_responsableId_cerradaEn_idx" ON "rutas_cxc"("responsableId", "cerradaEn");
CREATE INDEX "rutas_cxc_pedidos_rutaCxcId_idx" ON "rutas_cxc_pedidos"("rutaCxcId");
CREATE INDEX "rutas_cxc_pedidos_pedidoId_idx" ON "rutas_cxc_pedidos"("pedidoId");
CREATE INDEX "pagos_pedido_rutaCxcId_idx" ON "pagos_pedido"("rutaCxcId");

-- Un pedido solo puede estar en una ruta CXC viva a la vez. Prisma no sabe
-- expresar un indice parcial: va aqui. Es lo que de verdad impide asignarlo a
-- dos rutas; la comprobacion del servicio solo da el mensaje bueno.
CREATE UNIQUE INDEX "rutas_cxc_pedidos_una_viva"
  ON "rutas_cxc_pedidos"("pedidoId") WHERE "salidaEn" IS NULL;

-- Una salida trae su motivo, y una fila viva no tiene ninguno.
ALTER TABLE "rutas_cxc_pedidos" ADD CONSTRAINT "rutas_cxc_pedidos_salida_con_motivo" CHECK (
  ("salidaEn" IS NULL AND "motivo" IS NULL) OR ("salidaEn" IS NOT NULL AND "motivo" IS NOT NULL)
);

ALTER TABLE "pagos_pedido" ADD CONSTRAINT "pagos_pedido_rutaCxcId_fkey" FOREIGN KEY ("rutaCxcId")
  REFERENCES "rutas_cxc"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "rutas_cxc" ADD CONSTRAINT "rutas_cxc_responsableId_fkey" FOREIGN KEY ("responsableId")
  REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rutas_cxc" ADD CONSTRAINT "rutas_cxc_creadoPorId_fkey" FOREIGN KEY ("creadoPorId")
  REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rutas_cxc" ADD CONSTRAINT "rutas_cxc_corteId_fkey" FOREIGN KEY ("corteId")
  REFERENCES "cortes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "rutas_cxc_pedidos" ADD CONSTRAINT "rutas_cxc_pedidos_rutaCxcId_fkey" FOREIGN KEY ("rutaCxcId")
  REFERENCES "rutas_cxc"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rutas_cxc_pedidos" ADD CONSTRAINT "rutas_cxc_pedidos_pedidoId_fkey" FOREIGN KEY ("pedidoId")
  REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
