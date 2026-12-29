-- Centro de Asociados, etapa 7: cuenta corriente y movimientos
-- (specs/05-centro-de-asociados.md, secciones 8, 10 y 15). Todo aditivo.

CREATE TYPE "TipoMovimientoBilletera" AS ENUM ('CARGO', 'ABONO');
CREATE TYPE "EtiquetaMovimiento" AS ENUM ('GANANCIA', 'FONDEO', 'BONIFICACION', 'COMISION', 'PAGO_PRODUCTO', 'COBRO_CLIENTE', 'COSTO_SERVICIO', 'AJUSTE', 'LIQUIDACION', 'REVERSION');
CREATE TYPE "EstadoMovimientoBilletera" AS ENUM ('CONFIRMADO');
CREATE TYPE "EstadoCuentaAsociado" AS ENUM ('NORMAL', 'ADVERTENCIA', 'RIESGO_ALTO', 'BLOQUEO');

CREATE TABLE "cuentas_asociados" (
    "id" TEXT NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "saldoActual" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "limiteDeuda" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "gananciaAcumulada" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "estadoCuenta" "EstadoCuentaAsociado" NOT NULL DEFAULT 'NORMAL',
    "actualizadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cuentas_asociados_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cuentas_asociados_limite_check" CHECK ("limiteDeuda" >= 0)
);

-- Una sola cuenta por asociado (8): nada de billeteras por categoria.
CREATE UNIQUE INDEX "cuentas_asociados_asociadoId_key" ON "cuentas_asociados"("asociadoId");
ALTER TABLE "cuentas_asociados" ADD CONSTRAINT "cuentas_asociados_asociadoId_fkey"
  FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- La cuenta nace con el asociado, sin importar por donde se registre.
CREATE FUNCTION "abrir_cuenta_asociado"() RETURNS trigger AS $$
BEGIN
  INSERT INTO "cuentas_asociados" ("id", "asociadoId") VALUES (gen_random_uuid()::text, NEW."id");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "asociados_abrir_cuenta" AFTER INSERT ON "asociados"
  FOR EACH ROW EXECUTE FUNCTION "abrir_cuenta_asociado"();

INSERT INTO "cuentas_asociados" ("id", "asociadoId")
SELECT gen_random_uuid()::text, "id" FROM "asociados";

CREATE TABLE "movimientos_billetera" (
    "id" TEXT NOT NULL,
    "numero" SERIAL NOT NULL,
    "asociadoId" TEXT NOT NULL,
    "tipo" "TipoMovimientoBilletera" NOT NULL,
    "etiqueta" "EtiquetaMovimiento" NOT NULL,
    "concepto" TEXT NOT NULL,
    "monto" DECIMAL(12,2) NOT NULL,
    "moneda" TEXT NOT NULL DEFAULT 'MXN',
    "saldoAnterior" DECIMAL(12,2) NOT NULL,
    "saldoNuevo" DECIMAL(12,2) NOT NULL,
    "estado" "EstadoMovimientoBilletera" NOT NULL DEFAULT 'CONFIRMADO',
    "plataformaClave" TEXT,
    "productoId" TEXT,
    "pedidoId" TEXT,
    "ordenId" TEXT,
    "referencia" TEXT,
    "movimientoOrigenId" TEXT,
    "baseCalculo" DECIMAL(12,2),
    "porcentaje" DECIMAL(12,2),
    "valorComision" DECIMAL(12,2),
    "reglaId" TEXT,
    "claveIdempotencia" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorNombre" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liquidadoEn" TIMESTAMP(3),

    CONSTRAINT "movimientos_billetera_pkey" PRIMARY KEY ("id"),
    -- Siempre positivo: el signo lo pone el tipo (10.2).
    CONSTRAINT "movimientos_billetera_monto_check" CHECK ("monto" > 0),
    CONSTRAINT "movimientos_billetera_saldo_check" CHECK (
      "saldoNuevo" = "saldoAnterior" + CASE WHEN "tipo" = 'ABONO' THEN "monto" ELSE -"monto" END
    ),
    -- Lo que se gana o se deposita suma; si hay que quitarlo, se revierte.
    CONSTRAINT "movimientos_billetera_etiqueta_check" CHECK (
      "etiqueta" NOT IN ('GANANCIA', 'BONIFICACION', 'FONDEO') OR "tipo" = 'ABONO'
    ),
    CONSTRAINT "movimientos_billetera_reversion_check" CHECK (
      ("etiqueta" = 'REVERSION') = ("movimientoOrigenId" IS NOT NULL)
    )
);

-- Un reintento no duplica, y un movimiento se revierte una sola vez.
CREATE UNIQUE INDEX "movimientos_billetera_claveIdempotencia_key" ON "movimientos_billetera"("claveIdempotencia");
CREATE UNIQUE INDEX "movimientos_billetera_movimientoOrigenId_key" ON "movimientos_billetera"("movimientoOrigenId");
CREATE UNIQUE INDEX "movimientos_billetera_numero_key" ON "movimientos_billetera"("numero");
CREATE INDEX "movimientos_billetera_asociadoId_numero_idx" ON "movimientos_billetera"("asociadoId", "numero");
CREATE INDEX "movimientos_billetera_asociadoId_fecha_idx" ON "movimientos_billetera"("asociadoId", "fecha");
CREATE INDEX "movimientos_billetera_ordenId_idx" ON "movimientos_billetera"("ordenId");
CREATE INDEX "movimientos_billetera_pedidoId_idx" ON "movimientos_billetera"("pedidoId");

-- Todo RESTRICT: nada de lo que explica un movimiento se borra bajo sus pies.
ALTER TABLE "movimientos_billetera"
  ADD CONSTRAINT "movimientos_billetera_asociadoId_fkey" FOREIGN KEY ("asociadoId") REFERENCES "asociados"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_plataformaClave_fkey" FOREIGN KEY ("plataformaClave") REFERENCES "categorias_plataforma"("clave") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "ordenes_asociados"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_reglaId_fkey" FOREIGN KEY ("reglaId") REFERENCES "reglas_comisiones"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "movimientos_billetera_movimientoOrigenId_fkey" FOREIGN KEY ("movimientoOrigenId") REFERENCES "movimientos_billetera"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Un movimiento confirmado no se modifica ni se elimina (10.2 y 15.4), tampoco
-- a mano desde la base: se corrige con una reversion.
CREATE FUNCTION "movimiento_billetera_inalterable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Un movimiento confirmado no se modifica ni se elimina: se revierte';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "movimientos_billetera_inalterable" BEFORE UPDATE OR DELETE ON "movimientos_billetera"
  FOR EACH ROW EXECUTE FUNCTION "movimiento_billetera_inalterable"();
