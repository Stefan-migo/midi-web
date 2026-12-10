# Published CMS content

`CMS_URL` is optional. When unset, the build uses the local content modules. When set, Vite reads the published `works` collection and `home` singleton at build time and validates them strictly; a failed request, invalid document, or absent card stops the build. Every MIDI archive card must have a published `works` document whose `slug` equals its local card `id`. CMS content replaces editorial card fields only; local ids, piece assignments, installations, galleries, and ordering remain local. The homepage title and subtitle are read from the published singleton.

`SITE_URL` remains the canonical website origin for canonical metadata, Open Graph, sitemap, and related SEO output. `CMS_URL` is only the API origin used to fetch editorial content.

## Local bootstrap fixture

With the local throwaway Supabase stack running and a local `CMS_URL` set, run `npm run seed:cms`. This is a **local bootstrap fixture**, not a product import tool. It writes drafts and publication snapshots for the five MIDI cards and home singleton directly into the local database container. Production content import is a later phase; the public API is read-only by design.

## Preview de borradores

El fetch de build lee **solo publicaciones**. Un borrador no está en `cms.publications`, así que no puede llegar por ese camino: es una decisión de diseño, no una limitación pendiente de arreglar.

El mecanismo tiene dos mitades.

**CMS — implementado.** `GET /api/preview/[id]?token=<expiración>.<hmac-sha256>`:

- el token firma `${id}.${expiración}` con `PREVIEW_SECRET`; vencido, ausente o alterado devuelve **401**, siempre, nunca 500
- documento desconocido: **404**
- devuelve el **borrador** con `Cache-Control: no-store` y `X-Robots-Tag: noindex`
- lee con la conexión privilegiada del servidor: el token es la única puerta, y por eso el rol público no participa

**MIDI — implementado.** `GET /api/preview/<id>?token=…` (`api/preview/[id].mjs`):

1. verifica el token de corta duración que emite el panel: mismo formato que el CMS, caducidad comprobada y comparación en tiempo constante
2. acuña un token nuevo y pide el borrador al CMS; `PREVIEW_SECRET` **nunca sale del servidor**
3. renderiza con `renderRouteHtml`, el mismo renderer del build, sobre el baseline que emite `vite build` en `dist/_preview/` (`shell.html` + `state.json`): el sitio desplegado con **un solo documento sin publicar**
4. responde HTML con `no-store`, `noindex` y `referrer-policy: no-referrer` (la URL lleva el token)

El baseline es un snapshot del contenido **publicado** en el momento del build, así que el preview muestra exactamente lo que muestra el sitio, más el borrador. El cliente hidrata desde su propio bundle, así que el borrador también viaja al navegador: `__MIDI_PREVIEW_SCENE__` fija la escena inicial (la ruta del preview no es una ruta del sitio), `__MIDI_PREVIEW_HOME__` el título y el subtítulo del hero, y `__MIDI_PREVIEW_CARDS__` las tarjetas del archivo. Sin eso el cliente repinta con lo publicado un frame después y el preview miente. Un borrador de obra que no corresponda a ninguna tarjeta del sitio se rechaza con 404: no se inventa un lugar para mostrarlo.

El panel enlaza este preview como «Preview en el sitio» cuando `NEXT_PUBLIC_PREVIEW_SITE_URL` apunta al sitio desplegado.

**Cómo se comprueba**, con el stack arriba y el CMS servido:

```bash
CMS_URL=http://127.0.0.1:3032 npx vite build
npm run check:preview
CMS_URL=http://127.0.0.1:3032 PREVIEW_SECRET=local-preview-secret npm run preview:draft
```

`check:preview` fija el formato del token contra un vector propio (si el CMS o el sitio cambian el formato, falla acá y no en un 401 mudo), y `preview:draft` sirve `dist` y la función en un solo origen —lo que `vite dev` no hace— e imprime una URL por documento publicado.

**Lo único no probado en Vercel:** el `includeFiles` de `dist/_preview/**` y la ruta dinámica `api/preview/[id].mjs`. En local el handler se empaqueta y ejecuta con el mismo bundler (esbuild) que usa el despliegue, así que lo que falta comprobar es el empaquetado del deploy, no la función.

## Pendiente del build remoto

- Verificado contra el CMS en `127.0.0.1`, no contra un CMS desplegado. Para el build remoto falta: `CMS_URL` pública, y decidir si el fetch corre en el build de Vercel o en un paso previo.
- Hoy, si `CMS_URL` está definida y el CMS no responde o falta un documento, **el build falla ruidosamente**. Es deliberado: un sitio que publica contenido incompleto es peor que un deploy rojo.
- La propagación (T7: deploy hook y estados «publicado» / «sitio actualizado» separados) no está implementada.
