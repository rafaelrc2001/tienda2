import { Type } from 'class-transformer';
import { MetodoEntrega, MetodoPago, ModoAlimentos } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Al menos un caracter que no sea espacio: "   " no es una calle. */
const CON_TEXTO = /\S/;

/**
 * Direccion de entrega de un pedido a domicilio (HU-10 y HU-11).
 *
 * Es la direccion de ESTE pedido y viaja completa desde el checkout: el backend
 * la guarda como copia en `pedidos.direccion`, no la lee del perfil. Asi el
 * cliente puede mandar a casa de un familiar sin tocar su perfil, y logistica
 * conserva la direccion aunque el perfil cambie despues.
 */
export class DireccionEntregaDto {
  @IsString()
  @Matches(CON_TEXTO, { message: 'Escribe quién recibe el pedido' })
  @MaxLength(120)
  quienRecibe: string;

  @IsString()
  @Matches(/^\d{10}$/, { message: 'El teléfono de quien recibe debe tener 10 dígitos' })
  telefono: string;

  @IsString()
  @Matches(CON_TEXTO, { message: 'Escribe la calle y el número' })
  @MaxLength(160)
  calle: string;

  @IsString()
  @Matches(CON_TEXTO, { message: 'Escribe la colonia' })
  @MaxLength(120)
  colonia: string;

  @IsString()
  @Matches(/^\d{5}$/, { message: 'El código postal debe tener 5 dígitos' })
  cp: string;

  @IsString()
  @Matches(CON_TEXTO, { message: 'Escribe la ciudad' })
  @MaxLength(80)
  ciudad: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  estado?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  referencias?: string | null;

  /** Pin del mapa. Es una ayuda: sin el, el pedido se entrega por la direccion escrita. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number | null;
}

/**
 * La misma direccion, a medio escribir, para el respaldo del borrador.
 *
 * Aqui no se exige nada: lo que se guarda es lo que el cliente lleva tecleado,
 * y un CP de tres digitos es un borrador valido. Solo se ponen topes.
 */
export class BorradorDireccionDto {
  @IsOptional() @IsString() @MaxLength(120) quienRecibe?: string;
  @IsOptional() @IsString() @MaxLength(20) telefono?: string;
  @IsOptional() @IsString() @MaxLength(160) calle?: string;
  @IsOptional() @IsString() @MaxLength(120) colonia?: string;
  @IsOptional() @IsString() @MaxLength(10) cp?: string;
  @IsOptional() @IsString() @MaxLength(80) ciudad?: string;
  @IsOptional() @IsString() @MaxLength(80) estado?: string;
  @IsOptional() @IsString() @MaxLength(400) referencias?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number | null;
}

export class BorradorEntregaDto {
  @IsOptional()
  @IsEnum(MetodoEntrega, { message: 'El método de entrega no es válido' })
  metodoEntrega?: MetodoEntrega;

  /** `null`: todavia no ha tocado la direccion y el checkout usa la del perfil. */
  @IsOptional()
  @ValidateNested()
  @Type(() => BorradorDireccionDto)
  direccion?: BorradorDireccionDto | null;
}

export class LineaCarritoDto {
  @IsString()
  productoId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'La cantidad debe ser al menos 1' })
  cantidad: number;
}

/**
 * Cuerpo de `POST /carrito/subtotal` y de `PUT /perfil/carrito`: solo lineas.
 *
 * Se admite vacio, al reves que los demas: guardar un carrito que se acaba de
 * vaciar es justamente como se borra el que estaba en el servidor, y pedir el
 * subtotal de un carrito vacio tiene una respuesta buena, que es cero.
 */
export class LineasCarritoDto {
  @IsArray()
  @ArrayMaxSize(200, { message: 'Tu carrito tiene demasiados productos' })
  @ValidateNested({ each: true })
  @Type(() => LineaCarritoDto)
  items: LineaCarritoDto[];
}

/**
 * Cuerpo de `PUT /perfil/carrito`: las lineas y, si viene, el borrador de la
 * entrega (HU-11). Sin `entrega` se conserva el borrador que hubiera.
 */
export class GuardarCarritoDto extends LineasCarritoDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => BorradorEntregaDto)
  entrega?: BorradorEntregaDto;
}

/**
 * Cuerpo de `POST /carrito/subtotal`. Va aparte de `LineasCarritoDto` para no
 * abrirle `tiendaId` a `PUT /perfil/carrito`, que no lo guarda.
 */
export class SubtotalCarritoBodyDto extends LineasCarritoDto {
  /** Recoger en tienda: lo agotado es lo que esa tienda deshabilito, no lo de bodega. */
  @IsOptional()
  @IsUUID('all', { message: 'La tienda no es válida' })
  tiendaId?: string;
}

/** Lo que se pide para un dia de entrega. */
export class DiaAlimentosDto extends LineasCarritoDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha no es válida' })
  fecha: string;
}

/** Cuerpo de POST /carrito/alimentos: como mucho, un pedido por dia de la semana. */
export class ValorarAlimentosDto {
  @IsArray()
  @ArrayMaxSize(7, { message: 'Se pueden pedir como máximo siete días' })
  @ValidateNested({ each: true })
  @Type(() => DiaAlimentosDto)
  dias: DiaAlimentosDto[];
}

/** Un platillo de un dia, con sus "Instrucciones especiales". */
export class LineaAlimentoDto extends LineaCarritoDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Las instrucciones pueden tener hasta 200 caracteres' })
  instrucciones?: string;
}

export class DiaPedidoAlimentosDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha no es válida' })
  fecha: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Cada día necesita al menos un platillo' })
  @ArrayMaxSize(200, { message: 'Tu pedido tiene demasiados platillos' })
  @ValidateNested({ each: true })
  @Type(() => LineaAlimentoDto)
  items: LineaAlimentoDto[];
}

/** Cuerpo de POST /alimentos/pedidos: lo que se valora, mas la entrega. */
export class CrearPedidoAlimentosDto {
  @IsEnum(ModoAlimentos, { message: 'El tipo de pedido no es válido' })
  modo: ModoAlimentos;

  @IsArray()
  @ArrayMinSize(1, { message: 'Agrega al menos un platillo' })
  @ArrayMaxSize(7, { message: 'Se pueden pedir como máximo siete días' })
  @ValidateNested({ each: true })
  @Type(() => DiaPedidoAlimentosDto)
  dias: DiaPedidoAlimentosDto[];

  @IsString()
  @Matches(CON_TEXTO, { message: 'Elige dónde entregamos' })
  @MaxLength(300)
  direccion: string;

  /** Las del pin, si el mapa las supo: hay asociados que cubren por colonia. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  colonia?: string;

  @IsOptional()
  @Matches(/^\d{5}$/, { message: 'El código postal son cinco dígitos' })
  cp?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  referencia?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  recibe?: string;

  /** Minutos desde la medianoche en que empieza el rango elegido. */
  @Type(() => Number)
  @IsInt({ message: 'Elige un horario de entrega' })
  @Min(0)
  @Max(24 * 60 - 1)
  horarioInicio: number;

  /** Como se leia el rango en la pantalla ("7:00 – 7:30 AM"). */
  @IsString()
  @Matches(CON_TEXTO, { message: 'Elige un horario de entrega' })
  @MaxLength(40)
  horario: string;
}

export class ValidarCuponDto {
  @IsString()
  @Matches(/^[A-Za-z0-9]{4,12}$/, { message: 'El código de cupón no es válido' })
  codigo: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Tu carrito está vacío' })
  @ValidateNested({ each: true })
  @Type(() => LineaCarritoDto)
  items: LineaCarritoDto[];

  /** Como en `SubtotalCarritoBodyDto`. */
  @IsOptional()
  @IsUUID('all', { message: 'La tienda no es válida' })
  tiendaId?: string;
}

/** Donde se entregaria, a medio escribir: solo para saber si alguien surte ahi. */
export class DestinoCarritoDto {
  @IsOptional() @IsString() @MaxLength(120) colonia?: string | null;
  @IsOptional() @IsString() @MaxLength(10) cp?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number | null;
}

/** Cuerpo de POST /carrito/previsualizar: como CrearPedidoDto, sin confirmar. */
export class PrevisualizarCarritoDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Tu carrito está vacío' })
  @ValidateNested({ each: true })
  @Type(() => LineaCarritoDto)
  items: LineaCarritoDto[];

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{4,12}$/, { message: 'El código de cupón no es válido' })
  codigoCupon?: string;

  // Los tres campos del pago son opcionales aqui: el carrito se previsualiza
  // antes de que el cliente elija nada, y la respuesta dice que falta.
  @IsOptional()
  @IsEnum(MetodoPago, { message: 'El método de pago no es válido' })
  metodoPago?: MetodoPago;

  /** Efectivo: con cuanto va a pagar (HU-09). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El monto en efectivo no es válido' })
  @Min(0, { message: 'El monto en efectivo no es válido' })
  pagoCon?: number;

  /** Saldo de billetera que quiere aplicar (HU-12). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El monto de Monedero electrónico no es válido' })
  @Min(0, { message: 'El monto de Monedero electrónico no es válido' })
  usarBilletera?: number;

  /** Sin el, a domicilio: es como se venia pidiendo. */
  @IsOptional()
  @IsEnum(MetodoEntrega, { message: 'El método de entrega no es válido' })
  metodoEntrega?: MetodoEntrega;

  /**
   * Recoger en tienda: en cual. Con ella la respuesta avisa de lo que esa
   * tienda no tiene; sin ella, habiendo tiendas, avisa de que falta elegirla.
   */
  @IsOptional()
  @IsUUID('all', { message: 'Elige en qué tienda recoges tu pedido' })
  tiendaId?: string;

  /** A domicilio. Sin el no se revisa la zona de los asociados. */
  @IsOptional()
  @ValidateNested()
  @Type(() => DestinoCarritoDto)
  destino?: DestinoCarritoDto;
}

/**
 * No hereda de PrevisualizarCarritoDto a proposito: class-validator acumula los
 * decoradores del padre y aqui cada campo lleva su propio mensaje y sus propias
 * reglas (la direccion, los terminos).
 */
export class CrearPedidoDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Tu carrito está vacío' })
  @ValidateNested({ each: true })
  @Type(() => LineaCarritoDto)
  items: LineaCarritoDto[];

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{4,12}$/, { message: 'El código de cupón no es válido' })
  codigoCupon?: string;

  // Opcional solo en la forma: si queda algo por cobrar, `evaluarPago` lo exige
  // al confirmar (400 `METODO_REQUERIDO`, HU-14). Aqui no se puede pedir
  // siempre porque, cuando la billetera cubre el pedido entero, la app no
  // pregunta el metodo y el cliente no tiene de donde elegirlo.
  @IsOptional()
  @IsEnum(MetodoPago, { message: 'Elige cómo vas a pagar' })
  metodoPago?: MetodoPago;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El monto en efectivo no es válido' })
  @Min(0, { message: 'El monto en efectivo no es válido' })
  pagoCon?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El monto de Monedero electrónico no es válido' })
  @Min(0, { message: 'El monto de Monedero electrónico no es válido' })
  usarBilletera?: number;

  @IsOptional()
  @IsEnum(MetodoEntrega, { message: 'El método de entrega no es válido' })
  metodoEntrega?: MetodoEntrega;

  /**
   * Recoger en tienda: en cual. Obligatoria si el negocio tiene tiendas
   * activas (409 `TIENDA_REQUERIDA`); a domicilio se ignora.
   */
  @IsOptional()
  @IsUUID('all', { message: 'Elige en qué tienda recoges tu pedido' })
  tiendaId?: string;

  /**
   * Obligatoria a domicilio (el valor por defecto) y se ignora al recoger en
   * tienda: ahi no hay a donde entregar (HU-10).
   */
  @ValidateIf(
    (dto: CrearPedidoDto) =>
      (dto.metodoEntrega ?? MetodoEntrega.DOMICILIO) === MetodoEntrega.DOMICILIO,
  )
  @IsDefined({ message: 'Completa la dirección de entrega' })
  @ValidateNested()
  @Type(() => DireccionEntregaDto)
  direccion?: DireccionEntregaDto;

  /**
   * La casilla "Requiero factura" del carrito; sin ella, no. Queda en el
   * pedido para que el panel sepa a quien facturar, y decide a que cuenta se
   * le pidio transferir (la principal con factura, la secundaria sin ella).
   */
  @IsOptional()
  @IsBoolean({ message: 'Indica si requieres factura' })
  requiereFactura?: boolean;

  /** La casilla de aviso de privacidad y terminos (HU-14). */
  @Equals(true, { message: 'Acepta el aviso de privacidad y los términos para continuar' })
  aceptaTerminos: boolean;
}
