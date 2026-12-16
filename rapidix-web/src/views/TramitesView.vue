<script setup lang="ts">
/**
 * Trámites y Gestiones: dos apartados en mosaico.
 *
 * - Descarga de Documentos: CURP, REPUVE, recibo CFE… Al tocar uno se pide
 *   por WhatsApp; el negocio lo obtiene y se lo manda al cliente.
 * - Trámites: cada uno enseña sus requisitos y termina con el botón de
 *   WhatsApp «Quiero información sobre el trámite …».
 *
 * Es un primer esbozo sin API: la lista vive aquí. Si el negocio necesita
 * editarla sin desplegar, habrá que moverla a la base y a Configuración.
 */
import { computed, ref } from 'vue'
import { enlaceAlNegocio } from '@/utils/whatsapp'
// Iconos recortados del diseño que mandó el negocio, para que se vean tal cual.
import iconoDescarga from '@/assets/servicios/tramites/descarga.png'
import iconoGestiones from '@/assets/servicios/tramites/gestiones.png'
import iconoSeccion from '@/assets/servicios/tramites/seccion.svg'
import iconoCurp from '@/assets/servicios/tramites/curp.png'
import iconoRepuve from '@/assets/servicios/tramites/repuve.png'
import iconoCfe from '@/assets/servicios/tramites/cfe.png'
import iconoSat from '@/assets/servicios/tramites/sat.png'
import iconoExtravio from '@/assets/servicios/tramites/extravio.png'
import iconoTenencia from '@/assets/servicios/tramites/tenencia.png'

interface Documento {
  clave: string
  /** URL de la imagen del icono. */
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
  { clave: 'curp', icono: iconoCurp, nombre: 'CURP', detalle: 'Clave Única' },
  { clave: 'repuve', icono: iconoRepuve, nombre: 'REPUVE', detalle: 'Estatus vehicular' },
  { clave: 'cfe', icono: iconoCfe, nombre: 'Recibo CFE', detalle: 'Luz / Electricidad' },
  { clave: 'sat-csf', icono: iconoSat, nombre: 'SAT - CSF', detalle: 'Constancia Fiscal' },
  { clave: 'extravio', icono: iconoExtravio, nombre: 'Acta de Extravío', detalle: 'Fiscalía' },
  { clave: 'tenencia', icono: iconoTenencia, nombre: 'Tenencia', detalle: 'Adeudo vehicular' },
]

/** Requisitos que piden juntos los trámites de persona moral o con gestor. */
const REPRESENTANTE = [
  'Acta constitutiva / decreto institucional',
  'Poder notarial del representante legal',
  'Identificación del representante legal',
  'Carta poder / autorización para gestor',
]

/** Trámites y requisitos del Excel del negocio, en su mismo orden. */
const TRAMITES: Tramite[] = [
  {
    clave: 'tenencia',
    icono: '🏷️',
    nombre: 'Descarga y Pago Tenencia',
    requisitos: ['Placas', '5 últimos dígitos del número de serie'],
  },
  {
    clave: 'alta-nuevo',
    icono: '🚙',
    nombre: 'Alta de vehículo nuevo servicio privado',
    requisitos: [
      'Identificación oficial vigente del interesado',
      'Comprobante de domicilio en Veracruz (máx. 60 días)',
      'Factura / CFDI o documento de adjudicación',
      'REPUVE impreso (máx. 24 horas)',
      'Fotografía del CHIP / Constancia de Inscripción Vehicular',
      'Constancia de Situación Fiscal (CSF) / Cédula fiscal',
      ...REPRESENTANTE,
    ],
  },
  {
    clave: 'alta-usado-baja-estatal',
    icono: '🚗',
    nombre: 'Alta de vehículo usado con baja estatal de servicio privado',
    requisitos: [
      'Identificación oficial vigente del interesado',
      'Comprobante de domicilio en Veracruz (máx. 60 días)',
      'Factura / CFDI o documento de adjudicación',
      'Refacturas / cadena de propiedad',
      'REPUVE impreso (máx. 24 horas)',
      'Baja estatal previa',
      'Revisión física / validación VIN y motor',
      ...REPRESENTANTE,
    ],
  },
  {
    clave: 'alta-otra-entidad',
    icono: '🚘',
    nombre: 'Alta de vehículo privado procedente de otra entidad federativa',
    requisitos: [
      'Identificación oficial vigente del interesado',
      'Comprobante de domicilio en Veracruz (máx. 60 días)',
      'Factura / CFDI o documento de adjudicación',
      'Refacturas / cadena de propiedad',
      'REPUVE impreso (máx. 24 horas)',
      'Baja de placas de otra entidad',
      'Tarjeta de circulación',
      'Placas metálicas anteriores',
      'Comprobante de pago de Tenencia / Derecho de Control Vehicular',
      'Formato REC-02',
      'Revisión física / validación VIN y motor',
      ...REPRESENTANTE,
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
  return enlaceAlNegocio(`Quiero información sobre el trámite ${t.nombre}`)
}
</script>

<template>
  <div class="tramites">
    <header class="encabezado">
      <h1 class="titulo">Trámites y Gestiones</h1>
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
        <img class="apartado-icono" :src="iconoDescarga" alt="" />
        <span class="apartado-nombre">Descarga de Documentos</span>
        <span class="apartado-detalle">Obtención inmediata</span>
      </button>
      <button
        type="button"
        role="tab"
        class="apartado"
        :class="{ activo: apartado === 'tramites' }"
        :aria-selected="apartado === 'tramites'"
        @click="apartado = 'tramites'"
      >
        <img class="apartado-icono" :src="iconoGestiones" alt="" />
        <span class="apartado-nombre">Trámites</span>
        <span class="apartado-detalle">Gestoría y diligencias</span>
      </button>
    </div>

    <template v-if="apartado === 'documentos'">
      <h2 class="section-title">
        <img class="seccion-icono" :src="iconoSeccion" alt="" />Descarga de Documentos
      </h2>
      <div class="mosaico">
        <a
          v-for="documento in DOCUMENTOS"
          :key="documento.clave"
          :href="enlaceDocumento(documento)"
          target="_blank"
          rel="noopener"
          class="pieza"
        >
          <img class="pieza-icono pieza-imagen" :src="documento.icono" alt="" />
          <span class="pieza-nombre">{{ documento.nombre }}</span>
          <span class="pieza-detalle">{{ documento.detalle }}</span>
        </a>
      </div>
      <p class="nota">Toca un documento y te lo conseguimos por WhatsApp.</p>
    </template>

    <template v-else>
      <h2 class="section-title"><span class="accent-bar" />Requisitos de Trámites</h2>
      <!-- Dos columnas: los nombres de los trámites son largos. -->
      <div class="mosaico dos-columnas">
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
        <p class="requisitos-etiqueta">Trámite seleccionado</p>
        <p class="requisitos-nombre">{{ tramite.nombre }}</p>
        <div class="zona-captura">
          <p class="requisitos-titulo">Requisitos</p>
          <ul>
            <li v-for="requisito in tramite.requisitos" :key="requisito">{{ requisito }}</li>
          </ul>
        </div>
        <a :href="enlaceTramite(tramite)" target="_blank" rel="noopener" class="whatsapp">
          Solicitar información por WhatsApp
        </a>
        <p class="nota">
          Te enviará al chat: «Quiero información sobre el trámite {{ tramite.nombre }}»
        </p>
      </section>
      <p v-else class="nota">Toca un trámite para ver sus requisitos.</p>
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
  width: 40px;
  height: 38px;
  object-fit: contain;
}

.seccion-icono {
  width: 18px;
  height: 20px;
  object-fit: contain;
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

.mosaico.dos-columnas {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.pieza {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 6px;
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

/* Los documentos llevan la imagen del diseño; los trámites siguen con emoji. */
.pieza-imagen {
  width: 44px;
  height: 36px;
  object-fit: contain;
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
  content: '✓';
  position: absolute;
  left: 2px;
  color: var(--verde);
  font-weight: 700;
}

/* Verde de WhatsApp a propósito: el cliente reconoce que lo lleva al chat. */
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
