// Bank pack loader (brief section 5). A pack is a ZIP of pack.json, mapping.xlsx,
// crops.json, papers/*.pdf and optional appendices/*.pdf. It holds no pupil data.
import JSZip from 'jszip';
import { readWorkbook, readMapping } from './workbooks.js';

export const displayName = (name) => String(name || '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() || String(name || '');

export async function loadPack(zipBytes) {
  const zip = await JSZip.loadAsync(zipBytes);
  const text = async (name) => {
    const f = zip.file(name);
    if (!f) throw new Error(`The pack is missing ${name}.`);
    return f.async('string');
  };
  const meta = JSON.parse(await text('pack.json'));
  // Display names drop bracketed notes: "Scientific skills (no single key area)" -> "Scientific skills" (brief 10.5)
  for (const k of meta.key_areas || []) k.name = displayName(k.name);
  const crops = JSON.parse(await text('crops.json'));
  const mappingFile = zip.file('mapping.xlsx');
  if (!mappingFile) throw new Error('The pack is missing mapping.xlsx.');
  const { questions, excluded } = readMapping(readWorkbook(await mappingFile.async('uint8array')));

  const problems = [];
  const bank = [];
  for (const q of questions) {
    const c = crops[q.id];
    if (!c) { problems.push(`${q.id}: no crops`); continue; }
    if (c.status !== 'approved') continue;                 // only approved crops are ever used
    bank.push({ ...q, crop: c });
  }
  const current = new Set(meta.current_course_sheets || []);

  const paperCache = new Map();
  async function paper(file) {
    if (!paperCache.has(file)) {
      const f = zip.file(`papers/${file}`);
      if (!f) throw new Error(`The pack is missing papers/${file}.`);
      paperCache.set(file, f.async('uint8array'));
    }
    return paperCache.get(file);
  }
  async function appendix(file) {
    const f = zip.file(`appendices/${file}`);
    return f ? f.async('uint8array') : null;
  }
  return { meta, bank, excluded, current, problems, paper, appendix };
}
