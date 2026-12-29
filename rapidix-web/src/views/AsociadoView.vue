<script setup lang="ts">
/**
 * Centro de Asociados, lado del asociado (specs/05-centro-de-asociados.md, 2.B).
 *
 * Es toda su app: no tiene menú ni barra inferior, así que cerrar sesión va
 * aquí mismo. «Pedidos» (7) y «Mi cuenta» (11) solo salen cuando ya lo autorizaron; las demás son
 * las secciones del registro (3.1 a 3.3) y sus existencias (6).
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { http } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import SkeletonList from '@/components/SkeletonList.vue'
import SeccionCuenta from '@/components/asociados/SeccionCuenta.vue'
import SeccionDatos from '@/components/asociados/SeccionDatos.vue'
import SeccionPedidos from '@/components/asociados/SeccionPedidos.vue'
import SeccionPagos from '@/components/asociados/SeccionPagos.vue'
import SeccionInventario from '@/components/asociados/SeccionInventario.vue'
import SeccionOferta from '@/components/asociados/SeccionOferta.vue'
import SolicitudesAsociado from '@/components/asociados/SolicitudesAsociado.vue'
import type { PerfilAsociado, ZonaCobertura } from '@/api/tipos'

const PESTANAS = [
  { clave: 'pedidos', titulo: 'Pedidos' },
  { clave: 'cuenta', titulo: 'Mi cuenta' },
  { clave: 'datos', titulo: 'Datos' },
  { clave: 'pagos', titulo: 'Pagos' },
  { clave: 'oferta', titulo: 'Productos' },
  { clave: 'inventario', titulo: 'Inventario' },
] as const

const auth = useAuthStore()
const ui = useUiStore()
const router = useRouter()
const ventana = ref<(typeof PESTANAS)[number]['clave']>('datos')
const perfil = ref<PerfilAsociado | null>(null)
const zonas = ref<ZonaCobertura[]>([])
const fallo = ref(false)
const cuenta = ref<InstanceType<typeof SeccionCuenta> | null>(null)
const enviando = ref(false)

/** Suspendido también: puede tener pedidos aceptados por terminar. */
const operando = computed(() => ['ACTIVO', 'SUSPENDIDO'].includes(perfil.value?.estado ?? ''))
const enRegistro = computed(() => ['BORRADOR', 'RECHAZADO'].includes(perfil.value?.estado ?? ''))
/** En revisión o suspendido la API no acepta cambios. */
const bloqueado = computed(() =>
  ['PENDIENTE', 'SUSPENDIDO'].includes(perfil.value?.estado ?? 'PENDIENTE'),
)

async function cargar(): Promise<void> {
  fallo.value = false
  try {
    const [mio, disponibles] = await Promise.all([
      http.get<PerfilAsociado>('/asociado/perfil'),
      http.get<ZonaCobertura[]>('/asociado/zonas'),
    ])
    zonas.value = disponibles
    perfil.value = mio
    if (operando.value) ventana.value = 'pedidos'
  } catch (error) {
    fallo.value = true
    ui.errorDeApi(error)
  }
}
onMounted(cargar)

async function enviar(): Promise<void> {
  enviando.value = true
  try {
    perfil.value = await http.post<PerfilAsociado>('/asociado/solicitud')
    ui.exito('Solicitud enviada')
  } catch (error) {
    ui.errorDeApi(error)
  } finally {
    enviando.value = false
  }
}

function salir(): void {
  auth.cerrarSesion()
  void router.replace('/login')
}
</script>

<template>
  <div class="pantalla sin-colchon">
    <div class="quien">
      <span>{{ perfil?.nombreProveedor ?? 'Tu registro' }}</span>
      <button type="button" @click="salir">Cerrar sesión</button>
    </div>

    <template v-if="perfil">
      <div class="aviso" role="status">
        <template v-if="enRegistro">
          <p v-if="perfil.estado === 'RECHAZADO'">
            <strong>Tu solicitud no se aprobó:</strong> {{ perfil.motivoEstado }}. Corrige y vuelve
            a enviarla.
          </p>
          <template v-if="perfil.faltantes.length > 0">
            <p><strong>Para enviar tu solicitud falta:</strong></p>
            <ul>
              <li v-for="f in perfil.faltantes" :key="f">{{ f }}</li>
            </ul>
          </template>
          <template v-else>
            <p v-if="perfil.estado === 'BORRADOR'"><strong>Tu registro está completo.</strong></p>
            <button type="button" class="btn-primary ancho" :disabled="enviando" @click="enviar">
              {{ enviando ? 'Enviando…' : 'Enviar a autorización' }}
            </button>
          </template>
        </template>
        <p v-else-if="perfil.estado === 'PENDIENTE'">
          <strong>Solicitud en revisión.</strong> Te avisaremos aquí mismo cuando se resuelva.
        </p>
        <p v-else-if="perfil.estado === 'SUSPENDIDO'">
          <strong>Tu cuenta está suspendida:</strong> {{ perfil.motivoEstado }}
        </p>
        <p v-else><strong>Asociado activo.</strong></p>
      </div>

      <div class="subtab-row">
        <button
          v-for="t in PESTANAS.filter((p) => operando || !['pedidos', 'cuenta'].includes(p.clave))"
          :key="t.clave"
          type="button"
          class="subtab"
          :class="{ active: ventana === t.clave }"
          @click="ventana = t.clave"
        >
          {{ t.titulo }}
        </button>
      </div>

      <SeccionPedidos v-if="ventana === 'pedidos'" />
      <SeccionCuenta v-if="ventana === 'cuenta'" ref="cuenta" ruta="/asociado">
        <SolicitudesAsociado @cambio="cuenta?.cargar()" />
      </SeccionCuenta>
      <!-- `v-show`: cambiar de pestaña no debe tirar lo que se está escribiendo. -->
      <SeccionDatos
        v-show="ventana === 'datos'"
        :perfil="perfil"
        ruta="/asociado"
        :zonas="zonas"
        :bloqueado="bloqueado"
        @cambio="perfil = $event"
      />
      <SeccionPagos
        v-show="ventana === 'pagos'"
        :perfil="perfil"
        ruta="/asociado"
        :bloqueado="bloqueado"
        @cambio="perfil = $event"
      />
      <SeccionOferta
        v-show="ventana === 'oferta'"
        :perfil="perfil"
        :bloqueado="bloqueado"
        @cambio="perfil = $event"
      />
      <!-- `v-if`: al abrirla se vuelve a leer, porque depende de los productos elegidos. -->
      <SeccionInventario v-if="ventana === 'inventario'" ruta="/asociado" :bloqueado="bloqueado" />
    </template>
    <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
      Reintentar
    </button>
    <SkeletonList v-else :cantidad="4" />
  </div>
</template>

<style scoped>
.pantalla {
  /* Sin barra inferior, el último botón no puede quedar bajo la del iPhone. */
  padding: 12px 18px env(safe-area-inset-bottom);
}

.quien {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
}

.quien button {
  flex-shrink: 0;
  background: none;
  border: none;
  padding: 6px 0;
  color: var(--terracotta-dark);
  font-family: inherit;
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.aviso {
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px 12px;
  font-size: 12.5px;
}

.aviso p {
  margin: 0;
}

.aviso ul {
  margin: 6px 0 0;
  padding-left: 18px;
}

.ancho {
  width: 100%;
  margin-top: 8px;
}

.subtab-row {
  margin: 12px 0 14px;
  overflow-x: auto;
  scrollbar-width: none;
}

.subtab {
  flex: 1 0 auto;
  padding: 9px 11px;
}
</style>
