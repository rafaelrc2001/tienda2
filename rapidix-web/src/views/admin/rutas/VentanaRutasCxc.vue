<script setup lang="ts">
/**
 * Rutas → Rutas CXC: las rutas de cobranza y «Crear Ruta CXC».
 *
 * Siguen la lógica de las entregas: se crea la ruta eligiendo al responsable
 * del personal de Ruta (el mismo perfil que reparte), dentro de ella se le
 * asignan cuentas con saldo y el cobrador registra sus abonos; al cerrarla
 * nace su corte. Las abiertas van arriba y las cerradas, con su corte, abajo.
 */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaDia } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { RutaCxc } from '@/api/tipos'

const ui = useUiStore()
const router = useRouter()

const abiertas = ref<RutaCxc[]>([])
const cerradas = ref<RutaCxc[]>([])
const cargando = ref(true)
const error = ref('')

async function cargar(): Promise<void> {
  cargando.value = true
  try {
    const [a, c] = await Promise.all([
      http.get<{ rutas: RutaCxc[] }>('/admin/rutas/cxc', { query: { filtro: 'abiertas' } }),
      http.get<{ rutas: RutaCxc[] }>('/admin/rutas/cxc', {
        query: { filtro: 'cerradas', limite: 20 },
      }),
    ])
    abiertas.value = a.rutas
    cerradas.value = c.rutas
    error.value = ''
  } catch {
    error.value = 'No pudimos cargar las rutas CXC.'
  } finally {
    cargando.value = false
  }
}

onMounted(() => cargar())

// ------------------------------------------------------------------
// Crear Ruta CXC
// ------------------------------------------------------------------

const creando = ref(false)
const personal = ref<{ id: string; nombre: string }[]>([])
const responsableId = ref('')
const nombre = ref('')
const errorResponsable = ref('')
const enviando = ref(false)

async function abrirCrear(): Promise<void> {
  responsableId.value = ''
  nombre.value = ''
  errorResponsable.value = ''
  creando.value = true
  try {
    personal.value = await http.get<{ id: string; nombre: string }[]>('/admin/rutas/cxc/personal')
    if (personal.value.length === 1) responsableId.value = personal.value[0].id
  } catch (fallo) {
    ui.errorDeApi(fallo)
    creando.value = false
  }
}

async function crear(): Promise<void> {
  if (!responsableId.value) {
    errorResponsable.value = 'Elige quién es el responsable de la ruta.'
    return
  }
  enviando.value = true
  try {
    const creada = await http.post<RutaCxc>('/admin/rutas/cxc', {
      responsableId: responsableId.value,
      ...(nombre.value.trim() ? { nombre: nombre.value.trim() } : {}),
    })
    ui.exito(`Ruta ${creada.folio} creada. Asígnale las cuentas por cobrar.`)
    creando.value = false
    await router.push(`/admin/rutas/cxc/${creada.id}`)
  } catch (fallo) {
    if (fallo instanceof ErrorApi && fallo.estado === 409) {
      errorResponsable.value = fallo.message
      return
    }
    ui.errorDeApi(fallo)
  } finally {
    enviando.value = false
  }
}
</script>

<template>
  <div>
    <button type="button" class="btn-primary crear" @click="abrirCrear">+ Crear Ruta CXC</button>

    <SkeletonList v-if="cargando" :cantidad="3" />

    <p v-else-if="error" class="error-bloque">
      {{ error }}
      <button type="button" class="enlace" @click="cargar()">Reintentar</button>
    </p>

    <template v-else>
      <section v-if="abiertas.length > 0">
        <p class="seccion-titulo">Rutas CXC abiertas</p>
        <div class="tabla-envoltorio">
          <table class="tabla lineal una-fija">
            <thead>
              <tr>
                <th>Ruta</th>
                <th>Responsable</th>
                <th>Fecha</th>
                <th class="num">Por cobrar</th>
                <th class="num">Cobrado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ruta in abiertas" :key="ruta.id">
                <td>
                  <span class="folio">{{ ruta.folio }}</span>
                  <span v-if="ruta.nombre" class="sub">{{ ruta.nombre }}</span>
                </td>
                <td>{{ ruta.responsable.nombre }}</td>
                <td>{{ fechaDia(ruta.creadoEn) }}</td>
                <td class="num">{{ ruta.porCobrar }}</td>
                <td class="num">{{ dinero(ruta.cobrado) }}</td>
                <td class="accion">
                  <RouterLink :to="`/admin/rutas/cxc/${ruta.id}`" class="btn-secondary abrir">
                    Abrir →
                  </RouterLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <p v-else class="empty-block">No hay rutas CXC abiertas: crea una y asígnale cuentas.</p>

      <section v-if="cerradas.length > 0">
        <p class="seccion-titulo">Cerradas</p>
        <div class="tabla-envoltorio">
          <table class="tabla lineal una-fija">
            <thead>
              <tr>
                <th>Ruta</th>
                <th>Responsable</th>
                <th>Cerrada</th>
                <th class="num">Cobrado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ruta in cerradas" :key="ruta.id">
                <td>
                  <span class="folio">{{ ruta.folio }}</span>
                  <span v-if="ruta.nombre" class="sub">{{ ruta.nombre }}</span>
                </td>
                <td>{{ ruta.responsable.nombre }}</td>
                <td>{{ fechaDia(ruta.cerradaEn) }}</td>
                <td class="num">{{ dinero(ruta.cobrado) }}</td>
                <td class="accion">
                  <RouterLink :to="`/admin/rutas/cxc/${ruta.id}`" class="btn-secondary abrir">
                    Ver →
                  </RouterLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- Crear Ruta CXC: quién cobra, del mismo personal que reparte. -->
    <div v-if="creando" class="modal-overlay" @click.self="creando = false">
      <div class="modal-sheet" role="dialog" aria-label="Crear Ruta CXC">
        <div class="modal-handle" />
        <p class="modal-title">Crear Ruta CXC</p>

        <div class="zona-captura">
          <label class="form-label" for="cxc-responsable">Responsable</label>
          <select
            id="cxc-responsable"
            v-model="responsableId"
            class="form-input"
            :class="{ 'is-invalid': errorResponsable }"
          >
            <option value="" disabled>Elige del personal de Ruta</option>
            <option v-for="p in personal" :key="p.id" :value="p.id">{{ p.nombre }}</option>
          </select>
          <p v-if="errorResponsable" class="form-error">{{ errorResponsable }}</p>

          <label class="form-label" for="cxc-nombre">Nombre (opcional)</label>
          <input
            id="cxc-nombre"
            v-model="nombre"
            class="form-input"
            maxlength="80"
            placeholder="Ej.: zona centro"
          />
        </div>

        <div class="modal-actions">
          <button type="button" class="btn-cancel" :disabled="enviando" @click="creando = false">
            Volver
          </button>
          <button type="button" class="btn-primary" :disabled="enviando" @click="crear">
            {{ enviando ? 'Creando…' : 'Crear ruta' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.crear {
  display: block;
  width: 100%;
  margin-bottom: 12px;
  padding: 9px 8px;
  font-size: 12px;
}

.tabla {
  min-width: 640px;
}

.tabla.lineal .abrir {
  display: inline-block;
  padding: 4px 12px;
  font-size: 12px;
  text-decoration: none;
  box-shadow: none;
}

.sub {
  display: block;
  font-size: 11px;
  color: var(--muted);
}

section + section,
.empty-block + section {
  margin-top: 14px;
}

/* El vacío global trae 30px por arriba: aquí va pegado a la lista. */
.empty-block {
  margin: 0;
  padding: 12px 0;
}

/* Donde se escribe: bloque crema y campos blancos, para que se vea dónde capturar. */
.zona-captura {
  background: var(--cream-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  margin-bottom: 12px;
}

.zona-captura .form-input {
  background: var(--white);
}

.form-error {
  margin: -4px 0 10px;
}
</style>
