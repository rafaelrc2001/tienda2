ESPECIFICACIÓN FUNCIONAL Y TÉCNICA
MÓDULO CENTRO DE ASOCIADOS
Documento para desarrollo de software
1. INTRODUCCIÓN GENERAL
1.1. Objetivo del proyecto
Desarrollar dentro de la plataforma un módulo denominado Centro de Asociados, cuyo propósito es permitir que personas, establecimientos comerciales, proveedores, tenderos, repartidores y gestores se registren como asociados para ofrecer productos y servicios dentro de las diferentes categorías de la plataforma.
El sistema debe permitir que cada asociado:
Se registre proporcionando información básica.
Seleccione las categorías en las que desea participar.
Seleccione los productos específicos que desea ofrecer dentro de cada categoría.
Consulte las ganancias que recibirá por cada producto.
Configure su ubicación y cobertura geográfica.
Registre y actualice su inventario cuando corresponda.
Reciba y gestione pedidos u órdenes de acuerdo con sus productos habilitados y cobertura.
Consulte sus movimientos financieros.
Conozca cuánto dinero le debe la plataforma y cuánto le debe él a la plataforma.
Consulte sus ganancias acumuladas.
Solicite liquidaciones o pagos de sus ganancias.
La plataforma, por su parte, debe poder administrar a todos los asociados, autorizar su participación, definir las condiciones comerciales, asignar pedidos, controlar inventarios, administrar límites de deuda y supervisar todos los movimientos financieros.
1.2. Principio general de funcionamiento
Un mismo asociado puede participar en varias categorías y ofrecer diferentes productos dentro de ellas.
Cada producto tiene una configuración comercial definida por el administrador. Esta configuración establece cuánto gana el asociado y mediante qué modalidad:
Porcentaje sobre una base de cálculo definida.
Monto fijo por unidad u operación.
El asociado no establece ni modifica sus comisiones. Solamente consulta las condiciones establecidas por el administrador y selecciona los productos en los que desea participar.
Todos los movimientos económicos generados por las diferentes categorías se concentran en una única cuenta corriente del asociado.
1.3. Categorías de la plataforma
El sistema debe contemplar inicialmente seis categorías:
Recargas y saldos.
Pago de servicios.
Alimentos preparados.
Envíos y mandados.
Trámites y gestiones.
Tienda.
Las categorías deben administrarse desde el catálogo general y permitir agregar nuevas categorías en el futuro sin modificar la estructura fundamental del sistema.
2. ESTRUCTURA GENERAL DEL MÓDULO
El Centro de Asociados tendrá dos interfaces:
A. Panel administrativo
Permitirá a la empresa:
Registrar y administrar asociados.
Autorizar o suspender asociados.
Administrar categorías y productos.
Configurar las ganancias por producto.
Autorizar productos para cada asociado.
Supervisar ubicaciones y coberturas.
Consultar y administrar inventarios.
Consultar pedidos y asignaciones.
Consultar cuentas corrientes.
Configurar límites de deuda.
Validar depósitos.
Administrar liquidaciones.
Consultar reportes financieros y operativos.
B. Panel del asociado
Permitirá al colaborador:
Consultar y actualizar su perfil.
Seleccionar categorías y productos.
Consultar cuánto gana por producto.
Configurar su cobertura.
Actualizar su inventario.
Consultar y atender pedidos.
Consultar su cuenta corriente.
Consultar sus ganancias.
Consultar cargos y abonos.
Registrar solicitudes de fondeo.
Consultar su historial financiero.
Solicitar pagos o liquidaciones.
3. REGISTRO DEL ASOCIADO
El proceso de alta debe ser sencillo, evitando solicitar información innecesaria.
Se dividirá en tres secciones.
3.1. Datos generales
Campos:
| Campo | Tipo | Requerido
| Nombre completo | Texto | Sí
| Nombre comercial o proveedor | Texto | Sí
| Teléfono | Numérico | Sí
| Correo electrónico | Texto | No
| Ubicación GPS | Latitud/longitud | Sí
| Dirección o referencia | Texto | Sí
| Cobertura geográfica | Mapa o zonas | Sí
El sistema debe obtener la ubicación GPS con autorización del usuario.
La ubicación registrada representa el establecimiento o punto de operación del asociado.
La cobertura representa el área geográfica en la que está dispuesto a atender pedidos. Son datos diferentes.
3.2. Datos para recibir pagos
Solicitar únicamente:
| Campo | Tipo | Requerido
| Nombre del beneficiario | Texto | Sí
| Número de tarjeta | Texto protegido | Sí
El sistema debe permitir utilizar estos datos para realizar liquidaciones al asociado.
Se deben proteger los datos bancarios y utilizar servicios de pago compatibles con transferencias a tarjeta. No almacenar CVV ni información innecesaria.
3.3. Selección de categorías y productos
Mostrar al asociado todas las categorías disponibles.
Al seleccionar una categoría, el sistema debe desplegar automáticamente los productos registrados en el catálogo general que estén disponibles para participación de asociados.
El asociado debe poder seleccionar individualmente los productos en los que desea participar.
Ejemplo:
Categoría: Recargas y saldos.
| Producto | Ganancia definida por administrador | Selección
| Recarga Telcel | 3% | Seleccionar
| Recarga AT&T | $3.50 | Seleccionar
| Paquetes de datos | 4% | Seleccionar
Categoría: Alimentos preparados.
| Producto | Ganancia definida por administrador | Selección
| Paquete de comida | $20 por unidad | Seleccionar
| Desayuno preparado | $12 por unidad | Seleccionar
| Coctel de frutas | $8 por unidad | Seleccionar
Los importes son ilustrativos.
Reglas obligatorias
El porcentaje o monto debe obtenerse directamente del catálogo de productos.
El asociado no puede modificar esos valores.
El asociado puede seleccionar varios productos de una misma categoría.
Puede participar en varias categorías.
Puede desactivar productos individualmente.
La selección inicial puede requerir autorización administrativa.
No debe recibir operaciones de productos que no tenga habilitados.
Si el administrador modifica una comisión, el sistema debe conservar el historial de las condiciones anteriores.
Los pedidos y operaciones ya aceptados deben conservar la comisión vigente cuando fueron aceptados.
No debe existir una tercera etapa para que el asociado configure sus propias comisiones.
4. CATÁLOGO GENERAL DE PRODUCTOS Y CONFIGURACIÓN DE GANANCIAS
Este módulo es administrado exclusivamente por la empresa.
Es la fuente central de información para las condiciones comerciales de todos los asociados.
4.1. Campos de cada producto
| Campo | Descripción
| ID | Identificador único
| Nombre | Nombre del producto
| Categoría | Categoría a la que pertenece
| Descripción | Información del producto
| Precio de venta | Precio al cliente, cuando aplique
| Costo base | Costo de adquisición o prestación
| Tipo de ganancia | Porcentaje o monto fijo
| Valor de ganancia | Porcentaje o cantidad monetaria
| Base de cálculo | Importe sobre el cual se calcula el porcentaje
| Unidad de cálculo | Por operación, unidad entregada, pedido, etc.
| Requiere inventario | Sí/No
| Permite asignación | Sí/No
| Requiere saldo operativo | Sí/No
| Modelo financiero | Regla de cargo y abono
| Estado | Activo/Inactivo
4.2. Modalidades de ganancia
Cada producto tendrá obligatoriamente una de estas dos modalidades:
Modalidad A: Porcentaje
Ejemplo:
Producto: Recarga Telcel.
Ganancia: 3%.
Base de cálculo: importe de la recarga.
Operación: $100.
Ganancia del asociado: $3.
Fórmula:
Ganancia = Base de cálculo × Porcentaje / 100.
Modalidad B: Monto fijo
Ejemplo:
Producto: Mandadito local.
Ganancia: $15.
Unidad de cálculo: entrega completada.
Cantidad de entregas: 3.
Ganancia: $45.
Fórmula:
Ganancia = Monto fijo × Unidades u operaciones reconocidas.
Regla fundamental
El administrador debe poder configurar cualquiera de las dos modalidades para cada producto, independientemente de la categoría.
Por ejemplo:
Una recarga puede pagar porcentaje.
Otra recarga puede pagar monto fijo.
Un alimento puede pagar porcentaje.
Otro alimento puede pagar monto fijo.
Un trámite puede pagar porcentaje.
Otro trámite puede pagar monto fijo.
No se debe programar una modalidad financiera rígida por categoría. La modalidad de remuneración debe ser configurable por producto.
4.3. Administración de comisiones
El administrador debe poder:
Crear productos.
Modificar productos.
Definir porcentaje o monto.
Definir base de cálculo.
Definir unidad de reconocimiento.
Activar o desactivar productos.
Autorizar productos para asociados.
Consultar qué asociados ofrecen cada producto.
Consultar ganancias generadas por producto.
Cuando se modifica una comisión, se debe crear una nueva versión de la regla. No modificar retroactivamente operaciones anteriores.
5. COBERTURA GEOGRÁFICA
Cada asociado debe registrar una ubicación y definir su cobertura.
5.1. Ubicación del asociado
Guardar:
Latitud.
Longitud.
Dirección.
Referencia.
Fecha de actualización.
5.2. Configuración de cobertura
Permitir:
Cobertura por radio en kilómetros.
Selección de colonias.
Selección de zonas.
Polígonos geográficos personalizados.
La ubicación GPS identifica dónde opera el asociado.
La cobertura determina dónde puede recibir pedidos.
5.3. Reglas de cobertura
Una orden únicamente podrá mostrarse a un asociado cuando la ubicación de entrega esté dentro de su cobertura autorizada.
La cobertura debe ser modificable por el asociado, pero los cambios podrán requerir autorización administrativa según la configuración.
6. INVENTARIO DEL ASOCIADO
El sistema debe permitir que cada asociado registre las cantidades disponibles de los productos que ofrece.
El inventario es individual por asociado y producto.
El inventario general de la plataforma debe actualizarse a partir de las existencias publicables de todos los asociados.
6.1. Campos del inventario
| Campo | Descripción
| Asociado | Propietario de la existencia
| Producto | Producto registrado
| Cantidad total | Existencia registrada
| Cantidad reservada | Unidades comprometidas en pedidos
| Cantidad disponible | Total menos reservado
| Fecha de actualización | Último cambio
| Estado | Disponible/Sin existencia
Fórmula:
Cantidad disponible = Cantidad total - Cantidad reservada.
6.2. Funcionamiento
El asociado selecciona un producto habilitado.
Indica las unidades disponibles.
El sistema actualiza su inventario.
El inventario general se actualiza automáticamente.
Cuando se recibe un pedido, se reservan las unidades correspondientes.
Al completarse la entrega, se descuentan definitivamente.
Si se cancela el pedido antes de la entrega, se liberan las unidades reservadas.
No se deben permitir ventas de unidades que ya estén reservadas.
6.3. Tipos de productos
El catálogo debe definir si el producto requiere inventario.
Tienda: requiere inventario.
Alimentos preparados: requiere inventario.
Envíos: requiere capacidad operativa, no inventario.
Trámites: requiere disponibilidad o capacidad de atención.
Recargas: requiere saldo operativo, no inventario físico.
Pago de servicios: requiere saldo operativo, no inventario físico.
El administrador podrá configurar nuevos tipos de comportamiento en el futuro.
7. PANEL DE OPERACIONES Y ASIGNACIÓN DE PEDIDOS
El asociado debe visualizar exclusivamente las órdenes que correspondan a:
Categorías en las que participa.
Productos que tiene habilitados.
Cobertura geográfica autorizada.
Disponibilidad de inventario o capacidad operativa.
Capacidad financiera para aceptar la operación, cuando corresponda.
7.1. Categorías que permiten asignación de pedidos
Las siguientes categorías permiten asignación:
Alimentos preparados.
Envíos y mandados.
Trámites y gestiones.
Tienda.
Las categorías Recargas y saldos y Pago de servicios funcionan mediante operaciones disponibles para los asociados habilitados, sin necesidad de asignarles pedidos individuales.
7.2. Estados de las órdenes
Cada orden debe manejar los siguientes estados:
Nueva.
Disponible para aceptar.
Aceptada.
En preparación o ejecución.
Completada.
Cancelada.
Rechazada.
Vencida.
Los estados pueden complementarse según la naturaleza del producto.
7.3. Información de cada pedido
El asociado debe consultar:
Folio.
Categoría.
Producto.
Cantidad.
Ubicación de entrega o prestación del servicio.
Instrucciones.
Tiempo estimado.
Ganancia que recibirá.
Estado de la operación.
Los datos personales del cliente deben mostrarse conforme a la necesidad operativa y a las reglas de privacidad.
7.4. Motor de asignación
El sistema debe buscar asociados elegibles utilizando:
Categoría autorizada.
Producto habilitado.
Cobertura.
Inventario disponible.
Disponibilidad.
Límite de deuda.
Capacidad de atención.
La estrategia de distribución podrá considerar proximidad, carga de trabajo y desempeño.
Debe evitarse que un mismo pedido sea aceptado por dos asociados.
7.5. Recargas y pagos de servicios
Estos servicios deben aparecer en el panel del asociado como operaciones disponibles de acuerdo con sus productos habilitados.
Antes de ejecutarlos, el sistema debe validar:
Que el producto esté activo.
Que el asociado tenga saldo operativo suficiente.
Que no exista una restricción financiera.
Que la operación no esté duplicada.
8. MÓDULO FINANCIERO: CUENTA CORRIENTE ÚNICA
Este es uno de los componentes centrales del sistema.
Cada asociado tendrá una sola cuenta corriente donde se registrarán todos los cargos y abonos generados por las distintas categorías.
No se crearán billeteras independientes por categoría.
8.1. Concepto de saldo neto
El saldo neto representa la posición financiera del asociado frente a la plataforma.
Fórmula:
Saldo neto = Total de abonos - Total de cargos.
Interpretación:
Saldo positivo: la plataforma le debe dinero al asociado.
Saldo negativo: el asociado le debe dinero a la plataforma.
Saldo cero: cuenta equilibrada.
El saldo se calcula a partir de todos los movimientos confirmados.
8.2. Límite de deuda
Cada asociado tendrá un parámetro configurable:
limite_deuda
Ejemplo:
Límite de deuda: $1,000.
El asociado podrá operar mientras su saldo proyectado no sea inferior a -$1,000.
Si una operación provoca que el saldo supere ese límite, debe bloquearse antes de aceptarse.
El administrador podrá modificar el límite individualmente.
8.3. Ganancias acumuladas
El sistema debe mantener un indicador independiente:
ganancia_acumulada
Representa las remuneraciones y bonificaciones efectivamente generadas por el asociado.
Debe incluir:
Bonificaciones de recargas.
Comisiones por productos entregados.
Pagos por mandaditos completados.
Remuneraciones por trámites.
Otras ganancias autorizadas.
No debe incluir:
Depósitos del asociado.
Fondeos.
Devoluciones de capital.
Dinero cobrado al cliente que pertenece a la plataforma.
Transferencias de liquidación que solamente representan pago de una obligación existente.
El valor debe obtenerse de los movimientos financieros identificados como ganancia.
9. MOTOR FINANCIERO: REGLAS POR CATEGORÍA
Cada producto debe tener una configuración financiera que determine qué cargos y abonos se generan cuando ocurre una operación.
Las siguientes reglas iniciales son obligatorias.
9.1. TIENDA
Modelo: el asociado es propietario de los productos que vende.
El cliente realiza el pedido y el asociado recibe el pago del cliente.
La plataforma cobra una comisión al asociado.
Ejemplo:
Venta: $500.
Comisión de plataforma: 5%.
Cargo al asociado: $25.
El asociado conserva $475 antes de sus demás costos.
Movimiento:
CARGO = Importe de venta × Comisión de plataforma / 100.
Este cargo representa el importe que el asociado debe pagar a la plataforma.
La comisión de plataforma es independiente de las ganancias por producto que puedan configurarse en otros modelos.
Si el cobro al cliente lo recibe directamente la plataforma, debe registrarse también la obligación de liquidar al asociado el importe correspondiente a su venta.
9.2. RECARGAS Y SALDOS
Modelo: prepago con bonificación.
El asociado deposita dinero real para disponer de saldo operativo.
Al validarse el depósito se genera:
ABONO 1 = Importe depositado.
Si existe bonificación:
ABONO 2 = Importe depositado × Porcentaje de bonificación / 100.
Ejemplo:
Depósito: $1,000.
Bonificación: 3%.
Primer abono: $1,000.
Segundo abono: $30.
Total de abonos: $1,030.
El fondeo y la bonificación deben registrarse por separado.
El depósito no es ganancia. La bonificación sí es ganancia.
La plataforma debe validar el depósito antes de acreditar el importe.
Las operaciones de recarga deben consumir el saldo operativo correspondiente al costo de ejecución definido en el producto o proveedor.
9.3. PAGO DE SERVICIOS
Modelo: el asociado cobra el importe del recibo al cliente en efectivo y la plataforma ejecuta el pago al proveedor.
Se generan dos cargos:
CARGO 1 = Importe del recibo.
CARGO 2 = Comisión de servicio de la plataforma.
Ejemplo:
Recibo: $500.
Comisión plataforma: $5.
Cargo total: $505.
La comisión del servicio debe estar configurada por el administrador.
Si existe una remuneración para el asociado por esta operación, se deberá configurar como un abono independiente. No se debe asumir automáticamente que la comisión de la plataforma pertenece al asociado.
9.4. ALIMENTOS PREPARADOS
Modelo: el producto pertenece a la plataforma y el asociado recibe una remuneración por prepararlo, entregarlo o ambas actividades, según el producto.
Cuando se confirma la entrega:
ABONO = Cantidad entregada × Remuneración por unidad.
Si la remuneración está configurada como porcentaje:
ABONO = Base de cálculo × Porcentaje / 100.
Ejemplo:
Dos paquetes entregados.
Remuneración: $40 por unidad.
Abono: $80.
Si el asociado también cobró efectivo al cliente por cuenta de la plataforma:
CARGO = Importe total cobrado al cliente.
ABONO = Remuneración acordada por los productos entregados.
La diferencia se compensa en la cuenta corriente.
El sistema debe identificar quién recibe el dinero del cliente y quién es propietario del producto.
9.5. ENVÍOS Y MANDADOS
Modelo: el asociado recibe una remuneración por cada entrega completada.
Cuando se confirma la entrega:
ABONO = Remuneración configurada por operación.
Ejemplo:
Tres entregas.
Remuneración: $15 por entrega.
Abono: $45.
Si el asociado cobra efectivo al cliente por cuenta de la plataforma:
CARGO = Importe recibido que pertenece a la plataforma.
El sistema debe distinguir el cobro al cliente de la remuneración del asociado.
Las guías de paquetería deben contar con su propia regla de fondeo, costo y remuneración cuando corresponda.
9.6. TRÁMITES Y GESTIONES
Esta categoría debe permitir dos subtipos financieros configurables por producto.
Subtipo A: Fondeo más pago por gestión
El asociado deposita dinero para realizar trámites o cubrir servicios.
Se genera:
ABONO = Importe depositado.
Cuando se completa la gestión:
ABONO = Remuneración por trámite realizado.
Ejemplo:
Fondeo: $500.
Remuneración por documento: $20.
Ganancia reconocida: $20.
Subtipo B: Venta de trámite o documento a la plataforma
El asociado entrega un trámite o documento terminado que la plataforma compra o comercializa.
Cuando se valida y acepta el trabajo:
ABONO = Precio acordado del trámite.
Ejemplo:
Precio acordado: $100.
Abono: $100.
El precio acordado puede configurarse como monto fijo o porcentaje, conforme a la configuración del producto.
10. ESTRUCTURA DE MOVIMIENTOS FINANCIEROS
Todos los movimientos se almacenarán en una tabla central.
Nombre sugerido:
movimientos_billetera
10.1. Campos obligatorios
| Campo | Descripción
| id | Identificador único
| asociado_id | Asociado propietario
| tipo_movimiento | CARGO / ABONO
| categoria_id | Categoría relacionada
| producto_id | Producto relacionado
| pedido_id | Pedido relacionado, cuando exista
| concepto | Descripción del movimiento
| etiqueta | Naturaleza del movimiento
| monto | Importe
| saldo_anterior | Saldo anterior
| saldo_nuevo | Saldo posterior
| estado | Estado del movimiento
| fecha | Fecha y hora
| referencia | Referencia bancaria o externa
| movimiento_origen_id | Movimiento original, si es reversión
Etiquetas iniciales:
Ganancia.
Recarga/Fondeo.
Bonificación.
Comisión.
Pago de producto.
Cobro al cliente por cuenta de la plataforma.
Costo de servicio.
Ajuste.
Liquidación.
Reversión.
10.2. Reglas
Todos los cargos deben almacenarse como importes positivos en el campo monto y afectar negativamente el saldo.
Todos los abonos deben almacenarse como importes positivos y afectar positivamente el saldo.
Los movimientos confirmados no pueden eliminarse.
Las correcciones deben realizarse mediante movimientos de reversión.
Todo movimiento debe tener trazabilidad.
Los movimientos deben poder relacionarse con su pedido, producto y categoría.
Los movimientos deben registrarse de manera transaccional.
No se deben generar movimientos duplicados por reintentos de operaciones.
10.3. Información adicional recomendada
Moneda.
Base de cálculo.
Porcentaje aplicado.
Valor de comisión.
Versión de la regla comercial.
Clave de idempotencia.
Usuario o proceso que generó el movimiento.
Fecha de confirmación.
Fecha de liquidación, si corresponde.
11. DESGLOSE FINANCIERO PARA EL ASOCIADO
El asociado debe tener una pantalla sencilla donde entienda su situación económica.
No utilizar términos contables o técnicos.
11.1. Indicadores principales
Mostrar:
A. Saldo actual
Si es positivo: "La plataforma te debe $450".
Si es negativo: "Debes $200 a la plataforma".
Si es cero: "Tu cuenta está equilibrada".
B. Ganancias acumuladas
Mostrar cuánto ha ganado históricamente y durante el periodo seleccionado.
C. Límite de deuda
Mostrar el límite autorizado y qué porcentaje está utilizando.
D. Movimientos recientes
Mostrar cargos, abonos y liquidaciones.
11.2. Desglose por categoría
El asociado debe poder consultar cuánto dinero ha generado cada categoría.
Ejemplo:
| Categoría | Ganancias del periodo
| Recargas y saldos | $350
| Pago de servicios | $0
| Alimentos preparados | $1,100
| Envíos y mandados | $600
| Trámites y gestiones | $250
| Tienda | Mostrar comisión o utilidad según el modelo
| Total | $2,300
Las cantidades son ilustrativas.
El sistema debe permitir consultar también:
Total de cargos por categoría.
Total de abonos por categoría.
Ganancias generadas.
Cantidad de operaciones.
Operaciones pendientes.
Operaciones completadas.
11.3. Diferenciar ganancias y fondeos
El sistema nunca debe considerar los depósitos del asociado como ganancias.
El asociado debe poder consultar:
Dinero depositado.
Bonificaciones recibidas.
Ganancias por productos y servicios.
Cargos generados.
Liquidaciones recibidas.
Saldo neto actual.
12. CONTROL DEL LÍMITE DE DEUDA
El sistema debe validar automáticamente la capacidad financiera del asociado antes de aceptar cualquier operación que genere cargos.
12.1. Fórmula
Saldo proyectado = Saldo actual + Abonos proyectados - Cargos proyectados.
Condición:
Saldo proyectado >= -Límite de deuda.
Si el resultado supera el límite negativo autorizado, la operación debe bloquearse.
12.2. Niveles de alerta
| Uso del límite | Estado
| 0% a 69% | Normal
| 70% a 89% | Advertencia
| 90% a 99% | Riesgo alto
| 100% | Bloqueo de operaciones que generen más deuda
12.3. Comportamiento del bloqueo
No se deben bloquear todas las operaciones indiscriminadamente.
Se deben bloquear únicamente las que puedan generar un cargo adicional que exceda el límite.
Las operaciones que generan abonos y ayudan a reducir la deuda deben poder continuar, siempre que cumplan las condiciones operativas.
Ejemplos:
Tienda: bloquear si la comisión proyectada excede el crédito disponible.
Recargas: validar saldo operativo suficiente.
Pago de servicios: validar que exista capacidad para cubrir recibo y comisión.
Alimentos: permitir operaciones que generen abonos, sujeto a compromisos y capacidad.
Mandaditos: permitir si generan abonos, pero validar efectivo y obligaciones.
Trámites: validar conforme al subtipo financiero.
12.4. Control de operaciones simultáneas
Al aceptar una orden, el sistema debe reservar la exposición financiera correspondiente.
Esto evita que dos operaciones simultáneas superen el límite.
Si una operación se cancela, la reserva debe liberarse.
La validación y reserva deben realizarse de forma atómica en la base de datos.
13. LIQUIDACIONES Y PAGOS AL ASOCIADO
El sistema debe permitir que el asociado solicite el pago de las ganancias que tenga disponibles.
Estados:
Solicitada.
En revisión.
Aprobada.
En proceso de pago.
Pagada.
Rechazada.
El administrador debe poder:
Consultar solicitudes.
Autorizar o rechazar.
Registrar referencia de transferencia.
Adjuntar comprobante.
Confirmar el pago.
La liquidación debe generar los movimientos correspondientes en la cuenta corriente.
Importante: el saldo positivo no implica automáticamente que todo el importe sea retirable.
Se deben diferenciar internamente:
Fondeos del asociado.
Ganancias generadas.
Fondos comprometidos en operaciones.
Obligaciones pendientes.
Importe efectivamente disponible para liquidación.
La disponibilidad de retiro debe calcularse con base en las reglas financieras y las obligaciones pendientes, sin duplicar fondos.
14. PANEL ADMINISTRATIVO
El administrador debe tener un módulo completo de supervisión.
14.1. Administración de asociados
Funciones:
Alta.
Edición.
Autorización.
Suspensión.
Reactivación.
Consulta de ubicación.
Consulta de cobertura.
Consulta de productos habilitados.
Consulta de inventario.
Consulta de operaciones.
Consulta financiera.
14.2. Administración de productos
Funciones:
Crear productos.
Editar productos.
Definir categoría.
Definir porcentaje o monto fijo de ganancia.
Definir base de cálculo.
Definir unidad de remuneración.
Configurar reglas de cargo y abono.
Definir si requiere inventario.
Definir si permite asignación.
Definir si requiere fondeo.
Activar o desactivar.
14.3. Administración financiera
Funciones:
Consultar saldo de cada asociado.
Consultar movimientos.
Consultar cargos y abonos.
Consultar ganancias acumuladas.
Configurar límite de deuda.
Validar depósitos.
Consultar solicitudes de liquidación.
Autorizar pagos.
Realizar ajustes justificados.
Consultar conciliaciones.
14.4. Reportes
La plataforma debe generar reportes por:
Asociado.
Categoría.
Producto.
Periodo.
Tipo de movimiento.
Ganancias.
Cargos.
Abonos.
Fondeos.
Liquidaciones.
Inventarios.
Pedidos completados.
Pedidos cancelados.
Deuda y exposición crediticia.
15. MODELO DE DATOS RECOMENDADO
Utilizar una base de datos relacional.
Las siguientes tablas constituyen la estructura inicial.
| Tabla | Propósito
| asociados | Información general
| categorias | Catálogo de categorías
| productos | Catálogo general
| asociado_categorias | Categorías seleccionadas y autorizadas
| asociado_productos | Productos habilitados
| reglas_comisiones | Porcentajes y montos configurados
| coberturas_asociados | Ubicación y cobertura geográfica
| inventarios_asociados | Existencias individuales
| reservas_inventario | Unidades comprometidas
| pedidos | Órdenes de clientes
| asignaciones_pedidos | Asociados candidatos y asignados
| cuentas_asociados | Configuración de cuenta y crédito
| movimientos_billetera | Libro central de movimientos
| reservas_credito | Exposición financiera reservada
| fondeos | Depósitos realizados
| liquidaciones | Pagos al asociado
| reglas_financieras | Reglas de cargos y abonos
| auditoria_asociados | Historial de cambios
15.1. Tabla asociados
Campos principales:
id.
nombre_completo.
nombre_proveedor.
telefono.
beneficiario.
tarjeta_token.
tarjeta_enmascarada.
latitud.
longitud.
direccion.
estado.
fecha_registro.
El saldo y las ganancias acumuladas podrán almacenarse como proyecciones para consulta rápida, pero el libro de movimientos será la fuente financiera principal.
15.2. Tabla productos
Campos principales:
id.
categoria_id.
nombre.
descripcion.
precio.
costo_base.
tipo_ganancia: PORCENTAJE / MONTO.
valor_ganancia.
base_calculo.
unidad_calculo.
requiere_inventario.
permite_asignacion.
requiere_fondeo.
modelo_financiero.
estado.
15.3. Tabla asociado_productos
Campos principales:
id.
asociado_id.
producto_id.
estado.
fecha_seleccion.
fecha_autorizacion.
Esta tabla determina qué productos puede ofrecer cada asociado.
15.4. Tabla movimientos_billetera
Debe conservar todos los movimientos históricos, sin eliminación ni modificación retroactiva de movimientos confirmados.
15.5. Tabla cuentas_asociados
Campos principales:
id.
asociado_id.
saldo_actual.
limite_deuda.
ganancia_acumulada.
estado_cuenta.
fecha_actualizacion.
Estos campos son indicadores o proyecciones sincronizadas con el libro financiero.
16. REGLAS TÉCNICAS OBLIGATORIAS
El desarrollador debe implementar los siguientes controles:
Utilizar identificadores únicos para asociados, productos, pedidos y movimientos.
Utilizar importes monetarios exactos mediante DECIMAL o unidades enteras de centavos.
No utilizar números de punto flotante para cálculos monetarios.
Registrar los movimientos financieros mediante transacciones atómicas.
Implementar claves de idempotencia para evitar movimientos duplicados.
Mantener un historial de las reglas comerciales.
Conservar las condiciones financieras de cada pedido al momento de su aceptación.
Implementar reversión de movimientos, no eliminación.
Implementar reservas de inventario.
Implementar reservas de crédito.
Evitar que un pedido se asigne a más de un asociado.
Mantener trazabilidad de cada movimiento financiero.
Controlar los permisos de asociados y administradores.
Proteger los datos bancarios.
Implementar conciliación de depósitos, operaciones y liquidaciones.
Permitir agregar nuevas categorías y productos sin reconstruir el sistema.
17. FLUJO GENERAL DEL SISTEMA
El flujo completo debe funcionar de la siguiente manera:
Alta
El asociado se registra.
Proporciona sus datos generales.
Registra sus datos para recibir pagos.
Registra ubicación y cobertura.
Selecciona categorías.
Selecciona productos.
Consulta las ganancias establecidas por el administrador.
El administrador autoriza su participación.
El asociado queda habilitado.
Operación
El sistema identifica pedidos y operaciones disponibles.
Busca asociados elegibles.
Valida productos habilitados.
Valida cobertura.
Valida inventario.
Valida límite de deuda y saldo operativo.
Asigna o permite aceptar la operación.
El asociado realiza el servicio.
Se confirma la operación.
El motor financiero genera los cargos y abonos correspondientes.
Se actualiza el saldo neto.
Se actualizan las ganancias acumuladas.
Se actualiza el inventario, cuando corresponda.
Liquidación
El asociado consulta sus ganancias y saldo.
Solicita liquidación.
El sistema valida el importe disponible.
El administrador autoriza.
Se realiza el pago.
Se registra la liquidación.
Se actualiza la cuenta corriente.
Se genera comprobante.
18. CRITERIOS DE ACEPTACIÓN DEL DESARROLLO
El módulo se considerará funcional cuando se cumplan las siguientes pruebas:
Prueba 1. Registro
Un asociado puede registrarse con datos generales, beneficiario, tarjeta, GPS y cobertura.
Prueba 2. Selección de productos
El asociado puede seleccionar productos de diferentes categorías y visualizar la comisión establecida por el administrador.
Prueba 3. Configuración comercial
El administrador puede establecer una ganancia por porcentaje o por monto fijo para cada producto.
Prueba 4. Cálculo automático
El sistema calcula correctamente las ganancias conforme a la modalidad y base de cálculo configuradas.
Prueba 5. Inventario
El asociado registra existencias y estas actualizan el inventario general sin duplicar unidades reservadas.
Prueba 6. Cobertura
El asociado solamente recibe pedidos dentro de su zona autorizada.
Prueba 7. Asignación
El asociado únicamente recibe órdenes de productos que tiene habilitados en las categorías asignables.
Prueba 8. Cuenta corriente
Las operaciones generan cargos y abonos en una sola cuenta corriente.
Prueba 9. Límite de deuda
El sistema bloquea operaciones que superen el límite autorizado.
Prueba 10. Ganancias
Los depósitos no se contabilizan como ganancias y las bonificaciones sí.
Prueba 11. Liquidaciones
El asociado puede solicitar pagos y el administrador puede procesarlos dejando evidencia.
Prueba 12. Trazabilidad
Todos los movimientos tienen origen, referencia y posibilidad de auditoría.
Prueba 13. Reversiones
Las cancelaciones y errores generan reversiones correctamente relacionadas con los movimientos originales.
Prueba 14. Concurrencia
Dos pedidos simultáneos no pueden consumir las mismas unidades ni superar simultáneamente el límite de crédito.
19. ORDEN DE IMPLEMENTACIÓN
Se recomienda desarrollar por etapas:
| Etapa | Desarrollo
| 1 | Catálogo general y configuración de ganancias
| 2 | Registro y perfil de asociados
| 3 | Selección de categorías y productos
| 4 | Ubicación y cobertura
| 5 | Inventario
| 6 | Panel de operaciones y asignaciones
| 7 | Cuenta corriente y movimientos
| 8 | Motor financiero por categoría
| 9 | Límite de deuda y reservas
| 10 | Fondeos y liquidaciones
| 11 | Reportes y conciliaciones
| 12 | Auditoría y controles avanzados
20. RESULTADO ESPERADO
El resultado debe ser una red de asociados que puedan participar en múltiples categorías de negocio mediante una sola cuenta dentro de la plataforma.
Cada asociado tendrá autonomía para elegir los productos que desea ofrecer, conocer anticipadamente cuánto ganará, administrar su inventario, establecer su cobertura y gestionar las órdenes que le correspondan.
La empresa tendrá control centralizado sobre las condiciones comerciales, asignaciones, inventarios, movimientos financieros, límites de deuda y liquidaciones.
Principios que deben respetarse durante todo el desarrollo:
El administrador define las ganancias de cada producto, ya sea por porcentaje o monto fijo.
El asociado selecciona los productos en los que desea participar; no establece sus propias comisiones.
Cada asociado tiene una sola cuenta corriente.
Todos los cargos y abonos de todas las categorías se compensan en esa cuenta.
Las ganancias se distinguen de los fondeos y del dinero recibido por cuenta de terceros.
Los pedidos se muestran según productos habilitados, cobertura, disponibilidad e historial financiero.
El inventario individual actualiza la disponibilidad general de la plataforma.
Todas las operaciones financieras deben tener trazabilidad.
El sistema debe permitir agregar nuevas categorías, productos y modelos comerciales sin reconstruir su arquitectura.
Instrucción final al desarrollador: implementar este módulo como un conjunto de componentes independientes e integrados mediante un catálogo central, un motor de asignación, un motor de inventarios y un motor financiero. No crear reglas financieras aisladas dentro de cada pantalla ni manejar saldos manualmente. Todas las operaciones deben pasar por los motores centrales correspondientes.
