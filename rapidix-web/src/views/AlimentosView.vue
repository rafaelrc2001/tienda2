<script setup lang="ts">
/**
 * Alimentos Preparados: se eligen platillos por día, el lugar y el horario, y la
 * orden sale escrita por WhatsApp para que el negocio la atienda a mano.
 *
 * Los platillos son datos de ejemplo (`platillosEjemplo.ts`) hasta que se
 * conecten a los productos de Configuración, así que «Agregar» solo lleva la
 * cuenta en esta pantalla: no toca el carrito ni la API.
 *
 * Los iconos están recortados del diseño que mandó el negocio.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import {
  HORARIOS,
  diasDeEntrega,
  mensajeDeAlimentos,
  totalDe,
  yaPaso,
  type ComandaDelDia,
} from '@/utils/alimentos'
import { dinero } from '@/utils/formato'
import { crearGeocodificador } from '@/utils/geocodificacion'
import { enlaceAlNegocio } from '@/utils/whatsapp'
import { PLATILLOS_EJEMPLO, type Subgrupo } from './platillosEjemplo'
import iconoComida from '@/assets/servicios/alimentos/comida.png'
import iconoDesayunos from '@/assets/servicios/alimentos/desayunos.png'
import iconoLunch from '@/assets/servicios/alimentos/lunch.png'
import iconoSnacks from '@/assets/servicios/alimentos/snacks.png'
import iconoBebidas from '@/assets/servicios/alimentos/bebidas.png'
import iconoCalendario from '@/assets/servicios/alimentos/calendario.png'
import iconoPin from '@/assets/servicios/alimentos/pin.png'
import iconoCasa from '@/assets/servicios/alimentos/casa.png'
import iconoReloj from '@/assets/servicios/alimentos/reloj.png'
import iconoComanda from '@/assets/servicios/alimentos/comanda.png'
import iconoCarrito from '@/assets/servicios/alimentos/carrito.png'
import iconoWhatsapp from '@/assets/servicios/alimentos/whatsapp.png'

const PESTANAS: { clave: Subgrupo; etiqueta: string; icono: string }[] = [
  { clave: 'comida', etiqueta: 'Comida', icono: iconoComida },
  { clave: 'desayunos', etiqueta: 'Desayunos', icono: iconoDesayunos },
  { clave: 'lunch', etiqueta: 'Lunch', icono: iconoLunch },
  { clave: 'snacks', etiqueta: 'Snacks', icono: iconoSnacks },
  { clave: 'bebidas', etiqueta: 'Bebidas', icono: iconoBebidas },
]

const auth = useAuthStore()

const subgrupo = ref<Subgrupo>('comida')

const platillos = computed(() => PLATILLOS_EJEMPLO.filter((p) => p.subgrupo === subgrupo.value))

// --- ¿Cuándo lo necesitas? ---

const ahora = new Date()
const dias = diasDeEntrega(ahora)

type Modo = 'unico' | 'semana'
const modo = ref<Modo>('unico')

/** El día al que van los platillos que se agregan arriba. */
const diaActivo = ref(dias[0]!.clave)

/** Cuántos lleva de cada platillo, por día y por id. */
const pedidos = ref<Record<string, Record<string, number>>>({})

const cantidades = computed(() => pedidos.value[diaActivo.value] ?? {})

function fijar(id: string, cantidad: number): void {
  const delDia = { ...cantidades.value, [id]: cantidad }
  if (cantidad <= 0) delete delDia[id]
  pedidos.value[diaActivo.value] = delDia
}

/** Lo pedido en cada día, con el importe de cada platillo. */
const porDia = computed<ComandaDelDia[]>(() =>
  dias.map((dia) => ({
    dia,
    lineas: PLATILLOS_EJEMPLO.flatMap((p) => {
      const cantidad = pedidos.value[dia.clave]?.[p.id] ?? 0
      if (!cantidad) return []
      const { id, nombre, imagen } = p
      return [{ id, nombre, imagen, cantidad, importe: p.precio * cantidad }]
    }),
  })),
)

/** Lo que se pide de verdad: en «Pedido único» solo cuenta el día elegido. */
const comanda = computed(() =>
  porDia.value.filter(
    (d) => d.lineas.length > 0 && (modo.value === 'semana' || d.dia.clave === diaActivo.value),
  ),
)

const total = computed(() => totalDe(comanda.value))

/** Los siete días como se pintan; en «Pedido único» los demás salen vacíos. */
const tarjetasDia = computed(() =>
  porDia.value.map(({ dia }) => ({
    dia,
    lineas: comanda.value.find((c) => c.dia.clave === dia.clave)?.lineas ?? [],
  })),
)

/**
 * En «Toda la semana» tocar un día es pasar a llenarlo. En «Pedido único» es
 * cambiar la fecha, así que lo pedido se va con él. Se intercambia con lo que
 * tuviera ese día para no perder lo armado si vuelve a «Toda la semana».
 */
function elegirDia(clave: string): void {
  if (modo.value === 'unico' && clave !== diaActivo.value) {
    const suyo = pedidos.value[clave] ?? {}
    pedidos.value[clave] = cantidades.value
    pedidos.value[diaActivo.value] = suyo
  }
  diaActivo.value = clave
}

function cambiarModo(nuevo: Modo): void {
  // Si el día abierto está vacío, el pedido único se queda con el primero que sí tiene algo.
  if (nuevo === 'unico' && Object.keys(cantidades.value).length === 0) {
    const conAlgo = porDia.value.find((d) => d.lineas.length > 0)
    if (conAlgo) diaActivo.value = conAlgo.dia.clave
  }
  modo.value = nuevo
}

// --- ¿Dónde entregamos? ---

/* El mismo mapa del perfil y de envíos (Leaflet), que se baja solo al abrirlo. */
const mapaFallo = ref(false)
const MapaDireccion = defineAsyncComponent({
  loader: () => import('@/components/MapaDireccion.vue'),
  onError: (_error, _reintentar, rendirse) => {
    mapaFallo.value = true
    rendirse()
  },
})

const mapaAbierto = ref(false)
const punto = ref<{ lat: number; lng: number } | null>(null)
const direccion = ref('')
const buscandoDireccion = ref(false)

const geocodificador = crearGeocodificador(
  (campos) => {
    const partes = [campos?.calle, campos?.colonia, campos?.ciudad].filter(Boolean)
    // Sin respuesta quedan las coordenadas: el punto es válido aunque no tenga nombre.
    direccion.value = partes.join(', ') || coordenadas()
  },
  (ocupado) => {
    buscandoDireccion.value = ocupado
  },
)
onBeforeUnmount(() => geocodificador.detener())

function coordenadas(): string {
  return punto.value ? `${punto.value.lat.toFixed(5)}, ${punto.value.lng.toFixed(5)}` : ''
}

function moverPunto(nuevo: { lat: number; lng: number }): void {
  punto.value = nuevo
  // La dirección anterior ya no es la del pin: mientras llega la nueva no se enseña.
  direccion.value = coordenadas()
  geocodificador.buscar(nuevo.lat, nuevo.lng)
}

// --- Horario de entrega ---

const horario = ref<number | null>(null)

/** El horario es uno para todos los días: si uno es hoy, lo que ya pasó no sirve. */
const incluyeHoy = computed(() => comanda.value.some((d) => d.dia.esHoy))
const horarios = computed(() =>
  HORARIOS.map((h) => ({ ...h, pasado: incluyeHoy.value && yaPaso(h, ahora) })),
)
watch(horarios, (lista) => {
  if (lista.find((h) => h.inicio === horario.value)?.pasado) horario.value = null
})

// --- WhatsApp ---

const enlaceDudas = enlaceAlNegocio('Quiero saber más sobre alimentos preparados.')

/** Lo que aún no elige, para decírselo en vez de dejar el botón apagado sin razón. */
const faltantes = computed(() =>
  [
    comanda.value.length === 0 && 'tus platillos',
    !direccion.value.trim() && 'el lugar de entrega',
    horario.value === null && 'el horario',
  ].filter((f): f is string => f !== false),
)

const enlacePedido = computed(() =>
  faltantes.value.length > 0
    ? null
    : enlaceAlNegocio(
        mensajeDeAlimentos({
          cliente: auth.usuario?.nombre,
          comanda: comanda.value,
          direccion: direccion.value.trim(),
          punto: punto.value,
          horario: HORARIOS.find((h) => h.inicio === horario.value)?.etiqueta ?? '',
        }),
      ),
)

// Las filas de la pestaña anterior no deben quedar a media pista al volver.
const pista = ref<HTMLElement | null>(null)

function elegir(clave: Subgrupo): void {
  subgrupo.value = clave
  pista.value?.scrollTo({ left: 0 })
}
</script>

<template>
  <div class="alimentos">
    <header class="encabezado">
      <h1 class="titulo">Alimentos Preparados</h1>
      <p class="subtitulo">Olvídate del lunch, comida… ¡Nosotros lo resolvemos!</p>
    </header>

    <div class="pestanas" role="tablist" aria-label="Subgrupo">
      <button
        v-for="pestana in PESTANAS"
        :key="pestana.clave"
        type="button"
        role="tab"
        class="pestana"
        :class="{ activa: subgrupo === pestana.clave }"
        :aria-selected="subgrupo === pestana.clave"
        @click="elegir(pestana.clave)"
      >
        <img :src="pestana.icono" alt="" />
        {{ pestana.etiqueta }}
      </button>
    </div>

    <div ref="pista" class="platillos" role="tabpanel">
      <article v-for="platillo in platillos" :key="platillo.id" class="platillo">
        <img class="foto" :src="platillo.imagen" :alt="platillo.nombre" />
        <div class="cuerpo">
          <p class="nombre">{{ platillo.nombre }}</p>
          <p class="descripcion">{{ platillo.descripcion }}</p>
          <p class="precio">{{ dinero(platillo.precio) }} <span class="moneda">MXN</span></p>

          <div v-if="cantidades[platillo.id]" class="stepper">
            <button
              type="button"
              class="menos"
              :aria-label="`Quitar un ${platillo.nombre}`"
              @click="fijar(platillo.id, (cantidades[platillo.id] ?? 0) - 1)"
            >
              −
            </button>
            <span class="cuenta" aria-live="polite">{{ cantidades[platillo.id] }}</span>
            <button
              type="button"
              class="mas"
              :aria-label="`Añadir un ${platillo.nombre}`"
              @click="fijar(platillo.id, (cantidades[platillo.id] ?? 0) + 1)"
            >
              +
            </button>
          </div>
          <button v-else type="button" class="agregar" @click="fijar(platillo.id, 1)">
            + Agregar
          </button>
        </div>
      </article>
    </div>

    <section class="bloque">
      <div class="bloque-cabeza">
        <h2 class="bloque-titulo"><img :src="iconoCalendario" alt="" />¿Cuándo lo necesitas?</h2>
        <div class="modos" role="group" aria-label="Tipo de pedido">
          <button
            type="button"
            :class="{ activo: modo === 'unico' }"
            :aria-pressed="modo === 'unico'"
            @click="cambiarModo('unico')"
          >
            Pedido único
          </button>
          <button
            type="button"
            :class="{ activo: modo === 'semana' }"
            :aria-pressed="modo === 'semana'"
            @click="cambiarModo('semana')"
          >
            Toda la semana
          </button>
        </div>
      </div>
      <p class="nota">
        {{
          modo === 'unico'
            ? 'Elige el día en que quieres tu pedido.'
            : 'Toca un día y agrega arriba lo que quieres para ese día.'
        }}
      </p>

      <div class="dias">
        <button
          v-for="{ dia, lineas } in tarjetasDia"
          :key="dia.clave"
          type="button"
          class="dia"
          :class="{ activo: dia.clave === diaActivo }"
          :aria-pressed="dia.clave === diaActivo"
          @click="elegirDia(dia.clave)"
        >
          <span class="dia-cabeza">
            {{ dia.etiqueta }}
            <span class="palomita" :class="{ puesta: lineas.length > 0 }" aria-hidden="true">
              <svg v-if="lineas.length > 0" viewBox="0 0 12 12">
                <path d="M2.5 6.2l2.4 2.4 4.6-5" />
              </svg>
            </span>
          </span>
          <img v-if="lineas[0]" class="dia-foto" :src="lineas[0].imagen" alt="" />
          <span v-else class="dia-foto" />
          <span class="dia-platillo">{{ lineas[0]?.nombre ?? 'Sin elegir' }}</span>
          <span v-if="lineas.length > 1" class="dia-mas">+{{ lineas.length - 1 }} más</span>
        </button>
      </div>
    </section>

    <section class="bloque">
      <h2 class="bloque-titulo"><img :src="iconoPin" alt="" />¿Dónde entregamos?</h2>
      <!-- Sin mapa (no cargó Leaflet) queda escribir la dirección. -->
      <input
        v-if="mapaFallo"
        v-model="direccion"
        class="form-input campo"
        type="text"
        autocomplete="street-address"
        aria-label="Lugar de entrega"
        placeholder="Calle, número, colonia y ciudad"
      />
      <template v-else>
        <button
          type="button"
          class="lugar"
          :aria-expanded="mapaAbierto"
          @click="mapaAbierto = !mapaAbierto"
        >
          <img :src="iconoCasa" alt="" />
          <span class="lugar-texto" :class="{ vacio: !direccion }">
            {{
              buscandoDireccion
                ? 'Buscando la dirección…'
                : direccion || 'Elige el lugar en el mapa'
            }}
          </span>
          <svg
            class="flecha"
            :class="{ abierta: mapaAbierto }"
            viewBox="0 0 12 12"
            aria-hidden="true"
          >
            <path d="M4 2l4 4-4 4" />
          </svg>
        </button>
        <div v-if="mapaAbierto" class="elegir-mapa">
          <MapaDireccion
            :lat="punto?.lat ?? null"
            :lng="punto?.lng ?? null"
            pista="Arrastra el marcador o toca el mapa en el lugar exacto de entrega."
            @mover="moverPunto"
          />
          <button
            v-if="punto"
            type="button"
            class="btn-secondary listo"
            @click="mapaAbierto = false"
          >
            Usar este lugar
          </button>
        </div>
      </template>

      <label class="bloque-titulo chico" for="alimentos-horario">
        <img :src="iconoReloj" alt="" />Horario de entrega
      </label>
      <select id="alimentos-horario" v-model="horario" class="select-input campo">
        <option :value="null" disabled>Elige un horario</option>
        <option v-for="h in horarios" :key="h.inicio" :value="h.inicio" :disabled="h.pasado">
          {{ h.etiqueta }}
        </option>
      </select>
    </section>

    <section class="bloque">
      <h2 class="bloque-titulo"><img :src="iconoComanda" alt="" />Tu comanda</h2>
      <p v-if="comanda.length === 0" class="nota">Aún no agregas platillos.</p>
      <template v-for="{ dia, lineas } in comanda" :key="dia.clave">
        <p class="comanda-dia">{{ dia.etiqueta }}</p>
        <p v-for="linea in lineas" :key="linea.id" class="comanda-linea">
          <span>{{ linea.cantidad }} × {{ linea.nombre }}</span>
          <span>{{ dinero(linea.importe) }}</span>
        </p>
      </template>
      <p class="comanda-total">
        <span>Total:</span>
        <strong>{{ dinero(total) }} <span class="moneda">MXN</span></strong>
      </p>
    </section>

    <div class="acciones">
      <a :href="enlaceDudas" class="dudas" target="_blank" rel="noopener">
        <img :src="iconoWhatsapp" alt="" />
        <span>¿Dudas? Escríbenos por WhatsApp<strong>921 145 5847</strong></span>
      </a>
      <a
        v-if="enlacePedido"
        :href="enlacePedido"
        class="btn-primary confirmar"
        target="_blank"
        rel="noopener"
      >
        <img :src="iconoCarrito" alt="" />Confirmar Pedido →
      </a>
      <button v-else type="button" class="btn-primary confirmar" disabled>
        <img :src="iconoCarrito" alt="" />Confirmar Pedido →
      </button>
    </div>
    <p v-if="faltantes.length > 0" class="nota falta">Falta elegir: {{ faltantes.join(', ') }}.</p>
  </div>
</template>

<style scoped>
.encabezado {
  margin: 16px 18px 12px;
}

.titulo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 19px;
  color: var(--ink);
  margin: 0;
}

.subtitulo {
  font-size: 13px;
  color: var(--muted);
  margin: 2px 0 0;
}

/*
 * Las pestañas, los platillos y los días se deslizan de lado cuando no caben. El relleno
 * final va en `::after` porque Safari ignoraba el `padding-right` de un
 * contenedor flex con scroll.
 */
.pestanas,
.platillos,
.dias {
  display: flex;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}

.pestanas::-webkit-scrollbar,
.platillos::-webkit-scrollbar,
.dias::-webkit-scrollbar {
  display: none;
}

.pestanas::after,
.platillos::after,
.dias::after {
  content: '';
  flex: 0 0 10px;
}

.pestanas {
  gap: 8px;
  padding: 2px 0 6px 18px;
  margin-bottom: 8px;
}

.pestana {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin: 0;
  padding: 7px 14px 7px 10px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.pestana img {
  display: block;
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.pestana.activa {
  background: var(--terracotta);
  border-color: var(--terracotta);
  color: var(--white);
}

/* En la pestaña elegida el icono va en blanco, como el de «Comida» en el diseño. */
.pestana.activa img {
  filter: brightness(0) invert(1);
}

/*
 * La pista tiene relleno arriba y abajo para que `overflow` no corte la sombra
 * de las tarjetas.
 */
.platillos {
  gap: 10px;
  padding: 2px 0 12px 18px;
  scroll-snap-type: x proximity;
  scroll-padding-left: 18px;
}

.platillo {
  flex: 0 0 148px;
  display: flex;
  flex-direction: column;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  overflow: hidden;
  scroll-snap-align: start;
}

.foto {
  display: block;
  width: 100%;
  height: 104px;
  object-fit: cover;
  background: var(--cream-2);
}

/* Columna: el botón baja al pie para que todos queden a la misma altura. */
.cuerpo {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 10px 10px;
  text-align: center;
}

.nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  line-height: 1.25;
  color: var(--ink);
  margin: 0;
}

.descripcion {
  font-size: 11px;
  line-height: 1.3;
  color: var(--muted);
  margin: 3px 0 0;
}

.precio {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 16px;
  color: var(--terracotta);
  margin: auto 0 0;
  padding-top: 6px;
}

.moneda {
  font-size: 10px;
  font-weight: 700;
}

.agregar,
.stepper {
  width: 100%;
  height: 32px;
  margin-top: 8px;
}

.agregar {
  padding: 0;
  background: var(--cream-2);
  border: none;
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.stepper {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

/*
 * Safari de iPhone le pone a los botones su propio relleno: en un círculo de
 * ancho fijo descentra el signo. Se anula y el signo se centra con flex.
 */
.stepper button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  padding: 0;
  margin: 0;
  border-radius: 50%;
  font-weight: 800;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.stepper .menos {
  background: var(--white);
  border: 1.5px solid var(--line);
  color: var(--ink);
}

.stepper .mas {
  background: var(--terracotta);
  border: none;
  color: var(--white);
}

.cuenta {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}

.bloque {
  margin: 0 18px 12px;
  padding: 14px;
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
}

.bloque-cabeza {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bloque-titulo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
  margin: 0;
}

.bloque-titulo img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.bloque-titulo.chico {
  font-size: 13px;
  margin-top: 14px;
}

.bloque-titulo.chico img {
  width: 17px;
  height: 17px;
}

.nota {
  font-size: 12px;
  color: var(--muted);
  margin: 8px 0 0;
}

.modos {
  display: flex;
  padding: 3px;
  background: var(--cream-2);
  border: 1px solid var(--line);
  border-radius: 999px;
}

.modos button {
  margin: 0;
  padding: 6px 11px;
  background: none;
  border: none;
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 11.5px;
  color: var(--ink);
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.modos button.activo {
  background: var(--terracotta);
  color: var(--white);
}

/* La fila llega a las orillas del bloque: así se ve cortado el día que sigue. */
.dias {
  gap: 6px;
  margin: 10px -14px 0;
  padding-left: 14px;
}

.dia {
  flex: 0 0 84px;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 0;
  padding: 7px 5px 8px;
  background: var(--cream-2);
  border: 1.5px solid var(--line);
  border-radius: 12px;
  font-family: var(--font-body);
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.dia.activo {
  background: var(--white);
  border-color: var(--terracotta);
}

.dia-cabeza {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  white-space: nowrap;
}

.palomita {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  border: 1.5px solid var(--line);
  border-radius: 50%;
  background: var(--white);
}

.palomita.puesta {
  background: var(--sage);
  border-color: var(--sage);
}

.palomita svg,
.flecha {
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.palomita svg {
  color: var(--white);
}

.dia-foto {
  display: block;
  width: 100%;
  height: 44px;
  margin: 6px 0 5px;
  border-radius: 8px;
  background: var(--neutro);
  object-fit: cover;
}

.dia-platillo {
  font-size: 10.5px;
  line-height: 1.25;
}

.dia-mas {
  font-size: 10px;
  color: var(--muted);
}

.lugar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 10px 0 0;
  padding: 11px 12px;
  background: var(--cream-2);
  border: 1.5px solid var(--line);
  border-radius: 11px;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.lugar img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}

.lugar-texto {
  flex: 1;
  min-width: 0;
  font-family: var(--font-body);
  font-size: 13px;
  line-height: 1.3;
}

.lugar-texto.vacio {
  color: var(--muted);
}

.flecha {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.flecha.abierta {
  transform: rotate(90deg);
}

/*
 * `isolation`: Leaflet usa z-index de hasta 1000 y sin esto sus controles se
 * encimarían en las barras fijas. Alto en dvh para no tapar la pantalla del iPhone.
 */
.elegir-mapa {
  margin-top: 10px;
  isolation: isolate;
}

.elegir-mapa :deep(.mapa) {
  height: 320px;
  height: min(320px, 45dvh);
}

.listo {
  display: block;
  width: 100%;
  margin-top: 6px;
}

/* 16px evita que Safari de iPhone haga zoom al enfocar el campo. */
.campo {
  font-size: 16px;
  margin: 8px 0 0;
}

.comanda-dia {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12px;
  color: var(--terracotta-dark);
  margin: 10px 0 0;
}

.comanda-linea,
.comanda-total {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.comanda-linea {
  font-size: 13px;
  color: var(--ink);
  margin: 4px 0 0;
}

.comanda-total {
  align-items: baseline;
  margin: 12px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
}

.comanda-total strong {
  font-size: 19px;
  font-weight: 800;
  color: var(--terracotta);
}

/* Lado a lado como en el diseño; en pantallas muy angostas el segundo baja. */
.acciones {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 18px;
}

.dudas,
.confirmar {
  flex: 1 1 150px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  padding: 8px 10px;
  border-radius: 13px;
  text-decoration: none;
}

.dudas {
  background: var(--ink);
  color: var(--white);
  font-size: 10px;
  line-height: 1.25;
}

.dudas strong {
  display: block;
  font-family: var(--font-heading);
  font-size: 14px;
}

.dudas img {
  width: 30px;
  height: 30px;
  object-fit: contain;
}

.confirmar img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.nota.falta {
  margin: 8px 18px 0;
  text-align: center;
}
</style>
