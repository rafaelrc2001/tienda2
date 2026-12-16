<script setup lang="ts">
/**
 * Recargas celulares: solo la interfaz.
 *
 * El cliente escribe su número de 10 dígitos, elige la compañía y el monto.
 * «Recargar ahora» todavía no recarga nada: no hay proveedor de tiempo aire ni
 * endpoint en la API. Al tocarlo se avisa que llega pronto, para que nadie crea
 * que ya se le abonó saldo.
 *
 * Los logos y la franja de color de cada tarjeta están recortados del diseño
 * que mandó el negocio, para que se vean tal cual.
 */
import { computed, ref, watch } from 'vue'
import { dinero } from '@/utils/formato'
import iconoCelular from '@/assets/servicios/celular.png'
import iconoContactos from '@/assets/servicios/contactos.png'
import logoTelcel from '@/assets/servicios/companias/telcel.png'
import logoAtt from '@/assets/servicios/companias/att.png'
import logoMovistar from '@/assets/servicios/companias/movistar.png'
import logoBait from '@/assets/servicios/companias/bait.png'
import logoUnefon from '@/assets/servicios/companias/unefon.png'
import logoVirgin from '@/assets/servicios/companias/virgin.png'
import logoPillofon from '@/assets/servicios/companias/pillofon.png'
import logoCfe from '@/assets/servicios/companias/cfe.png'
import logoFreedompop from '@/assets/servicios/companias/freedompop.png'

const COMPANIAS = [
  { clave: 'telcel', nombre: 'Telcel', logo: logoTelcel, color: '#224183' },
  { clave: 'att', nombre: 'AT&T', logo: logoAtt, color: '#2d98c9' },
  { clave: 'movistar', nombre: 'movistar', logo: logoMovistar, color: '#80b955' },
  { clave: 'bait', nombre: 'Bait', logo: logoBait, color: '#43b2d0' },
  { clave: 'unefon', nombre: 'Unefon', logo: logoUnefon, color: '#f8cd30' },
  { clave: 'virgin', nombre: 'Virgin Mobile', logo: logoVirgin, color: '#ca1532' },
  { clave: 'pillofon', nombre: 'Pillofon', logo: logoPillofon, color: '#4958b9' },
  { clave: 'cfe', nombre: 'CFE Internet', logo: logoCfe, color: '#1a8561' },
  { clave: 'freedompop', nombre: 'FreedomPop', logo: logoFreedompop, color: '#2b9dd5' },
] as const

const MONTOS = [20, 50, 100, 200, 300, 500] as const

/** Solo los dígitos del número, como mucho 10. */
const digitos = ref('')
const compania = ref<(typeof COMPANIAS)[number]['clave'] | null>(null)
const monto = ref<number>(100)
const aviso = ref<string | null>(null)

/** El número se enseña como «55 1234 5678» pero se guarda sin espacios. */
const numero = computed<string>({
  get: () => {
    const d = digitos.value
    return [d.slice(0, 2), d.slice(2, 6), d.slice(6, 10)].filter(Boolean).join(' ')
  },
  set: (texto) => {
    digitos.value = texto.replace(/\D/g, '').slice(0, 10)
  },
})

const listo = computed(() => digitos.value.length === 10 && compania.value !== null)

/**
 * Selector de contactos del navegador. Solo existe en Chrome de Android; en
 * iPhone el botón no se pinta y el número se escribe a mano.
 */
type SelectorContactos = {
  select: (campos: string[], opciones?: { multiple?: boolean }) => Promise<{ tel?: string[] }[]>
}
const contactos = (navigator as Navigator & { contacts?: SelectorContactos }).contacts
const hayContactos = !!contactos && 'ContactsManager' in window

async function elegirContacto(): Promise<void> {
  try {
    const [elegido] = (await contactos?.select(['tel'])) ?? []
    const tel = elegido?.tel?.[0]
    // Los números guardados suelen traer +52 al frente: se quedan los últimos 10.
    if (tel) digitos.value = tel.replace(/\D/g, '').slice(-10)
  } catch {
    // El cliente cerró el selector sin elegir: no pasa nada.
  }
}

// Cualquier cambio en el formulario borra el aviso de «pronto», que ya no aplica.
watch([digitos, compania, monto], () => {
  aviso.value = null
})

function recargar(): void {
  aviso.value = 'Las recargas en línea llegan muy pronto a Rapidix. Aún no se cobró nada.'
}
</script>

<template>
  <div class="recargas">
    <header class="encabezado">
      <h1 class="titulo">Recargas Celulares</h1>
      <p class="subtitulo">Recarga saldo o paquetes al instante</p>
    </header>

    <div class="tarjeta-blanca numero">
      <label class="form-label" for="recarga-numero">Número de celular (10 dígitos)</label>
      <div class="numero-fila">
        <div class="numero-campo">
          <img class="numero-icono" :src="iconoCelular" alt="" />
          <input
            id="recarga-numero"
            v-model="numero"
            class="form-input"
            type="tel"
            inputmode="numeric"
            autocomplete="tel-national"
            placeholder="55 1234 5678"
          />
        </div>
        <button
          v-if="hayContactos"
          type="button"
          class="numero-contactos"
          aria-label="Elegir de mis contactos"
          @click="elegirContacto"
        >
          <img :src="iconoContactos" alt="" />
        </button>
      </div>
    </div>

    <h2 class="rotulo">Selecciona tu compañía</h2>
    <div class="companias" role="radiogroup" aria-label="Compañía">
      <button
        v-for="opcion in COMPANIAS"
        :key="opcion.clave"
        type="button"
        role="radio"
        class="compania"
        :class="{ activo: compania === opcion.clave }"
        :style="{ '--franja': opcion.color }"
        :aria-checked="compania === opcion.clave"
        @click="compania = opcion.clave"
      >
        <img class="compania-logo" :src="opcion.logo" alt="" />
        <span class="compania-nombre">{{ opcion.nombre }}</span>
      </button>
    </div>

    <div class="tarjeta-blanca">
      <p class="form-label">Monto de recarga</p>
      <div class="montos" role="radiogroup" aria-label="Monto de recarga">
        <button
          v-for="valor in MONTOS"
          :key="valor"
          type="button"
          role="radio"
          class="monto"
          :class="{ activo: monto === valor }"
          :aria-checked="monto === valor"
          @click="monto = valor"
        >
          ${{ valor }}
        </button>
      </div>
    </div>

    <div class="acciones">
      <button type="button" class="btn-primary recargar" :disabled="!listo" @click="recargar">
        Recargar ahora {{ dinero(monto) }} →
      </button>
      <p v-if="aviso" class="aviso" role="status">{{ aviso }}</p>
      <p class="nota">Recarga segura con tarjeta, transferencia o saldo</p>
    </div>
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

.tarjeta-blanca {
  margin: 0 18px 16px;
  padding: 14px;
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: 14px;
}

.numero-fila {
  display: flex;
  gap: 0;
}

.numero-campo {
  position: relative;
  flex: 1;
  min-width: 0;
}

/* 16px evita que Safari de iPhone haga zoom al enfocar el campo. */
.numero-campo .form-input {
  font-size: 16px;
  padding-left: 36px;
  margin-bottom: 0;
}

.numero-fila:has(.numero-contactos) .form-input {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.numero-icono {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  width: 15px;
  height: 18px;
  object-fit: contain;
  pointer-events: none;
}

.numero-contactos {
  flex-shrink: 0;
  width: 46px;
  background: var(--cream);
  border: 1.5px solid var(--line);
  border-left: none;
  border-radius: 0 11px 11px 0;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.numero-contactos img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}

.rotulo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13.5px;
  color: var(--ink);
  margin: 0 18px 8px;
}

.companias {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0 18px 16px;
}

.compania {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 82px;
  padding: 12px 6px 8px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-top: 4px solid var(--franja);
  border-radius: 10px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.compania.activo {
  border-color: var(--terracotta);
  border-top-color: var(--franja);
  background: var(--cream);
}

.compania-logo {
  width: 100%;
  max-width: 76px;
  height: 30px;
  object-fit: contain;
}

.compania-nombre {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 11.5px;
  color: var(--ink);
}

.montos {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
}

.monto {
  padding: 8px 0;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 9px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.monto.activo {
  border-color: var(--terracotta);
  background: var(--cream);
  color: var(--terracotta-dark);
}

.acciones {
  margin: 0 18px;
}

.recargar {
  display: block;
  width: 100%;
}

.aviso {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--terracotta-dark);
  margin: 10px 0 0;
}

.nota {
  font-size: 11px;
  color: var(--muted);
  text-align: center;
  margin: 8px 0 0;
}
</style>
