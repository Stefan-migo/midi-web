# Published CMS content

`CMS_URL` is optional. When unset, the build uses the local content modules. When set, Vite reads the published `works` collection and `home` singleton at build time and validates them strictly; a failed request, invalid document, or absent card stops the build. Every MIDI archive card must have a published `works` document whose `slug` equals its local card `id`. CMS content replaces editorial card fields only; local ids, piece assignments, installations, galleries, and ordering remain local. The homepage title and subtitle are read from the published singleton.

`SITE_URL` remains the canonical website origin for canonical metadata, Open Graph, sitemap, and related SEO output. `CMS_URL` is only the API origin used to fetch editorial content.

## Local bootstrap fixture

With the local throwaway Supabase stack running and a local `CMS_URL` set, run `npm run seed:cms`. This is a **local bootstrap fixture**, not a product import tool. It writes drafts and publication snapshots for the five MIDI cards and home singleton directly into the local database container. Production content import is a later phase; the public API is read-only by design.

## Preview de borradores — definido, todavía no cableado

El fetch de build lee **solo publicaciones**. Un borrador no está en `cms.publications`, así que no puede llegar por ese camino: es una decisión de diseño, no una limitación pendiente de arreglar.

El mecanismo tiene dos mitades.

**CMS — implementado.** `GET /api/preview/[id]?token=<expiración>.<hmac-sha256>`:

- el token firma `${id}.${expiración}` con `PREVIEW_SECRET`; vencido, ausente o alterado devuelve **401**, siempre, nunca 500
- documento desconocido: **404**
- devuelve el **borrador** con `Cache-Control: no-store` y `X-Robots-Tag: noindex`
- lee con la conexión privilegiada del servidor: el token es la única puerta, y por eso el rol público no participa

**MIDI — pendiente.** Al ser un sitio estático, el preview no se resuelve en build. Necesita una función serverless (`api/preview.mjs`) que:

1. verifique su propio token de corta duración, emitido por el panel del CMS
2. llame al endpoint del CMS con `PREVIEW_SECRET`, **siempre del lado servidor**
3. devuelva el borrador con `no-store` y `noindex`
4. nunca exponga el secreto al navegador

La página de preview renderiza con el mismo renderer, tomando el borrador en runtime en lugar del contenido publicado.

**Por qué no está hecho:** el panel ya emite tokens y el endpoint responde, pero la función y la página de preview no existen. Sin ellas no se puede ver un borrador en el frontend real, así que **el preview no se declara completado** hasta comprobarlo en MIDI.

## Pendiente del build remoto

- Verificado contra el CMS en `127.0.0.1`, no contra un CMS desplegado. Para el build remoto falta: `CMS_URL` pública, y decidir si el fetch corre en el build de Vercel o en un paso previo.
- Hoy, si `CMS_URL` está definida y el CMS no responde o falta un documento, **el build falla ruidosamente**. Es deliberado: un sitio que publica contenido incompleto es peor que un deploy rojo.
- La propagación (T7: deploy hook y estados «publicado» / «sitio actualizado» separados) no está implementada.
