<script setup lang="ts">
/**
 * Pago de Servicios: solo la interfaz.
 *
 * El cliente busca o elige un servicio (luz, agua, gas…), escoge la compañía,
 * escribe su número de referencia y el monto. «Pagar servicio» todavía no cobra
 * nada: no hay proveedor de pagos de servicios ni endpoint en la API. Al tocarlo
 * se avisa que el pago en línea llega pronto, para que nadie crea que ya pagó.
 *
 * Cuando exista el proveedor, el monto debe salir de la consulta del recibo en
 * el backend y no de lo que escriba el cliente, igual que los precios del carrito.
 */
import { computed, ref, watch } from 'vue'
import { dinero } from '@/utils/formato'
// Iconos recortados del diseño que mandó el negocio, para que se vean tal cual.
import iconoLuz from '@/assets/servicios/pagos/luz.png'
import iconoAgua from '@/assets/servicios/pagos/agua.png'
import iconoGas from '@/assets/servicios/pagos/gas.png'
import iconoTelefonia from '@/assets/servicios/pagos/telefonia.png'
import iconoTv from '@/assets/servicios/pagos/tv.png'
import iconoTag from '@/assets/servicios/pagos/tag.png'
import iconoGobierno from '@/assets/servicios/pagos/gobierno.png'
import iconoCatalogos from '@/assets/servicios/pagos/catalogos.png'

interface Servicio {
  clave: string
  icono: string
  nombre: string
  /** Compañías que se pueden elegir dentro del servicio. */
  empresas: string[]
  /** Cómo se llama el dato que pide el recibo de ese servicio. */
  referencia: string
}

const SERVICIOS: Servicio[] = [
  {
    clave: 'luz',
    icono: iconoLuz,
    nombre: 'Luz (CFE)',
    empresas: ['CFE'],
    referencia: 'Número de servicio (12 dígitos)',
  },
  {
    clave: 'agua',
    icono: iconoAgua,
    nombre: 'Agua',
    empresas: ['Agua y Drenaje de Monterrey'],
    referencia: 'Número de cuenta',
  },
  {
    clave: 'gas',
    icono: iconoGas,
    nombre: 'Gas',
    empresas: ['Naturgy', 'Engie', 'Gas Natural del Noroeste'],
    referencia: 'Número de cuenta',
  },
  {
    clave: 'telefonia',
    icono: iconoTelefonia,
    nombre: 'Telefonía e Internet',
    empresas: ['Telmex', 'Izzi', 'Totalplay', 'Megacable'],
    referencia: 'Número telefónico o de cuenta',
  },
  {
    clave: 'tv',
    icono: iconoTv,
    nombre: 'TV de Paga',
    empresas: ['Sky', 'Dish'],
    referencia: 'Número de cuenta',
  },
  {
    clave: 'tag',
    icono: iconoTag,
    nombre: 'Tag / Autopistas',
    empresas: ['Pase', 'TeleVía', 'IAVE'],
    referencia: 'Número de tag',
  },
  {
    clave: 'gobierno',
    icono: iconoGobierno,
    nombre: 'Gobierno y Predial',
    empresas: ['Predial Monterrey', 'Refrendo vehicular NL', 'Tenencia NL'],
    referencia: 'Expediente catastral o placa',
  },
  {
    clave: 'catalogos',
    icono: iconoCatalogos,
    nombre: 'Catálogos y Otros',
    empresas: ['Avon', 'Natura', 'Jafra', 'Price Shoes'],
    referencia: 'Número de cuenta o de pedido',
  },
]

const busqueda = ref('')
const servicio = ref<Servicio | null>(null)
const empresa = ref('')
const referencia = ref('')
const montoTexto = ref('')
const aviso = ref<string | null>(null)

/** Quita acentos y mayúsculas: «telefonia» encuentra «Telefonía». */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** La búsqueda mira el nombre del servicio y también sus compañías («izzi»). */
const visibles = computed<Servicio[]>(() => {
  const q = normalizar(busqueda.value.trim())
  if (!q) return SERVICIOS
  return SERVICIOS.filter((s) => normalizar([s.nombre, ...s.empresas].join(' ')).includes(q))
})

const monto = computed<number | null>(() => {
  const valor = Number(montoTexto.value.replace(/[$,\s]/g, ''))
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) / 100 : null
})

const listo = computed(
  () => !!servicio.value && !!empresa.value && referencia.value.trim().length > 0 && !!monto.value,
)

function elegir(opcion: Servicio): void {
  if (servicio.value?.clave === opcion.clave) return
  servicio.value = opcion
  // Si el servicio tiene una sola compañía no tiene caso pedir que la elija.
  empresa.value = opcion.empresas.length === 1 ? opcion.empresas[0]! : ''
  referencia.value = ''
  montoTexto.value = ''
}

// Cualquier cambio en el formulario borra el aviso de «pronto», que ya no aplica.
watch([servicio, empresa, referencia, montoTexto], () => {
  aviso.value = null
})

function pagar(): void {
  aviso.value = 'El pago de servicios en línea llega muy pronto a Rapidix. Aún no se cobró nada.'
}
</script>

<template>
  <div class="servicios">
    <header class="encabezado">
      <h1 class="titulo">Pago de Servicios</h1>
      <p class="subtitulo">Paga tus recibos de forma rápida y segura</p>
    </header>

    <div class="buscador">
      <span class="buscador-icono" aria-hidden="true">🔍</span>
      <input
        v-model="busqueda"
        class="form-input"
        type="search"
        placeholder="Buscar servicio o empresa"
        aria-label="Buscar servicio o empresa"
      />
    </div>

    <h2 class="section-title"><span class="accent-bar" />Servicios disponibles</h2>
    <div v-if="visibles.length" class="rejilla" role="radiogroup" aria-label="Servicio a pagar">
      <button
        v-for="opcion in visibles"
        :key="opcion.clave"
        type="button"
        role="radio"
        class="tarjeta"
        :class="{ activo: servicio?.clave === opcion.clave }"
        :aria-checked="servicio?.clave === opcion.clave"
        @click="elegir(opcion)"
      >
        <img class="tarjeta-icono" :src="opcion.icono" alt="" />
        <span class="tarjeta-nombre">{{ opcion.nombre }}</span>
        <span v-if="opcion.empresas.length > 1" class="tarjeta-empresas">
          {{ opcion.empresas.slice(0, 3).join(', ') }}
        </span>
      </button>
    </div>
    <p v-else class="empty-block">
      No encontramos «{{ busqueda.trim() }}». Prueba con otro nombre.
    </p>

    <section v-if="servicio" class="form-block pago" aria-live="polite">
      <div class="pago-encabezado">
        <div>
          <p class="pago-rotulo">Servicio seleccionado:</p>
          <p class="pago-servicio">{{ servicio.nombre }}</p>
        </div>
        <img class="pago-icono" :src="servicio.icono" alt="" />
      </div>

      <template v-if="servicio.empresas.length > 1">
        <p class="form-label">Compañía</p>
        <div class="empresas" role="radiogroup" aria-label="Compañía">
          <button
            v-for="nombre in servicio.empresas"
            :key="nombre"
            type="button"
            role="radio"
            class="empresa"
            :class="{ activo: empresa === nombre }"
            :aria-checked="empresa === nombre"
            @click="empresa = nombre"
          >
            {{ nombre }}
          </button>
        </div>
      </template>

      <label class="form-label" for="servicio-referencia">{{ servicio.referencia }}</label>
      <input
        id="servicio-referencia"
        v-model="referencia"
        class="form-input"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        placeholder="0123 4567 8901"
      />

      <label class="form-label" for="servicio-monto">Monto a pagar</label>
      <input
        id="servicio-monto"
        v-model="montoTexto"
        class="form-input"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        placeholder="$0.00"
      />

      <p class="pago-total">
        <span>Monto a pagar</span>
        <strong>{{ dinero(monto ?? 0) }} MXN</strong>
      </p>

      <button type="button" class="btn-primary pagar" :disabled="!listo" @click="pagar">
        Pagar servicio →
      </button>
      <p v-if="aviso" class="pago-aviso" role="status">{{ aviso }}</p>
      <p class="pago-nota">Pago procesado de forma segura · Comisión {{ dinero(0) }}</p>
    </section>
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

/* 16px evita que Safari de iPhone haga zoom al enfocar el campo. */
.form-input {
  font-size: 16px;
}

.buscador {
  position: relative;
  margin: 0 18px;
}

.buscador .form-input {
  padding-left: 38px;
  margin-bottom: 0;
}

.buscador-icono {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 15px;
  pointer-events: none;
}

.rejilla {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0 18px 16px;
}

.tarjeta {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 84px;
  padding: 12px 6px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 14px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.tarjeta.activo {
  border-color: var(--terracotta);
  background: var(--cream);
}

.tarjeta-icono {
  width: 40px;
  height: 38px;
  object-fit: contain;
}

.tarjeta-nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  line-height: 1.2;
  color: var(--ink);
  text-align: center;
}

.tarjeta-empresas {
  font-size: 10.5px;
  line-height: 1.2;
  color: var(--muted);
  text-align: center;
}

.pago {
  margin-bottom: 0;
}

.pago-encabezado {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.pago-rotulo {
  font-size: 11.5px;
  color: var(--muted);
  margin: 0;
}

.pago-servicio {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
  margin: 0;
}

.pago-icono {
  width: 34px;
  height: 32px;
  object-fit: contain;
}

.empresas {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.empresa {
  padding: 8px 12px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.empresa.activo {
  border-color: var(--terracotta);
  color: var(--terracotta-dark);
}

.pago-total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-family: var(--font-heading);
  font-size: 14px;
  color: var(--ink);
  margin: 0 0 12px;
}

.pago-total strong {
  font-size: 18px;
}

.pagar {
  display: block;
  width: 100%;
}

.pago-aviso {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--terracotta-dark);
  margin: 10px 0 0;
}

.pago-nota {
  font-size: 11px;
  color: var(--muted);
  text-align: center;
  margin: 8px 0 0;
}
</style>
