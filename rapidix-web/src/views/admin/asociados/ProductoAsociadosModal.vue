<script setup lang="ts">
/**
 * Alta y edición de un producto del Centro de Asociados.
 *
 * Cambiar la ganancia no reescribe nada: la API guarda una versión nueva y el
 * historial de abajo enseña las anteriores. El ejemplo de cuánto ganaría el
 * asociado también lo calcula la API; aquí no se hace ninguna cuenta.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaHora } from '@/utils/formato'
import type {
  AsociadoQueOfrece,
  BaseCalculo,
  CategoriaPlataforma,
  ModeloFinanciero,
  ProductoAsociados,
  TipoGanancia,
  UnidadCalculo,
  VersionGanancia,
} from '@/api/tipos'
import TextoGanancia from '@/components/asociados/TextoGanancia.vue'
import { AUTORIZACION, BASES, UNIDADES, VENTA_PROPIA } from './etiquetas'

const props = defineProps<{
  /** `null` = producto nuevo. */
  producto: ProductoAsociados | null
  categorias: CategoriaPlataforma[]
  modelos: ModeloFinanciero[]
}>()
const emit = defineEmits<{ cerrar: []; guardado: [] }>()

const ui = useUiStore()
const p = props.producto

/** La mercancía de la Tienda se edita en Productos: aquí no se toca su ficha. */
const editaFicha = !p?.enTienda
const deServicio = computed(() => props.categorias.filter((c) => !c.enTienda && c.activa))

const f = ref({
  nombre: p?.nombre ?? '',
  descripcion: p?.descripcion ?? '',
  categoria: p?.categoria.clave ?? '',
  precioVenta: String(p?.precioVenta || ''),
  costoBase: String(p?.costoBase || ''),
  tipo: (p?.ganancia?.tipo ?? 'PORCENTAJE') as TipoGanancia,
  valor: p?.ganancia ? String(p.ganancia.valor) : '',
  base: (p?.ganancia?.base ?? 'IMPORTE_OPERACION') as BaseCalculo,
  unidad: (p?.ganancia?.unidad ?? 'OPERACION') as UnidadCalculo,
  modelo: p?.ganancia?.modelo ?? '',
  cobra: !!p?.ganancia?.comisionPlataforma,
  comisionTipo: (p?.ganancia?.comisionPlataforma?.tipo ?? 'PORCENTAJE') as TipoGanancia,
  comisionValor: String(p?.ganancia?.comisionPlataforma?.valor ?? ''),
  requiereInventario: p?.requiereInventario ?? false,
  permiteAsignacion: p?.permiteAsignacion ?? false,
  requiereFondeo: p?.requiereFondeo ?? false,
  activo: p?.activo ?? true,
})

const REGLAS = [
  {
    campo: 'requiereInventario',
    titulo: 'Requiere inventario',
    detalle: 'El asociado registra existencias.',
  },
  {
    campo: 'permiteAsignacion',
    titulo: 'Permite asignación',
    detalle: 'Sus pedidos se podrán ofrecer a los asociados.',
  },
  {
    campo: 'requiereFondeo',
    titulo: 'Requiere saldo operativo',
    detalle: 'El asociado deposita antes de operar.',
  },
  { campo: 'activo', titulo: 'Activo', detalle: 'Inactivo no se vende ni se ofrece.' },
] as const

const modeloElegido = computed(() => props.modelos.find((m) => m.clave === f.value.modelo))

/** Vende lo suyo: no se le paga ganancia, se queda con la venta menos la comisión. */
const ventaPropia = computed(() => f.value.modelo === VENTA_PROPIA)
/** Sin comisión estos modelos no dicen nada, y la API no los acepta. */
const exigeComision = computed(() => ventaPropia.value || f.value.modelo === 'PAGO_SERVICIO')

/** Un producto nuevo toma las reglas de su categoría; uno que existe, no. */
watch(
  () => f.value.categoria,
  (clave) => {
    const c = props.categorias.find((x) => x.clave === clave)
    if (p || !c) return
    f.value.requiereInventario = c.requiereInventario
    f.value.permiteAsignacion = c.permiteAsignacion
    f.value.requiereFondeo = c.requiereFondeo
    f.value.modelo = c.modeloPorDefecto ?? ''
  },
)
if (p && !p.ganancia) {
  f.value.modelo =
    props.categorias.find((c) => c.clave === p.categoria.clave)?.modeloPorDefecto ?? ''
}

watch(
  exigeComision,
  (exige) => {
    if (exige) f.value.cobra = true
  },
  { immediate: true },
)

/** Lo escrito como lo pide la API, o null si todavía falta algo. */
const ganancia = computed(() => {
  const v = f.value
  // `v-model` en un input numérico entrega número o cadena vacía.
  if (!v.modelo || (!ventaPropia.value && String(v.valor) === '')) return null
  if (v.cobra && String(v.comisionValor) === '') return null
  return {
    ...(ventaPropia.value
      ? { tipo: 'MONTO' as const, valor: 0 }
      : {
          tipo: v.tipo,
          valor: Number(v.valor),
          ...(v.tipo === 'PORCENTAJE' && { base: v.base }),
        }),
    unidad: v.unidad,
    modelo: v.modelo,
    ...(v.cobra && {
      comisionPlataforma: { tipo: v.comisionTipo, valor: Number(v.comisionValor) },
    }),
  }
})

// ------------------------------------------------------------------
// Ejemplo
// ------------------------------------------------------------------

const ejemplo = ref<number | null>(null)
let espera: ReturnType<typeof setTimeout> | undefined
let peticion = 0

const datosEjemplo = computed(
  () =>
    ganancia.value && {
      ganancia: ganancia.value,
      importe: 100,
      unidades: 1,
      precioVenta: Number(f.value.precioVenta) || 0,
      costoBase: Number(f.value.costoBase) || 0,
    },
)

const textoEjemplo = computed(() => {
  const v = f.value
  if (ventaPropia.value) return `De una venta de ${dinero(100)}, al asociado le quedan`
  if (v.tipo === 'MONTO') return `${UNIDADES[v.unidad]}, el asociado gana`
  if (v.base === 'PRECIO_VENTA' || v.base === 'COSTO_BASE') {
    return `Por una unidad (${BASES[v.base].toLowerCase()}), el asociado gana`
  }
  return `Con ${dinero(100)} de ${BASES[v.base].toLowerCase()}, el asociado gana`
})

watch(
  datosEjemplo,
  (datos) => {
    clearTimeout(espera)
    const mia = ++peticion
    ejemplo.value = null
    if (!datos) return
    espera = setTimeout(async () => {
      try {
        const r = await http.post<{ ganancia: number }>('/admin/asociados/simular-ganancia', datos)
        if (mia === peticion) ejemplo.value = r.ganancia
      } catch {
        // Valor a medio escribir: el motivo sale al guardar.
      }
    }, 350)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  clearTimeout(espera)
  peticion++
})

// ------------------------------------------------------------------
// Historial y guardado
// ------------------------------------------------------------------

const historial = ref<VersionGanancia[]>([])
const ofrecen = ref<AsociadoQueOfrece[]>([])
onMounted(async () => {
  if (!p?.ganancia) return
  try {
    ;[historial.value, ofrecen.value] = await Promise.all([
      http.get<VersionGanancia[]>(`/admin/asociados/productos/${p.id}/historial`),
      http.get<AsociadoQueOfrece[]>(`/admin/asociados/productos/${p.id}/asociados`),
    ])
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
})

const guardando = ref(false)
const errores = ref<string[]>([])

async function guardar(): Promise<void> {
  const v = f.value
  errores.value = []
  // Una mercancía sin ganancia se puede guardar así (p. ej. para inactivarla).
  const sinTocar =
    p &&
    !p.ganancia &&
    (ventaPropia.value || String(v.valor) === '') &&
    (exigeComision.value ? String(v.comisionValor) === '' : !v.cobra)
  if (!ganancia.value && !sinTocar) {
    errores.value = [
      exigeComision.value
        ? 'Ese modelo necesita la comisión de la plataforma.'
        : 'Completa cuánto gana el asociado y el modelo financiero.',
    ]
    return
  }
  guardando.value = true
  try {
    const cuerpo = {
      ...(editaFicha && {
        nombre: v.nombre.trim(),
        descripcion: v.descripcion.trim(),
        categoria: v.categoria,
        precioVenta: Number(v.precioVenta) || 0,
        costoBase: Number(v.costoBase) || 0,
      }),
      ...(ganancia.value && { ganancia: ganancia.value }),
      requiereInventario: v.requiereInventario,
      permiteAsignacion: v.permiteAsignacion,
      requiereFondeo: v.requiereFondeo,
      activo: v.activo,
    }
    if (p) await http.patch(`/admin/asociados/productos/${p.id}`, cuerpo)
    else await http.post('/admin/asociados/productos', cuerpo)
    ui.exito(p ? 'Producto actualizado' : 'Producto creado')
    emit('guardado')
  } catch (fallo) {
    if (fallo instanceof ErrorApi) {
      errores.value = fallo.mensajes.length > 0 ? fallo.mensajes : [fallo.message]
    } else {
      ui.errorDeApi(fallo)
    }
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <div class="modal-overlay" @click.self="emit('cerrar')">
    <div class="modal-sheet hoja" role="dialog" aria-modal="true" aria-labelledby="pm-titulo">
      <div class="modal-handle" />
      <p id="pm-titulo" class="modal-title">{{ p ? p.nombre : 'Nuevo producto de servicio' }}</p>

      <div v-if="editaFicha" class="zona-captura bloque">
        <label class="form-label" for="pm-categoria">Categoría</label>
        <select id="pm-categoria" v-model="f.categoria" class="form-input">
          <option value="" disabled>Elige una categoría</option>
          <option v-for="c in deServicio" :key="c.clave" :value="c.clave">{{ c.nombre }}</option>
        </select>

        <label class="form-label" for="pm-nombre">Nombre</label>
        <input
          id="pm-nombre"
          v-model="f.nombre"
          class="form-input"
          maxlength="120"
          autocomplete="off"
          placeholder="Ej. Recarga Telcel"
        />

        <label class="form-label" for="pm-descripcion">Descripción (opcional)</label>
        <input
          id="pm-descripcion"
          v-model="f.descripcion"
          class="form-input"
          maxlength="200"
          autocomplete="off"
        />

        <div class="fila-2">
          <div>
            <label class="form-label" for="pm-precio">Precio (si aplica)</label>
            <input
              id="pm-precio"
              v-model="f.precioVenta"
              class="form-input"
              type="number"
              inputmode="decimal"
              min="0"
              step="0.01"
            />
          </div>
          <div>
            <label class="form-label" for="pm-costo">Costo (si aplica)</label>
            <input
              id="pm-costo"
              v-model="f.costoBase"
              class="form-input"
              type="number"
              inputmode="decimal"
              min="0"
              step="0.01"
            />
          </div>
        </div>
      </div>
      <p v-else class="nota">
        El nombre, el precio y la familia de este producto se editan en Productos.
      </p>

      <p class="titulo-bloque">Ganancia del asociado</p>
      <div class="zona-captura bloque">
        <label class="form-label" for="pm-modelo">Modelo financiero</label>
        <select id="pm-modelo" v-model="f.modelo" class="form-input">
          <option value="" disabled>Elige un modelo</option>
          <option v-for="m in modelos" :key="m.clave" :value="m.clave">{{ m.nombre }}</option>
        </select>
        <p v-if="modeloElegido" class="nota">{{ modeloElegido.descripcion }}</p>

        <div v-if="!ventaPropia" class="fila-2">
          <div>
            <label class="form-label" for="pm-tipo">Tipo</label>
            <select id="pm-tipo" v-model="f.tipo" class="form-input">
              <option value="PORCENTAJE">Porcentaje</option>
              <option value="MONTO">Monto fijo</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="pm-valor">
              {{ f.tipo === 'PORCENTAJE' ? 'Porcentaje (%)' : 'Monto ($)' }}
            </label>
            <input
              id="pm-valor"
              v-model="f.valor"
              class="form-input"
              type="number"
              inputmode="decimal"
              min="0"
              step="0.01"
            />
          </div>
        </div>

        <template v-if="!ventaPropia && f.tipo === 'PORCENTAJE'">
          <label class="form-label" for="pm-base">Se calcula sobre</label>
          <select id="pm-base" v-model="f.base" class="form-input">
            <option v-for="(texto, clave) in BASES" :key="clave" :value="clave">{{ texto }}</option>
          </select>
        </template>

        <template v-if="!ventaPropia || f.comisionTipo === 'MONTO'">
          <label class="form-label" for="pm-unidad">{{
            ventaPropia ? 'La comisión se cobra' : 'Se reconoce'
          }}</label>
          <select id="pm-unidad" v-model="f.unidad" class="form-input">
            <option v-for="(texto, clave) in UNIDADES" :key="clave" :value="clave">
              {{ texto }}
            </option>
          </select>
        </template>

        <p v-if="ejemplo !== null" class="ejemplo">
          {{ textoEjemplo }} <strong>{{ dinero(ejemplo) }}</strong>
        </p>
      </div>

      <div class="toggle-row">
        <div>
          <p class="t-lbl">Comisión de la plataforma</p>
          <p class="t-sub">Lo que la empresa le cobra al asociado.</p>
        </div>
        <label class="switch">
          <input
            v-model="f.cobra"
            type="checkbox"
            :disabled="exigeComision"
            aria-label="Comisión de la plataforma"
          />
          <span class="slider-switch" />
        </label>
      </div>
      <div v-if="f.cobra" class="zona-captura bloque fila-2">
        <div>
          <label class="form-label" for="pm-ctipo">Tipo</label>
          <select id="pm-ctipo" v-model="f.comisionTipo" class="form-input">
            <option value="PORCENTAJE">Porcentaje</option>
            <option value="MONTO">Monto fijo</option>
          </select>
        </div>
        <div>
          <label class="form-label" for="pm-cvalor">
            {{ f.comisionTipo === 'PORCENTAJE' ? 'Porcentaje (%)' : 'Monto ($)' }}
          </label>
          <input
            id="pm-cvalor"
            v-model="f.comisionValor"
            class="form-input"
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
          />
        </div>
      </div>

      <div v-for="r in REGLAS" :key="r.campo" class="toggle-row">
        <div>
          <p class="t-lbl">{{ r.titulo }}</p>
          <p class="t-sub">{{ r.detalle }}</p>
        </div>
        <label class="switch">
          <input v-model="f[r.campo]" type="checkbox" :aria-label="r.titulo" />
          <span class="slider-switch" />
        </label>
      </div>

      <template v-if="historial.length > 0">
        <p class="titulo-bloque">Historial de ganancias</p>
        <div class="tabla-envoltorio bloque">
          <table class="tabla">
            <thead>
              <tr>
                <th>Versión</th>
                <th>Ganancia</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th>Cambió</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="h in historial" :key="h.version">
                <td>{{ h.version }}</td>
                <td>
                  <TextoGanancia :ganancia="h" />
                </td>
                <td>{{ fechaHora(h.vigenteDesde) }}</td>
                <td>{{ h.vigenteHasta ? fechaHora(h.vigenteHasta) : 'Vigente' }}</td>
                <td>{{ h.creadoPor }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-if="ofrecen.length > 0">
        <p class="titulo-bloque">Asociados que lo ofrecen</p>
        <div class="tabla-envoltorio bloque">
          <table class="tabla corta">
            <thead>
              <tr>
                <th>Asociado</th>
                <th>WhatsApp</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in ofrecen" :key="a.id">
                <td>{{ a.nombre }}</td>
                <td>{{ a.telefono }}</td>
                <td>
                  <span class="mini-tag">{{ a.activo ? AUTORIZACION[a.estado] : 'Inactivo' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <p v-for="(mensaje, i) in errores" :key="i" class="form-error" role="alert">{{ mensaje }}</p>
      <div class="modal-actions">
        <button type="button" class="btn-cancel" @click="emit('cerrar')">Cancelar</button>
        <button type="button" class="btn-primary" :disabled="guardando" @click="guardar">
          {{ guardando ? 'Guardando…' : 'Guardar' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* En iPhone los botones quedan sobre la barra de inicio, y dvh descuenta la
   barra de Safari. */
.hoja {
  max-height: 90dvh;
  padding-bottom: calc(18px + env(safe-area-inset-bottom));
}

.bloque {
  margin-bottom: 14px;
}

.fila-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 10px;
  align-items: end;
}

.fila-2 > div {
  min-width: 0;
}

.titulo-bloque {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  color: var(--ink);
  margin: 0 0 8px;
}

.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 6px 0 12px;
}

.ejemplo {
  font-size: 12.5px;
  color: var(--ink);
  margin: 10px 0 0;
}

.tabla {
  min-width: 560px;
}

.tabla.corta {
  min-width: 0;
}
</style>
