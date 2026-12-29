<script setup lang="ts">
/**
 * Login.
 *
 * Porta el flujo del mockup: una tarjeta por modo de acceso (más PDV, el
 * cajero de tienda, que el mockup no tenía).
 *
 *  - Cliente entra con su número de WhatsApp, que es su cuenta. Pasa por un
 *    OTP de 6 dígitos que el mockup no tenía. Por el momento el mismo campo
 *    acepta también su nombre, y con él entra sin código (ver `enviarAcceso`).
 *  - Cada tarjeta del personal pide usuario y contraseña (las cuentas se dan
 *    de alta en Configuración → Usuarios). La tarjeta viaja al login: si la
 *    cuenta es de otro rol la API lo rechaza con `ROL_DISTINTO`.
 *  - Con `AUTH_DEMO_LOGIN` cada paso ofrece además entrar sin credenciales.
 *
 * El paso del nombre reenvía **el mismo código**: la API deja el OTP vivo
 * cuando responde `NOMBRE_REQUERIDO`, justo para esto.
 *
 * Verificado el teléfono se entra sin pantallas de por medio, se venga de un
 * alta o de un número ya conocido. El reconocimiento se nota en el Home, que
 * saluda por el nombre guardado, y del cupón de bienvenida avisa un aviso
 * flotante.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { apiAuth } from '@/api/auth'
import { ErrorApi } from '@/api/http'
import { inicioDe } from '@/router/guard'
import LoginAsociado from '@/components/LoginAsociado.vue'
import type { RolPersonal, RolToken, SugerenciaCliente } from '@/api/tipos'

type Paso = 'modo' | 'asociado' | 'telefono' | 'codigo' | 'nombre' | 'staff'

interface Tarjeta {
  rol: RolToken
  icono: string
  titulo: string
  descripcion: string
}

/** Las cinco tarjetas del prototipo, la de PDV y la del Centro de Asociados. */
const TARJETAS: Tarjeta[] = [
  {
    rol: 'CLIENTE',
    icono: '🧑‍🍳',
    titulo: 'Cliente',
    descripcion: 'Pide comida, guarda recetas y acumula saldo en tu Monedero electrónico',
  },
  {
    rol: 'ADMINISTRADOR',
    icono: '🛠️',
    titulo: 'Administrador',
    descripcion: 'Acceso completo al negocio',
  },
  { rol: 'RUTA', icono: '🛵', titulo: 'Ruta', descripcion: 'Repartidores: gestión de rutas' },
  {
    rol: 'OPERACIONES',
    icono: '🧭',
    titulo: 'Operaciones',
    descripcion: 'Seguimiento del día a día',
  },
  { rol: 'FINANZAS', icono: '💵', titulo: 'Finanzas', descripcion: 'Ingresos, gastos y clientes' },
  {
    rol: 'PDV',
    icono: '🏪',
    titulo: 'PDV',
    descripcion: 'Punto de venta: caja, inventario y corte de la tienda',
  },
  {
    rol: 'ASOCIADO',
    icono: '🤝',
    titulo: 'Asociado',
    descripcion: 'Ofrece productos y servicios y gana por cada operación',
  },
]

const auth = useAuthStore()
const ui = useUiStore()
const router = useRouter()
const route = useRoute()

const paso = ref<Paso>('modo')
const enviando = ref(false)
const error = ref('')

/** La API deja entrar sin credenciales. Se pregunta al abrir la pantalla. */
const accesoDirecto = ref(false)
/** Rol que se está firmando ahora mismo, para deshabilitar solo su tarjeta. */
const entrandoComo = ref<RolToken | null>(null)

const telefono = ref('')
const codigo = ref('')
const nombre = ref('')

/** Tarjeta del personal por la que se entró al formulario de usuario. */
const tarjetaStaff = ref<Tarjeta | null>(null)
const usuario = ref('')
const password = ref('')

function elegir(tarjeta: Tarjeta): void {
  if (tarjeta.rol === 'CLIENTE') {
    irA('telefono')
    return
  }
  if (tarjeta.rol === 'ASOCIADO') {
    irA('asociado')
    return
  }
  tarjetaStaff.value = tarjeta
  password.value = ''
  irA('staff')
}

onMounted(async () => {
  // Enlace de fuente de adquisición: `?r=CODIGO` o `/r/CODIGO`.
  const desdeQuery = route.query.r
  if (typeof desdeQuery === 'string') auth.recordarFuente(desdeQuery)

  try {
    accesoDirecto.value = (await apiAuth.modo()).demoLogin
  } catch {
    // Sin respuesta se asume la puerta cerrada: mejor pedir credenciales de
    // más que enseñar un acceso sin login que luego va a fallar.
    accesoDirecto.value = false
  }
})

onBeforeUnmount(() => clearTimeout(esperaSugerencias))

/** Entra con el rol de la tarjeta, sin pedir nada. */
async function entrarDirecto(rol: RolToken): Promise<void> {
  entrandoComo.value = rol
  error.value = ''
  try {
    await auth.entrarDirecto(rol)
    await entrar()
  } catch (fallo) {
    mostrarFallo(fallo)
  } finally {
    entrandoComo.value = null
  }
}

function irA(destino: Paso): void {
  error.value = ''
  paso.value = destino
}

/** Adónde va cada rol tras entrar. El personal empieza en el panel. */
async function entrar(): Promise<void> {
  const destino = typeof route.query.destino === 'string' ? route.query.destino : null
  if (destino) {
    await router.replace(destino)
    return
  }
  await router.replace(inicioDe(auth.esCliente, auth.esAsociado))
}

function mostrarFallo(fallo: unknown): void {
  error.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos completar la operación.'
}

/**
 * Lo que se escribió es un nombre y no un número. Basta con una letra: un
 * teléfono solo lleva dígitos, `+`, espacios, guiones y paréntesis.
 */
function esNombre(texto: string): boolean {
  return /\p{L}/u.test(texto)
}

function darBienvenida(esNuevo: boolean, cuponesNuevos: number): void {
  if (!esNuevo || cuponesNuevos <= 0) return
  ui.exito(
    cuponesNuevos === 1
      ? '¡Bienvenido! Tienes un cupón esperándote.'
      : `¡Bienvenido! Tienes ${cuponesNuevos} cupones esperándote.`,
  )
}

/**
 * El campo acepta número o nombre. Con número sigue el flujo del código; con
 * nombre se entra directo (provisional: la API solo reconoce cuentas que ya
 * existen, y si no lo encuentra o está repetido pide el número).
 */
async function enviarAcceso(): Promise<void> {
  const texto = telefono.value.trim()
  if (!texto) {
    error.value = 'Escribe tu número de WhatsApp o tu nombre'
    return
  }
  if (!esNombre(texto)) {
    await enviarTelefono()
    return
  }
  if (texto.length < 2) {
    error.value = 'Escribe tu nombre completo'
    return
  }

  enviando.value = true
  error.value = ''
  try {
    const { esNuevo, cuponesNuevos } = await auth.entrarPorNombre({ nombre: texto })
    darBienvenida(esNuevo, cuponesNuevos)
    await entrar()
  } catch (fallo) {
    mostrarFallo(fallo)
  } finally {
    enviando.value = false
  }
}

// ------------------------------------------------------------------
// Desplegable de sugerencias (provisional, como la entrada por nombre)
// ------------------------------------------------------------------

const sugerencias = ref<SugerenciaCliente[]>([])
/** El desplegable se ve: el campo tiene el foco y hay algo que sugerir. */
const desplegado = ref(false)
/** El renglón marcado con las flechas del teclado; -1 es ninguno. */
const marcada = ref(-1)
let esperaSugerencias: ReturnType<typeof setTimeout> | undefined
/** Teclear deprisa deja respuestas viejas en el aire: gana la última. */
let peticionSugerencias = 0

watch(telefono, (texto) => {
  clearTimeout(esperaSugerencias)
  const limpio = texto.trim()
  if (!limpio) {
    peticionSugerencias++
    sugerencias.value = []
    return
  }
  // Una pausa corta para no pedir una lista por cada letra.
  esperaSugerencias = setTimeout(() => void buscarSugerencias(limpio), 200)
})

async function buscarSugerencias(q: string): Promise<void> {
  const numero = ++peticionSugerencias
  try {
    const lista = await apiAuth.sugerencias(q)
    if (numero !== peticionSugerencias) return
    sugerencias.value = lista
    marcada.value = -1
  } catch {
    // Sin sugerencias se puede seguir entrando escribiendo y con «Continuar».
    if (numero === peticionSugerencias) sugerencias.value = []
  }
}

function cerrarSugerencias(): void {
  desplegado.value = false
  marcada.value = -1
}

/** Flechas para moverse por la lista, Enter para elegir, Esc para cerrarla. */
function teclaEnCampo(evento: KeyboardEvent): void {
  if (!desplegado.value || sugerencias.value.length === 0) return
  const total = sugerencias.value.length
  if (evento.key === 'ArrowDown') {
    evento.preventDefault()
    marcada.value = (marcada.value + 1) % total
  } else if (evento.key === 'ArrowUp') {
    evento.preventDefault()
    marcada.value = (marcada.value - 1 + total) % total
  } else if (evento.key === 'Enter' && marcada.value >= 0) {
    evento.preventDefault()
    void elegirSugerencia(sugerencias.value[marcada.value])
  } else if (evento.key === 'Escape') {
    cerrarSugerencias()
  }
}

/** Tocar una sugerencia entra a esa cuenta exacta, aunque su nombre se repita. */
async function elegirSugerencia(s: SugerenciaCliente): Promise<void> {
  cerrarSugerencias()
  telefono.value = s.nombre
  enviando.value = true
  error.value = ''
  try {
    const { esNuevo, cuponesNuevos } = await auth.entrarPorNombre({ id: s.id })
    darBienvenida(esNuevo, cuponesNuevos)
    await entrar()
  } catch (fallo) {
    mostrarFallo(fallo)
  } finally {
    enviando.value = false
  }
}

async function enviarTelefono(): Promise<void> {
  enviando.value = true
  error.value = ''
  try {
    const { expiraEnMinutos, codigoAutomatico } = await auth.solicitarCodigo(telefono.value.trim())

    // API con `AUTH_OTP_BYPASS`: el código viene en la respuesta y se entra de
    // largo. La pantalla de los seis dígitos ni se enseña; si el teléfono es
    // nuevo, `verificar` cae igual en el paso del nombre.
    if (codigoAutomatico) {
      codigo.value = codigoAutomatico
      await verificar()
      return
    }

    ui.info(`Te enviamos un código. Vence en ${expiraEnMinutos} minutos.`)
    codigo.value = ''
    paso.value = 'codigo'
  } catch (fallo) {
    mostrarFallo(fallo)
  } finally {
    enviando.value = false
  }
}

/**
 * Verifica el código y, si es un alta, pide el nombre sin volver a pedir el
 * código. `nombre` viaja solo cuando ya lo escribió.
 */
async function verificar(): Promise<void> {
  if (!/^\d{6}$/.test(codigo.value.trim())) {
    error.value = 'El código debe tener 6 dígitos'
    return
  }
  if (paso.value === 'nombre' && nombre.value.trim().length < 2) {
    error.value = 'Dinos cómo te llamas'
    return
  }

  enviando.value = true
  error.value = ''
  try {
    const { esNuevo, cuponesNuevos } = await auth.verificarCodigo({
      telefono: telefono.value.trim(),
      codigo: codigo.value.trim(),
      nombre: paso.value === 'nombre' ? nombre.value.trim() : undefined,
    })

    darBienvenida(esNuevo, cuponesNuevos)
    await entrar()
  } catch (fallo) {
    // La API pide el nombre y deja el mismo código vivo: se avanza de paso
    // sin tocar `codigo`.
    if (fallo instanceof ErrorApi && fallo.codigo === 'NOMBRE_REQUERIDO') {
      paso.value = 'nombre'
      error.value = ''
      return
    }
    mostrarFallo(fallo)
  } finally {
    enviando.value = false
  }
}

async function entrarComoStaff(): Promise<void> {
  if (!usuario.value.trim() || !password.value) {
    error.value = 'Escribe tu usuario y tu contraseña'
    return
  }
  enviando.value = true
  error.value = ''
  try {
    await auth.loginStaff(
      usuario.value.trim(),
      password.value,
      tarjetaStaff.value?.rol as RolPersonal | undefined,
    )
    await entrar()
  } catch (fallo) {
    mostrarFallo(fallo)
  } finally {
    enviando.value = false
  }
}
</script>

<template>
  <div class="login">
    <div class="login-logo-wrap">
      <div class="login-logo-bowl">
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M4 12h16M14 8l4 4-4 4"
            stroke="#FFFFFF"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </div>
      <div class="login-logo-text">RAPIDIX</div>
    </div>

    <!-- Paso 1: cómo entras -->
    <template v-if="paso === 'modo'">
      <div class="login-title">¿Cómo deseas ingresar?</div>
      <div class="login-subtitle">Elige el modo con el que quieres usar la app</div>

      <button
        v-for="tarjeta in TARJETAS"
        :key="tarjeta.rol"
        type="button"
        class="role-card"
        :class="{ 'client-card-highlight': tarjeta.rol === 'CLIENTE' }"
        @click="elegir(tarjeta)"
      >
        <span class="ico">{{ tarjeta.icono }}</span>
        <span class="txt">
          <span class="t">{{ tarjeta.titulo }}</span>
          <span class="s">{{ tarjeta.descripcion }}</span>
        </span>
        <span class="chev">›</span>
      </button>
    </template>

    <LoginAsociado v-else-if="paso === 'asociado'" @volver="irA('modo')" @listo="entrar" />

    <!-- Paso 2 del cliente: teléfono -->
    <form v-else-if="paso === 'telefono'" @submit.prevent="enviarAcceso">
      <button type="button" class="login-back" @click="irA('modo')">← Elegir otro modo</button>
      <div class="login-step-title">Ingresa con tu WhatsApp o tu nombre</div>
      <div class="login-step-sub">
        Usamos tu número o tu nombre para identificarte y mostrarte tus datos guardados.
      </div>

      <!-- Texto y no `tel`: en el móvil el teclado numérico no deja escribir el nombre. -->
      <label class="form-label" for="telefono">Número de WhatsApp o nombre</label>
      <!-- El desplegable sugiere clientes mientras se escribe; tocar uno entra. -->
      <div class="buscador">
        <input
          id="telefono"
          v-model="telefono"
          class="form-input"
          :class="{ 'is-invalid': error }"
          type="text"
          autocomplete="off"
          placeholder="Ej. 9211234567 o Ana López"
          role="combobox"
          aria-autocomplete="list"
          aria-controls="sugerencias-clientes"
          :aria-expanded="desplegado && sugerencias.length > 0"
          @focus="desplegado = true"
          @input="desplegado = true"
          @blur="cerrarSugerencias"
          @keydown="teclaEnCampo"
        />
        <ul
          v-if="desplegado && sugerencias.length > 0"
          id="sugerencias-clientes"
          class="sugerencias"
          role="listbox"
        >
          <!-- `mousedown.prevent`: si el campo perdiera el foco antes, la lista se
               cerraría y el toque no llegaría al renglón. -->
          <li
            v-for="(s, i) in sugerencias"
            :key="s.id"
            role="option"
            :aria-selected="i === marcada"
            :class="{ marcada: i === marcada }"
            @mousedown.prevent
            @click="elegirSugerencia(s)"
          >
            <span class="sugerencia-nombre">{{ s.nombre }}</span>
            <span class="sugerencia-tel">••• {{ s.telefonoFinal }}</span>
          </li>
        </ul>
      </div>
      <p v-if="error" class="form-error">{{ error }}</p>

      <button type="submit" class="btn-primary ancho" :disabled="enviando">
        {{ enviando ? 'Enviando…' : 'Continuar' }}
      </button>

      <!-- AUTH_DEMO_LOGIN: el cliente de prueba, sin teclear número. -->
      <template v-if="accesoDirecto">
        <div class="separador"><span>o</span></div>
        <button
          type="button"
          class="btn-secondary ancho"
          :disabled="entrandoComo !== null"
          @click="entrarDirecto('CLIENTE')"
        >
          {{ entrandoComo ? 'Entrando…' : 'Entrar como cliente de prueba' }}
        </button>
        <p class="login-aviso">Modo de pruebas: entra sin número ni código.</p>
      </template>
    </form>

    <!-- Paso 3 del cliente: código de 6 dígitos -->
    <form v-else-if="paso === 'codigo'" @submit.prevent="verificar">
      <button type="button" class="login-back" @click="irA('telefono')">← Cambiar número</button>
      <div class="login-step-title">Escribe tu código</div>
      <div class="login-step-sub">
        Te mandamos un código de 6 dígitos a <strong>{{ telefono }}</strong
        >.
      </div>

      <label class="form-label" for="codigo">Código de verificación</label>
      <input
        id="codigo"
        v-model="codigo"
        class="form-input campo-codigo"
        :class="{ 'is-invalid': error }"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder="000000"
      />
      <p v-if="error" class="form-error">{{ error }}</p>

      <button type="submit" class="btn-primary ancho" :disabled="enviando">
        {{ enviando ? 'Verificando…' : 'Entrar' }}
      </button>
      <button type="button" class="login-reenviar" :disabled="enviando" @click="enviarTelefono">
        No me llegó, enviar otro código
      </button>
    </form>

    <!-- Paso 4 del cliente: alta. Reenvía el mismo código. -->
    <form v-else-if="paso === 'nombre'" @submit.prevent="verificar">
      <button type="button" class="login-back" @click="irA('telefono')">← Cambiar número</button>
      <div class="login-step-title">¡Eres nuevo por aquí!</div>
      <div class="login-step-sub">
        No encontramos ese número. Dinos tu nombre para darte la bienvenida.
      </div>

      <label class="form-label" for="nombre">¿Cómo te llamas?</label>
      <input
        id="nombre"
        v-model="nombre"
        class="form-input"
        :class="{ 'is-invalid': error }"
        autocomplete="name"
        placeholder="Tu nombre completo"
      />
      <p v-if="error" class="form-error">{{ error }}</p>

      <button type="submit" class="btn-primary ancho" :disabled="enviando">
        {{ enviando ? 'Creando tu cuenta…' : 'Continuar' }}
      </button>
    </form>

    <!-- Personal del negocio: usuario y contraseña -->
    <form v-else @submit.prevent="entrarComoStaff">
      <button type="button" class="login-back" @click="irA('modo')">← Elegir otro modo</button>
      <div class="login-step-title">
        {{ tarjetaStaff?.icono }} {{ tarjetaStaff?.titulo ?? 'Personal del negocio' }}
      </div>
      <div class="login-step-sub">Entra con el usuario y la contraseña de tu cuenta.</div>

      <label class="form-label" for="usuario">Usuario</label>
      <input
        id="usuario"
        v-model="usuario"
        class="form-input"
        autocapitalize="none"
        autocorrect="off"
        spellcheck="false"
        autocomplete="username"
        placeholder="Tu usuario"
      />

      <label class="form-label" for="password">Contraseña</label>
      <input
        id="password"
        v-model="password"
        class="form-input"
        :class="{ 'is-invalid': error }"
        type="password"
        autocomplete="current-password"
        placeholder="••••••••"
      />
      <p v-if="error" class="form-error">{{ error }}</p>

      <button type="submit" class="btn-primary ancho" :disabled="enviando">
        {{ enviando ? 'Entrando…' : 'Entrar' }}
      </button>

      <!-- AUTH_DEMO_LOGIN: entra con el rol de la tarjeta sin credenciales. -->
      <template v-if="accesoDirecto && tarjetaStaff">
        <div class="separador"><span>o</span></div>
        <button
          type="button"
          class="btn-secondary ancho"
          :disabled="entrandoComo !== null"
          @click="entrarDirecto(tarjetaStaff.rol)"
        >
          {{ entrandoComo ? 'Entrando…' : 'Entrar sin contraseña' }}
        </button>
        <p class="login-aviso">Modo de pruebas: entra sin usuario ni contraseña.</p>
      </template>
    </form>
  </div>
</template>

<style scoped>
/* Separa las tarjetas de prueba del login real, para que no se confundan. */
.separador {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0 14px;
  color: var(--muted);
  font-size: 11.5px;
}

.separador::before,
.separador::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line);
}

.login {
  min-height: 100dvh;
  background: var(--cream);
  padding: 34px 24px;
  overflow-y: auto;
}

.login-logo-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 28px;
}

.login-logo-bowl {
  width: 66px;
  height: 44px;
  background: var(--terracotta);
  border-radius: 0 0 34px 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 8px;
}

.login-logo-bowl svg {
  width: 30px;
  height: 30px;
}

.login-logo-text {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 21px;
  color: var(--terracotta);
  letter-spacing: 0.03em;
}

.login-title {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 17px;
  color: var(--ink);
  text-align: center;
  margin-bottom: 6px;
}

.login-subtitle {
  font-size: 12.5px;
  color: var(--muted);
  text-align: center;
  margin-bottom: 22px;
}

.role-card {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  text-align: left;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 16px;
  padding: 14px 16px;
  margin-bottom: 12px;
  cursor: pointer;
  box-shadow: var(--shadow);
  font-family: inherit;
}

.role-card .ico {
  font-size: 26px;
  width: 44px;
  height: 44px;
  background: var(--cream-2);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.role-card .txt {
  flex: 1;
  min-width: 0;
}

.role-card .t {
  display: block;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 14px;
  color: var(--ink);
}

.role-card .s {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-top: 2px;
}

.role-card .chev {
  font-size: 18px;
  color: var(--muted);
  flex-shrink: 0;
}

.role-card.client-card-highlight {
  border-color: var(--terracotta);
  background: linear-gradient(135deg, #fff3e0, #ffe0b2);
}

.role-card:disabled {
  opacity: 0.55;
  cursor: default;
}

.login-aviso {
  font-size: 11px;
  color: var(--muted);
  text-align: center;
  margin-top: 14px;
}

.login-back {
  background: none;
  border: none;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
  padding: 0;
  margin-bottom: 16px;
  text-align: left;
  display: block;
}

.login-step-title {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 16px;
  color: var(--ink);
  margin-bottom: 6px;
}

.login-step-sub {
  font-size: 12.5px;
  color: var(--muted);
  margin-bottom: 18px;
  line-height: 1.5;
}

.ancho {
  width: 100%;
  margin-top: 6px;
}

/* El desplegable flota debajo del campo, encima del botón «Continuar». */
.buscador {
  position: relative;
}

.sugerencias {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 10;
  margin: 4px 0 0;
  padding: 4px 0;
  list-style: none;
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  max-height: 264px;
  overflow-y: auto;
}

.sugerencias li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  cursor: pointer;
  font-size: 14px;
  color: var(--ink);
}

.sugerencias li + li {
  border-top: 1px solid var(--line);
}

.sugerencias li:hover,
.sugerencias li.marcada {
  background: var(--cream-2);
}

.sugerencia-nombre {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.sugerencia-tel {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.campo-codigo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 22px;
  letter-spacing: 0.4em;
  text-align: center;
}

.login-reenviar {
  display: block;
  width: 100%;
  background: none;
  border: none;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
  padding: 14px 4px 0;
}
</style>
