<script setup lang="ts">
/**
 * Categorías y productos en los que participa (spec 05, 3.3).
 *
 * La ganancia es la del catálogo general y aquí solo se lee. Encender una
 * categoría despliega sus productos; cada producto se elige por separado.
 */
import { onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import SkeletonList from '@/components/SkeletonList.vue'
import type { CategoriaOferta, PerfilAsociado, ProductoOferta } from '@/api/tipos'
import { AUTORIZACION } from '@/views/admin/asociados/etiquetas'
import TextoGanancia from './TextoGanancia.vue'

const props = defineProps<{ perfil: PerfilAsociado; bloqueado: boolean }>()
const emit = defineEmits<{ cambio: [perfil: PerfilAsociado] }>()

const ui = useUiStore()
const categorias = ref<CategoriaOferta[]>([])
const cargando = ref(true)
const guardando = ref(false)

async function cargar(): Promise<void> {
  try {
    categorias.value = await http.get<CategoriaOferta[]>('/asociado/oferta')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}
onMounted(cargar)

async function marcar(ruta: string, casilla: HTMLInputElement): Promise<void> {
  const activo = casilla.checked
  guardando.value = true
  try {
    emit('cambio', await http.put<PerfilAsociado>(`/asociado/${ruta}`, { activo }))
    await cargar()
  } catch (fallo) {
    // Vue no repinta la casilla si el dato no cambió: se regresa a mano.
    casilla.checked = !activo
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

function estadoDe(p: ProductoOferta): string {
  if (!p.estado) return '—'
  if (!p.activo) return 'Pausado'
  // En el borrador todo está «pendiente»: no dice nada hasta que se envía.
  if (p.estado === 'PENDIENTE' && ['BORRADOR', 'RECHAZADO'].includes(props.perfil.estado)) {
    return 'Elegido'
  }
  return AUTORIZACION[p.estado]
}
</script>

<template>
  <section>
    <h2 class="titulo">Categorías y productos</h2>
    <p class="nota">Activa una categoría y elige qué productos ofreces.</p>

    <SkeletonList v-if="cargando" :cantidad="4" />

    <div v-for="c in categorias" v-else :key="c.clave" class="categoria">
      <div class="cabeza">
        <span class="nombre">
          {{ c.nombre }}
          <span v-if="c.activo && c.estado === 'RECHAZADO'" class="mini-tag">No autorizada</span>
        </span>
        <label class="switch">
          <input
            type="checkbox"
            :checked="c.activo"
            :disabled="bloqueado || guardando"
            :aria-label="`Participar en ${c.nombre}`"
            @change="marcar(`categorias/${c.clave}`, $event.target as HTMLInputElement)"
          />
          <span class="slider-switch" />
        </label>
      </div>

      <template v-if="c.activo">
        <div v-if="c.productos.length > 0" class="tabla-envoltorio">
          <table class="tabla">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Ganas</th>
                <th>Estado</th>
                <th>Ofrecer</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in c.productos" :key="p.id">
                <td>
                  <span class="folio">{{ p.nombre }}</span>
                  <span v-if="p.descripcion" class="sub">{{ p.descripcion }}</span>
                </td>
                <td>
                  <TextoGanancia :ganancia="p.ganancia" />
                </td>
                <td>
                  <span class="mini-tag">{{ estadoDe(p) }}</span>
                </td>
                <td>
                  <label class="switch">
                    <input
                      type="checkbox"
                      :checked="p.activo"
                      :disabled="bloqueado || guardando"
                      :aria-label="`Ofrecer ${p.nombre}`"
                      @change="marcar(`productos/${p.id}`, $event.target as HTMLInputElement)"
                    />
                    <span class="slider-switch" />
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="nota">Todavía no hay productos en esta categoría.</p>
      </template>
    </div>
  </section>
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.categoria {
  margin-bottom: 12px;
}

.cabeza {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
}

.nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
}

/* Suelto en una celda no toma su ancho. */
.switch {
  display: inline-block;
}
</style>
