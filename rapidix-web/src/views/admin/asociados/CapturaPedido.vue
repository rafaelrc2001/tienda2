<script setup lang="ts">
/**
 * Captura de un envío o un trámite. Esos llegan por WhatsApp y no tienen pedido
 * en el sistema: aquí se registran para poder ofrecérselos a los asociados.
 */
import { onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import MapaDireccion from '@/components/MapaDireccion.vue'
import type { OrdenDetalle, ProductoCapturable } from '@/api/tipos'

const emit = defineEmits<{ cerrar: []; creado: [orden: OrdenDetalle] }>()

const ui = useUiStore()
const productos = ref<ProductoCapturable[]>([])
const cargado = ref(false)
const guardando = ref(false)
const f = ref({
  productoId: '',
  cantidad: 1 as number | '',
  precio: '' as number | '',
  contactoNombre: '',
  contactoTelefono: '',
  direccion: '',
  colonia: '',
  cp: '',
  referencias: '',
  instrucciones: '',
  tiempoEstimado: '',
  cobraAsociado: false,
})
const punto = ref<{ lat: number; lng: number } | null>(null)

onMounted(async () => {
  try {
    productos.value = await http.get<ProductoCapturable[]>('/admin/asociados/ordenes/productos')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargado.value = true
  }
})

function elegir(): void {
  const elegido = productos.value.find((p) => p.id === f.value.productoId)
  if (elegido) f.value.precio = elegido.precio
}

async function crear(): Promise<void> {
  // Sin saber dónde es no se le puede ofrecer a nadie.
  if (!punto.value && !f.value.colonia.trim()) {
    ui.error('Marca el punto en el mapa o escribe la colonia.')
    return
  }
  guardando.value = true
  try {
    const orden = await http.post<OrdenDetalle>('/admin/asociados/ordenes', {
      ...f.value,
      colonia: f.value.colonia || undefined,
      cp: f.value.cp || undefined,
      ...punto.value,
    })
    ui.exito(
      orden.estado === 'DISPONIBLE'
        ? 'Pedido ofrecido a los asociados'
        : 'Pedido guardado: nadie puede tomarlo todavía',
    )
    emit('creado', orden)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <div>
    <button type="button" class="volver" @click="$emit('cerrar')">← Pedidos</button>
    <p v-if="cargado && productos.length === 0" class="empty-block">
      Primero da de alta en «Productos» un envío o un trámite con su ganancia y con «Permite
      asignación» encendido.
    </p>
    <form v-else class="zona-captura" @submit.prevent="crear">
      <label class="form-label" for="cp-producto">Producto</label>
      <select id="cp-producto" v-model="f.productoId" class="form-input" required @change="elegir">
        <option value="" disabled>Elige</option>
        <option v-for="p in productos" :key="p.id" :value="p.id">
          {{ p.nombre }} · {{ p.categoria }}
        </option>
      </select>
      <div class="dos">
        <div>
          <label class="form-label" for="cp-cantidad">Cantidad</label>
          <input
            id="cp-cantidad"
            v-model.number="f.cantidad"
            class="form-input"
            type="number"
            inputmode="numeric"
            min="1"
            step="1"
            required
          />
        </div>
        <div>
          <label class="form-label" for="cp-precio">Precio al cliente</label>
          <input
            id="cp-precio"
            v-model.number="f.precio"
            class="form-input"
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
            required
          />
        </div>
      </div>
      <label class="form-label" for="cp-cliente">Cliente</label>
      <input
        id="cp-cliente"
        v-model="f.contactoNombre"
        class="form-input"
        maxlength="120"
        required
      />
      <label class="form-label" for="cp-telefono">Teléfono</label>
      <input
        id="cp-telefono"
        v-model="f.contactoTelefono"
        class="form-input"
        type="tel"
        maxlength="10"
        placeholder="10 dígitos"
        required
      />
      <label class="form-label" for="cp-direccion">Dirección</label>
      <input id="cp-direccion" v-model="f.direccion" class="form-input" maxlength="300" required />
      <div class="dos">
        <div>
          <label class="form-label" for="cp-colonia">Colonia</label>
          <input id="cp-colonia" v-model="f.colonia" class="form-input" maxlength="120" />
        </div>
        <div>
          <label class="form-label" for="cp-cp">Código postal</label>
          <input id="cp-cp" v-model="f.cp" class="form-input" inputmode="numeric" maxlength="5" />
        </div>
      </div>
      <MapaDireccion
        :lat="punto?.lat ?? null"
        :lng="punto?.lng ?? null"
        pista="Toca el mapa donde se entrega o se hace el servicio"
        @mover="punto = $event"
      />
      <label class="form-label" for="cp-referencias">Referencias</label>
      <input id="cp-referencias" v-model="f.referencias" class="form-input" maxlength="300" />
      <label class="form-label" for="cp-instrucciones">Instrucciones</label>
      <textarea
        id="cp-instrucciones"
        v-model="f.instrucciones"
        class="form-input"
        rows="3"
        maxlength="1000"
      />
      <label class="form-label" for="cp-tiempo">Tiempo estimado</label>
      <input
        id="cp-tiempo"
        v-model="f.tiempoEstimado"
        class="form-input"
        maxlength="80"
        placeholder="Ej. Hoy antes de las 6:00 PM"
      />
      <div class="toggle-row">
        <div>
          <p class="t-lbl">El asociado le cobra al cliente</p>
          <p class="t-sub">Lo que cobre se le carga en su cuenta.</p>
        </div>
        <label class="switch">
          <input
            v-model="f.cobraAsociado"
            type="checkbox"
            aria-label="El asociado le cobra al cliente"
          />
          <span class="slider-switch" />
        </label>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn-cancel" @click="$emit('cerrar')">Cancelar</button>
        <button type="submit" class="btn-primary" :disabled="guardando">Ofrecer pedido</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.volver {
  background: none;
  border: none;
  padding: 0 0 10px;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.dos {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.dos > div {
  min-width: 0;
}
</style>
