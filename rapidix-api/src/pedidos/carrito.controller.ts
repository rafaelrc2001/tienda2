import { Body, Controller, ForbiddenException, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  CarritoService,
  PrevisualizacionCarritoDto,
  ResultadoCupon,
  SubtotalCarritoDto,
  ValoracionAlimentosDto,
} from './carrito.service';
import {
  PrevisualizarCarritoDto,
  SubtotalCarritoBodyDto,
  ValidarCuponDto,
  ValorarAlimentosDto,
} from './dto/carrito.dto';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { Public } from '../auth/public.decorator';
import { ROL_CLIENTE, UsuarioAutenticado } from '../auth/jwt-payload';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

@ApiTags('Carrito')
@ApiBearerAuth()
@Controller('carrito')
export class CarritoController {
  constructor(private readonly carrito: CarritoService) {}

  /**
   * Desglose del carrito antes de confirmar.
   *
   * La interfaz no repite ni una regla de envio, recargo o cashback: las pide.
   * Responde 200 aunque el carrito no se pueda pedir todavia; el motivo viaja
   * en `avisos` y en `puedePedir`.
   */
  @Post('previsualizar')
  @HttpCode(HttpStatus.OK)
  previsualizar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: PrevisualizarCarritoDto,
  ): Promise<PrevisualizacionCarritoDto> {
    if (usuario.rol !== ROL_CLIENTE) {
      throw new ForbiddenException('Solo un cliente puede armar un carrito.');
    }
    return this.carrito.previsualizar(usuario.sub, dto);
  }

  /**
   * Lo que suman los productos del carrito, para la barra de compra de la
   * Tienda (HU-11 y HU-12).
   *
   * Es publico porque el visitante sin sesion tambien arma su carrito antes de
   * decidir si entra (HU-14), y no expone nada que no este ya en el catalogo o
   * en la configuracion publica: precios escalonados, el cashback con el % del
   * nivel de entrada y lo que falta para el envio gratis. No toca cupones ni
   * sabe quien pregunta.
   */
  @Post('subtotal')
  @Public()
  @HttpCode(HttpStatus.OK)
  subtotal(@Body() dto: SubtotalCarritoBodyDto): Promise<SubtotalCarritoDto> {
    return this.carrito.subtotalDe(dto.items, dto.tiendaId);
  }

  /**
   * Lo que cuesta un pedido de Alimentos Preparados, dia por dia.
   *
   * La orden se manda por WhatsApp y no crea pedido; aun asi el total lo dice
   * la API, para que el negocio reciba el mismo importe que tiene el catalogo.
   */
  @Post('alimentos')
  @HttpCode(HttpStatus.OK)
  alimentos(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: ValorarAlimentosDto,
  ): Promise<ValoracionAlimentosDto> {
    if (usuario.rol !== ROL_CLIENTE) {
      throw new ForbiddenException('Solo un cliente puede pedir alimentos preparados.');
    }
    return this.carrito.valorarAlimentos(dto.dias);
  }

  /**
   * Campo "!Tienes un cupon?" del checkout (Word 6.3).
   *
   * Responde 200 tanto si el cupon vale como si no: un cupon rechazado no es
   * un error de la peticion, es informacion que el cliente necesita ver.
   */
  @Post('validar-cupon')
  @HttpCode(HttpStatus.OK)
  async validarCupon(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: ValidarCuponDto,
  ): Promise<ResultadoCupon> {
    if (usuario.rol !== ROL_CLIENTE) {
      throw new ForbiddenException('Solo un cliente puede aplicar cupones.');
    }
    const carrito = await this.carrito.resolver(
      dto.items,
      await this.carrito.tiendaActiva(dto.tiendaId),
    );
    return this.carrito.validarCupon(usuario.sub, dto.codigo, carrito);
  }
}
