<script setup lang="ts">
/**
 * Home del cliente (Word 4.1).
 *
 * Saludo, el logo «Tu tiempo vale más», los servicios de «¿Qué te está
 * quitando tiempo hoy?» y la tira "Para ti hoy". Lo que el mockup simulaba con
 * datos locales aquí sale de la API.
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { http, ErrorApi } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { useDestacadosStore } from '@/stores/destacados'
import { dinero } from '@/utils/formato'
import type { MiCupon, RecetaPausada } from '@/api/tipos'
import iconoTienda from '@/assets/servicios/tienda.svg'
import iconoRecargas from '@/assets/servicios/recargas.svg'
import iconoServicios from '@/assets/servicios/servicios.svg'
import iconoAlimentos from '@/assets/servicios/alimentos.svg'
import iconoTramites from '@/assets/servicios/tramites.svg'
import iconoMandados from '@/assets/servicios/mandados.svg'

const auth = useAuthStore()
const destacados = useDestacadosStore()
const router = useRouter()

const pausada = ref<RecetaPausada | null>(null)
const cargandoPausada = ref(true)
const quitando = ref(false)

/**
 * Servicios de «¿Qué te está quitando tiempo hoy?». Hoy todos tienen pantalla;
 * si se agrega uno sin `ruta` se muestra igual, para que el cliente sepa lo que
 * viene, y al tocarlo avisa «Próximamente» en vez de llevar a ningún lado.
 *
 * Los iconos son ilustraciones SVG propias y no emojis: el emoji cambia de
 * dibujo entre iPhone, Android y Windows, y no hay ninguno de bolsa del súper
 * con verduras, certificado o repartidor.
 */
const SERVICIOS: { clave: string; icono: string; etiqueta: string; ruta?: string }[] = [
  { clave: 'tienda', icono: iconoTienda, etiqueta: 'Tienda y Súper', ruta: '/tienda' },
  { clave: 'recargas', icono: iconoRecargas, etiqueta: 'Recargas y Saldo', ruta: '/recargas' },
  { clave: 'servicios', icono: iconoServicios, etiqueta: 'Pago de Servicios', ruta: '/servicios' },
  {
    clave: 'alimentos',
    icono: iconoAlimentos,
    etiqueta: 'Alimentos preparados',
    ruta: '/alimentos',
  },
  { clave: 'mandados', icono: iconoMandados, etiqueta: 'Envíos y mandados', ruta: '/envios' },
  { clave: 'tramites', icono: iconoTramites, etiqueta: 'Trámites y Gestiones', ruta: '/tramites' },
]

/** El servicio sin pantalla que el cliente tocó, para decirle que viene pronto. */
const proximamente = ref<string | null>(null)

/** Cupones vigentes del cliente, para la tira "Para ti hoy". */
const cupones = ref<MiCupon[]>([])

/**
 * Cupón de ciclo de vida vigente, que encabeza "Para ti hoy" (Word 4.1).
 *
 * Se pinta como una noticia más, pero generada aquí a partir del cupón en vez
 * de escrita por el administrador: es la que más le sirve al cliente y por eso
 * va primero. Si tiene varios, gana el que antes vence.
 *
 * `GET /cupones` ya los devuelve solo vigentes y ordenados por vencimiento,
 * así que basta con quedarse con el primero de origen LIFECYCLE.
 */
const cuponDestacado = computed<MiCupon | null>(
  () => cupones.value.find((c) => c.sourceKind === 'LIFECYCLE') ?? null,
)

/** El descuento del cupón, en el formato corto de la insignia. */
const descuentoCupon = computed<string>(() => {
  const cupon = cuponDestacado.value
  if (!cupon) return ''
  return cupon.discountType === 'PERCENTAGE'
    ? `${cupon.discountValue}% OFF`
    : `${dinero(cupon.discountValue)} OFF`
})

onMounted(async () => {
  // Las tres llamadas son independientes: una que falle no debe dejar las
  // otras sin pintar.
  void cargarPausada()
  destacados.cargar().catch(() => {})
  void cargarCupones()
})

async function cargarCupones(): Promise<void> {
  try {
    cupones.value = await http.get<MiCupon[]>('/cupones')
  } catch {
    // El personal del negocio no tiene cupones y la API responde 403: el Home
    // simplemente no destaca ninguno.
    cupones.value = []
  }
}

async function cargarPausada(): Promise<void> {
  cargandoPausada.value = true
  try {
    pausada.value = await http.get<RecetaPausada | null>('/recetario/pausada')
  } catch (fallo) {
    // El recetario bloqueado por inactividad se trata en su pantalla, no
    // aquí: el Home simplemente no enseña banner.
    if (!(fallo instanceof ErrorApi)) throw fallo
    pausada.value = null
  } finally {
    cargandoPausada.value = false
  }
}

async function continuarReceta(): Promise<void> {
  if (pausada.value) await router.push(`/recetario/${pausada.value.recetaId}`)
}

async function cancelarPausa(): Promise<void> {
  quitando.value = true
  try {
    await http.delete('/recetario/pausada')
    pausada.value = null
  } finally {
    quitando.value = false
  }
}

function abrirServicio(servicio: (typeof SERVICIOS)[number]): void {
  if (servicio.ruta) {
    void router.push(servicio.ruta)
    return
  }
  proximamente.value = servicio.etiqueta
}
</script>

<template>
  <div class="home">
    <!-- Logo de marca: corazón con la flecha que sube, el nombre y el lema. -->
    <header class="marca">
      <img
        class="marca-logo"
        src="/icono_nuevo_sistema.jpeg"
        alt="Rapidix, tu tiempo vale más"
        width="824"
        height="796"
      />
    </header>

    <!-- El saludo va bajo el logo: arriba de todo quedaba despegado del resto. -->
    <div class="greeting-row">
      <span class="greeting-hola">Hola, {{ auth.usuario?.nombre ?? 'qué gusto verte' }}</span>
    </div>

    <!-- Banner de la receta en pausa: solo puede haber una a la vez. -->
    <div v-if="cargandoPausada" class="banner-skeleton" aria-hidden="true" />
    <div v-else-if="pausada" class="paused-banner">
      <div class="paused-banner-top">
        <span class="paused-emoji">
          <img v-if="pausada.imagenUrl" :src="pausada.imagenUrl" :alt="pausada.nombre" />
          <template v-else>{{ pausada.emoji ?? '🍲' }}</template>
        </span>
        <div>
          <p class="paused-label">Receta en pausa</p>
          <p class="paused-name">{{ pausada.nombre }}</p>
        </div>
      </div>
      <div class="paused-actions">
        <button type="button" class="btn-primary" @click="continuarReceta">Continuar</button>
        <button type="button" class="btn-cancel" :disabled="quitando" @click="cancelarPausa">
          Cancelar
        </button>
      </div>
    </div>

    <section class="servicios">
      <p class="servicios-pregunta">¿Qué te está quitando tiempo hoy?</p>
      <div class="servicios-fila">
        <button
          v-for="servicio in SERVICIOS"
          :key="servicio.clave"
          type="button"
          class="servicio"
          @click="abrirServicio(servicio)"
        >
          <span class="servicio-icono" aria-hidden="true">
            <img :src="servicio.icono" alt="" />
          </span>
          <span class="servicio-etiqueta">{{ servicio.etiqueta }}</span>
        </button>
      </div>
      <p v-if="proximamente" class="servicios-pronto" role="status">Próximamente</p>
    </section>

    <h2 class="section-title"><span class="accent-bar" />Para ti hoy</h2>

    <div v-if="destacados.cargando" class="promo-strip" aria-hidden="true">
      <div v-for="n in 2" :key="n" class="promo-mini promo-skeleton" />
    </div>
    <div v-else-if="cuponDestacado || destacados.noticias.length > 0" class="promo-strip">
      <!--
        Noticia generada a partir del cupón de ciclo de vida vigente. Va
        siempre primera: es lo que el cliente puede usar hoy mismo.
      -->
      <RouterLink v-if="cuponDestacado" to="/cupones" class="promo-mini es-cupon">
        <span class="tag">{{ descuentoCupon }}</span>
        <span class="txt">{{ cuponDestacado.customerMessage ?? cuponDestacado.title }}</span>
        <span class="codigo">{{ cuponDestacado.code }}</span>
      </RouterLink>

      <RouterLink
        v-for="noticia in destacados.noticias.slice(0, 3)"
        :key="noticia.id"
        to="/destacados"
        class="promo-mini"
      >
        <span class="tag">{{ noticia.badge }}</span>
        <span class="txt">{{ noticia.titulo }}</span>
      </RouterLink>
    </div>
    <p v-else class="empty-block">Todavía no hay promociones. Vuelve pronto.</p>
  </div>
</template>

<style scoped>
.marca {
  display: flex;
  justify-content: center;
  margin: 14px 18px 0;
}

/*
 * El JPEG trae fondo blanco: `multiply` lo funde con el gris de la pantalla
 * para que no se vea un cuadro blanco. Funciona igual en Safari y Android.
 * Va recortado al dibujo, sin margen blanco, para que «Para ti hoy» entre en
 * la primera vista del teléfono.
 */
.marca-logo {
  display: block;
  width: 170px;
  max-width: 50%;
  height: auto;
  mix-blend-mode: multiply;
}

.banner-skeleton {
  margin: 14px 18px 4px;
  height: 118px;
  border-radius: 18px;
  background: var(--cream-2);
  animation: latido 1.3s ease-in-out infinite;
}

.paused-banner {
  margin: 14px 18px 4px;
  background: linear-gradient(135deg, #fff3e0, #ffe0b2);
  border: 1.5px solid var(--gold-dark);
  border-radius: 18px;
  padding: 14px;
  box-shadow: var(--shadow);
}

.paused-banner-top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.paused-emoji {
  width: 46px;
  height: 46px;
  border-radius: 12px;
  background: var(--white);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  flex-shrink: 0;
  box-shadow: var(--shadow);
  overflow: hidden;
}

.paused-emoji img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.paused-label {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 10px;
  color: var(--terracotta-dark);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin: 0;
}

.paused-name {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13.5px;
  color: var(--ink);
  margin: 2px 0 0;
}

.paused-actions {
  display: flex;
  gap: 8px;
}

.paused-actions .btn-primary,
.paused-actions .btn-cancel {
  flex: 1;
  font-size: 11.5px;
  padding: 10px 8px;
}

.greeting-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 8px;
  margin: 10px 18px 0;
}

.greeting-hola {
  font-family: var(--font-display);
  font-weight: 700;
  font-style: italic;
  color: var(--terracotta);
  font-size: 19px;
}

/*
 * Panel gris con las tarjetas blancas de servicios en una fila. Es contenedor
 * de consultas para que el ancho de cada tarjeta dependa del panel y no de la
 * ventana (la app de cliente es una columna de 430px también en escritorio).
 * El relleno lateral va en la fila, no aquí, para que el carrusel corte el
 * icono siguiente en la orilla del panel.
 */
.servicios {
  container-type: inline-size;
  margin: 12px 12px 14px;
  padding: 14px 0 12px;
  background: var(--cream-2);
  border-radius: 18px;
}

.servicios-pregunta {
  font-family: var(--font-heading);
  font-weight: 500;
  font-size: 15px;
  color: var(--ink);
  text-align: center;
  margin: 0 8px 12px;
}

/*
 * Carrusel cuando no caben los seis: se desliza de lado y deja ver medio icono
 * del siguiente para que se note que hay más. El ancho se calcula para que
 * queden visibles 5.5 tarjetas (4.5 en pantallas angostas), contando el
 * relleno izquierdo de 8px y los huecos de 6px. Los 60px de arriba son el
 * respaldo para navegadores sin unidades `cqi` (Safari < 16).
 *
 * El relleno de arriba y abajo deja respirar la sombra, que `overflow` cortaría.
 * El relleno final va en `::after` porque Safari ignoraba el `padding-right` de
 * un contenedor flex con scroll.
 */
.servicios-fila {
  --hueco: 6px;
  display: flex;
  gap: var(--hueco);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x proximity;
  scroll-padding-left: 8px;
  scrollbar-width: none;
  padding: 2px 0 4px 8px;
}

.servicios-fila::-webkit-scrollbar {
  display: none;
}

.servicios-fila::after {
  content: '';
  flex: 0 0 calc(8px - var(--hueco));
}

.servicios-fila .servicio {
  flex: 0 0 60px;
  flex-basis: calc((100cqi - 8px - 5 * var(--hueco)) / 5.5);
  scroll-snap-align: start;
}

@container (max-width: 379px) {
  .servicios-fila .servicio {
    flex-basis: calc((100cqi - 8px - 4 * var(--hueco)) / 4.5);
  }
}

/* Caben los seis con al menos 60px cada uno: se muestran todos, sin carrusel. */
@container (min-width: 406px) {
  .servicios-fila {
    overflow-x: visible;
    padding-right: 8px;
  }

  .servicios-fila::after {
    display: none;
  }

  .servicios-fila .servicio {
    flex: 1 1 0;
    min-width: 0;
  }
}

.servicio {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 0;
  background: none;
  border: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.servicio-icono {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 14px;
  background: var(--white);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.15s ease;
}

.servicio-icono img {
  display: block;
  width: 72%;
  height: 72%;
}

.servicio:active .servicio-icono {
  transform: scale(0.93);
}

.servicio-etiqueta {
  font-family: var(--font-heading);
  font-weight: 500;
  font-size: 11.5px;
  line-height: 1.25;
  color: var(--ink);
  text-align: center;
}

.servicios-pronto {
  margin: 10px 4px 0;
  font-size: 12px;
  color: var(--muted);
  text-align: center;
}

.promo-strip {
  margin: 0 18px 6px;
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding-bottom: 4px;
  scrollbar-width: none;
}

.promo-strip::-webkit-scrollbar {
  display: none;
}

.promo-mini {
  flex-shrink: 0;
  width: 210px;
  border-radius: 16px;
  padding: 14px;
  background: var(--navy);
  color: var(--white);
  font-family: var(--font-heading);
  text-decoration: none;
  display: block;
}

.promo-mini .tag {
  display: block;
  font-size: 10px;
  font-weight: 700;
  color: var(--gold);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

/* La tarjeta del cupón se separa de las noticias del administrador. */
.promo-mini.es-cupon {
  background: var(--terracotta);
}

.promo-mini.es-cupon .tag {
  color: var(--cream);
}

.promo-mini.es-cupon .codigo {
  display: inline-block;
  margin-top: 8px;
  padding: 3px 8px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.18);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.promo-mini .txt {
  display: block;
  font-size: 13px;
  font-weight: 600;
  margin-top: 4px;
  line-height: 1.3;
}

.promo-skeleton {
  height: 74px;
  background: var(--cream-2);
  animation: latido 1.3s ease-in-out infinite;
}

@keyframes latido {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.5;
  }
}

@media (prefers-reduced-motion: reduce) {
  .banner-skeleton,
  .promo-skeleton {
    animation: none;
  }
}
</style>
