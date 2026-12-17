-- Alimentos Preparados: los platillos son productos de una categoria propia,
-- con un texto breve y la pestana (subgrupo) donde salen.
--
-- Todo es aditivo: los productos que ya existen se quedan con los dos en NULL.

CREATE TYPE "SubgrupoAlimento" AS ENUM ('COMIDA', 'DESAYUNOS', 'LUNCH', 'SNACKS', 'BEBIDAS');

ALTER TABLE "productos" ADD COLUMN "descripcion" TEXT;
ALTER TABLE "productos" ADD COLUMN "subgrupo" "SubgrupoAlimento";

-- La pantalla busca la categoria por su nombre. Se siembra para que el alta la
-- sugiera y nadie tenga que escribirla exacta; si ya existia, se respeta.
INSERT INTO "categorias" ("id", "nombre", "actualizadoEn")
SELECT gen_random_uuid()::text, 'Alimentos Preparados', CURRENT_TIMESTAMP
WHERE NOT EXISTS (
    SELECT 1 FROM "categorias" WHERE lower("nombre") = lower('Alimentos Preparados')
);
