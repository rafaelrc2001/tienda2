<script setup lang="ts">
/**
 * Centro de Asociados → «Productos y ganancias»: el catálogo general con lo
 * que gana el asociado por cada producto.
 *
 * Están todos: la mercancía de la Tienda y los servicios. La mercancía se da de
 * alta en Productos; aquí solo se le define lo comercial.
 */
import { computed, onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import SkeletonList from '@/components/SkeletonList.vue'
import type { CategoriaPlataforma, ModeloFinanciero, ProductoAsociados } from '@/api/tipos'
import ProductoAsociadosModal from './ProductoAsociadosModal.vue'
import TextoGanancia from '@/components/asociados/TextoGanancia.vue'
import { textoValor } from './etiquetas'

defineProps<{ categorias: CategoriaPlataforma[] }>()
const emit = defineEmits<{ cambio: [] }>()

const ui = useUiStore()
const productos = ref<ProductoAsociados[]>([])
const modelos = ref<ModeloFinanciero[]>([])
const cargando = ref(true)
const categoria = ref('')
const busqueda = ref('')
/** `undefined` = cerrada; `null` = producto nuevo. */
const editando = ref<ProductoAsociados | null | undefined>(undefined)

/** Sin mayúsculas ni acentos: «tramite» encuentra «Trámite». */
const plano = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

const visibles = computed(() => {
  const buscado = plano(busqueda.value.trim())
  return productos.value.filter(
    (p) =>
      (!categoria.value || p.categoria.clave === categoria.value) &&
      (!buscado || plano(p.nombre).includes(buscado)),
  )
})

async function cargar(): Promise<void> {
  try {
    ;[productos.value, modelos.value] = await Promise.all([
      http.get<ProductoAsociados[]>('/admin/asociados/productos'),
      http.get<ModeloFinanciero[]>('/admin/asociados/modelos'),
    ])
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}

async function alGuardar(): Promise<void> {
  editando.value = undefined
  await cargar()
  emit('cambio')
}

onMounted(cargar)
</script>

<template>
  <div>
    <button type="button" class="btn-primary ancho" @click="editando = null">
      + Nuevo producto de servicio
    </button>

    <div class="zona-captura filtros">
      <div>
        <label class="form-label" for="pa-categoria">Categoría</label>
        <select id="pa-categoria" v-model="categoria" class="form-input">
          <option value="">Todas</option>
          <option v-for="c in categorias" :key="c.clave" :value="c.clave">{{ c.nombre }}</option>
        </select>
      </div>
      <div>
        <label class="form-label" for="pa-buscar">Buscar</label>
        <input
          id="pa-buscar"
          v-model="busqueda"
          class="form-input"
          type="search"
          autocomplete="off"
          placeholder="Nombre del producto"
        />
      </div>
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />

    <div v-else-if="visibles.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th>Categoría</th>
            <th>Gana el asociado</th>
            <th>Cobra la plataforma</th>
            <th>Asignación</th>
            <th>Estado</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in visibles" :key="p.id" :class="{ apagada: !p.activo }">
            <td>
              <span class="folio">{{ p.nombre }}</span>
            </td>
            <td>
              {{ p.categoria.nombre }}
              <span v-if="p.familia !== p.categoria.nombre" class="sub">{{ p.familia }}</span>
            </td>
            <td>
              <template v-if="p.ganancia">
                <TextoGanancia :ganancia="p.ganancia" />
              </template>
              <span v-else class="mini-tag">Sin configurar</span>
            </td>
            <td>
              {{
                p.ganancia?.comisionPlataforma
                  ? textoValor(
                      p.ganancia.comisionPlataforma.tipo,
                      p.ganancia.comisionPlataforma.valor,
                    )
                  : '—'
              }}
            </td>
            <td>{{ p.permiteAsignacion ? 'Sí' : 'No' }}</td>
            <td>
              <span class="mini-tag">{{ p.activo ? 'Activo' : 'Inactivo' }}</span>
            </td>
            <td class="num">
              <button
                type="button"
                class="accion"
                :aria-label="`Editar ${p.nombre}`"
                @click="editando = p"
              >
                ✏️
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-else class="empty-block">No hay productos con ese filtro.</p>

    <ProductoAsociadosModal
      v-if="editando !== undefined"
      :producto="editando"
      :categorias="categorias"
      :modelos="modelos"
      @cerrar="editando = undefined"
      @guardado="alGuardar"
    />
  </div>
</template>

<style scoped>
.ancho {
  width: 100%;
  margin-bottom: 12px;
}

.filtros {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 12px;
}

.filtros > div {
  min-width: 0;
}

.tabla {
  min-width: 760px;
}

.apagada td {
  color: var(--muted);
}

.accion {
  background: var(--cream);
  border: none;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  cursor: pointer;
  font-size: 13px;
}
</style>
