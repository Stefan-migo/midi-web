import { z } from 'zod';
import type { ArchiveCard } from './portfolio';
import type { Site } from './types';

const workSchema = z.object({
  name: z.string(), slug: z.string(), title: z.string(),
  year: z.string().optional(), venue: z.string().optional(), dateLabel: z.string().optional(),
  subtitle: z.string().optional(), body: z.string().optional(), image: z.string().url().optional(),
  imageAlt: z.string().optional(), media: z.enum(['photo', 'graphic']), metadata: z.string().optional(), upcoming: z.boolean().optional(),
}).strict();
const worksSchema = z.array(workSchema);
const homeSchema = z.object({ title: z.string(), subtitle: z.string().optional(), intro: z.string(), coverUrl: z.string().url() }).strict();

async function document<T>(url: string, label: string, schema: z.ZodType<T>): Promise<T> {
  let response: Response;
  try { response = await fetch(url); } catch (error) { throw new Error(`CMS: no se pudo leer ${label}: ${String(error)}`); }
  if (!response.ok) throw new Error(`CMS: no se pudo leer ${label} (HTTP ${response.status})`);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error(`CMS: respuesta JSON inválida para ${label}`); }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(`CMS: documento inválido ${label}: ${parsed.error.message}`);
  return parsed.data;
}

export async function loadCmsContent(cmsUrl: string, cards: ArchiveCard[], site: Site): Promise<void> {
  const base = cmsUrl.replace(/\/$/, '');
  const [publicationList, home] = await Promise.all([
    document(`${base}/api/cms/v1/content/works?limit=100`, 'works', z.object({ data: z.array(z.object({ slug: z.string().nullable(), data: workSchema })) })),
    document(`${base}/api/cms/v1/singletons/home`, 'home', z.object({ data: z.object({ data: homeSchema }) })),
  ]);
  const bySlug = new Map(publicationList.data.map(({ slug, data }) => [slug ?? data.slug, data]));
  for (const card of cards) {
    const work = bySlug.get(card.id);
    if (!work) throw new Error(`CMS: falta el documento works/${card.id}`);
    Object.assign(card, {
      name: work.name, title: work.title, year: work.year ?? '', venue: work.venue ?? '',
      dateLabel: work.dateLabel ?? '', subtitle: work.subtitle ?? '',
      ...(work.body === undefined ? {} : { body: work.body.split(/\n\s*\n/) }),
      ...(work.image === undefined ? {} : { image: work.image }),
      ...(work.imageAlt === undefined ? {} : { imageAlt: work.imageAlt }),
      media: work.media, ...(work.metadata === undefined ? {} : { metadata: work.metadata }),
      ...(work.upcoming === undefined ? {} : { upcoming: work.upcoming }),
    });
  }
  const intro = home.data.data.intro;
  const hero = site.scenes.find((scene) => scene.id === 'inicio');
  if (!hero) throw new Error('CMS: falta la escena local inicio');
  hero.title = home.data.data.title;
  hero.subtitle = home.data.data.subtitle ?? intro;
}
