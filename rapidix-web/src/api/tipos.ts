/**
 * Contratos de la API de Rapidix (SPEC 01 + los tres añadidos del SPEC 02).
 *
 * Se escriben a mano contra los DTO del backend. Si un endpoint cambia, esto
 * cambia con él: es el único sitio del frontend que conoce la forma del cable.
 */

// ------------------------------------------------------------------
// Identidad y permisos
// ------------------------------------------------------------------

/** Roles del personal del negocio (`RolUsuario` de la API). */
export type RolPersonal = 'ADMINISTRADOR' | 'RUTA' | 'OPERACIONES' | 'FINANZAS' | 'PDV'

/** Los modos de acceso del Word 2.4, más el cajero de tienda (PDV). */
export type RolToken = RolPersonal | 'CLIENTE' | 'ASOCIADO'

/** Las diez secciones de `PERMISOS_POR_ROL`. */
export type Seccion =
  | 'productos'
  | 'recetas'
  | 'configuracion'
  | 'operaciones'
  | 'rutas'
  | 'finanzas'
  | 'mis-pedidos'
  | 'mis-cupones'
  | 'clientes'
  | 'pdv'
  | 'asociados'

/** Lo que devuelve `GET /auth/yo`: el payload del token. */
export interface UsuarioAutenticado {
  sub: string
  rol: RolToken
  nombre: string
}

/** Respuesta de los tres endpoints de login. */
export interface RespuestaToken {
  accessToken: string
  rol: RolToken
  nombre: string
}

export interface RespuestaVerificarCodigo extends RespuestaToken {
  esNuevo: boolean
  cuponesNuevos: number
}

/** `GET /auth/cliente/sugerencias`: un renglón del desplegable del login. */
export interface SugerenciaCliente {
  id: string
  nombre: string
  /** Los últimos 4 dígitos del teléfono: distinguen a dos que se llaman igual. */
  telefonoFinal: string
}

/** Modos de acceso que ofrece la API (`GET /auth/modo`). */
export interface ModoAcceso {
  /**
   * La API corre con `AUTH_DEMO_LOGIN`: se entra tocando un rol, sin
   * credenciales. Simula a n8n mientras esa pieza no existe.
   */
  demoLogin: boolean
}

/** Respuesta del paso 1 del login de cliente. */
export interface RespuestaSolicitarCodigo {
  enviado: true
  expiraEnMinutos: number
  /**
   * El código ya generado, cuando la API corre con `AUTH_OTP_BYPASS`. En ese
   * caso el login lo verifica solo y nunca enseña la pantalla del código.
   * `null` en el flujo normal, donde el código llega por WhatsApp.
   */
  codigoAutomatico: string | null
}

/** Fila de `GET /admin/menu`. */
export interface ItemMenu {
  seccion: Seccion
  icono: string
  titulo: string
  descripcion: string
}

// ------------------------------------------------------------------
// Destacados (Word 4.6)
// ------------------------------------------------------------------

export interface Noticia {
  id: string
  badge: string
  titulo: string
  desc: string
  publicadoEn: string
}

export interface Aviso {
  id: string
  icon: string
  titulo: string
  desc: string
  publicadoEn: string
}

export interface Destacados {
  noticias: Noticia[]
  avisos: Aviso[]
  /** Insignia numérica del icono de la barra inferior. */
  noLeidos: number
}

// ------------------------------------------------------------------
// Recetario
// ------------------------------------------------------------------

/** Respuesta de `GET /recetario/pausada`. `null` si no hay ninguna. */
export interface RecetaPausada {
  recetaId: string
  nombre: string
  emoji: string | null
  imagenUrl: string | null
  pausadaEn: string
}

// ------------------------------------------------------------------
// Tienda y catálogo
// ------------------------------------------------------------------

/**
 * Papel del producto dentro de su familia. Desempata el orden de la Tienda
 * cuando el cliente no tiene historial: Destino primero, Conveniencia al final.
 */
export type RolProducto = 'DESTINO' | 'RUTINA' | 'ESTACIONAL' | 'CONVENIENCIA'

export interface Producto {
  id: string
  nombre: string
  categoria: string
  unidad: string
  precioCosto: number
  precioVenta: number
  imagenUrl: string | null
  agotado: boolean
  rol: RolProducto
  /** Existencia física en bodega. Solo se mueve desde Movimientos. */
  inventario: number
  /** Lo liberado para venta: el saldo del que descuenta un pedido. */
  aptInventario: number
  /**
   * Listas de precio por volumen, sin la del precio de venta (HU-08). Vacío =
   * sin precio escalonado. De aquí salen los botones «Lleva más, paga menos».
   */
  escalones: Escalon[]
  /** Si suma a la base del cashback (HU-12). */
  aplicaCashback: boolean
  /**
   * IVA con el que se factura; el precio de venta ya lo incluye. `null`: sin
   * configurar, y sus pedidos no se facturan hasta que se elija.
   */
  tasaIva: TasaIva | null
  /** Clave de producto o servicio del SAT. `null`: la factura usa la genérica 01010101. */
  claveProdServ: string | null
  /** Clave de unidad del SAT. `null`: la factura la deduce de `unidad`. */
  claveUnidad: string | null
  /** Texto breve del platillo. `null` fuera de Alimentos Preparados. */
  descripcion: string | null
  /** Pestaña de Alimentos Preparados donde sale. `null` en las demás categorías. */
  subgrupo: SubgrupoAlimento | null
  /** Minutos que tarda el platillo; recorta los horarios de hoy. `null` = sin tiempo. */
  tiempoPreparacion: number | null
  /** WhatsApp del proveedor del platillo (dígitos con lada). `null` = sin proveedor. */
  proveedorWhatsapp: string | null
}

export type SubgrupoAlimento = 'COMIDA' | 'DESAYUNOS' | 'LUNCH' | 'SNACKS' | 'BEBIDAS'

/**
 * Respuesta de `POST /carrito/alimentos`. Lo agotado o borrado no viene en
 * `items`: su motivo está en `avisos`.
 */
export interface ValoracionAlimentos {
  dias: {
    fecha: string
    items: { productoId: string; nombre: string; cantidad: number; importe: number }[]
  }[]
  total: number
  avisos: string[]
}

/** Respuesta de POST /alimentos/pedidos: el pedido ya quedó guardado. */
export interface PedidoAlimentosCreado {
  id: string
  folio: number
  total: number
}

/** Pasos de una entrega de Alimentos: los de `EstadoPedido` sin los de Rutas. */
export type EstadoAlimentos =
  'CONFIRMADO' | 'EN_PREPARACION' | 'PREPARADO' | 'LISTO_PARA_ENTREGA' | 'ENTREGADO'

/**
 * GET /admin/operaciones/alimentos: un día de un pedido de Alimentos, con solo
 * los platillos de ese día. Cada día avanza por su lado en Operaciones.
 */
export interface EntregaAlimentos {
  pedidoId: string
  folio: number
  /** `2026-12-19`. */
  fecha: string
  horario: string
  clienteNombre: string | null
  direccion: string
  lat: number | null
  lng: number | null
  referencia: string | null
  recibe: string | null
  estado: EstadoAlimentos
  /** El paso que toca; null si ya se entregó. */
  siguiente: EstadoAlimentos | null
  /** Lo que suman los platillos del día, calculado por la API. */
  importe: number
  creadoEn: string
  items: {
    productoId: string
    nombre: string
    cantidad: number
    importe: number
    instrucciones: string | null
  }[]
}

/** Tasa de IVA de un producto en la factura: alimentos básicos al 0 %, lo demás al 16 %. */
export type TasaIva = 'CERO' | 'DIECISEIS'

/** Una clave del catálogo c_ClaveProdServ del SAT (`GET /admin/sat/productos-servicios`). */
export interface ClaveProdServSat {
  clave: string
  descripcion: string
  /** «Palabras similares» del SAT: por ellas también se encuentra. */
  similares: string
}

/** Una clave del catálogo c_ClaveUnidad del SAT (`GET /admin/sat/unidades`). */
export interface ClaveUnidadSat {
  clave: string
  nombre: string
  simbolo: string
}

/** Una lista de precio por volumen: desde `piso` piezas, cada una a `precio`. */
export interface Escalon {
  piso: number
  precio: number
}

export interface CategoriaConProductos {
  categoria: string
  productos: Producto[]
}

// ------------------------------------------------------------------
// Centro de Asociados (specs/05-centro-de-asociados.md)
// ------------------------------------------------------------------

export type TipoGanancia = 'PORCENTAJE' | 'MONTO'
export type BaseCalculo =
  | 'IMPORTE_OPERACION'
  | 'PRECIO_VENTA'
  | 'COSTO_BASE'
  | 'IMPORTE_DEPOSITADO'
export type UnidadCalculo =
  | 'OPERACION'
  | 'UNIDAD_ENTREGADA'
  | 'PEDIDO'
  | 'ENTREGA_COMPLETADA'
  | 'TRAMITE'

export interface CategoriaPlataforma {
  clave: string
  nombre: string
  orden: number
  /** Sus productos se dan de alta en Productos, no en el Centro de Asociados. */
  enTienda: boolean
  requiereInventario: boolean
  permiteAsignacion: boolean
  requiereFondeo: boolean
  modeloPorDefecto: string | null
  activa: boolean
  totalProductos: number
}

export interface ModeloFinanciero {
  clave: string
  nombre: string
  descripcion: string
}

/** Cuánto gana el asociado y cuánto le cobra la plataforma por un producto. */
export interface GananciaAsociado {
  tipo: TipoGanancia
  valor: number
  /** Solo con PORCENTAJE. */
  base: BaseCalculo | null
  unidad: UnidadCalculo
  modelo: string
  comisionPlataforma: { tipo: TipoGanancia; valor: number } | null
}

export interface VersionGanancia extends GananciaAsociado {
  version: number
  vigenteDesde: string
  /** `null` = es la vigente. */
  vigenteHasta: string | null
  creadoPor: string
}

export interface ProductoAsociados {
  id: string
  nombre: string
  descripcion: string | null
  categoria: { clave: string; nombre: string }
  familia: string
  enTienda: boolean
  precioVenta: number
  costoBase: number
  /** `null` = sin configurar: no se ofrece a los asociados. */
  ganancia: GananciaAsociado | null
  requiereInventario: boolean
  permiteAsignacion: boolean
  requiereFondeo: boolean
  activo: boolean
}

/** Una familia del catálogo, tal como la administra el negocio. */
export interface CategoriaAdmin {
  id: string
  nombre: string
  totalProductos: number
  /** Orden en la Tienda: 1 va primero, 99 es «sin priorizar». */
  prioridad: number
}

/** Producto del catálogo ordenado, con lo que este cliente ha hecho con él. */
export interface ProductoRecomendado extends Producto {
  /** Venía en su último pedido: su fila del carrusel arranca centrada en él. */
  ultimoComprado: boolean
  /** En cuántos de sus pedidos ha aparecido. 0 para un visitante. */
  vecesComprado: number
}

/** Una fila de la Tienda. */
export interface FamiliaRecomendada {
  categoria: string
  prioridad: number
  /** La familia estaba en su último pedido: sube al bloque de arriba. */
  enUltimoPedido: boolean
  productos: ProductoRecomendado[]
}

/** Respuesta de `GET /productos/recomendados`. El token es opcional. */
export interface CatalogoRecomendado {
  familias: FamiliaRecomendada[]
  /** El orden salió del historial de quien pregunta, no del catálogo plano. */
  personalizado: boolean
  /**
   * Si un pedido descuenta existencias. La Tienda solo topa la cantidad al
   * saldo cuando está encendido: apagado, todos los productos están en cero.
   * Viendo una tienda va siempre encendido.
   */
  controlInventario: boolean
  /**
   * De qué tienda son las existencias (`aptInventario`, `agotado`): la de
   * `?tiendaId=` si sigue activa. `null` = bodega, la que surte a domicilio.
   */
  tiendaId: string | null
}

/** Un producto visto desde el mostrador: lo que su tienda puede vender de él. */
export interface ProductoPdv extends ProductoRecomendado {
  /** Tope de piezas. En cero el producto ya viaja con `agotado`. */
  enTienda: number
}

/**
 * Respuesta de `GET /admin/pdv/clientes/:id/catalogo`: el catálogo de la
 * Tienda, pero `agotado` y `enTienda` salen del inventario de esa tienda.
 */
export type CatalogoPdv = Omit<CatalogoRecomendado, 'familias'> & {
  /**
   * La tienda vende sin inventario: `enTienda` deja de ser tope y lo que
   * falte se queda debiendo. Lo que ella deshabilitó sigue saliendo agotado.
   */
  ventaSinInventario: boolean
  familias: (Omit<FamiliaRecomendada, 'productos'> & { productos: ProductoPdv[] })[]
}

// ------------------------------------------------------------------
// Carrito y pedido
// ------------------------------------------------------------------

/** Lo que el carrito manda a la API: nunca precios, solo id y cantidad. */
export interface LineaCarrito {
  productoId: string
  cantidad: number
}

/**
 * Una línea del carrito tal como la valoró la API, con su precio escalonado
 * (HU-08 y HU-10). La interfaz no conoce las listas de precio: solo pinta.
 */
export interface LineaCalculada {
  productoId: string
  /** Precio por pieza con la cantidad de la línea. */
  precioUnitario: number
  cantidad: number
  importe: number
  /** El producto se agotó después de meterlo al carrito. */
  agotado: boolean
  /** Precio de la lista anterior, tachado. `null` en la primera lista. */
  precioLista: number | null
  /** «Ahorras», frente al precio de venta. */
  ahorro: number
  /** «Te faltan N». `null` cuando no toca ofrecerlo. */
  upsell: { faltan: number; precioSiguiente: number; ahorro: number } | null
}

export interface ItemPrevisualizado extends LineaCalculada {
  nombre: string
  unidad: string
}

/** Lo que le falta al carrito para ganar algo más. */
export interface MetasCarrito {
  /** Lo que falta para el envío gratis. `null` si ya lo tiene. */
  faltaEnvioGratis: number | null
  /** Lo que falta para activar el cashback; solo desde el 80 % del mínimo. */
  faltaCashback: number | null
  /** Hay productos, pero ninguno participa en el cashback. */
  sinCashback: boolean
}

/** Cómo se cobra lo que queda tras el cupón y la billetera. */
export type MetodoPago = 'EFECTIVO' | 'TRANSFERENCIA'

/** Recoger en tienda no paga envío. */
export type MetodoEntrega = 'DOMICILIO' | 'TIENDA'

/** Lo que decidió Finanzas sobre el dinero. Nace en `PAGO_PENDIENTE`. */
export type EstadoPago =
  'PAGO_PENDIENTE' | 'RETENER' | 'CREDITO' | 'REEMBOLSADO' | 'PAGADO' | 'CANCELADO'

/** Dónde está físicamente la mercancía. Cancelar vive en el eje de pago. */
export type EstadoPedido =
  | 'CONFIRMADO'
  | 'EN_PREPARACION'
  | 'PREPARADO'
  | 'LISTO_PARA_ENTREGA'
  | 'RECOLECTADO'
  | 'EN_RUTA'
  | 'ENTREGADO'
  /** Mostrador que vende sin inventario: se llevó lo que había y lo demás se le debe. */
  | 'PENDIENTE_ENTREGA'

/** Por qué el pago elegido no deja confirmar. */
export interface ErrorPago {
  codigo:
    | 'METODO_REQUERIDO'
    | 'PAGO_CON_REQUERIDO'
    | 'PAGO_INSUFICIENTE'
    | 'BILLETERA_INSUFICIENTE'
    | 'BILLETERA_EXCEDE_TOTAL'
  mensaje: string
}

/** Respuesta de `POST /carrito/previsualizar`. */
export interface PrevisualizacionCarrito {
  items: ItemPrevisualizado[]
  subtotal: number
  envio: number
  recargoFuera: number
  descuento: number
  total: number
  /** Saldo de billetera aplicado. */
  billetera: number
  /** Lo que se cobra en efectivo o por transferencia. */
  aPagar: number
  /** Cashback base, sin el ×2 de la billetera (HU-12). */
  cashbackEstimado: number
  /** Lo que se acreditaría en la billetera: la base por el multiplicador. */
  cashbackBilletera: number
  cupon: { codigo: string; descripcion: string } | null
  pago: {
    /** 0 si no tiene billetera: el bloque no se pinta. */
    saldoBilletera: number
    metodo: MetodoPago | null
    pagoCon: number | null
    cambio: number | null
    /** Lo que le falta al efectivo para cubrir el pedido; `null` si alcanza o no se dijo. */
    falta: number | null
    errorPago: ErrorPago | null
    errorBilletera: ErrorPago | null
  }
  metodoEntrega: MetodoEntrega
  dentroDeHorario: boolean
  /** false si el carrito no se puede confirmar tal y como está. No mira el pago. */
  puedePedir: boolean
  metas: MetasCarrito
  avisos: string[]
}

/**
 * Respuesta de `POST /carrito/subtotal`.
 *
 * Lo que suman los productos, sin envío ni recargo ni cupón, con lo que le
 * falta al carrito y el cashback que dejaría. Es lo que pinta la barra de
 * compra de la Tienda, y lo calcula la API también para el visitante sin
 * sesión: aquí no se suman precios a mano.
 */
export interface SubtotalCarrito {
  /** Con nombre y unidad: el widget «Mi carrito» los pinta también al visitante. */
  items: ItemPrevisualizado[]
  subtotal: number
  /** Con el % del nivel de entrada: el visitante todavía no tiene nivel. */
  cashbackEstimado: number
  /** `null` con el carrito vacío. */
  metas: MetasCarrito | null
  avisos: string[]
}

/**
 * Dirección de entrega de UN pedido (épica «Dirección de entrega»).
 *
 * No es la del perfil: parte de ella, pero lo que se edita aquí vive en el
 * borrador del pedido y viaja como copia en `POST /pedidos`. Los textos nunca
 * son `null` para que el formulario los enlace sin conversiones.
 */
export interface DireccionEntrega {
  quienRecibe: string
  telefono: string
  calle: string
  colonia: string
  cp: string
  ciudad: string
  estado: string
  referencias: string
  lat: number | null
  lng: number | null
}

/** Borrador del checkout que se respalda junto al carrito. */
export interface BorradorEntrega {
  metodoEntrega: MetodoEntrega | null
  /** `null`: no la ha tocado y el checkout parte del perfil. */
  direccion: DireccionEntrega | null
}

/** Respuesta de `GET /perfil/carrito` y `PUT /perfil/carrito`. */
export interface CarritoGuardado {
  items: LineaCarrito[]
  actualizadoEn: string | null
  entrega: BorradorEntrega | null
}

/** Respuesta de `GET /pedidos/ultimo`. `null` si todavía no ha comprado. */
export interface UltimoPedido {
  folio: string
  creadoEn: string
  /** Snapshot de la dirección a la que se entregó aquel pedido. */
  direccion: Record<string, unknown> | null
  items: {
    productoId: string
    nombre: string
    unidad: string
    cantidad: number
    /** Lo que cuesta hoy, no lo que costó entonces. */
    precioUnitario: number
    importe: number
    precioAnterior: number
    disponible: boolean
  }[]
  subtotal: number
  avisos: string[]
}

/** Respuesta de `POST /carrito/validar-cupon`. Un rechazo también es 200. */
export type ResultadoCupon =
  | {
      valido: true
      cuponId: string
      codigo: string
      titulo: string
      subtotal: number
      descuento: number
    }
  | { valido: false; motivo: string; mensaje: string; subtotal: number }

export interface ItemPedido {
  /** El renglón del pedido: Finanzas le cambia el precio por aquí. */
  id: string
  productoId: string
  nombre: string
  categoria: string
  unidad: string
  precioUnitario: number
  /** El precio con que se vendió, si Finanzas le puso otro; `null` si no. */
  precioOriginal: number | null
  cantidad: number
  importe: number
  /** «Instrucciones especiales» de un platillo de Alimentos; `null` si no hay. */
  instrucciones: string | null
}

/** Un abono a un pedido a crédito. */
export interface AbonoPedido {
  id: string
  monto: number
  metodo: MetodoPago
  /** Lo recibió el repartidor al entregar. */
  enPuerta: boolean
  creadoEn: string
}

export interface Pedido {
  id: string
  folio: string
  clienteId: string
  clienteNombre?: string
  /** Teléfono con el que se registró. Solo en las pantallas del personal. */
  clienteTelefono?: string
  subtotal: number
  envio: number
  recargoFuera: number
  descuento: number
  total: number
  cashbackGenerado: number
  /** `false` hasta que el pago queda `PAGADO`: todavía no está en la billetera. */
  cashbackAcreditado: boolean
  estado: EstadoPedido
  /**
   * Si el cliente (o la tienda donde se recoge) todavía puede cancelarlo. Lo
   * decide la API: sigue en bodega y no entró dinero que haya que reembolsar.
   */
  cancelable: boolean
  /**
   * Si el cliente ya puede pedir su factura: pagado y sin CFDI. Lo
   * decide la API, igual que `cancelable`.
   */
  facturable: boolean
  /** Forma de pago con la que «Facturar» llega elegida: la del método del pedido. */
  formaPagoFactura: string
  /** El cliente marcó «Requiero factura» en el carrito. */
  requiereFactura: boolean
  /** Su CFDI, si ya se timbró. */
  factura: FacturaDePedido | null
  pago: {
    metodo: MetodoPago
    estado: EstadoPago
    billetera: number
    aPagar: number
    pagoCon: number | null
    cambio: number | null
    /** Concepto de la transferencia: el folio. */
    referencia: string
    /** Cuenta por cobrar con saldo: se cobra desde CXC, no marcándolo Pagado. */
    enCxc: boolean
    /** Lo que ya abonó: en la puerta al entregarse a crédito, o después desde CXC. */
    abonos: AbonoPedido[]
    /** La suma de los abonos. */
    abonado: number
    /** Lo que falta por pagar. Cero si ya está pagado, reembolsado o cancelado. */
    saldo: number
  }
  metodoEntrega: MetodoEntrega
  /**
   * La tienda donde se recoge, si es un pedido de la app para recoger. `null`
   * a domicilio, en los de mostrador y en los que surte bodega.
   */
  tienda: TiendaParaRecoger | null
  /**
   * Por dónde entró la venta, listo para pintarse: el nombre de la tienda que
   * lo capturó o donde se recoge; «Ruta» o «App» si no pasó por ninguna.
   */
  canal: string
  /**
   * La tienda que lo surte y lo entrega (la de su mostrador o donde se
   * recoge); `null` si lo surte bodega. Operaciones no lo mueve: lo hace ella.
   */
  deTienda: { id: string; nombre: string } | null
  /** Lo surte y entrega un asociado: se sigue desde el Centro de Asociados. */
  surteAsociado: boolean
  /** Copia de la dirección del pedido; `null` si se recoge en tienda. */
  direccion: Record<string, unknown> | null
  /**
   * Un día de un pedido de Alimentos Preparados: el folio corto de su orden
   * («A-2» en WhatsApp), el día (`2026-12-22`) y el rango de entrega. `null` en
   * los demás pedidos.
   */
  alimentos: { folio: number; fecha: string; horario: string } | null
  cupon: { code: string; titulo: string } | null
  items: ItemPedido[]
  /** Se confirmó en la caja sin que la tienda tuviera todo. */
  vendidoSinInventario: boolean
  /** Lo que la tienda le quedó debiendo al entregarlo. Vacío si no debe nada. */
  pendientes: PendienteDePedido[]
  creadoEn: string
}

/** Piezas cobradas que la tienda no tenía y le debe al cliente. */
export interface PendienteDePedido {
  productoId: string
  nombre: string
  unidad: string
  cantidad: number
}

/**
 * Quién timbró. `SIMULADO` corre mientras la API no tiene llaves de
 * factura.com: el folio es inventado y el documento no vale ante el SAT.
 */
export type ModoTimbrado = 'SIMULADO' | 'FACTURA_COM'

export interface FacturaDePedido {
  /** Folio fiscal. */
  uuid: string
  modo: ModoTimbrado
  timbradaEn: string
  /** `A1127`: serie y folio del CFDI, no el número de pedido. */
  serieFolio: string
  /** RFC del receptor: con el folio nombra los archivos (`F33-XAXX010101000.pdf`). */
  rfc: string
}

/** Lo que pide el CFDI 4.0 del receptor, como viene en su constancia fiscal. */
export interface DatosFiscales {
  rfc: string
  razonSocial: string
  regimenFiscal: string
  usoCfdi: string
  cpFiscal: string
  email: string | null
}

export interface RegimenFiscal {
  clave: string
  nombre: string
  /** El RFC de 12 caracteres es de persona moral; el de 13, de física. */
  personas: ('FISICA' | 'MORAL')[]
}

/** `GET /perfil/datos-fiscales`: lo guardado y los catálogos del formulario. */
export interface DatosFiscalesRespuesta {
  datos: DatosFiscales | null
  /** El correo del perfil, para pre-llenar cuando aún no hay datos guardados. */
  emailSugerido: string | null
  regimenes: RegimenFiscal[]
  usos: { clave: string; nombre: string }[]
  /** c_FormaPago del SAT, sin «99 Por definir» (no vale en una factura ya pagada). */
  formasPago: { clave: string; descripcion: string }[]
  /** c_Periodicidad y c_Meses, para facturar a PÚBLICO EN GENERAL. El punto de venta no los trae. */
  periodicidades?: OpcionSat[]
  meses?: OpcionSat[]
  modo: ModoTimbrado
}

/** Un concepto del CFDI tal como se mandaría a timbrar. */
export interface ConceptoVistaFactura {
  descripcion: string
  claveProdServ: string
  claveUnidad: string
  unidad: string
  cantidad: number
  /** Sin IVA, con los seis decimales que admite el SAT. */
  valorUnitario: string
  importe: number
  descuento: number
  tasaIva: TasaIva
  iva: number
  retencionIsr: number
}

/** `POST /pedidos/:id/factura/vista-previa`: el CFDI armado, sin timbrar. */
export interface VistaFactura {
  modo: ModoTimbrado
  /** La razón social que emite (Configuración → Fiscal). */
  emisor: { rfc: string | null; nombre: string | null; regimen: string | null; cp: string | null }
  receptor: DatosFiscales
  /** El periodo que cubre: solo a PÚBLICO EN GENERAL (CFDI40130); si no, null. */
  informacionGlobal?: { periodicidad: string; meses: string; anio: number } | null
  formaPago: string
  metodoPago: 'PUE'
  conceptos: ConceptoVistaFactura[]
  subtotal: number
  descuento: number
  iva: number
  /** ISR retenido (RESICO que factura a una persona moral); si no, cero. */
  retencionIsr: number
  total: number
}

/** Por qué no se puede dar el siguiente paso. El `codigo` es el mismo del 409. */
export interface BloqueoPaso {
  codigo:
    | 'TRANSICION_INVALIDA'
    | 'SOLO_A_DOMICILIO'
    | 'SOLO_EN_TIENDA'
    | 'PEDIDO_CANCELADO'
    | 'PAGO_RETENIDO'
    | 'PAGO_NO_LIBERADO'
    /** Transferencia sin Pagado ni Crédito: no se entrega. El efectivo se cobra en la puerta. */
    | 'PAGO_NO_CUBIERTO'
    /** Lo surte una tienda desde su PDV: en Operaciones sale con candado. */
    | 'PEDIDO_DE_TIENDA'
    /** Lo surte un asociado desde su panel. */
    | 'PEDIDO_DE_ASOCIADO'
  mensaje: string
}

/** Lo calcula la API: la pantalla solo enciende el botón o enseña el bloqueo. */
export interface PasoPendiente {
  /** `null` cuando ya no le queda ningún paso. */
  siguiente: EstadoPedido | null
  /** A quién le toca darlo. */
  seccion: 'operaciones' | 'rutas' | null
  bloqueo: BloqueoPaso | null
}

/** Pedido de una pantalla de trabajo (Operaciones, Rutas…). */
export interface PedidoEnPantalla extends Pedido {
  paso: PasoPendiente
  /**
   * Si el dinero ya permite entregarlo (Pagado, Crédito, o efectivo que se
   * cobra en la puerta). Lo calcula la API con la misma regla del candado.
   */
  pagoCubierto: boolean
}

/** `pendientes`: sin entregar ni cancelar, de todos los canales (lo que aparta inventario). */
export type FiltroOperaciones = 'activos' | 'en-ruta' | 'entregados' | 'cancelados' | 'pendientes'

/** Respuesta de `GET /admin/operaciones/pedidos`. */
export interface ListadoOperaciones {
  pedidos: PedidoEnPantalla[]
  conteos: Record<FiltroOperaciones, number>
}

/** Por qué Finanzas no puede dejar el pedido en ese estatus. */
export interface BloqueoPago {
  codigo:
    | 'PAGO_TERMINAL'
    | 'MERCANCIA_FUERA'
    | 'PEDIDO_EN_CXC'
    | 'MISMO_ESTADO'
    | 'PAGO_RECIBIDO'
    | 'EN_CAMINO'
    | 'YA_FACTURADO'
  mensaje: string
}

/** Uno de los siete botones de Finanzas, con su candado ya resuelto por la API. */
export interface BotonPago {
  estado: EstadoPago
  titulo: string
  /** El que tiene ahora: se pinta apagado, pero no es un error. */
  actual: boolean
  bloqueo: BloqueoPago | null
}

/** Pedido de la pantalla de Finanzas. */
export interface PedidoEnFinanzas extends Pedido {
  botones: BotonPago[]
  /** Si se le puede cambiar el precio a sus productos (`null`) o por qué no. */
  bloqueoPrecio: BloqueoPago | null
}

export type FiltroFinanzas = 'por-decidir' | 'credito' | 'pagados' | 'cancelados' | 'todos'

/** Respuesta de `GET /admin/finanzas/pedidos`. */
export interface ListadoFinanzas {
  pedidos: PedidoEnFinanzas[]
  conteos: Record<FiltroFinanzas, number>
}

// ------------------------------------------------------------------
// Rutas: la jornada del repartidor, el camión y el corte
// ------------------------------------------------------------------

/** Por qué el cliente no se quedó con la mercancía. Catálogo cerrado de la API. */
export type MotivoDevolucion = 'NO_LO_QUISO' | 'DANADO' | 'SIN_QUIEN_RECIBA' | 'PRECIO_EQUIVOCADO'

/** La jornada del repartidor. `null` hasta que crea su primera entrega del día. */
export interface Jornada {
  id: string
  iniciadaEn: string
  /** Solo en jornadas finalizadas enteras, de antes de finalizar por entrega. */
  finalizadaEn: string | null
  /** Piezas que siguen arriba del camión. Cero no significa que ya pueda liquidar. */
  piezasEnCamion: number
}

/**
 * Un renglón del camión. No es el renglón del pedido: el pedido dice lo que se
 * compró y esto lo que subió, con el id que hay que mandar al entregar.
 */
export interface RenglonDeCarga {
  pedidoItemId: string
  productoId: string
  nombre: string
  unidad: string
  cantidadCargada: number
  cantidadEntregada: number
  cantidadDevuelta: number
  precioUnitario: number
  /** Re-cotizado al volumen que aceptó el cliente; `null` si manda el de arriba. */
  precioEntregado: number | null
  motivoDevolucion: MotivoDevolucion | null
  /** `false` cuando el corte ya lo descargó: es un intento anterior. */
  enCamion: boolean
}

/** La evidencia de la entrega que cerró el pedido. La foto se pide aparte, por su id. */
export interface EvidenciaEntrega {
  fotoId: string | null
  lat: number | null
  lng: number | null
  creadoEn: string
  /** Quién lo entregó. */
  repartidorNombre: string
}

/** El pedido con lo que de él va —o fue— en el camión. */
export interface PedidoEnRuta extends PedidoEnPantalla {
  carga: RenglonDeCarga[]
  /** `null` mientras no se haya entregado. */
  evidencia: EvidenciaEntrega | null
  /** La entrega en la que va o fue; `null` en bodega. */
  entrega: { id: string; numero: number; nombre: string | null } | null
}

/** Una entrega (viaje) del repartidor, con lo que lleva contado por la API. */
export interface EntregaRuta {
  id: string
  /** Folio de reparto (`REP000123`): lo que la identifica fuera de su jornada. */
  folio: string
  numero: number
  nombre: string | null
  creadoEn: string
  pedidos: number
  /** Arriba del camión, sin salir todavía. */
  recolectados: number
  enRuta: number
  entregados: number
  /** `null` hasta pulsar «Iniciar entrega» dentro de ella: crearla no la arranca. */
  iniciadaEn: string | null
  /** «Finalizar entrega»: ya no sale nada más en ella hasta reanudarla. */
  finalizadaEn: string | null
  /** Ya tiene su corte: se consulta, no se mueve. */
  cortada: boolean
  /**
   * Finanzas rechazó su devolución y la liquidación se deshizo: el motivo y
   * cuándo. `null` si nunca pasó o si ya se volvió a liquidar.
   */
  rechazoDevolucion: { motivo: string; en: string } | null
}

/** Respuesta de `GET /admin/rutas/entregas/:id`. */
export interface DetalleEntregaRuta {
  jornada: Jornada | null
  entrega: EntregaRuta
  /** `false` si ya se cortó (ella o su jornada): se consulta, no se carga. */
  abierta: boolean
  pedidos: PedidoEnRuta[]
  /** Lo que espera en bodega, para subirlo a esta entrega. */
  disponibles: PedidoEnRuta[]
}

export type FiltroRutas = 'disponibles' | 'en-camion' | 'entregados'

/** Respuesta de `GET /admin/rutas`: la jornada y los pedidos, de un viaje. */
export interface TableroRutas {
  jornada: Jornada | null
  /** Las entregas de la jornada viva. */
  entregas: EntregaRuta[]
  pedidos: PedidoEnRuta[]
  conteos: Record<FiltroRutas, number>
}

/** Cómo acabó el intento de entrega, según lo contó la API. */
export interface ResumenEntrega {
  piezasEntregadas: number
  /** Lo que el cliente no aceptó. Sigue en el camión hasta el corte. */
  piezasDevueltas: number
  /** Lo que se cobra por lo que quedó en casa del cliente. **No es el total.** */
  importeEntregado: number
  parcial: boolean
}

/**
 * Respuesta de `POST pedidos/:id/entregar/previsualizar`: la cuenta de la hoja
 * mientras se cuenta. Sale de las mismas funciones que el corte.
 */
export interface PrevisualizacionEntrega {
  renglones: {
    pedidoItemId: string
    cantidadEntregada: number
    /** El unitario que toca por lo aceptado: el del pedido o el re-cotizado. */
    precio: number
    importe: number
  }[]
  productos: number
  envio: number
  recargoFuera: number
  descuento: number
  billetera: number
  cobraEnEfectivo: boolean
  /** El efectivo que se cobra en la puerta. */
  aCobrar: number
  /** `null` mientras el pago recibido no cubra el cobro. */
  cambio: number | null
  cubre: boolean
  /**
   * Lo que el pedido a crédito queda debiendo: el tope del abono opcional en
   * la puerta. `null` si no es a crédito.
   */
  saldoCredito: number | null
}

/** Respuesta de `POST pedidos/:id/entregar` y de `no-entregar`. */
export interface ResultadoEntrega {
  pedido: PedidoEnRuta
  entrega: ResumenEntrega
}

/** Un pedido dentro del corte: lo que trae de él y lo que regresa. */
export interface PedidoDelCorte {
  id: string
  folio: string
  clienteNombre: string
  estado: EstadoPedido
  estadoPago: EstadoPago
  metodoPago: MetodoPago
  /** Regresa a bodega: cancelado, o se quedó en el camión. */
  devolucion: boolean
  /** Nació de «Generar pedido x faltante» en esta liquidación. */
  porFaltante: boolean
  /** Efectivo que trae por este pedido. Cero en transferencia o crédito. */
  efectivo: number
  devueltas: number
  /** Lo aceptado en una entrega (sin los renglones en cero); lo cargado en una devolución. */
  productos: { nombre: string; unidad: string; cantidad: number }[]
}

/** Lo que baja del camión por producto. `cargado − entregado = devolucion`, siempre. */
export interface ConteoDeProducto {
  productoId: string
  nombre: string
  unidad: string
  cargado: number
  entregado: number
  devolucion: number
}

/** Respuesta de `GET /admin/rutas/entregas/:id/indicadores`: el encabezado de esa entrega. */
export interface IndicadoresRuta {
  pedidos: number
  entregados: number
  devoluciones: number
  /** Sale de lo entregado, no del total de los pedidos. */
  efectivoEsperado: number
}

/** Una entrega del historial del repartidor, con su corte si ya lo tiene. */
export interface EntregaEnHistorial {
  id: string
  /** Folio de reparto (`REP000123`). */
  folio: string
  numero: number
  nombre: string | null
  creadoEn: string
  iniciadaEn: string | null
  finalizadaEn: string | null
  /** Los que salieron en ella, incluidos los que regresaron a bodega. */
  pedidos: number
  corte: Corte | null
}

/** Cómo acabó un pedido en una entrega concreta, que no es su estado de hoy. */
export type ResultadoDelIntento =
  'ENTREGADO' | 'PARCIAL' | 'EN_CAMION' | 'EN_RUTA' | 'DEVUELTO' | 'CANCELADO'

export interface PedidoEnHistorial {
  id: string
  folio: string
  clienteNombre: string
  total: number
  metodoPago: MetodoPago
  estadoPago: EstadoPago
  /** Nació de «Generar pedido x faltante»: no subió al camión. */
  porFaltante: boolean
  resultado: ResultadoDelIntento
  renglones: {
    nombre: string
    unidad: string
    cantidad: number
    /** `null` mientras el pedido no cierra: no es cero. */
    recibido: number | null
    motivo: MotivoDevolucion | null
  }[]
}

/** Respuesta de `GET /admin/rutas/entregas/:id/historial`. */
export interface DetalleHistorial {
  pedidos: PedidoEnHistorial[]
  conteo: ConteoDeProducto[]
}

/** Respuesta de `GET /admin/rutas/entregas/:id/corte`: lo que el sistema dice que trae. */
export interface ResumenCorte {
  montoCalculado: number
  pedidos: PedidoDelCorte[]
  piezasQueRegresan: number
  /** Pedidos que no se entregaron y vuelven a bodega para salir otro día. */
  pedidosQueRegresan: number
  /**
   * Es la última entrega de la jornada que faltaba por liquidar. La jornada no
   * se cierra aquí, sino cuando Finanzas acepta su devolución.
   */
  cierraJornada: boolean
  /** Lo que baja del camión por producto: cargado, entregado y devolución. */
  conteo: ConteoDeProducto[]
  /**
   * Por qué Finanzas rechazó la devolución la última vez que se liquidó esta
   * entrega, o `null`. Es lo que el repartidor tiene que corregir.
   */
  rechazoDevolucion: string | null
}

export type EstadoCorte = 'LIQUIDADO' | 'ACEPTADO' | 'CERRADO'

export interface Corte {
  id: string
  repartidorId: string
  repartidorNombre: string
  cerradoEn: string
  montoCalculado: number
  montoDeclarado: number
  montoRecibido: number | null
  /** Declarado menos calculado: negativo es faltante. */
  diferencia: number
  /**
   * El adeudo del repartidor: lo calculado menos el dinero aceptado y los
   * abonos aceptados. Cero mientras Finanzas no acepte el dinero.
   */
  saldoPendiente: number
  /** Cuándo se aceptó el dinero de la liquidación, y quién. */
  recibidoEn: string | null
  recibidoPorNombre: string | null
  /** «Aceptar devolución»: cuándo bajó la mercancía del camión, y quién la vio. */
  devolucionAceptadaEn: string | null
  devolucionAceptadaPorNombre: string | null
  /** «Entrega aceptada». */
  entregaAceptadaEn: string | null
  entregaAceptadaPorNombre: string | null
  /**
   * Lo que «Aceptar dinero» aceptaría ahora: lo declarado si el dinero de la
   * liquidación sigue sin aceptar, el abono pendiente si lo hay, o `null` si no
   * hay dinero esperando.
   */
  dineroPorAceptar: number | null
  estado: EstadoCorte
  notas: string | null
  /**
   * La entrega que liquida, con su folio de reparto. `null` en los cortes de
   * jornada entera de antes, que no tienen entrega propia ni por tanto folio.
   */
  entrega: { id: string; folio: string; numero: number; nombre: string | null } | null
  /**
   * La ruta de cobranza que liquida, con lo cobrado por forma de pago: el
   * efectivo es lo calculado; la transferencia no la trae el cobrador. `null`
   * en los cortes de reparto.
   */
  rutaCxc: {
    id: string
    folio: string
    nombre: string | null
    cobrado: number
    efectivo: number
    transferencia: number
  } | null
  abonos: AbonoDelCorte[]
  pedidos: number
}

/** Un dinero que el repartidor entrega después de la liquidación, contra su adeudo. */
export interface AbonoDelCorte {
  id: string
  monto: number
  registradoPorNombre: string
  nota: string | null
  creadoEn: string
  /** `null` mientras Finanzas no lo acepte: aún no cuenta contra el adeudo. */
  aceptadoEn: string | null
}

/** Las pestañas de Cortes en Finanzas: una por estatus, para los de ruta y los de caja. */
export type FiltroCortes = 'por-aceptar' | 'con-adeudo' | 'cerrados'

/** Respuesta de `GET /admin/finanzas/cortes`. */
export interface ListadoCortes {
  cortes: Corte[]
  conteos: Record<FiltroCortes, number>
}

/** Respuesta de `GET /admin/finanzas/cortes/:id`: el corte con lo que salió y lo que baja. */
export interface DetalleCorte extends DetalleHistorial {
  corte: Corte
  /** Los abonos de su ruta de cobranza, para cotejarlos. Vacío en un reparto. */
  cobrosCxc: {
    pedidoFolio: string
    clienteNombre: string
    monto: number
    metodo: MetodoPago
    creadoEn: string
  }[]
}

// ------------------------------------------------------------------
// Rutas CXC (rutas de cobranza)
// ------------------------------------------------------------------

/** Una ruta de cobranza en la lista de Rutas. */
export interface RutaCxc {
  id: string
  /** Folio de cobranza (`RCX000123`). */
  folio: string
  nombre: string | null
  responsable: { id: string; nombre: string }
  creadoEn: string
  /** `null` mientras viva. Cerrada se consulta, no se mueve. */
  cerradaEn: string | null
  corteId: string | null
  /** Los que siguen por cobrar en ella. */
  porCobrar: number
  /** Lo abonado en ella, sumado por la API. */
  cobrado: number
}

export type FiltroRutasCxc = 'abiertas' | 'cerradas'

/** Cómo va un pedido dentro de su ruta. */
export type EstadoEnRutaCxc = 'POR_COBRAR' | 'COBRADO' | 'PAGADO_EN_TIENDA' | 'NO_COBRADO'

/** Una cuenta por cobrar como la ve el cobrador. */
export interface PedidoCobranza {
  id: string
  folio: string
  clienteNombre: string
  clienteTelefono: string
  direccion: Record<string, unknown> | null
  cxcDesde: string | null
  total: number
  pagadoConBilletera: number
  /** Todo lo pagado, en la ruta o fuera de ella. */
  pagado: number
  /** Lo que debe ahora: es el tope del abono. */
  saldo: number
  /** Solo en los de la ruta. */
  estado: EstadoEnRutaCxc | null
  /** Solo en los de la ruta: lo que se le abonó en ella. */
  abonos: { id: string; monto: number; metodo: MetodoPago; nota: string | null; creadoEn: string }[]
}

/** Respuesta de `GET /admin/rutas/cxc/:id`. */
export interface DetalleRutaCxc {
  ruta: RutaCxc
  /** Si quien pregunta puede registrar abonos y cerrarla. */
  esResponsable: boolean
  pedidos: PedidoCobranza[]
  /** Lo cobrado en la ruta: el efectivo es lo que pide su corte. */
  cuenta: { cobrado: number; efectivo: number; transferencia: number }
  /** Cuentas con saldo que no están en otra ruta viva. Vacío si está cerrada. */
  disponibles: PedidoCobranza[]
  /** El corte que nació al cerrarla; `null` mientras viva. */
  corte: Corte | null
  /** Si el corte es de quien pregunta: solo él corrige lo declarado o entrega lo que debe. */
  cortePropio: boolean
}

// ------------------------------------------------------------------
// Ingresos y cuentas por cobrar (SPEC 04)
// ------------------------------------------------------------------

/**
 * De dónde viene un ingreso: el dinero de un reparto, el pago de una cuenta por
 * cobrar o el efectivo de un corte de caja del punto de venta.
 */
export type ConceptoIngreso = 'ENTREGA' | 'CXC' | 'PDV'

/**
 * Lo que entró en todo el cierre de un turno, por forma de pago, como en la
 * tabla de Turnos del PDV. El efectivo es el que Finanzas aceptó.
 */
export interface CierreIngreso {
  /** Pedidos cobrados en el turno. */
  pedidos: number
  efectivo: number
  transferencia: number
  billetera: number
  /** Los que salieron a crédito y lo que quedó a deber: no suma al monto ni al total. */
  aCredito: number
  credito: number
  /** Cobrados más a crédito, y lo que suman las cuatro formas de pago. */
  vendidos: number
  totalVendido: number
}

/** Un renglón del libro de lo que Finanzas aceptó. */
export interface Ingreso {
  id: string
  creadoEn: string
  concepto: ConceptoIngreso
  /** Folio de reparto (ENTREGA), de pedido (CXC) o de turno (PDV). */
  referencia: string
  /** En el corte de caja de un turno, el cierre entero: efectivo, transferencia y billetera. */
  monto: number
  metodo: MetodoPago
  nota: string | null
  /** Quién lo aceptó. */
  registradoPorNombre: string
  /** Solo en el corte de caja de un turno (no en sus abonos): su desglose. */
  cierre: CierreIngreso | null
}

/** Respuesta de `GET /admin/finanzas/ingresos`. */
export interface ListadoIngresos {
  /** El rango que de verdad se consultó (`AAAA-MM-DD`): sin fechas, hoy. */
  desde: string
  hasta: string
  ingresos: Ingreso[]
  /** La suma de **todo** el rango, no solo de los renglones que viajan. */
  total: number
  /** Cuántos hay en el rango. Si pasa de los que viajan, hay que acotar. */
  cuantos: number
}

/** `GET /admin/finanzas/bancos/cuentas`: las cuentas dadas de alta en Configuración. */
export interface CuentaBanco {
  id: string
  banco: string
  numeroCuenta: string
  titular: string
}

/** Un mes de una cuenta en Finanzas → Bancos, sin sus movimientos. */
export interface ResumenPeriodoBancario {
  id: string
  anio: number
  /** 1 a 12. */
  mes: number
  saldoInicial: number
  saldoFinal: number
  movimientos: number
}

/** `GET /admin/finanzas/bancos/cuentas/:id`: los periodos y el mes que toca abrir. */
export interface EstadoCuentaBanco {
  cuenta: CuentaBanco
  /** Del más reciente al más viejo. */
  periodos: ResumenPeriodoBancario[]
  /**
   * El mes que se propone abrir, el que sigue al último. `saldoInicial` en
   * null: es el primer periodo y hay que escribirlo.
   */
  siguiente: { anio: number; mes: number; saldoInicial: number | null }
}

export interface MovimientoBancario {
  id: string
  /** `AAAA-MM-DD`. */
  fecha: string
  factura: string | null
  /** Con signo: lo que sale va en negativo. */
  cantidad: number
  metodo: MetodoPago
  referencia: string | null
  /** La factura global timbrada que lo cubre: con ella se abre su PDF. */
  facturaGlobalId: string | null
}

/** Una opción de un catálogo del SAT (periodicidad, meses, régimen…). */
export interface OpcionSat {
  clave: string
  nombre: string
}

/** `GET /admin/finanzas/bancos/factura-global/datos`: lo que pinta el modal. */
export interface DatosFacturaGlobal {
  /**
   * Con quién se puede emitir, el principal primero. `cpFiscal` es el de su
   * cuenta y pasa al receptor; `null` si no lo tiene (no se puede timbrar).
   */
  emisores: { rfc: string; nombre: string; cpFiscal: string | null }[]
  /** PÚBLICO EN GENERAL: fijo por regla del SAT, se enseña y no se edita. */
  receptor: {
    rfc: string
    razonSocial: string
    regimenFiscal: OpcionSat
    usoCfdi: OpcionSat
    cpFiscal: string
    metodoPago: OpcionSat
  }
  formasPago: { clave: string; descripcion: string }[]
  periodicidades: OpcionSat[]
  meses: OpcionSat[]
  productos: {
    id: string
    nombre: string
    claveProdServ: string
    /** La clave es la genérica 01010101 porque el producto no tiene una en Productos. */
    claveGenerica: boolean
    /** `null`: sin configurar; la API no deja usarlo en la factura. */
    tasaIva: TasaIva | null
  }[]
  modo: ModoTimbrado
}

/** `POST .../factura-global/previsualizar`: los precios que repartió la API. */
export interface VistaFacturaGlobal {
  /** Lo depositado. */
  total: number
  subtotal: number
  iva: number
  /** Subtotal más IVA: el total del CFDI. */
  totalFactura: number
  /** Lo depositado menos el total de la factura; casi siempre cero (-0.01 = un centavo arriba). */
  diferencia: number
  conceptos: {
    productoId: string
    claveProdServ: string
    cantidad: number
    /** Sin IVA, seis decimales. */
    valorUnitario: string
    importe: number
    tasaIva: TasaIva
    iva: number
    total: number
  }[]
  formaPagoSugerida: string
}

export interface FacturaGlobal {
  id: string
  numero: number
  uuid: string
  modo: ModoTimbrado
  /** Lo que quedó en la columna Factura de los movimientos. */
  folioMovimientos: string
  total: number
  timbradaEn: string
}

/** Un mes con facturas de una razón social. */
export interface PeriodoFacturas {
  anio: number
  mes: number
  cantidad: number
}

/**
 * `GET /admin/configuracion/facturas/emisores`: una razón social que ha emitido,
 * con sus meses. `rfc` null agrupa las de antes de que se guardara el emisor.
 */
export interface EmisorConFacturas {
  rfc: string | null
  nombre: string
  periodos: PeriodoFacturas[]
}

/** Lo que se manda en `emisor` para pedir las facturas con `rfc` null. */
export const SIN_EMISOR = 'SIN_EMISOR'

/** `GET /admin/configuracion/facturas?anio&mes&emisor`: un CFDI de pedido o una factura global. */
export interface FacturaEmitida {
  id: string
  tipo: 'PEDIDO' | 'GLOBAL'
  /** «A-1127»; sin folio del proveedor, el del pedido o el consecutivo G12. */
  serieFolio: string
  uuid: string
  rfc: string
  /** Razón social del receptor. */
  nombre: string
  formaPago: { clave: string; nombre: string }
  total: number
  timbradaEn: string
  /** Cuándo se pidió. */
  creadaEn: string
  /** Quién la creó, con su rol (CLIENTE, PDV, FINANZAS…). Null en las de antes de guardarse. */
  creadoPor: { nombre: string; rol: string | null } | null
  /** La razón social que la emitió. Null en las de antes de que hubiera varias. */
  emisor: { rfc: string; nombre: string } | null
  /** Folios de los pedidos que cubre; vacío en la global. */
  pedidos: string[]
  modo: ModoTimbrado
  /** Nombre de sus archivos, sin extensión. */
  archivo: string
}

/** `GET /admin/finanzas/bancos/periodos/:id`: el mes con sus movimientos y su saldo. */
export interface PeriodoBancario {
  id: string
  cuentaId: string
  anio: number
  mes: number
  saldoInicial: number
  /** Si el inicial se escribió al abrir el mes; si no, viene del periodo anterior. */
  saldoInicialEscrito: boolean
  /** El inicial más todos los movimientos, ya sumado por la API. */
  saldo: number
  movimientos: MovimientoBancario[]
}

/** Una cuenta por cobrar: un pedido entregado a crédito, con sus pagos y su saldo. */
export interface PedidoCxc {
  id: string
  folio: string
  clienteNombre: string
  clienteTelefono: string
  /** Desde cuándo es cuenta por cobrar: el día de la entrega. */
  cxcDesde: string
  /** El plazo con que entró a CXC. `null` sin plazo: no vence. */
  diasCredito: number | null
  /** Día en que vence (`AAAA-MM-DD`). `null` sin plazo. */
  vence: string | null
  /**
   * Días de hoy al vencimiento: positivo lo que le queda, 0 el día que vence,
   * negativo los que lleva vencida. `null` sin plazo o ya cobrada.
   */
  diasParaVencer: number | null
  /** El reparto en que se entregó. `null` si se recogió en tienda. */
  repartoFolio: string | null
  estadoPago: EstadoPago
  total: number
  pagadoConBilletera: number
  pagado: number
  /** Lo que falta. Ya calculado: la pantalla no hace cuentas. */
  saldo: number
  productos: {
    nombre: string
    unidad: string
    cantidad: number
    precioUnitario: number
    importe: number
  }[]
  pagos: {
    id: string
    monto: number
    metodo: MetodoPago
    nota: string | null
    registradoPorNombre: string
    creadoEn: string
  }[]
}

export type FiltroCxc = 'con-saldo' | 'cobradas'

/** Respuesta de `GET /admin/finanzas/cxc`. */
export interface ListadoCxc {
  pedidos: PedidoCxc[]
  conteos: Record<FiltroCxc, number>
  /** Lo que se debe entre **todas** las cuentas con saldo, no solo las que viajan. */
  porCobrar: number
}

/** Un renglón de `GET /admin/pedidos/:id/bitacora`. */
export interface RenglonBitacora {
  id: string
  eje: 'PEDIDO' | 'PAGO'
  /** `null` en el renglón con el que nace el pedido. */
  estadoAnterior: string | null
  estadoNuevo: string
  nota: string | null
  actor: 'CLIENTE' | 'PERSONAL' | 'SISTEMA'
  actorNombre: string
  creadoEn: string
}

// ------------------------------------------------------------------
// Recetario (Word 4.4 y 6.4)
// ------------------------------------------------------------------

/** Pestañas que atiende `GET /recetas`. "historial" tiene endpoint propio. */
export type PestanaReceta = 'recetario' | 'mias' | 'comunidad'

export type CategoriaReceta = 'desayuno' | 'comida' | 'cena'

export interface RecetaResumen {
  id: string
  nombre: string
  tiempo: string
  porciones: number
  imagenUrl: string | null
  emoji: string | null
  categorias: string[]
  autorNombre: string
  origin: string
  compartir: boolean
  esPropia: boolean
  guardada: boolean
  calificacionPromedio: number | null
  totalCalificaciones: number
}

export interface RecetaDetalle extends RecetaResumen {
  youtube: string | null
  ingredientes: { nombre: string; cantidad: string }[]
  pasos: string[]
  /** Calificación que dio este cliente, si ya calificó. */
  miCalificacion: number | null
  /** Si ya marcó "¡Listo a comer!" y por tanto puede calificar. */
  puedeCalificar: boolean
}

export interface EntradaHistorial {
  fecha: string
  categoria: string
  recetaId: string
  receta: string
  emoji: string | null
}

/** Cuerpo de `POST /recetas` y `PATCH /recetas/:id`. */
export interface GuardarReceta {
  nombre: string
  tiempo?: string
  porciones?: number
  imagenUrl?: string
  emoji?: string
  youtube?: string
  categorias: CategoriaReceta[]
  ingredientes?: { nombre: string; cantidad?: string }[]
  pasos?: string[]
  compartir?: boolean
}

// ------------------------------------------------------------------
// Cupones del cliente (Word 4.5)
// ------------------------------------------------------------------

/** `GET /cupones` devuelve solo los ACTIVE que no han vencido. */
export interface MiCupon {
  id: string
  code: string
  title: string
  /** Texto largo del cupón. La tarjeta lo pinta bajo el título. */
  description: string | null
  customerMessage: string | null
  discountType: string
  discountValue: number
  minimumOrderAmount: number
  maximumOrderAmount: number | null
  expiresAt: string
  /** `LIFECYCLE` o `CAMPAIGN`. El Home destaca el de ciclo de vida. */
  sourceKind: string
  sourceCode: string
}

// ------------------------------------------------------------------
// Perfil, dirección y cashback (Word 4.7)
// ------------------------------------------------------------------

export interface Direccion {
  calle: string | null
  colonia: string | null
  cp: string | null
  ciudad: string | null
  estado: string | null
  referencias: string | null
  lat: number | null
  lng: number | null
}

export interface Perfil {
  id: string
  nombre: string
  email: string | null
  /** Solo lectura: es la identidad de login. */
  telefono: string
  fechaNacimiento: string | null
  quienRecibe: string | null
  /**
   * Sucursal donde compra: una de las tiendas (`GET /tiendas`). El carrito la
   * propone al recoger en tienda; las campañas segmentan por su nombre.
   */
  tiendaId: string | null
  direccion: Direccion
  notificaciones: boolean
  pedidos: number
  totalGastado: number
  primerPedido: string | null
  ultimoPedido: string | null
  creado: string
}

/** Cuerpo de `PATCH /perfil`. `telefono` no se puede mandar: da 400. */
export interface ActualizarPerfil {
  nombre?: string
  email?: string
  fechaNacimiento?: string
  quienRecibe?: string
  /** `null` quita la sucursal. */
  tiendaId?: string | null
  calle?: string
  colonia?: string
  cp?: string
  ciudad?: string
  estado?: string
  referencias?: string
  lat?: number
  lng?: number
  notificaciones?: boolean
}

export interface EstadoCashback {
  saldo: number
  nivelActual: string | null
  proximoNivel: string | null
  progresoPct: number
  montoFaltante: number
  totalGastado: number
  /** % de cashback que gana hoy: el de su nivel más su bono. */
  porcentaje: number
}

export interface MovimientoCashback {
  id: string
  monto: number
  concepto: string
  pedidoFolio: string | null
  creadoEn: string
}

// ------------------------------------------------------------------
// Configuración del negocio (Word 6.8, HU-A04 a HU-A07)
// ------------------------------------------------------------------

export type ClaveDia = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom'

/**
 * Horario general: el del envío a domicilio. No bloquea ni encarece pedidos;
 * fuera de él el carrito avisa que el pedido queda para la siguiente apertura.
 */
export interface Horario {
  diasServicio: Record<string, boolean>
  abre: string
  cierra: string
  whatsappAyuda: string | null
}

/** Horas de un día, `HH:MM`. Si cierra antes de abrir, cruza la medianoche. */
export interface HorasDelDia {
  abre: string
  cierra: string
}

/** Horario de una tienda, día por día. `null` en un día = no abre. */
export type HorarioSemanal = Record<ClaveDia, HorasDelDia | null>

export interface Parametros {
  costoEnvio: number
  montoEnvioGratis: number
  /** Cuántas veces vale el cashback al ir a la billetera (×2). El % es del nivel. */
  multiplicadorCashback: number
  montoMinimoCashback: number
  /** Si un pedido descuenta existencias de la bodega. */
  controlInventario: boolean
}

/** Una de las dos cuentas a las que el cliente transfiere. */
export interface Bancarios {
  banco: string | null
  beneficiario: string | null
  numeroCuenta: string | null
  numeroTarjeta: string | null
  /** 18 dígitos (SPEI). */
  clabe: string | null
}

/**
 * `GET/PUT /admin/configuracion/bancarios`: qué cuentas del directorio se dan
 * al cliente que transfiere. La principal a quien marca «Requiero factura»; la
 * secundaria, a quien no.
 */
export interface DatosBancariosNegocio {
  cuentaPrincipalId: string | null
  cuentaSecundariaId: string | null
}

/** Lo que `GET /configuracion` le da al carrito para transferir. */
export interface BancariosPublicos {
  /** Cuenta principal: con factura. */
  datosBancarios: Bancarios
  /** Sin factura: la secundaria, o la principal si la secundaria está vacía. */
  datosBancariosSinFactura: Bancarios
}

/**
 * `GET /admin/configuracion/cuentas-bancarias`: el directorio único de cuentas
 * del negocio. De aquí salen las de Finanzas → Bancos y las dos a las que
 * transfiere el cliente.
 */
export interface CuentaBancaria {
  id: string
  banco: string
  numeroCuenta: string
  /** El beneficiario que ve el cliente al transferir. */
  titular: string
  /** Opcionales: sin tarjeta ni CLABE no se le puede dar al cliente. */
  numeroTarjeta: string | null
  clabe: string | null
  creadoEn: string
}

/**
 * `GET /admin/configuracion/emisor`: a nombre de quién sale toda factura. Es la
 * cuenta de factura.com de las llaves del servidor; sus datos se leen de ella.
 */
/** Un emisor para elegir: una de las cuentas de factura.com del servidor. */
export interface EmisorOpcion {
  rfc: string
  nombre: string
  /** CP fiscal de la cuenta: el del receptor a PÚBLICO EN GENERAL. `null` si no lo tiene. */
  cp: string | null
}

/** `GET /admin/configuracion/emisor`: las cuentas de factura.com con las que se factura. */
export interface EmisorServidor {
  modo: ModoTimbrado
  /** Entorno de factura.com. `null` en modo demostración. */
  entorno: 'PRODUCCION' | 'SANDBOX' | null
  /** Las que se pudieron leer, la principal primero. */
  emisores: {
    rfc: string
    nombre: string
    regimen: string | null
    regimenNombre: string | null
    cp: string | null
    /** Con la que se factura si nada dice otra cosa. */
    principal: boolean
  }[]
  /** Por qué alguna cuenta no se pudo leer; `null` si se leyeron todas. */
  error: string | null
}

/** `GET /admin/pdv/tiendas/:id/facturacion/pedidos`: un pedido de la tienda sin factura. */
export interface PedidoPorFacturar {
  id: string
  folio: string
  creadoEn: string
  cliente: { id: string; nombre: string; telefono: string; conDatosFiscales: boolean }
  total: number
  /** Por cuánto sale su factura: lo pagado aparte del monedero, con sus centavos. */
  aFacturar: number
  estadoPago: EstadoPago
  /** Null si ya se puede facturar; si no, por qué todavía no. */
  bloqueo: string | null
}

/** `POST /admin/pdv/tiendas/:id/facturacion/datos`: lo que la hoja «Facturar» necesita. */
export interface DatosFacturaPdv {
  /** Con quién se puede emitir. */
  emisores: EmisorOpcion[]
  /** RFC del asignado a la tienda (o el principal): el que sale elegido. */
  emisorSugerido: string
  pedidos: PedidoPorFacturar[]
  aFacturar: number
  /** Con qué se timbra: `SIMULADO` si el servidor no tiene llaves de factura.com. */
  modo: ModoTimbrado
  regimenes: RegimenFiscal[]
  usos: { clave: string; nombre: string }[]
  formasPago: { clave: string; descripcion: string }[]
  /** Lo guardado del cliente, si todos los pedidos son de uno y lo tiene. */
  receptor: DatosFiscales | null
  emailSugerido: string | null
  /** El WhatsApp de ese cliente: con él se guarda lo que se capture. */
  whatsappSugerido: string | null
  formaPagoSugerida: string
}

/** `POST /admin/pdv/tiendas/:id/facturacion`: la factura y a quién se le guardaron los datos. */
export interface FacturaPdv extends FacturaDePedido {
  id: string
  rfc: string
  razonSocial: string
  total: number
  datosGuardadosEn: { nombre: string; telefono: string; nuevo: boolean } | null
}

/**
 * Nivel de fidelidad (HU-17). No existen en el Word ni en el prototipo: se
 * configuran aquí. Los Decimal llegan como texto, de ahí el `| string`.
 */
export interface NivelFidelidad {
  id: string
  nombre: string
  umbralGasto: number | string
  orden: number
  /** Cashback del nivel en puntos porcentuales: 1.5 = 1.5 %. */
  porcentaje: number | string
}

// ------------------------------------------------------------------
// Motor de cupones — administración (Word 4.9)
// ------------------------------------------------------------------

export type TipoDescuento = 'PERCENTAGE' | 'FIXED'

/** Los cinco tipos fijos. El `code` no es editable, solo sus parámetros. */
export interface TipoCicloVida {
  code: string
  name: string
  title: string
  description: string
  customerMessage: string
  discountType: TipoDescuento
  discountValue: number
  minimumOrderAmount: number
  maximumOrderAmount: number | null
  validityDays: number
  usageLimitPerCustomer: number
  /** Solo INACTIVITY. */
  inactivityDays: number | null
  /** Solo BIRTHDAY. */
  birthdayWindowDays: number | null
  isActive: boolean
  generados: number
  utilizados: number
  porcentajeUtilizacion: number
}

// ---- Constructor de segmentos ----

export const ATRIBUTOS_SEGMENTO = [
  'pedidos',
  'totalGastado',
  'diasSinComprar',
  'diasComoCliente',
  'cliente',
  'sucursal',
  'colonia',
  'ciudad',
  'estado',
  'mesCumpleanos',
] as const
export type AtributoSegmento = (typeof ATRIBUTOS_SEGMENTO)[number]

export const OPERADORES_SEGMENTO = ['>', '>=', '<', '<=', '=', 'contiene'] as const
export type OperadorSegmento = (typeof OPERADORES_SEGMENTO)[number]

/** `contiene` solo tiene sentido sobre los atributos de texto. */
export const ATRIBUTOS_TEXTO: readonly AtributoSegmento[] = [
  'cliente',
  'sucursal',
  'colonia',
  'ciudad',
  'estado',
]

export interface ReglaSegmento {
  attr: AtributoSegmento
  op: OperadorSegmento
  value: string
}

export type TipoAudiencia =
  | 'ALL'
  | 'NEW_CUSTOMERS'
  | 'EXISTING_CUSTOMERS'
  | 'SOURCE'
  /** Declarado en el enum pero nunca califica: los referidos están fuera de alcance. */
  | 'REFERRAL'
  | 'SEGMENT'

export interface Campania {
  id: string
  name: string
  title: string
  description: string | null
  customerMessage: string | null
  discountType: TipoDescuento
  discountValue: number
  minimumOrderAmount: number
  maximumOrderAmount: number | null
  startsAt: string | null
  endsAt: string | null
  /** 0 = sin límite. */
  usageLimitTotal: number
  usageLimitPerCustomer: number
  targetType: TipoAudiencia
  sourceCode: string | null
  segmentRules: ReglaSegmento[]
  categorias: string[]
  isActive: boolean
  generados: number
  utilizados: number
  porcentajeUtilizacion: number
}

export type TipoFuente =
  'FACEBOOK' | 'INSTAGRAM' | 'INFLUENCER' | 'QR' | 'REFERIDO' | 'GOOGLE' | 'OTRO'

export interface Fuente {
  id: string
  name: string
  type: TipoFuente
  code: string
  isActive: boolean
  /** Enlace único para repartir: rapidix.mx/r/CODIGO. */
  enlace: string
  clientesAtribuidos: number
}

export interface FilaMetrica {
  origen: string
  sourceCode: string
  titulo: string
  generados: number
  utilizados: number
  porcentajeUtilizacion: number
  descuentoOtorgado: number
}

export interface MetricasCupones {
  resumen: {
    generados: number
    utilizados: number
    porcentajeUtilizacion: number
    descuentoTotalOtorgado: number
    clientesConCupon: number
    activos: number
    vencidos: number
    cancelados: number
  }
  porTipo: FilaMetrica[]
}

// ------------------------------------------------------------------
// Administración → Clientes (añadido por el SPEC 02, paso 1)
// ------------------------------------------------------------------

export interface ClienteAdmin {
  id: string
  nombre: string
  telefono: string
  ciudad: string | null
  estado: string | null
  pedidos: number
  totalGastado: number
  ultimoPedido: string | null
  creado: string
  fuenteCodigo: string | null
  nivel: string | null
  /** Sus pedidos de la app nacen a crédito. */
  credito: boolean
  /** Plazo de pago en días; null si no se ha capturado. */
  diasCredito: number | null
}

/**
 * Cuerpo de `PATCH /admin/clientes/:id`: lo de «Mi Perfil» más el teléfono,
 * que solo el personal puede cambiar. Responde con el `Perfil` guardado.
 */
export interface ActualizarClienteAdmin extends ActualizarPerfil {
  telefono?: string
}

/** Cuerpo de PATCH /admin/clientes/:id/credito: solo lo que cambia. */
export interface ActualizarCredito {
  credito?: boolean
  diasCredito?: number | null
}

export interface PaginaClientes {
  datos: ClienteAdmin[]
  total: number
  pagina: number
  porPagina: number
}

/**
 * Quien se registró por WhatsApp y todavía no ha comprado.
 *
 * No es un cliente: se es cliente al hacer el primer pedido, y en ese momento
 * desaparece de esta lista y aparece en la de clientes.
 */
export interface ProspectoAdmin {
  id: string
  nombre: string
  telefono: string
  ciudad: string | null
  estado: string | null
  tieneDireccion: boolean
  fuenteCodigo: string | null
  creado: string
}

export interface PaginaProspectos {
  datos: ProspectoAdmin[]
  total: number
  pagina: number
  porPagina: number
}

// ------------------------------------------------------------------
// Inventario y movimientos de bodega
// ------------------------------------------------------------------

/** Entrada o salida de bodega. */
export type TipoMovimiento = 'ENTRADA' | 'SALIDA'

/**
 * Cuál de los dos saldos toca el movimiento.
 *
 * `AMBOS` es lo normal. `FISICO` es mercancía que llegó pero no se libera a
 * venta —cuarentena—, y `APT` aparta o libera lo que ya está en piso sin que
 * entre ni salga nada de la bodega.
 */
export type AfectaInventario = 'AMBOS' | 'FISICO' | 'APT'

/**
 * Por qué se movió. Catálogo cerrado, para poder agrupar por causa. `VENTA`,
 * `ENTREGA` y `RUTA` los escribe el pedido: la venta aparta (baja el apt.), la
 * entrega en tienda saca la mercancía de bodega (baja el físico) y la ruta la
 * sube al camión al recolectar (baja el físico) o la regresa (lo sube).
 * `TRANSFERENCIA` lo escribe la transferencia a una tienda: aparta al crearse
 * (baja el apt.) y saca la mercancía cuando la tienda la acepta (baja el físico).
 */
export type MotivoMovimiento =
  | 'COMPRA'
  | 'VENTA'
  | 'MERMA'
  | 'TRASPASO'
  | 'AJUSTE'
  | 'DEVOLUCION'
  | 'ENTREGA'
  | 'RUTA'
  | 'TRANSFERENCIA'

/** Una fila de la ventana de Inventario. */
export interface SaldoProducto {
  id: string
  nombre: string
  categoria: string
  unidad: string
  inventario: number
  aptInventario: number
  /** Lo que va arriba de los camiones ahora mismo. Ya salió del físico al recolectarse. */
  inventarioEnRuta: number
  /** Físico menos apartado: lo que delata un descuadre. */
  diferencia: number
  agotado: boolean
}

/**
 * Un renglón de la bitácora.
 *
 * Lleva los cuatro saldos congelados del instante en que se aplicó, así que se
 * explica solo aunque después alguien haya vuelto a mover el mismo producto.
 */
export interface MovimientoInventario {
  id: string
  productoId: string
  producto: string
  tipo: TipoMovimiento
  afecta: AfectaInventario
  motivo: MotivoMovimiento
  cantidad: number
  empleado: string
  observaciones: string | null
  /** Quién estaba logueado. Null cuando el movimiento lo generó una venta. */
  usuarioNombre: string | null
  pedidoId: string | null
  fisicoAntes: number
  fisicoDespues: number
  aptAntes: number
  aptDespues: number
  creadoEn: string
}

/** Lo que devuelve `POST /admin/inventario/movimientos`. */
export interface ResumenLote {
  productos: number
  piezas: number
  movimientos: MovimientoInventario[]
}

// ------------------------------------------------------------------
// Tiendas, su inventario y las transferencias desde bodega
// ------------------------------------------------------------------

/** Una tienda física: se da de alta en Configuración → Tiendas. */
export interface Tienda {
  id: string
  nombre: string
  direccion: string
  responsable: string
  /** Una tienda no se borra: apagada, deja de ofrecerse como destino. */
  activa: boolean
  /**
   * La caja confirma aunque falten piezas, si el pedido queda pagado: lo que
   * no hay se le queda debiendo al cliente.
   */
  permitirVentaSinInventario: boolean
  /** RFC con el que factura por defecto; `null` = el principal. */
  emisorRfc: string | null
  /** Informativo: no bloquea pedidos. `null` = sin capturar. */
  horario: HorarioSemanal | null
}

/** Una cuenta del personal en Configuración → Usuarios. */
export interface UsuarioPanel {
  id: string
  usuario: string
  nombre: string
  apellidos: string
  /** `AAAA-MM-DD`; `null` en las cuentas de antes de la ficha. */
  fechaIngreso: string | null
  rol: RolPersonal
  tiendaId: string | null
  /** Nombre de la tienda asignada. */
  tienda: string | null
  activo: boolean
}

/**
 * Una tienda como la ve el cliente al elegir dónde recoge (`GET /tiendas`,
 * público): solo lo que está en su fachada.
 */
export interface TiendaParaRecoger {
  id: string
  nombre: string
  direccion: string
  /** Para enseñarlo al elegir tienda. `null` si no se ha capturado. */
  horario: HorarioSemanal | null
}

/**
 * Respuesta de `GET /admin/pdv/operaciones/pendientes`: `tiendaId` → pedidos
 * para recoger que la tienda no ha terminado de preparar. La que no aparece
 * no tiene ninguno.
 */
export type PendientesPorTienda = Record<string, number>

/**
 * `PENDIENTE`: bodega ya la apartó y la tienda aún no la recibe. `ACEPTADA`:
 * salió del físico de bodega y entró al inventario de la tienda.
 */
export type EstadoTransferencia = 'PENDIENTE' | 'ACEPTADA' | 'CANCELADA'

/** Una tienda en una punta de la transferencia. `null` en su lugar es bodega. */
export interface LugarTransferencia {
  id: string
  nombre: string
}

/**
 * Mercancía que va de bodega a una tienda, de una tienda a otra o de una
 * tienda de regreso a bodega. El destino la «recolecta» al aceptarla.
 */
export interface Transferencia {
  id: string
  folio: string
  estado: EstadoTransferencia
  /** De dónde sale. `null` = bodega. */
  origen: LugarTransferencia | null
  /** A dónde va. `null` = regresa a bodega. */
  destino: LugarTransferencia | null
  empleado: string
  observaciones: string | null
  creadaPor: string | null
  creadoEn: string
  resueltaPor: string | null
  resueltaEn: string | null
  piezas: number
  lineas: { productoId: string; producto: string; unidad: string; cantidad: number }[]
}

/** El cliente tal como lo necesita el mostrador del punto de venta. */
export interface ClientePdv {
  id: string
  nombre: string
  telefono: string
  /** Todavía no ha comprado: este pedido lo convierte en cliente. */
  esNuevo: boolean
  saldoBilletera: number
  /** La dirección de su perfil en una línea; `null` si no está completa. */
  direccion: string | null
  /** Tiene crédito: su pedido nace a crédito y no se le cobra en caja. */
  credito: boolean
}

/**
 * Un turno de caja del punto de venta: de «Crear turno» al corte de caja.
 * Los totales los calcula la API; aquí no se suma nada.
 */
export interface TurnoPdv {
  id: string
  folio: string
  tienda: { id: string; nombre: string }
  cajero: string
  abiertoEn: string
  /** `null` mientras el turno sigue abierto. */
  cerradoEn: string | null
  totales: {
    pedidos: number
    /** Los que suman a la caja: entregados en mostrador y los cobrados que van a domicilio. */
    cobrados: number
    /** Para llevar sin entregar: impiden hacer el corte. */
    porEntregar: number
    /** Se cobraron aquí y los entrega Rutas. Ya van contados en `cobrados`. */
    aDomicilio: number
    cancelados: number
    ventas: number
    efectivo: number
    transferencia: number
    billetera: number
    /** Los que salieron a crédito y lo que quedó a deber: no es dinero de la caja. */
    aCredito: number
    credito: number
    /** Cobrados más a crédito, y lo que suman todas las formas de pago. */
    vendidos: number
    totalVendido: number
  }
  /** Lo que el cajero contó en el corte. */
  efectivoDeclarado: number | null
  /** Declarado menos calculado: negativo es faltante. */
  diferencia: number | null
  notas: string | null
  /** En qué va el corte en Finanzas. `null` mientras el turno sigue abierto. */
  corte: CorteDeTurno | null
}

/** El corte de caja visto desde Finanzas: lo aceptado, lo que falta y sus abonos. */
export interface CorteDeTurno {
  estado: EstadoCorte
  /** El dinero aceptado al revisar el corte. `null` mientras Finanzas no lo acepte. */
  efectivoRecibido: number | null
  recibidoEn: string | null
  recibidoPorNombre: string | null
  /**
   * El adeudo del cajero: lo calculado menos el dinero aceptado y los abonos
   * aceptados. Cero mientras Finanzas no acepte el dinero.
   */
  saldoPendiente: number
  /**
   * Lo que «Aceptar dinero» aceptaría ahora: lo declarado si el corte sigue sin
   * aceptar, el abono pendiente si lo hay, o `null` si no hay dinero esperando.
   */
  dineroPorAceptar: number | null
  abonos: AbonoDelCorte[]
}

/** Respuesta de `GET /admin/finanzas/cortes-de-caja`: las mismas pestañas que los de ruta. */
export interface ListadoCortesDeCaja {
  turnos: TurnoPdv[]
  conteos: Record<FiltroCortes, number>
}

/** Un producto con todo lo que el turno entregó de él en el mostrador. */
export interface ProductoEntregado {
  productoId: string
  nombre: string
  unidad: string
  cantidad: number
  importe: number
}

export type TurnoPdvConPedidos = TurnoPdv & {
  pedidos: Pedido[]
  /** Lo que salió de la tienda, sumado por producto. */
  productosEntregados: ProductoEntregado[]
  /**
   * Lo que el turno vendió, del más vendido al menos. Cuenta todo pedido vivo
   * (para llevar, a domicilio o a crédito) y ningún cancelado: un pedido
   * editado cuenta con su cantidad nueva.
   */
  productosVendidos: ProductoEntregado[]
  /**
   * Los ids de los pedidos que todavía se pueden corregir. Vacío en un turno
   * cortado. Lo decide la API: el botón «Editar» no lleva copia de la regla.
   */
  corregibles: string[]
}

/** Un pedido del turno cargado en la caja para corregirlo. */
export interface CorreccionPdv {
  pedido: { id: string; folio: string; entregado: boolean }
  /** Con el monedero que le quedará al cancelar el pedido equivocado. */
  cliente: ClientePdv
  items: { productoId: string; cantidad: number }[]
  metodoEntrega: MetodoEntrega
  metodoPago: MetodoPago
  /** Lo que pagó con su monedero. */
  usarBilletera: number
  /** «Requiere factura» del pedido: la caja lo abre como estaba. */
  requiereFactura: boolean
}

/** Una fila del inventario de una tienda. */
export interface ExistenciaTienda {
  productoId: string
  nombre: string
  categoria: string
  unidad: string
  /** Lo que hay en el anaquel. */
  cantidad: number
  /** Piezas de pedidos confirmados que aún no se entregan. */
  comprometido: number
  /** Disponible para prometer (ATP): existencia menos comprometido. */
  disponible: number
  /**
   * Interruptor de esta tienda en PDV → Inventario; apagado sale agotado solo
   * aquí. El «Habilitar» de Productos es el de bodega y no la toca.
   */
  habilitado: boolean
}

// ------------------------------------------------------------------
// Centro de Asociados: registro, cobertura y selección
// ------------------------------------------------------------------

export type EstadoAsociado = 'BORRADOR' | 'PENDIENTE' | 'ACTIVO' | 'SUSPENDIDO' | 'RECHAZADO'
export type EstadoAutorizacion = 'PENDIENTE' | 'AUTORIZADO' | 'RECHAZADO'

export interface PuntoMapa {
  lat: number
  lng: number
}

export interface ColoniaCobertura {
  nombre: string
  cp: string | null
}

export interface ZonaCobertura {
  id: string
  nombre: string
  poligono: PuntoMapa[]
  /** Solo la manda el panel; al asociado le llegan nada más las activas. */
  activa?: boolean
}

export interface CoberturaAsociado {
  id: string
  estado: 'PENDIENTE' | 'AUTORIZADA' | 'RECHAZADA' | 'REEMPLAZADA'
  radio: { centro: PuntoMapa; km: number } | null
  colonias: ColoniaCobertura[]
  zonas: ZonaCobertura[]
  poligonos: PuntoMapa[][]
  motivo: string | null
  creadoEn: string
}

/** `GET /asociado/perfil` y `GET /admin/asociados/registros/:id`. */
export interface PerfilAsociado {
  id: string
  telefono: string
  estado: EstadoAsociado
  motivoEstado: string | null
  nombreCompleto: string | null
  nombreProveedor: string | null
  correo: string | null
  beneficiario: string | null
  tarjetaEnmascarada: string | null
  ubicacion:
    | (PuntoMapa & {
        direccion: string | null
        referencia: string | null
        actualizadaEn: string | null
      })
    | null
  /** La que manda hoy. */
  cobertura: CoberturaAsociado | null
  /** La que espera autorización, o la última si se rechazó. */
  coberturaPropuesta: CoberturaAsociado | null
  categorias: { clave: string; nombre: string; activo: boolean; estado: EstadoAutorizacion }[]
  productos: {
    productoId: string
    nombre: string
    categoria: string
    ganancia: GananciaAsociado | null
    activo: boolean
    estado: EstadoAutorizacion
  }[]
  /** Lo que falta para mandar la solicitud, ya redactado por la API. */
  faltantes: string[]
  fechaRegistro: string
  solicitadoEn: string | null
  autorizadoEn: string | null
}

export interface ProductoOferta {
  id: string
  nombre: string
  descripcion: string | null
  familia: string
  ganancia: GananciaAsociado
  activo: boolean
  estado: EstadoAutorizacion | null
}

/** `GET /asociado/oferta`. */
export interface CategoriaOferta {
  clave: string
  nombre: string
  activo: boolean
  estado: EstadoAutorizacion | null
  productos: ProductoOferta[]
}

export interface ResumenAsociado {
  id: string
  nombreCompleto: string | null
  nombreProveedor: string | null
  telefono: string
  estado: EstadoAsociado
  productos: number
  porAutorizar: number
  /** Positivo: la plataforma le debe. Negativo: él le debe. */
  saldo: number
  estadoCuenta: EstadoCuentaAsociado
  fechaRegistro: string
}

export type EstadoCuentaAsociado = 'NORMAL' | 'ADVERTENCIA' | 'RIESGO_ALTO' | 'BLOQUEO'
export type PeriodoCuenta = 'mes' | 'mes-pasado' | '7-dias' | 'todo'
export type EtiquetaMovimiento =
  | 'GANANCIA'
  | 'FONDEO'
  | 'BONIFICACION'
  | 'COMISION'
  | 'PAGO_PRODUCTO'
  | 'COBRO_CLIENTE'
  | 'COSTO_SERVICIO'
  | 'AJUSTE'
  | 'LIQUIDACION'
  | 'REVERSION'

/** `GET /asociado/cuenta` y `GET /admin/asociados/registros/:id/cuenta`. */
export interface CuentaAsociado {
  /** Positivo: la plataforma le debe. Negativo: él le debe. */
  saldo: number
  limiteDeuda: number
  /** Lo que van a restar los pedidos que ya aceptó. */
  reservado: number
  /** Los pagos que solicitó y todavía no recibe. */
  porLiquidar: number
  /** Cuánto más puede comprometer sin pasar de su límite. */
  disponible: number
  /** Porcentaje entero del límite que ocupan su deuda y lo reservado. Puede pasar de 100. */
  usoLimite: number
  estado: EstadoCuentaAsociado
  gananciaAcumulada: number
  periodo: {
    /** Bonificaciones más ganancias por operación. */
    ganancias: number
    depositado: number
    bonificaciones: number
    gananciasOperacion: number
    otrosAbonos: number
    cargos: number
    liquidaciones: number
  }
  categorias: {
    /** `null`: lo que no es de ninguna categoría. */
    clave: string | null
    nombre: string
    ganancias: number
    cargos: number
    abonos: number
    /** Solo donde vende lo suyo: lo que le cobró la plataforma. */
    comision: number | null
    operaciones: number
    pendientes: number
    completadas: number
  }[]
  /** Solo en el panel: el saldo guardado es lo que suma el libro. */
  cuadra?: boolean
  /** Solo en el panel: para qué se le recibe un depósito y qué % se bonifica. */
  fondeables?: { productoId: string; nombre: string; bonificacion: number }[]
}

export interface MovimientoCuenta {
  id: string
  numero: number
  fecha: string
  tipo: 'CARGO' | 'ABONO'
  etiqueta: EtiquetaMovimiento
  estado: 'CONFIRMADO'
  concepto: string
  /** Siempre positivo: el signo lo pone `tipo`. */
  monto: number
  saldoAnterior: number
  saldoNuevo: number
  categoria: string | null
  producto: string | null
  folio: string | null
  referencia: string | null
  corrigeA: number | null
  corregidoPor: number | null
  /** Solo en el panel. */
  autor?: string
}

export interface PaginaMovimientos {
  movimientos: MovimientoCuenta[]
  /** Va en `antesDe` para pedir los siguientes; `null` si ya no hay. */
  siguiente: number | null
}

export type EstadoFondeo = 'SOLICITADO' | 'VALIDADO' | 'RECHAZADO' | 'REVERTIDO'
export type EstadoLiquidacion =
  | 'SOLICITADA'
  | 'EN_REVISION'
  | 'APROBADA'
  | 'EN_PROCESO'
  | 'PAGADA'
  | 'RECHAZADA'

/** Un depósito que el asociado avisó. No cuenta hasta que se valida. */
export interface Fondeo {
  id: string
  producto: string
  monto: number
  referencia: string
  estado: EstadoFondeo
  motivo: string | null
  creadoEn: string
  resueltoEn: string | null
}

/** Un pago que el asociado solicitó de lo que tiene a favor. */
export interface Liquidacion {
  id: string
  folio: string
  monto: number
  estado: EstadoLiquidacion
  beneficiario: string
  tarjetaEnmascarada: string | null
  /** De la transferencia, ya pagada. */
  referencia: string | null
  motivo: string | null
  tieneComprobante: boolean
  creadoEn: string
  autorizadaEn: string | null
  pagadaEn: string | null
}

/** `GET /asociado/solicitudes`. */
export interface SolicitudesAsociado {
  /** `disponible` es el saldo menos lo demás, y nunca baja de cero. */
  retiro: {
    saldo: number
    fondeo: number
    comprometido: number
    solicitado: number
    disponible: number
  }
  beneficiario: string | null
  fondeables: { productoId: string; nombre: string; bonificacion: number }[]
  fondeos: Fondeo[]
  liquidaciones: Liquidacion[]
}

interface Atendida {
  asociado: { id: string; nombre: string; telefono: string }
  resolvio: string | null
}
export type LiquidacionEnPanel = Liquidacion & Atendida

/** `GET /admin/asociados/solicitudes`. */
export interface BandejaPagos {
  fondeos: (Fondeo & Atendida)[]
  liquidaciones: LiquidacionEnPanel[]
  /** Sin resolver, se estén viendo o no. */
  pendientes: { fondeos: number; liquidaciones: number }
}

/** Una tabla que la API ya trae sumada: cada fila, una celda por columna. */
export interface TablaReporte {
  columnas: { titulo: string; formato: 'texto' | 'dinero' | 'numero' | 'porcentaje' }[]
  filas: (string | number | null)[][]
  total: (string | number | null)[] | null
}

/** `GET /admin/asociados/reportes`. Sin fechas si es de este momento. */
export interface ReporteAsociados extends TablaReporte {
  desde: string | null
  hasta: string | null
}

export type ConceptoConciliado = 'depositos' | 'operaciones' | 'liquidaciones' | 'cuentas'

/** `GET /admin/asociados/conciliacion`. */
export interface ConciliacionAsociados {
  desde: string
  hasta: string
  renglones: {
    concepto: ConceptoConciliado
    revisados: number
    esperado: number
    enLibro: number
    diferencias: number
  }[]
  diferencias: {
    concepto: ConceptoConciliado
    asociado: string
    /** La referencia del depósito, o el folio del pedido o del pago. */
    referencia: string
    problema: string
    esperado: number
    enLibro: number
  }[]
  banco: TablaReporte
}

export interface EventoAsociado {
  id: string
  accion: string
  detalle: string | null
  actor: string
  rol: string
  creadoEn: string
}

export interface EventoCentro extends EventoAsociado {
  /** Null: es del Centro de Asociados y no de un asociado. */
  asociado: string | null
}

export interface PaginaAuditoria {
  desde: string
  hasta: string
  eventos: EventoCentro[]
  /** Va en `antesDe` para pedir los siguientes; null si ya no hay. */
  siguiente: number | null
}

export interface ReglasAsociados {
  autorizarProductos: boolean
  autorizarCobertura: boolean
  /** Cuánto espera un pedido a que alguien lo acepte antes de vencer. */
  minutosAceptar: number
}

export type EstadoOrden =
  | 'NUEVA'
  | 'DISPONIBLE'
  | 'ACEPTADA'
  | 'EN_PROCESO'
  | 'POR_VALIDAR'
  | 'COMPLETADA'
  | 'CANCELADA'
  | 'RECHAZADA'
  | 'VENCIDA'

interface OrdenBase {
  id: string
  folio: string
  categoria: string
  estado: EstadoOrden
  lineas: { nombre: string; unidad: string; cantidad: number; instrucciones: string | null }[]
  instrucciones: string | null
  tiempoEstimado: string | null
  /** Lo que le queda, ya sin la comisión. */
  ganancia: number | null
  /** Lo que vale para el cliente; en una recarga, de cuánto es. */
  importe: number
  comision: number
  /** Es mercancía suya: lo que le queda sale de su venta. */
  vendeLoSuyo: boolean
  /** Recarga o pago de servicio: el número o recibo al que va. */
  cuentaDestino: string | null
  /** Por qué se canceló, o qué hay que corregir. */
  motivo: string | null
  venceEn: string | null
  creadoEn: string
}

/** Un pedido como lo ve el asociado. */
export interface OrdenDelAsociado extends OrdenBase {
  zona: string | null
  distanciaKm: number | null
  /** Solo en los suyos y mientras los atiende. */
  entrega: {
    nombre: string | null
    telefono: string | null
    direccion: string
    referencias: string | null
    lat: number | null
    lng: number | null
    porCobrar: number
  } | null
  /** Por qué no se puede iniciar o completar todavía. */
  bloqueo: string | null
}

/** `GET /asociado/ordenes`; cada acción la devuelve actualizada. */
export interface PanelOperaciones {
  disponible: boolean
  maxOrdenes: number | null
  ofrecidas: OrdenDelAsociado[]
  enCurso: OrdenDelAsociado[]
  historial: OrdenDelAsociado[]
  /** Pedidos con los que podría, pero que pasarían su límite de deuda. */
  sinCredito: number
  operaciones: OperacionDisponible[]
}

/** Una recarga o un servicio que el asociado pide desde su panel. */
export interface OperacionDisponible {
  productoId: string
  nombre: string
  categoria: string
  ganancia: GananciaAsociado
  /** `null`: el importe lo escribe él. */
  precio: number | null
  /** Con cuánto cuenta para pedirla. */
  disponible: number
}

/** `POST /asociado/ordenes/operaciones`. */
export interface SolicitudOperacion {
  productoId: string
  importe?: number
  cuenta: string
  clave: string
}

export type FiltroOrdenes =
  | 'por-atender'
  | 'disponibles'
  | 'en-curso'
  | 'completadas'
  | 'canceladas'

/** Un pedido de asociados como lo ve el panel. */
export interface OrdenEnPanel extends OrdenBase {
  /** Viene de un pedido de la app; si no, se capturó a mano. */
  dePedido: boolean
  asociado: { id: string; nombre: string } | null
  direccion: string
  contactoNombre: string | null
  contactoTelefono: string | null
  referencias: string | null
  /** Folio del proveedor que ejecutó la recarga o el pago. */
  referenciaEjecucion: string | null
}

export interface OrdenDetalle extends OrdenEnPanel {
  candidatos: {
    id: string
    nombre: string
    distanciaKm: number | null
    enCurso: number
    /** Por qué no puede con él; `null` si puede. */
    motivo: string | null
    asignacion: 'CANDIDATO' | 'ACEPTADA' | 'RECHAZADA' | 'RETIRADA' | null
  }[]
}

/** Lo que se puede capturar a mano: envíos y trámites. */
export interface ProductoCapturable {
  id: string
  nombre: string
  categoria: string
  precio: number
}

/** Un renglón de `GET /asociado/inventario`. */
export interface ExistenciaAsociado {
  productoId: string
  nombre: string
  categoria: string
  unidad: string
  total: number
  reservado: number
  disponible: number
  estado: 'DISPONIBLE' | 'SIN_EXISTENCIA'
  /** Apagado, su existencia no cuenta ni se edita. */
  habilitado: boolean
  actualizadoEn: string | null
}

/** Un renglón de `GET /admin/asociados/inventario`. */
export interface ExistenciaGeneral {
  productoId: string
  nombre: string
  categoria: string
  unidad: string
  total: number
  reservado: number
  disponible: number
  asociados: {
    id: string
    nombre: string
    total: number
    reservado: number
    disponible: number
    actualizadoEn: string
  }[]
}

export interface AsociadoQueOfrece {
  id: string
  nombre: string
  telefono: string
  activo: boolean
  estado: EstadoAutorizacion
}
