import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Cancelar desde la tienda: el pedido de la app que el cliente ya no paso a
 * recoger, o uno del mostrador del turno (PDV -> Pedidos del turno).
 */
export class CancelarPedidoDto {
  /** Motivo, para la bitacora. Sin el, cada pantalla pone el suyo. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  nota?: string;
}
