<script setup lang="ts">
/**
 * TrÃ¡mites y Gestiones: dos apartados en mosaico.
 *
 * - Descarga de Documentos: CURP, REPUVE, recibo CFEâ€¦ Al tocar uno se pide
 *   por WhatsApp; el negocio lo obtiene y se lo manda al cliente.
 * - TrÃ¡mites: cada uno enseÃ±a sus requisitos y termina con el botÃ³n de
 *   WhatsApp Â«Quiero informaciÃ³n sobre el trÃ¡mite â€¦Â».
 *
 * Es un primer esbozo sin API: la lista vive aquÃ­. Si el negocio necesita
 * editarla sin desplegar, habrÃ¡ que moverla a la base y a ConfiguraciÃ³n.
 */
import { computed, ref } from 'vue'
import { enlaceAlNegocio } from '@/utils/whatsapp'

interface Documento {
  clave: string
  icono: string
  nombre: string
  detalle: string
}

interface Tramite {
  clave: string
  icono: string
  nombre: string
  requisitos: string[]
}

const DOCUMENTOS: Documento[] = [
  { clave: 'curp', icono: 'ðŸªª', nombre: 'CURP', detalle: 'Clave Ãšnica' },
  { clave: 'repuve', icono: 'ðŸš—', nombre: 'REPUVE', detalle: 'Estatus vehicular' },
  { clave: 'cfe', icono: 'ðŸ’¡', nombre: 'Recibo CFE', detalle: 'Luz / Electricidad' },
  { clave: 'sat-csf', icono: 'ðŸ§¾', nombre: 'SAT - CSF', detalle: 'Constancia Fiscal' },
  { clave: 'extravio', icono: 'ðŸ›¡ï¸', nombre: 'Acta de ExtravÃ­o', detalle: 'FiscalÃ­a' },
  { clave: 'tenencia', icono: 'ðŸ·ï¸', nombre: 'Tenencia', detalle: 'Adeudo vehicular' },
]

/**
 * TrÃ¡mites de ejemplo, tomados del diseÃ±o, mientras llega la lista del Excel
 * del negocio. Los requisitos son los habituales y el negocio debe revisarlos.
 */
const TRAMITES: Tramite[] = [
  {
    clave: 'licencia',
    icono: 'ðŸªª',
    nombre: 'RenovaciÃ³n de Licencia de Conducir',
    requisitos: [
      'IdentificaciÃ³n oficial (INE)',
      'Comprobante de domicilio (no mayor a 3 meses)',
      'Licencia anterior o reporte de pÃ©rdida',
      'Pago de derechos correspondiente',
    ],
  },
  {
    clave: 'placas',
    icono: 'ðŸš˜',
    nombre: 'Alta de Placas',
    requisitos: [
      'Factura del vehÃ­culo',
      'IdentificaciÃ³n oficial (INE)',
      'Comprobante de domicilio (no mayor a 3 meses)',
      'Pago de derechos correspondiente',
    ],
  },
  {
    clave: 'no-antecedentes',
    icono: 'ðŸ“„',
    nombre: 'Carta de No Antecedentes',
    requisitos: [
      'IdentificaciÃ³n oficial (INE)',
      'CURP',
      'Comprobante de domicilio (no mayor a 3 meses)',
      'Pago de derechos correspondiente',
    ],
  },
  {
    clave: 'pasaporte',
    icono: 'ðŸ›‚',
    nombre: 'Pasaporte Mexicano',
    requisitos: [
      'Acta de nacimiento',
      'IdentificaciÃ³n oficial (INE)',
      'CURP',
      'Pago de derechos correspondiente',
    ],
  },
]

type Apartado = 'documentos' | 'tramites'

const apartado = ref<Apartado>('documentos')
const tramiteClave = ref<string | null>(null)

const tramite = computed<Tramite | null>(
  () => TRAMITES.find((t) => t.clave === tramiteClave.value) ?? null,
)

function enlaceDocumento(documento: Documento): string {
  return enlaceAlNegocio(`Quiero descargar el documento ${documento.nombre}`)
}

function enlaceTramite(t: Tramite): string {
  return enlaceAlNegocio(`Quiero informaciÃ³n sobre el trÃ¡mite ${t.nombre}`)
}
</script>

<template>
  <div class="tramites">
    <header class="encabezado">
      <h1 class="titulo">TrÃ¡mites y Gestiones</h1>
      <p class="subtitulo">Delegamos tus diligencias y papeleos por ti</p>
    </header>

    <div class="apartados" role="tablist">
      <button
        type="button"
        role="tab"
        class="apartado"
        :class="{ activo: apartado === 'documentos' }"
        :aria-selected="apartado === 'documentos'"
        @click="apartado = 'documentos'"
      >
        <span class="apartado-icono" aria-hidden="true">ðŸ“¥</span>
        <span class="apartado-nombre">Descarga de Documentos</span>
        <span class="apartado-detalle">ObtenciÃ³n inmediata</span>
      </button>
      <button
        type="button"
        role="tab"
        class="apartado"
        :class="{ activo: apartado === 'tramites' }"
        :aria-selected="apartado === 'tramites'"
        @click="apartado = 'tramites'"
      >
        <span class="apartado-icono" aria-hidden="true">ðŸ›ï¸</span>
        <span class="apartado-nombre">TrÃ¡mites</span>
        <span class="apartado-detalle">GestorÃ­a y diligencias</span>
      </button>
    </div>

    <template v-if="apartado === 'documentos'">
      <h2 class="section-title"><span class="accent-bar" />Descarga de Documentos</h2>
      <div class="mosaico">
        <a
          v-for="documento in DOCUMENTOS"
          :key="documento.clave"
          :href="enlaceDocumento(documento)"
          target="_blank"
          rel="noopener"
          class="pieza"
        >
          <span class="pieza-icono" aria-hidden="true">{{ documento.icono }}</span>
          <span class="pieza-nombre">{{ documento.nombre }}</span>
          <span class="pieza-detalle">{{ documento.detalle }}</span>
        </a>
      </div>
      <p class="nota">Toca un documento y te lo conseguimos por WhatsApp.</p>
    </template>

    <template v-else>
      <h2 class="section-title"><span class="accent-bar" />Requisitos de TrÃ¡mites</h2>
      <div class="mosaico">
        <button
          v-for="t in TRAMITES"
          :key="t.clave"
          type="button"
          class="pieza"
          :class="{ activo: tramiteClave === t.clave }"
          :aria-pressed="tramiteClave === t.clave"
          @click="tramiteClave = t.clave"
        >
          <span class="pieza-icono" aria-hidden="true">{{ t.icono }}</span>
          <span class="pieza-nombre">{{ t.nombre }}</span>
        </button>
      </div>

      <section v-if="tramite" class="requisitos" aria-live="polite">
        <p class="requisitos-etiqueta">TrÃ¡mite seleccionado</p>
        <p class="requisitos-nombre">{{ tramite.nombre }}</p>
        <div class="zona-captura">
          <p class="requisitos-titulo">Requisitos</p>
          <ul>
            <li v-for="requisito in tramite.requisitos" :key="requisito">{{ requisito }}</li>
          </ul>
        </div>
        <a :href="enlaceTramite(tramite)" target="_blank" rel="noopener" class="whatsapp">
          Solicitar informaciÃ³n por WhatsApp
        </a>
        <p class="nota">
          Te enviarÃ¡ al chat: Â«Quiero informaciÃ³n sobre el trÃ¡mite {{ tramite.nombre }}Â»
        </p>
      </section>
      <p v-else class="nota">Toca un trÃ¡mite para ver sus requisitos.</p>
    </template>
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

.apartados {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin: 0 18px;
}

.apartado {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 14px 8px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 14px;
  box-shadow: var(--shadow);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.apartado.activo {
  border-color: var(--terracotta);
  background: var(--cream);
}

.apartado-icono {
  font-size: 26px;
  line-height: 1;
}

.apartado-nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--ink);
  text-align: center;
}

.apartado-detalle {
  font-size: 11px;
  color: var(--muted);
}

.mosaico {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0 18px;
}

.pieza {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 4px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 12px;
  box-shadow: var(--shadow);
  text-decoration: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.pieza.activo {
  border-color: var(--terracotta);
  background: var(--cream);
}

.pieza:active {
  transform: scale(0.96);
}

.pieza-icono {
  font-size: 26px;
  line-height: 1;
}

.pieza-nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  line-height: 1.2;
  color: var(--ink);
  text-align: center;
}

.pieza-detalle {
  font-size: 10.5px;
  color: var(--muted);
  text-align: center;
}

.nota {
  font-size: 12px;
  color: var(--muted);
  text-align: center;
  margin: 10px 18px 0;
}

.requisitos {
  margin: 14px 18px 0;
  padding: 14px;
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: var(--shadow);
}

.requisitos-etiqueta {
  font-size: 11px;
  color: var(--muted);
  margin: 0;
}

.requisitos-nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 14px;
  color: var(--ink);
  margin: 2px 0 10px;
}

.requisitos-titulo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12px;
  color: var(--terracotta-dark);
  margin: 0 0 6px;
}

.requisitos ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.requisitos li {
  position: relative;
  padding-left: 20px;
  font-size: 12.5px;
  color: var(--ink);
  margin-bottom: 4px;
}

.requisitos li::before {
  content: 'âœ“';
  position: absolute;
  left: 2px;
  color: var(--verde);
  font-weight: 700;
}

/* Verde de WhatsApp a propÃ³sito: el cliente reconoce que lo lleva al chat. */
.whatsapp {
  display: block;
  margin-top: 12px;
  padding: 11px 12px;
  border-radius: 13px;
  background: #25d366;
  color: var(--white);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  text-align: center;
  text-decoration: none;
}

.requisitos .nota {
  margin: 8px 0 0;
  font-size: 11px;
}
</style>
