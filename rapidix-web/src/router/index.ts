import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { decidir, inicioDe } from './guard'
import type { Seccion } from '@/api/tipos'

declare module 'vue-router' {
  interface RouteMeta {
    /** Ruta abierta sin sesión: el login, el enlace de fuentes y la Tienda. */
    publica?: boolean
    /**
     * Se pinta sin marco: ni barra superior ni barra inferior. Va aparte de
     * `publica` porque abrir una ruta sin sesión no implica quitarle el menú:
     * la Tienda es pública y conserva su barra inferior.
     */
    pantallaCompleta?: boolean
    /** Sección de `PERMISOS_POR_ROL` que exige la ruta. */
    seccion?: Seccion
    /** Rutas de la app de cliente: no las ve el personal del negocio. */
    soloCliente?: boolean
    /** El Centro de Asociados, para la sesión de un asociado. */
    soloAsociado?: boolean
    /** Título de la barra superior. */
    titulo?: string
    /**
     * La barra de arriba va sin título, solo con el menú y el carrito. El Home
     * ya lleva el logo grande de la marca: repetir «Rapidix» encima sobraba.
     */
    sinTitulo?: boolean
    /**
     * Pantalla con salida propia: en vez de la hamburguesa, la barra superior
     * pinta «Regresar» y lleva a esta ruta. El carrito vuelve a la Tienda, que
     * es de donde se llega a él.
     */
    volverA?: string
    /**
     * «Regresar» vuelve a la página de la que se vino (el Home, la Tienda…)
     * y no a una ruta fija. `volverA` queda como salida de respaldo para
     * cuando no hay página anterior en la app (se abrió el enlace directo).
     */
    volverAtras?: boolean
    /**
     * Pantalla de trabajo que no lleva la barra inferior (Home, Tienda,
     * Recetario…): el punto de venta es una caja, y esa cinta solo le quita
     * alto al catálogo. Se sale con «Volver al menú» o con la hamburguesa.
     */
    sinNav?: boolean
  }
}

/**
 * Mapa de rutas del SPEC 02 §3.3.
 *
 * Cada ruta bajo `/admin` declara en su `meta.seccion` una de las diez
 * secciones de `PERMISOS_POR_ROL`; el guard de abajo comprueba que esa
 * sección esté en el menú que devolvió la API.
 */
/**
 * Meta común de las pantallas de servicio (envíos, trámites, servicios,
 * recargas, alimentos): sin título en la barra y con «Regresar» a la página
 * anterior; si no la hay, al Home, que es desde donde se llega a ellas.
 */
const PANTALLA_DE_SERVICIO = {
  soloCliente: true,
  sinTitulo: true,
  volverA: '/',
  volverAtras: true,
} as const

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { publica: true, pantallaCompleta: true },
  },
  {
    /**
     * Enlace de una fuente de adquisición: `rapidix.mx/r/CODIGO`. Guarda el
     * código y sigue al login, que lo mandará en el alta.
     */
    path: '/r/:codigo',
    name: 'fuente',
    redirect: (destino) => {
      const codigo = destino.params.codigo
      return { path: '/login', query: { r: Array.isArray(codigo) ? codigo[0] : codigo } }
    },
    meta: { publica: true },
  },
  {
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeView.vue'),
    meta: { soloCliente: true, titulo: 'Rapidix', sinTitulo: true },
  },
  {
    /**
     * La Tienda se puede mirar sin sesión (HU-02): el visitante ve el catálogo
     * con el orden del negocio y arma su carrito; el login se le pide al pulsar
     * «Comprar ahora». `soloCliente` sigue puesto para que el personal del
     * negocio no acabe aquí con su token de staff.
     */
    path: '/tienda',
    name: 'tienda',
    component: () => import('@/views/TiendaView.vue'),
    meta: { publica: true, soloCliente: true, titulo: 'Tienda' },
  },
  {
    // Cotizador de envíos y mandados: se pide por WhatsApp, aún sin pedidos en la API.
    path: '/envios',
    name: 'envios',
    component: () => import('@/views/EnviosView.vue'),
    /*
     * Las pantallas de servicio llevan el cabezal naranja y el carrito, pero en
     * lugar de la hamburguesa, «Regresar»: sin él no había forma de volver a
     * la página de la que se venía.
     */
    meta: { ...PANTALLA_DE_SERVICIO, titulo: 'Mandados & Envíos' },
  },
  {
    // Descarga de documentos y trámites: se piden por WhatsApp, aún sin API.
    path: '/tramites',
    name: 'tramites',
    component: () => import('@/views/TramitesView.vue'),
    meta: { ...PANTALLA_DE_SERVICIO, titulo: 'Trámites y Gestiones' },
  },
  {
    // Pago de servicios: solo la interfaz, todavía no cobra ni pasa por la API.
    path: '/servicios',
    name: 'servicios',
    component: () => import('@/views/ServiciosView.vue'),
    meta: { ...PANTALLA_DE_SERVICIO, titulo: 'Pago de Servicios' },
  },
  {
    // Recargas celulares: solo la interfaz, todavía no recarga ni pasa por la API.
    path: '/recargas',
    name: 'recargas',
    component: () => import('@/views/RecargasView.vue'),
    meta: { ...PANTALLA_DE_SERVICIO, titulo: 'Recargas Celulares' },
  },
  {
    // Alimentos preparados: productos de su categoría; se piden por WhatsApp.
    path: '/alimentos',
    name: 'alimentos',
    component: () => import('@/views/AlimentosView.vue'),
    meta: { ...PANTALLA_DE_SERVICIO, titulo: 'Alimentos Preparados' },
  },
  {
    path: '/carrito',
    name: 'carrito',
    component: () => import('@/views/CarritoView.vue'),
    meta: { soloCliente: true, titulo: 'Mi carrito', volverA: '/tienda' },
  },
  {
    path: '/recetario',
    name: 'recetario',
    component: () => import('@/views/RecetarioView.vue'),
    meta: { soloCliente: true, titulo: 'Recetario' },
  },
  {
    path: '/recetario/:id',
    name: 'receta',
    component: () => import('@/views/RecetaDetalleView.vue'),
    meta: { soloCliente: true, titulo: 'Receta' },
  },
  {
    path: '/cupones',
    name: 'cupones',
    component: () => import('@/views/CuponesView.vue'),
    meta: { soloCliente: true, titulo: 'Mis Cupones' },
  },
  {
    path: '/destacados',
    name: 'destacados',
    component: () => import('@/views/DestacadosView.vue'),
    meta: { titulo: 'Destacados' },
  },
  {
    path: '/perfil',
    name: 'perfil',
    component: () => import('@/views/PerfilView.vue'),
    meta: { titulo: 'Mi Perfil' },
  },
  {
    path: '/perfil/pedidos',
    name: 'mis-pedidos',
    component: () => import('@/views/MisPedidosView.vue'),
    meta: { seccion: 'mis-pedidos', titulo: 'Mis Pedidos' },
  },
  {
    path: '/perfil/cashback',
    name: 'cashback',
    component: () => import('@/views/CashbackView.vue'),
    meta: { soloCliente: true, titulo: 'Estado de cuenta' },
  },
  {
    path: '/admin',
    name: 'admin',
    component: () => import('@/views/admin/AdminMenuView.vue'),
    meta: { titulo: 'Administración' },
  },
  {
    path: '/admin/productos',
    name: 'admin-productos',
    component: () => import('@/views/admin/AdminProductosView.vue'),
    meta: { seccion: 'productos', titulo: 'Productos' },
  },
  {
    path: '/admin/recetas',
    name: 'admin-recetas',
    component: () => import('@/views/admin/AdminRecetasView.vue'),
    meta: { seccion: 'recetas', titulo: 'Recetas' },
  },
  {
    path: '/admin/configuracion',
    name: 'admin-configuracion',
    component: () => import('@/views/admin/AdminConfiguracionView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Configuración' },
  },
  {
    path: '/admin/configuracion/horario',
    name: 'config-horario',
    component: () => import('@/views/admin/ConfigHorarioView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Horario de servicio' },
  },
  {
    path: '/admin/configuracion/parametros',
    name: 'config-parametros',
    component: () => import('@/views/admin/ConfigParametrosView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Parámetros del negocio' },
  },
  {
    path: '/admin/configuracion/bancarios',
    name: 'config-bancarios',
    component: () => import('@/views/admin/ConfigBancariosView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Datos bancarios' },
  },
  {
    path: '/admin/configuracion/fiscal',
    name: 'config-fiscal',
    component: () => import('@/views/admin/ConfigFiscalView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Fiscal' },
  },
  {
    path: '/admin/configuracion/fiscal/facturacion',
    name: 'config-facturacion',
    component: () => import('@/views/admin/ConfigFacturacionView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Fiscal' },
  },
  {
    path: '/admin/configuracion/noticias',
    name: 'config-noticias',
    component: () => import('@/views/admin/ConfigNoticiasView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Noticias y avisos' },
  },
  {
    path: '/admin/configuracion/niveles',
    name: 'config-niveles',
    component: () => import('@/views/admin/ConfigNivelesView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Niveles Programa de Lealtad' },
  },
  {
    path: '/admin/configuracion/tiendas',
    name: 'config-tiendas',
    component: () => import('@/views/admin/ConfigTiendasView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Tiendas' },
  },
  {
    path: '/admin/configuracion/usuarios',
    name: 'config-usuarios',
    component: () => import('@/views/admin/ConfigUsuariosView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Usuarios' },
  },
  {
    path: '/admin/cupones',
    name: 'admin-cupones',
    component: () => import('@/views/admin/AdminCuponesView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Cupones' },
  },
  {
    path: '/admin/cupones/ciclo-vida',
    name: 'cupones-ciclo-vida',
    component: () => import('@/views/admin/CuponesCicloVidaView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Cupones · Ciclo de vida' },
  },
  {
    path: '/admin/cupones/campanias',
    name: 'cupones-campanias',
    component: () => import('@/views/admin/CuponesCampaniasView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Cupones · Campañas' },
  },
  {
    path: '/admin/cupones/fuentes',
    name: 'cupones-fuentes',
    component: () => import('@/views/admin/CuponesFuentesView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Cupones · Fuentes' },
  },
  {
    path: '/admin/cupones/metricas',
    name: 'cupones-metricas',
    component: () => import('@/views/admin/CuponesMetricasView.vue'),
    meta: { seccion: 'configuracion', titulo: 'Cupones · Métricas' },
  },
  {
    path: '/admin/clientes',
    name: 'admin-clientes',
    component: () => import('@/views/admin/AdminClientesView.vue'),
    meta: { seccion: 'clientes', titulo: 'Clientes' },
  },
  {
    path: '/admin/pedidos',
    name: 'admin-pedidos',
    component: () => import('@/views/admin/AdminPedidosView.vue'),
    meta: { seccion: 'mis-pedidos', titulo: 'Pedidos' },
  },
  {
    path: '/admin/operaciones',
    name: 'admin-operaciones',
    component: () => import('@/views/admin/OperacionesView.vue'),
    meta: { seccion: 'operaciones', titulo: 'Operaciones' },
  },
  {
    path: '/admin/finanzas',
    name: 'admin-finanzas',
    component: () => import('@/views/admin/FinanzasView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Finanzas' },
  },
  {
    // El corte es de Rutas, pero quien cuenta el dinero es Finanzas: la
    // pantalla cuelga de su sección, igual que su endpoint.
    path: '/admin/finanzas/cortes',
    name: 'finanzas-cortes',
    component: () => import('@/views/admin/FinanzasCortesView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Finanzas · Cortes' },
  },
  {
    // El corte de caja de un turno del PDV: solo dinero, sin mercancía que
    // revisar. Va antes que `cortes/:id` para leerse junto a su lista; no
    // chocan, porque esta tiene un segmento más.
    path: '/admin/finanzas/cortes/caja/:id',
    name: 'finanzas-corte-caja',
    component: () => import('@/views/admin/FinanzasCorteCajaView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Corte de caja', volverA: '/admin/finanzas/cortes' },
  },
  {
    // Un corte: sus tres pasos en pantalla propia, como la entrega en Rutas.
    path: '/admin/finanzas/cortes/:id',
    name: 'finanzas-corte',
    component: () => import('@/views/admin/FinanzasCorteView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Corte de ruta', volverA: '/admin/finanzas/cortes' },
  },
  {
    path: '/admin/finanzas/ingresos',
    name: 'finanzas-ingresos',
    component: () => import('@/views/admin/FinanzasIngresosView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Finanzas · Ingresos' },
  },
  {
    path: '/admin/finanzas/cxc',
    name: 'finanzas-cxc',
    component: () => import('@/views/admin/FinanzasCxcView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Finanzas · CXC' },
  },
  {
    path: '/admin/finanzas/bancos',
    name: 'finanzas-bancos',
    component: () => import('@/views/admin/FinanzasBancosView.vue'),
    meta: { seccion: 'finanzas', titulo: 'Finanzas · Bancos' },
  },
  {
    path: '/admin/rutas',
    name: 'admin-rutas',
    component: () => import('@/views/admin/RutasView.vue'),
    meta: { seccion: 'rutas', titulo: 'Rutas' },
  },
  {
    // Una entrega (viaje) del repartidor: sus pedidos y lo que se le agrega.
    path: '/admin/rutas/entregas/:id',
    name: 'rutas-entrega',
    component: () => import('@/views/admin/EntregaRutaView.vue'),
    meta: { seccion: 'rutas', titulo: 'Entrega', volverA: '/admin/rutas' },
  },
  {
    // El corte de una entrega. Se vuelve a la pestaña Liquidación, de donde se viene.
    path: '/admin/rutas/liquidacion/:id',
    name: 'rutas-liquidacion',
    component: () => import('@/views/admin/LiquidacionEntregaView.vue'),
    meta: {
      seccion: 'rutas',
      titulo: 'Liquidación',
      volverA: '/admin/rutas?ventana=liquidacion',
    },
  },
  {
    // Una entrega ya liquidada. Se vuelve a la pestaña Historial, de donde se viene.
    path: '/admin/rutas/historial/:id',
    name: 'rutas-historial',
    component: () => import('@/views/admin/HistorialEntregaView.vue'),
    meta: {
      seccion: 'rutas',
      titulo: 'Historial',
      volverA: '/admin/rutas?ventana=historial',
    },
  },
  {
    // Una ruta de cobranza: sus cuentas, los abonos y su cierre. Se vuelve a su pestaña.
    path: '/admin/rutas/cxc/:id',
    name: 'rutas-cxc',
    component: () => import('@/views/admin/RutaCxcView.vue'),
    meta: { seccion: 'rutas', titulo: 'Ruta CXC', volverA: '/admin/rutas?ventana=cxc' },
  },
  {
    path: '/admin/pdv',
    name: 'admin-pdv',
    component: () => import('@/views/admin/AdminPdvView.vue'),
    meta: { seccion: 'pdv', titulo: 'Punto de Venta', sinNav: true },
  },
  {
    path: '/admin/asociados',
    name: 'admin-asociados',
    component: () => import('@/views/admin/AdminAsociadosView.vue'),
    meta: { seccion: 'asociados', titulo: 'Centro de Asociados' },
  },
  {
    path: '/asociado',
    name: 'asociado',
    component: () => import('@/views/AsociadoView.vue'),
    meta: { soloAsociado: true, titulo: 'Centro de Asociados', sinNav: true },
  },
  {
    // Se abren desde la casilla de términos del carrito, en otra pestaña.
    path: '/legal/:documento(privacidad|terminos)',
    name: 'legal',
    component: () => import('@/views/LegalView.vue'),
    meta: { publica: true, titulo: 'Rapidix' },
  },
  {
    path: '/:resto(.*)*',
    name: 'no-encontrada',
    component: () => import('@/views/NoEncontradaView.vue'),
    meta: { titulo: 'Rapidix' },
  },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

/**
 * Guard de sesión y de secciones.
 *
 * La interfaz **no lleva su propia copia de `PERMISOS_POR_ROL`**: comprueba
 * que la sección de `meta.seccion` esté en el menú que devolvió
 * `GET /admin/menu`. Un 403 del backend no debería llegar a verse nunca.
 */
router.beforeEach(async (destino) => {
  const auth = useAuthStore()

  // El arranque revalida el token guardado contra GET /auth/yo.
  if (!auth.listo) await auth.arrancar()

  const decision = decidir(
    {
      fullPath: destino.fullPath,
      nombre: typeof destino.name === 'string' ? destino.name : undefined,
      publica: destino.meta.publica,
      seccion: destino.meta.seccion,
      soloCliente: destino.meta.soloCliente,
      soloAsociado: destino.meta.soloAsociado,
    },
    {
      autenticado: auth.autenticado,
      esCliente: auth.esCliente,
      esAsociado: auth.esAsociado,
      secciones: auth.secciones,
    },
  )

  if (decision.tipo === 'permitir') return true

  // El motivo se enseña con el mismo mensaje que daría la API.
  if (decision.motivo) useUiStore().error(decision.motivo)
  return { path: decision.a, query: decision.query }
})

/**
 * Pantalla que no se pudo descargar tras un despliegue.
 *
 * Cada pantalla es un archivo aparte con un hash en el nombre. Quien tenía la
 * app abierta antes de desplegar sigue con el índice viejo, pide un archivo
 * que ya no existe y Vue Router aborta la navegación sin decir nada: el clic
 * «no hace nada». Se recarga la página directo en el destino, que trae el
 * índice nuevo. Una sola vez por destino, para no entrar en bucle si el fallo
 * es otro (sin red, servidor caído).
 */
const PANTALLA_NO_DESCARGADA =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i
const CLAVE_RECARGA = 'rapidix.recargaPorDespliegue'

router.onError((error, destino) => {
  if (!(error instanceof Error) || !PANTALLA_NO_DESCARGADA.test(error.message)) return
  try {
    if (sessionStorage.getItem(CLAVE_RECARGA) === destino.fullPath) return
    sessionStorage.setItem(CLAVE_RECARGA, destino.fullPath)
  } catch {
    // Sin almacenamiento no hay cómo evitar el bucle: mejor no recargar.
    return
  }
  window.location.assign(destino.fullPath)
})

// Se llegó a una pantalla: si vuelve a faltar un archivo, se puede recargar otra vez.
router.afterEach((_destino, _origen, fallo) => {
  if (fallo) return
  try {
    sessionStorage.removeItem(CLAVE_RECARGA)
  } catch {
    // Nada que limpiar.
  }
})

export { inicioDe }
