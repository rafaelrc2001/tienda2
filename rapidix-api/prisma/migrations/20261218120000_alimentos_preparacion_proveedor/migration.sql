-- Alimentos Preparados: cuanto tarda cada platillo en prepararse (recorta los
-- horarios de entrega de hoy) y el WhatsApp del proveedor que lo prepara.
--
-- Todo es aditivo: los productos que ya existen se quedan con los dos en NULL.

ALTER TABLE "productos" ADD COLUMN "tiempoPreparacion" INTEGER;
ALTER TABLE "productos" ADD COLUMN "proveedorWhatsapp" TEXT;
