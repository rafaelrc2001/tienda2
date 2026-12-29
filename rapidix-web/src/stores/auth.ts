import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { apiAuth } from '@/api/auth'
import { CLAVE_TOKEN } from '@/api/http'
import { useCarritoStore } from './carrito'
import { useDestacadosStore } from './destacados'
import { useRecetarioStore } from './recetario'
import { useUbicacionStore } from './ubicacion'
import type {
  ItemMenu,
  RespuestaSolicitarCodigo,
  RolPersonal,
  RolToken,
  Seccion,
  UsuarioAutenticado,
} from '@/api/tipos'

/** Código de la fuente de adquisición, capturado del enlace `/r/CODIGO`. */
const CLAVE_FUENTE = 'rapidix.fuente'

function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave)
  } catch {
    return null
  }
}

/**
 * Prefijo de todo lo que la aplicacion guarda en el navegador.
 *
 * Cerrar sesion borra el prefijo entero en vez de una lista de claves: asi
 * una clave nueva que alguien anada manana se limpia sola, sin acordarse de
 * venir aqui.
 */
const PREFIJO = 'rapidix.'

/** Borra del navegador todo lo que guardo la aplicacion. */
function borrarTodoLoGuardado(): void {
  try {
    const claves = Object.keys(localStorage).filter((c) => c.startsWith(PREFIJO))
    claves.forEach((c) => localStorage.removeItem(c))
  } catch {
    // Almacenamiento bloqueado: no habia nada guardado que borrar.
  }
}

function escribir(clave: string, valor: string | null): void {
  try {
    if (valor === null) localStorage.removeItem(clave)
    else localStorage.setItem(clave, valor)
  } catch {
    // Navegador con el almacenamiento bloqueado: la sesión dura lo que la
    // pestaña, pero la app funciona igual.
  }
}

/**
 * Sesión del usuario (SPEC 02 §3.2).
 *
 * El token se guarda en `localStorage` y se revalida contra `GET /auth/yo` al
 * arrancar: un token caducado o firmado con otro secreto no debe dejar la
 * interfaz pintada como si hubiera sesión.
 */
export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(leer(CLAVE_TOKEN))
  const usuario = ref<UsuarioAutenticado | null>(null)
  const menu = ref<ItemMenu[]>([])
  /** true mientras revalida al arrancar. */
  const cargando = ref(false)
  /** El arranque ya se resolvió, con sesión o sin ella. */
  const listo = ref(false)

  const autenticado = computed(() => token.value !== null && usuario.value !== null)
  const esCliente = computed(() => usuario.value?.rol === 'CLIENTE')
  const esAsociado = computed(() => usuario.value?.rol === 'ASOCIADO')
  const secciones = computed<Seccion[]>(() => menu.value.map((i) => i.seccion))

  /**
   * Si el rol del token puede entrar a una sección.
   *
   * La interfaz no lleva su propia copia de `PERMISOS_POR_ROL`: pregunta por
   * el menú que devolvió la API y se atiene a él.
   */
  function puedeVer(seccion: Seccion): boolean {
    return secciones.value.includes(seccion)
  }

  function guardarToken(nuevo: string): void {
    token.value = nuevo
    escribir(CLAVE_TOKEN, nuevo)
  }

  async function cargarMenu(): Promise<void> {
    try {
      menu.value = await apiAuth.menu()
    } catch {
      // Sin menú no se puede navegar por el panel, pero la app de cliente sí
      // funciona: se deja vacío en vez de tumbar el arranque.
      menu.value = []
    }
  }

  /** Tras cualquier login: guarda el token, lee quién es y pide su menú. */
  async function establecerSesion(accessToken: string): Promise<void> {
    guardarToken(accessToken)
    usuario.value = await apiAuth.yo()
    await cargarMenu()
    await recuperarCarrito()
  }

  /**
   * Ata el carrito del navegador a esta sesión (HU-13).
   *
   * Solo para clientes: el personal del negocio no compra. Si falla no se
   * interrumpe el arranque —el carrito es lo de menos comparado con no poder
   * entrar—, y lo que haya en el navegador sigue funcionando igual.
   */
  async function recuperarCarrito(): Promise<void> {
    if (usuario.value?.rol !== 'CLIENTE') return
    await useCarritoStore()
      .adoptar(usuario.value.sub)
      .catch(() => {})
  }

  /**
   * Arranque de la aplicación: revalida el token guardado.
   *
   * Mientras dura, la interfaz muestra la pantalla de carga; si falla, se
   * limpia la sesión y se cae al login.
   */
  async function arrancar(): Promise<void> {
    if (listo.value) return
    if (!token.value) {
      listo.value = true
      return
    }

    cargando.value = true
    try {
      usuario.value = await apiAuth.yo()
      await cargarMenu()
      await recuperarCarrito()
    } catch {
      cerrarSesion()
    } finally {
      cargando.value = false
      listo.value = true
    }
  }

  /**
   * Cierra la sesion y **no deja nada de esta persona en el navegador**.
   *
   * No basta con tirar el token: el carrito sobrevive tres dias en
   * `localStorage`, asi que sin esto el siguiente que entrara en el mismo
   * dispositivo se encontraria la compra a medias del anterior. Se borra todo
   * lo guardado y se vacia lo que los demas stores tengan en memoria; lo
   * unico que sobrevive es lo que esta en la base de datos.
   *
   * La aplicacion no usa cookies: todo lo suyo vive en `localStorage` bajo el
   * prefijo `rapidix.`.
   */
  function cerrarSesion(): void {
    token.value = null
    usuario.value = null
    menu.value = []

    // Primero la memoria y despues el disco, en ese orden: vaciar el carrito
    // lo vuelve a persistir, asi que si se borrara antes la clave reaparecia.
    //
    // `olvidar` y no `vaciar`: lo que esta persona dejo guardado en el servidor
    // tiene que seguir ahi cuando vuelva a entrar. Se borra su rastro del
    // navegador, no su compra a medias.
    useCarritoStore().olvidar()
    useDestacadosStore().olvidar()
    useRecetarioStore().olvidar()
    useUbicacionStore().olvidar()

    borrarTodoLoGuardado()
  }

  // ------------------------------------------------------------------
  // Login de cliente (tres pasos) y de personal
  // ------------------------------------------------------------------

  /**
   * Paso 1. Si la API viene con `AUTH_OTP_BYPASS`, la respuesta trae el
   * código en `codigoAutomatico` y la pantalla de login entra sin pedirlo.
   */
  const solicitarCodigo = (telefono: string): Promise<RespuestaSolicitarCodigo> =>
    apiAuth.solicitarCodigo(telefono)

  /**
   * Verifica el OTP. Si la API responde `NOMBRE_REQUERIDO`, la pantalla pide
   * el nombre y vuelve a llamar aquí **con el mismo código**: la API lo deja
   * vivo a propósito.
   */
  async function verificarCodigo(datos: {
    telefono: string
    codigo: string
    nombre?: string
  }): Promise<{ esNuevo: boolean; cuponesNuevos: number }> {
    const fuenteCodigo = leer(CLAVE_FUENTE) ?? undefined
    const respuesta = await apiAuth.verificarCodigo({ ...datos, fuenteCodigo })
    await establecerSesion(respuesta.accessToken)
    // La atribución es del primer contacto: una vez usada, se descarta.
    escribir(CLAVE_FUENTE, null)
    return { esNuevo: respuesta.esNuevo, cuponesNuevos: respuesta.cuponesNuevos }
  }

  /**
   * Entra con el nombre en vez del teléfono, sin código. Provisional: la API
   * solo reconoce cuentas que ya existen y con un nombre que no se repite.
   */
  async function entrarPorNombre(
    quien: { nombre: string } | { id: string },
  ): Promise<{ esNuevo: boolean; cuponesNuevos: number }> {
    const respuesta = await apiAuth.entrarPorNombre(quien)
    await establecerSesion(respuesta.accessToken)
    return { esNuevo: respuesta.esNuevo, cuponesNuevos: respuesta.cuponesNuevos }
  }

  /**
   * Acceso directo por rol, sin credenciales. Solo funciona contra una API con
   * `AUTH_DEMO_LOGIN`; de la sesión para dentro es un login como cualquier otro.
   */
  async function entrarDirecto(rol: RolToken): Promise<void> {
    const respuesta = await apiAuth.entrarDirecto(rol)
    await establecerSesion(respuesta.accessToken)
  }

  /** Entra al Centro de Asociados; un número nuevo abre su registro. */
  async function entrarComoAsociado(telefono: string, codigo: string): Promise<void> {
    const respuesta = await apiAuth.verificarCodigoAsociado(telefono, codigo)
    await establecerSesion(respuesta.accessToken)
  }

  /** `rol` es la tarjeta del login por la que se entró. */
  async function loginStaff(
    nombreUsuario: string,
    password: string,
    rol?: RolPersonal,
  ): Promise<void> {
    const respuesta = await apiAuth.loginStaff(nombreUsuario, password, rol)
    await establecerSesion(respuesta.accessToken)
  }

  /** Guarda el código de fuente del enlace `rapidix.mx/r/CODIGO` o `?r=`. */
  function recordarFuente(codigo: string): void {
    if (codigo.trim()) escribir(CLAVE_FUENTE, codigo.trim())
  }

  return {
    token,
    usuario,
    menu,
    cargando,
    listo,
    autenticado,
    esCliente,
    esAsociado,
    secciones,
    puedeVer,
    arrancar,
    cerrarSesion,
    solicitarCodigo,
    verificarCodigo,
    entrarPorNombre,
    entrarDirecto,
    entrarComoAsociado,
    loginStaff,
    recordarFuente,
  }
})
