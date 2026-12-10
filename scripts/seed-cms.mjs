#!/usr/bin/env node
/** LOCAL BOOTSTRAP FIXTURE ONLY; never a product import path. Production import is a later phase. */
import { execFileSync } from 'node:child_process';
const container = 'supabase_db_handcode-cms';
if (!process.env.CMS_URL) { console.error('Seeding local: falta CMS_URL.'); process.exit(1); }
try { execFileSync('docker', ['inspect', container], { stdio: 'ignore' }); }
catch { console.error(`Seeding local: falta el contenedor ${container}.`); process.exit(1); }
const work = (name, slug, title, year, venue, dateLabel, subtitle, media, image, imageAlt, body = '', metadata = '', upcoming = false) => ({ name, slug, title, year, venue, dateLabel, subtitle, ...(body ? { body } : {}), image, imageAlt, media, ...(metadata ? { metadata } : {}), ...(upcoming ? { upcoming } : {}) });
const works = [
  work('MIDI4all','card-1','MIDI4all','TODO','990 Arte Club · Córdoba','TODO','990 Arte Club · Córdoba','photo','https://holamidi.com/assets/portafolio/midi4all/_DSC5779-web.webp','Presentación de MIDI4all frente a laptops y controladores.','Proyecto artístico audiovisual concebido como un espacio de experimentación contemporánea y creación multidisciplinaria.\n\nMIDI4all surge como una propuesta colaborativa de MIDILab.','Proyecto artístico audiovisual del colectivo MIDILab'),
  work('La Reforma en Primera Plana','card-2','Gente que no · La Reforma en Primera Plana','2026','Centro Cultural UNC','19 de junio','Centro Cultural UNC · 19 de junio','photo','https://holamidi.com/assets/portafolio/AniversarioReformaUniversitaria/DSC01526-web.webp','Personas observan proyecciones audiovisuales.','El espacio del Refectorio reúne instalaciones audiovisuales que invitan al público a participar.','Gente que no · La Reforma en Primera Plana'),
  work('ROBIDU','card-3','Gente que no · ROBIDU live set','2025','Patio CCU · Obispo Trejo 314','16 de octubre','Patio CCU · 16 de octubre','graphic','https://holamidi.com/assets/portafolio/GenteQueNo/snapgram.io_ytykucmrg8j5-web.webp','Flyer de ROBIDU live set.','','ROBIDU live set + MIDI performance visual'),
  work('Noche de los Museos 2025','card-4','Noche de los Museos 2025','2025','Centro Cultural UNC','7 de noviembre','Centro Cultural UNC · 7 de noviembre','photo','https://holamidi.com/assets/portafolio/NocheDeLosMueseos-2025/IMG_0796-web.webp','Videomapping de un rostro escultórico.','La instalación propone un acto de arteología que fusiona arte contemporáneo y arqueología del patrimonio.'),
  work('Noche de los Museos 2026','card-5','Noche de los Museos 2026 · Borges o la coincidencia de los opuestos','2026','Centro Cultural UNC','13 de noviembre · próxima','Centro Cultural UNC · próxima','graphic','https://holamidi.com/assets/portafolio/NocheDeLosMueseos-2026/snapgram.io_u4xt2a24tqfk-web.webp','Gráfica de Noche de los Museos 2026.','Proponemos dos instalaciones visuales en el Centro Cultural UNC.','Propuesta de escenografía e instalaciones visuales',true),
];
const home = { title: 'MIDI', subtitle: '', intro: 'Un punto de encuentro para imaginar, experimentar y dar forma a nuevas ideas.', coverUrl: 'https://holamidi.com/assets/estudio-7.png' };
const quote = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'`;
const actor = '00000000-0000-4000-8000-000000000200';
const homeId = '00000000-0000-4000-8000-000000000100';
const ids = [...works.map((_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`), homeId];
const rows = works.map((item, i) => `('${ids[i]}','works','collection',${quote(item.title)},'${item.slug}',${quote(item)}::jsonb,1,1,'${actor}','${actor}')`);
rows.push(`('${homeId}','home','singleton',${quote(home.title)},NULL,${quote(home)}::jsonb,1,1,'${actor}','${actor}')`);
const idList = ids.map((id) => `'${id}'`).join(',');
const sql = `INSERT INTO auth.users (id,aud,role,email,created_at,updated_at) VALUES ('${actor}','authenticated','authenticated','midi-fixture@localhost',now(),now()) ON CONFLICT (id) DO NOTHING;\nDELETE FROM cms.documents WHERE id IN (${idList});\nINSERT INTO cms.documents (id,model_key,kind,title,slug,draft_data,schema_version,draft_version,created_by,updated_by) VALUES ${rows.join(',')};\nINSERT INTO cms.publications(document_id,model_key,slug,data,schema_version,published_by) SELECT id,model_key,slug,draft_data,schema_version,created_by FROM cms.documents WHERE id IN (${idList});\n`;
execFileSync('docker', ['exec', '-i', container, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
console.log('Fixture local publicado: 5 obras y singleton home.');
