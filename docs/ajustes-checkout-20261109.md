# Ajustes de carrito, notas, forma de pago y seguimiento

Rama: `pruebas`. La interfaz se publica en Netlify; las funciones de Supabase se actualizan por separado.

## Activación en pruebas

1. Si falta, ejecutar `supabase/migrations/20261013000000_checkout_seguimiento_y_archivado.sql`.
2. Ejecutar `supabase/migrations/20261109000000_medio_pago_y_fotos_pedido.sql` completa. Es repetible y conserva los pedidos existentes.
   Para guardar notas internas, ejecutar también `supabase/migrations/20261109120000_notas_internas_pedido.sql`. La impresión no requiere una tabla nueva.
3. Con el despliegue automático activado, subir los archivos de las funciones a `pruebas` basta para publicarlas (ver sección Despliegue automático). Antes de activarlo, la alternativa manual para `pedidos` usa `index.ts` y `validacion.ts`.
4. Antes de activar la automatización, la alternativa manual para `administracion` usa `index.ts`, `operaciones-pedidos.ts` y `validar-producto.ts`.
5. Publicar estos archivos de la rama `pruebas` en el Netlify de pruebas.

No hacen falta nuevos secretos. La elección entre transferencia y efectivo se guarda como preferencia: nunca acredita un pago. La aprobación manual de transferencias existente conserva su funcionamiento. El registro contable de cobros en efectivo no forma parte de esta elección de medio.

## Recorrido para comprobar

| Prueba | Resultado esperado |
| --- | --- |
| Abrir Mi selección | Cupón visible antes de Continuar pedido. |
| Aplicar cupón activo válido | Código en mayúsculas; descuento y total calculados por el servidor. Los cupones siguen respetando su alcance y el modo automático habilitado. |
| Escribir nota con varias líneas y continuar | Aparece la elección Transferencia / Efectivo antes de confirmar. |
| Volver a mis datos | Conserva nombre, correo, WhatsApp y nota. |
| Confirmar sin elegir medio | No se crea el pedido; pide elegir. |
| Confirmar con medio elegido | Un solo pedido, pago pendiente y forma de pago guardada. |
| Ver detalle en admin | Sección Nota del cliente y Forma de pago elegida. |
| Abrir los tres puntos al lado de Ver detalle y pulsar Imprimir | Abre el diálogo del navegador con orden, productos, cantidades, precios, subtotal, descuento y total. Al final aparece el localizador recortable con los datos del cliente. |
| Guardar Impresa en Nota interna y volver a abrir el pedido | Conserva la nota en administración. No modifica la nota del cliente ni marca pagos como aprobados. |
| Abrir enlace privado | Título Orden #n, Estado del pedido, forma y estado de pago; sin campo de clave. |
| Cambiar preparación a En preparación / Empaquetado y listo | El seguimiento muestra el mismo estado al recargar. |
| Ver productos en seguimiento | Fotos de la variante elegida, o generales si no tiene foto propia; miniatura neutra si no hay foto. |

Las fotos nuevas se guardan desde el catálogo en un snapshot del artículo. Los pedidos antiguos usan las fotos actuales disponibles sin modificar sus importes ni sus artículos históricos. Las notas y los datos de contacto sólo están disponibles en administración; no se publican en el seguimiento.

## Cupón desplegable y acceso al panel

El cupón del carrito empieza plegado. Se abre pulsando «¿Tenés un cupón?» y se cierra después de aplicarlo correctamente; el código aplicado y el descuento siguen visibles. Si hay un error, el formulario permanece abierto. El encabezado y el pie se compactaron para priorizar la lista de productos, con desplazamiento independiente en pantallas bajas. Estos ajustes no requieren SQL ni secretos nuevos.

Si el acceso al panel muestra `Failed to send a request to the Edge Function`, revisar los Logs de `administracion`. Un `503 BOOT_ERROR` con `does not provide an export named 'gestionarAccionComercial'` indica que la versión desplegada de `operaciones-pedidos.ts` está incompleta o no corresponde al archivo actual. Reemplazar **todo** su contenido por `supabase/functions/administracion/operaciones-pedidos.ts` y pulsar **Deploy updates**. El archivo debe incluir `export async function gestionarAccionComercial(contexto: Contexto)` y su cuerpo completo. No modificar JWT, RLS, claves ni contraseñas para corregirlo.

## Revisión del dashboard - 8 de diciembre de 2026

No requiere SQL ni secretos nuevos. Publicar `pruebas` en Netlify y actualizar únicamente la función `administracion` con sus tres archivos actuales: `index.ts`, `operaciones-pedidos.ts` y `validar-producto.ts`. `pedidos` no necesita un redespliegue por esta revisión.

- Pedidos: Ver detalle y menú de tres puntos. El menú ofrece impresión, los estados de preparación posteriores, gestión del pago y archivo/reapertura; nunca un paso anterior al actual. En el detalle se mantiene la edición manual de estados para corregir excepciones.
- `sin_cobro` se presenta como Por cobrar sin cambiar el estado financiero almacenado.
- La búsqueda de productos usa nombre, número, SKU y datos visibles, no UUID, precios, fechas o URLs de imágenes. El número 50 no coincide con el diseño 500.
- Las búsquedas idénticas de pedidos comparten una caché en memoria de hasta 10 segundos. Actualizar, las escrituras y cerrar sesión la vacían. No se guarda en almacenamiento persistente ni se comparten resultados entre sesiones.
- Los listados no cargan notas ni direcciones. Las lecturas ya no esperan eliminaciones pendientes de Storage. La impresión omite las consultas de pagos, historial, reembolsos, reservas y fotografías.
- Los pedidos antiguos completan su miniatura en la respuesta desde las fotos actuales de su variante o del producto. No se modifican los snapshots de precios ni se toman fotos de otras variantes.
- Cupones distingue Activo, Programado, Vencido e Inactivo, con filtros que respetan las fechas.
- La impresión coloca las unidades arriba; elimina la línea de estado/pago; usa Teléfono y muestra Envío a coordinar o Retiro a coordinar en el localizador. Para quitar fecha, URL y numeración añadidas por Chrome, desactivar **Más ajustes > Encabezados y pies de página** en el diálogo de impresión: es una preferencia del navegador, no contenido de la orden.

Comprobar con un pedido en preparación y otro listo, un cupón vencido, una búsqueda de diseño 50, credenciales incorrectas y una vista previa de impresión. Confirmar que la nota interna sigue siendo privada.

## Despliegue automático de Edge Functions, sólo pruebas

El workflow `.github/workflows/edge-functions-pruebas.yml` se activa al subir cambios en las funciones o en su automatización a la rama `pruebas`. Primero ejecuta todas las pruebas y la compilación. Sólo si ambas pasan publica `administracion` y `pedidos` en `sutyznqxbmawwrxbnddr`.

### Configuración inicial, una sola vez

1. Abrir [Access Tokens de Supabase](https://supabase.com/dashboard/account/tokens) y generar un token **acotado**, no Legacy. Nombre sugerido: `github-papeleria-pruebas`.
2. Seleccionar **sólo** el proyecto `papeleria-de-sol-pruebas` (`sutyznqxbmawwrxbnddr`) y conceder **Edge Functions: Read and write**. No seleccionar producción, acceso completo a la cuenta, Database, Migration, API keys ni Edge function secrets. Elegir un vencimiento razonable; al vencer, renovar el secreto de GitHub.
3. En [Secrets de GitHub Actions del repositorio](https://github.com/Luiszabala9701/papeleria-de-sol/settings/secrets/actions), pulsar **New repository secret**. Nombre exacto: `SUPABASE_ACCESS_TOKEN_PRUEBAS`. En Value pegar el token generado y guardar. No pegarlo en el chat, archivos, capturas o variables públicas.
4. Abrir [Actions del repositorio](https://github.com/Luiszabala9701/papeleria-de-sol/actions), seleccionar la ejecución **Edge Functions de pruebas** correspondiente a `pruebas` y pulsar **Re-run all jobs**. La primera ejecución puede fallar hasta que exista el secreto; eso no modifica ninguna función.
5. Esperar los dos trabajos verdes: `validar` y `desplegar`. Al terminar, el resumen confirma publicación y arranque de ambas funciones. Después recargar la web de pruebas con Ctrl+F5.

`workflow_dispatch` también permite ejecución manual cuando GitHub ofrece el botón **Run workflow**, eligiendo `pruebas`. Como el workflow sólo se agrega a `pruebas`, GitHub puede no mostrar ese botón mientras no exista en su rama predeterminada: usar **Re-run all jobs** de la ejecución por push, sin mezclar cambios con `main`.

### Límites y seguridad

- No hay despliegue a `main` ni al Supabase productivo. El destino está fijado en el script; no se toma de un campo editable del workflow.
- No ejecuta SQL, migraciones, `db push`, borrados ni cambios de secretos. No requiere contraseña de la base, `service_role`, claves de Resend ni claves de Mercado Pago en GitHub.
- El token se expone únicamente al paso de despliegue, no a `npm ci`, pruebas o compilación. Debe estar acotado al proyecto de pruebas y al permiso indicado.
- El permiso para publicar código da control sobre el backend de ese proyecto, aunque no conceda permisos directos de Database o de lectura de secretos. Tratá el token como una contraseña y limitá la escritura del repositorio/workflow a personas de confianza.
- Las acciones están fijadas por commit; el CLI oficial está fijado a una versión y un SHA-256 verificados. No se usa `latest`.
- Antes de publicar consulta el `verify_jwt` remoto de cada función y genera una configuración temporal con esos mismos valores. Si no puede confirmarlos, cancela. Después vuelve a comprobarlos y verifica el arranque por OPTIONS, sin crear pedidos ni enviar correos.
- Las ejecuciones no se solapan ni se cancelan a mitad de publicación. Las funciones se publican en secuencia: un fallo en la segunda puede dejar la primera actualizada. El trabajo queda rojo y hay que corregir/reintentar; no es un despliegue atómico ni se informa éxito parcial como completo.
- No se crean funciones nuevas ni se eliminan otras automáticamente. Una función o configuración especial nueva requiere revisar su incorporación al código del despliegue.
- Se usan ejecutores Linux estándar, sin servicios pagos ni artefactos de almacenamiento. El repositorio era público al configurar este flujo: GitHub no cobra estos ejecutores en repositorios públicos. Si se cambia a privado, revisar los límites del plan antes de seguir ejecutándolo.

Referencias: [GitHub Actions y Supabase](https://supabase.com/docs/guides/functions/examples/github-actions), [tokens acotados](https://supabase.com/docs/guides/platform/personal-access-tokens), [costos de GitHub Actions](https://docs.github.com/en/actions/concepts/billing-and-usage).
