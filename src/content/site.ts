import type { Site } from './types';

declare const __CMS_HOME_SCENE__: Pick<Site['scenes'][number], 'title' | 'subtitle'> | null;

export const site: Site = {
  name: 'MIDI', // web/index.html:2
  // TODO(T2): A sourced tagline is needed; web/index.html's description is metadata, not a tagline.
  // Las dos formas de cambiar de escena, dichas en voz de HUD.
  suggestions: {
    scroll: 'scroll down',
    swipe: 'deslizá',
    artwork: 'tocá una forma',
  },
  scenes: [
    {
      id: 'inicio',
      order: 0,
      navLabel: 'Inicio', // web/index.html:13
      title: 'MIDI', // web/app.js:10
      // The home scene is the artwork alone: no subtitle ships with it. The
      // copy is clipped in CSS instead of deleted, so the heading still reaches
      // crawlers and screen readers. Owner request, 2026-11-13.
      subtitle: '',
    },
    {
      id: 'portafolio',
      order: 1,
      navLabel: 'Portafolio', // web/index.html:13
      title: 'Archivo de formas', // web/app.js:10
      subtitle: 'exploraciones / identidad MIDI', // web/app.js:61
      gallery: [
        { src: 'assets/estudio-7.png', alt: 'Formas blancas amplias sobre fondo negro, con franjas horizontales y módulos rectangulares' },
        { src: 'assets/estudio-8.png', alt: 'Cuatro bloques negros sobre fondo blanco junto a un contorno rectangular' },
        { src: 'assets/estudio-9.png', alt: 'Composición bicolor con grandes áreas negras y marcos rectangulares blancos' },
        { src: 'assets/estudio-10.png', alt: 'Marcos blancos de distintos tamaños dispersos sobre fondo negro' },
      ],
    },
    {
      id: 'nosotros',
      order: 2,
      navLabel: 'Nosotros', // web/index.html:13
      title: 'Entre una mirada y otra', // web/app.js:10
      subtitle: 'MIDI / colectivo artístico', // web/app.js:61
      body: {
        heading: 'MIDI. En colectivo.', // web/app.js:89
        paragraphs: [
          'Un punto de encuentro para imaginar, experimentar y dar forma a nuevas ideas.',
          'Entre una mirada y otra aparecen otras posibilidades. Nos interesa ese espacio compartido.',
          '/ Colectivo Artístico',
        ],
      },
    },
    {
      id: 'contacto',
      order: 3,
      navLabel: 'Contacto', // web/index.html:13
      title: 'Una señal, un encuentro', // web/app.js:10
      subtitle: 'contacto@holamidi.com', // web/app.js:61, the official address since the domain moved
      body: {
        heading: 'Abrir un diálogo.', // web/app.js:91
        paragraphs: [],
        links: [
          { label: 'contacto@holamidi.com', href: 'mailto:contacto@holamidi.com', kind: 'mailto' },
          { label: 'Instagram / midi4all', href: 'https://www.instagram.com/midi4all/', kind: 'social' },
          { label: 'TikTok / midi4all', href: 'https://www.tiktok.com/@midi4all', kind: 'social' },
        ],
      },
    },
    {
      id: 'exploraciones',
      order: 4,
      navLabel: 'Exploraciones', // web/index.html:13
      title: 'Exploraciones', // web/app.js:10
      subtitle: 'archivo / identidad en proceso', // web/app.js:61
      gallery: [
        { src: 'assets/estudio-7.png', alt: 'Formas blancas amplias sobre fondo negro, con franjas horizontales y módulos rectangulares' },
        { src: 'assets/estudio-8.png', alt: 'Cuatro bloques negros sobre fondo blanco junto a un contorno rectangular' },
        { src: 'assets/estudio-9.png', alt: 'Composición bicolor con grandes áreas negras y marcos rectangulares blancos' },
        { src: 'assets/estudio-10.png', alt: 'Marcos blancos de distintos tamaños dispersos sobre fondo negro' },
      ],
    },
  ],
};

if (typeof __CMS_HOME_SCENE__ !== 'undefined' && __CMS_HOME_SCENE__) {
  const home = site.scenes.find((scene) => scene.id === 'inicio');
  if (home) Object.assign(home, __CMS_HOME_SCENE__);
}

/**
 * Draft override injected by `api/preview/[id]` before this module runs.
 *
 * The hero is re-read from this module on hydration, so patching only the server
 * HTML would be overwritten by the client a frame later. Nothing but the preview
 * page sets this, and a draft never reaches a published build.
 */
const previewHome = (globalThis as { __MIDI_PREVIEW_HOME__?: Pick<Site['scenes'][number], 'title' | 'subtitle'> })
  .__MIDI_PREVIEW_HOME__;
if (previewHome && typeof previewHome === 'object') {
  const home = site.scenes.find((scene) => scene.id === 'inicio');
  if (home) Object.assign(home, previewHome);
}
