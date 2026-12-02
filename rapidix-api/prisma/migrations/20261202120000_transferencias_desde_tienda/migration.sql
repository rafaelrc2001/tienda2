-- Transferencias desde una tienda (PDV -> Inventario): a otra tienda o de
-- regreso a bodega.
--
-- Hasta ahora una transferencia solo iba de bodega a una tienda, asi que
-- bastaba el destino. Se agrega el origen y los dos lados pasan a admitir
-- null, que es bodega:
--
--   origen null  -> destino tienda : bodega surte a una tienda (lo de siempre)
--   origen tienda -> destino tienda : de una tienda a otra
--   origen tienda -> destino null  : la tienda regresa mercancia a bodega
--
-- Las que ya existen son todas de bodega, asi que su origen queda en null sin
-- tocar nada.
ALTER TABLE "transferencias" ALTER COLUMN "tiendaId" DROP NOT NULL;
ALTER TABLE "transferencias" ADD COLUMN "origenTiendaId" TEXT;

ALTER TABLE "transferencias" ADD CONSTRAINT "transferencias_origenTiendaId_fkey"
  FOREIGN KEY ("origenTiendaId") REFERENCES "tiendas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "transferencias_origenTiendaId_estado_idx" ON "transferencias"("origenTiendaId", "estado");

-- De bodega a bodega no es una transferencia, ni de una tienda a si misma.
ALTER TABLE "transferencias" ADD CONSTRAINT "transferencias_origen_destino_check" CHECK (
  ("origenTiendaId" IS NOT NULL OR "tiendaId" IS NOT NULL)
  AND ("origenTiendaId" IS NULL OR "tiendaId" IS NULL OR "origenTiendaId" <> "tiendaId")
);
