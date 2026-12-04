import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { PrevisualizacionCarritoDto } from '../pedidos/carrito.service';
import { PedidoDto, UltimoPedidoDto } from '../pedidos/pedidos.service';
import { RegistrarAbonoDto } from '../rutas/dto/corte.dto';
import { CancelarPedidoDto } from '../pedidos/dto/cancelar-pedido.dto';
import {
  CatalogoPdvDto,
  ClientePdvDto,
  CorreccionPdvDto,
  PdvService,
  TurnoConPedidosDto,
  TurnoDto,
} from './pdv.service';
import {
  AbrirTurnoDto,
  BuscarClienteDto,
  CatalogoPdvQueryDto,
  CorteDeCajaDto,
  CrearPedidoPdvDto,
  DeLaTiendaDto,
  PrevisualizarPdvDto,
  RegistrarClienteDto,
  SugerirClientesDto,
} from './dto/pdv.dto';

/**
 * PDV -> Punto de Venta y Corte de caja: el turno, sus pedidos y su cierre.
 *
 * Comparte prefijo con `tiendas/pdv.controller.ts`, que lleva la pestana
 * Inventario. `turnos/abierto` va antes que `turnos/:id` para que no lo
 * capture.
 */
@ApiTags('PDV')
@ApiBearerAuth()
@Controller('admin/pdv')
@RequiereSeccion('pdv')
export class TurnosController {
  constructor(private readonly pdv: PdvService) {}

  /**
   * El turno abierto de quien pregunta en esa tienda. 200 con `null` si no
   * tiene: no es un error.
   */
  @Get('turnos/abierto')
  abierto(
    @Query() dto: DeLaTiendaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto | null> {
    return this.pdv.turnoAbierto(dto.tiendaId, usuario);
  }

  /** Los turnos de esa tienda. */
  @Get('turnos')
  listar(
    @Query() dto: DeLaTiendaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoDto[]> {
    return this.pdv.listar(dto.tiendaId, usuario);
  }

  /** "Crear turno". 409 `TURNO_ABIERTO` si ya tiene uno en esa tienda. */
  @Post('turnos')
  @HttpCode(HttpStatus.CREATED)
  abrir(
    @Body() dto: AbrirTurnoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto> {
    return this.pdv.abrir(dto, usuario);
  }

  @Get('turnos/:id')
  detalle(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto> {
    return this.pdv.detalle(id, usuario);
  }

  /** El corte de caja. 409 `TURNO_CERRADO`, `TURNO_CON_PENDIENTES`. */
  @Post('turnos/:id/corte')
  @HttpCode(HttpStatus.OK)
  cerrar(
    @Param('id') id: string,
    @Body() dto: CorteDeCajaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto> {
    return this.pdv.cerrar(id, dto, usuario);
  }

  /**
   * "Corregir lo que declare", mientras Finanzas no acepte el corte. 409
   * `TURNO_SIN_CORTE`, `DINERO_YA_ACEPTADO`.
   */
  @Patch('turnos/:id/corte')
  corregirDeclarado(
    @Param('id') id: string,
    @Body() dto: CorteDeCajaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoDto> {
    return this.pdv.corregirDeclarado(id, dto, usuario);
  }

  /**
   * El cajero entrega mas dinero contra el adeudo de su corte. Nace pendiente
   * hasta que Finanzas lo acepta. 409 `CORTE_SIN_ACEPTAR`, `ABONO_PENDIENTE`,
   * `ABONO_EXCEDE_FALTANTE`.
   */
  @Post('turnos/:id/abonos')
  @HttpCode(HttpStatus.CREATED)
  abonar(
    @Param('id') id: string,
    @Body() dto: RegistrarAbonoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoDto> {
    return this.pdv.abonar(id, dto, usuario);
  }

  /** Cancela el abono que Finanzas todavia no acepta. 409 `ABONO_YA_ACEPTADO`. */
  @Delete('turnos/:id/abonos/:abonoId')
  cancelarAbono(
    @Param('id') id: string,
    @Param('abonoId') abonoId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TurnoDto> {
    return this.pdv.cancelarAbono(id, abonoId, usuario);
  }

  /** El desglose de la orden, sin confirmar nada. Responde 200 aunque no se pueda pedir. */
  @Post('turnos/:id/previsualizar')
  @HttpCode(HttpStatus.OK)
  previsualizar(
    @Param('id') id: string,
    @Body() dto: PrevisualizarPdvDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PrevisualizacionCarritoDto> {
    return this.pdv.previsualizar(id, dto, usuario);
  }

  /** "Confirmar pedido". 409 `SIN_DIRECCION` si va a domicilio y el perfil no la tiene. */
  @Post('turnos/:id/pedidos')
  @HttpCode(HttpStatus.CREATED)
  crearPedido(
    @Param('id') id: string,
    @Body() dto: CrearPedidoPdvDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    return this.pdv.crearPedido(id, dto, usuario);
  }

  /** "Entregado": sale del inventario de la tienda y queda cobrado. */
  @Post('pedidos/:id/entregar')
  @HttpCode(HttpStatus.OK)
  entregar(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    return this.pdv.entregar(id, usuario);
  }

  /** Los pedidos de la tienda vendidos sin inventario a los que aun se les debe algo. */
  @Get('tiendas/:id/pendientes-de-entrega')
  pendientesDeEntrega(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto[]> {
    return this.pdv.pendientesDeEntrega(id, usuario);
  }

  /**
   * "Entregar pendiente": la tienda le da al cliente lo que le debia, sin
   * volver a descontar inventario, y el pedido pasa a Entregado. 409
   * `SIN_PENDIENTES` si no debe nada; `SIN_EXISTENCIA_EN_TIENDA` si todavia no
   * llega la mercancia.
   */
  @Post('pedidos/:id/entregar-pendientes')
  @HttpCode(HttpStatus.OK)
  entregarPendientes(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    return this.pdv.entregarPendientes(id, usuario);
  }

  /**
   * Un pedido del turno abierto, listo para cargarlo en la caja y corregirlo.
   * 409 `TURNO_CERRADO`, `PEDIDO_FACTURADO`, `PEDIDO_EN_CAMINO`… si ya no se puede.
   */
  @Get('pedidos/:id/correccion')
  datosDeCorreccion(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CorreccionPdvDto> {
    return this.pdv.datosDeCorreccion(id, usuario);
  }

  /**
   * "Guardar correccion": cancela ese pedido y captura el bueno en el mismo
   * turno, en una sola transaccion. Devuelve el pedido nuevo.
   */
  @Post('pedidos/:id/corregir')
  @HttpCode(HttpStatus.CREATED)
  corregirPedido(
    @Param('id') id: string,
    @Body() dto: CrearPedidoPdvDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    return this.pdv.corregirPedido(id, dto, usuario);
  }

  /**
   * "Cancelar": deshace un pedido del turno abierto sin sustituirlo. Devuelve
   * la mercancia y el monedero, y su dinero deja de contar en el corte. Mismos
   * 409 que corregir (`TURNO_CERRADO`, `PEDIDO_FACTURADO`, `PEDIDO_EN_CAMINO`…).
   */
  @Post('pedidos/:id/cancelar')
  @HttpCode(HttpStatus.OK)
  cancelarPedido(
    @Param('id') id: string,
    @Body() dto: CancelarPedidoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    return this.pdv.cancelarPedido(id, dto.nota, usuario);
  }

  /** Autocompletado: los registrados cuyo telefono o nombre contiene lo escrito. */
  @Get('clientes/sugerencias')
  sugerirClientes(@Query() dto: SugerirClientesDto): Promise<ClientePdvDto[]> {
    return this.pdv.sugerirClientes(dto.q);
  }

  /** 200 con `null` si ese telefono no esta registrado: toca pedir el nombre. */
  @Get('clientes')
  buscarCliente(@Query() dto: BuscarClienteDto): Promise<ClientePdvDto | null> {
    return this.pdv.buscarCliente(dto.telefono);
  }

  @Post('clientes')
  @HttpCode(HttpStatus.OK)
  registrarCliente(@Body() dto: RegistrarClienteDto): Promise<ClientePdvDto> {
    return this.pdv.registrarCliente(dto);
  }

  /** El catalogo de ese cliente con lo que tiene la tienda desde la que se vende. */
  @Get('clientes/:id/catalogo')
  catalogo(
    @Param('id') id: string,
    @Query() dto: CatalogoPdvQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CatalogoPdvDto> {
    return this.pdv.catalogo(id, dto.tiendaId, usuario, dto.reemplaza);
  }

  /** Valorado contra la tienda del mostrador: lo agotado es lo que ella no tiene. */
  @Get('clientes/:id/ultimo-pedido')
  ultimoPedido(
    @Param('id') id: string,
    @Query() dto: DeLaTiendaDto,
  ): Promise<UltimoPedidoDto | null> {
    return this.pdv.ultimoPedido(id, dto.tiendaId);
  }
}
