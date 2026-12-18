import { Body, Controller, ForbiddenException, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { ROL_CLIENTE, UsuarioAutenticado } from '../auth/jwt-payload';
import { CrearPedidoAlimentosDto } from './dto/carrito.dto';
import { PedidoAlimentosCreadoDto, PedidosAlimentosService } from './pedidos-alimentos.service';

@ApiTags('Alimentos')
@ApiBearerAuth()
@Controller('alimentos')
export class AlimentosController {
  constructor(private readonly pedidos: PedidosAlimentosService) {}

  /**
   * Guarda el pedido de Alimentos Preparados al pulsar "Confirmar Pedido".
   *
   * La pantalla lo manda antes de abrir WhatsApp: asi el pedido y sus
   * instrucciones quedan en la base aunque el mensaje no se llegue a enviar, y
   * el folio que devuelve va en el mensaje.
   */
  @Post('pedidos')
  crear(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: CrearPedidoAlimentosDto,
  ): Promise<PedidoAlimentosCreadoDto> {
    if (usuario.rol !== ROL_CLIENTE) {
      throw new ForbiddenException('Solo un cliente puede pedir alimentos preparados.');
    }
    return this.pedidos.crear(usuario.sub, dto);
  }
}
