import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CorregirDeclaradoDto } from './corte.dto';

/** "Crear Ruta CXC": quien cobra y, si se quiere, un nombre para reconocerla. */
export class CrearRutaCxcDto {
  @IsUUID('4', { message: 'Elige quién es el responsable de la ruta' })
  responsableId: string;

  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'El nombre de la ruta va en 80 caracteres o menos' })
  nombre?: string;
}

/** Sube a la ruta una cuenta por cobrar. */
export class AsignarPedidoCxcDto {
  @IsUUID('4', { message: 'Elige qué pedido va en la ruta' })
  pedidoId: string;
}

/**
 * "Cerrar ruta": lo que el cobrador declara que trae. Es el mismo cuerpo que
 * el dinero de un corte de reparto, sin mercancia que contar.
 */
export class CerrarRutaCxcDto extends CorregirDeclaradoDto {}
