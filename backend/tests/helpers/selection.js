/**
 * Test helper: builds Board -> Medium -> Standard -> Subject -> Chapter through the panel mapping APIs.
 * S(method, pathUnderSelection, body) must call /api/panel/selection<path> as an admin and return { s, j }.
 *
 *   const sel = selection(S);
 *   const std = await sel.standard({ board, medium, name: 'Std 10' });              -> master standard id
 *   const maths = await sel.subject({ board, medium, standard: std, name: 'Maths', marksOptions: [10] }); -> subject combination id
 *   const ch = await sel.chapter(maths, 'Ch 1', { order: 1, isActive: true });       -> chapter id
 */
module.exports = function selection(S) {
  const masterOf = new Map(); // subject combination id -> master subject id
  let defaultMedium = null;

  const fail = (what, r) => { throw new Error(`${what} failed: ${JSON.stringify(r)}`); };

  async function findOrCreate(path, body) {
    const r = await S('POST', `/${path}`, body);
    if (r.s === 201) return r.j.data._id;
    if (r.s === 409 && r.j.existing?.length) return r.j.existing[0]._id;
    return fail(`create ${path}`, r);
  }
  async function link(path, body) {
    const r = await S('POST', `/${path}`, body);
    if (r.s !== 201 && r.s !== 409) fail(`link ${path}`, r);
    return r;
  }
  async function mediumOr(medium) {
    if (medium) return medium;
    if (!defaultMedium) defaultMedium = (await S('GET', '/mediums')).j.data.items[0]._id; // Gujarati
    return defaultMedium;
  }

  async function standard({ board, medium, name, isActive }) {
    const m = await mediumOr(medium);
    await link('board-mediums', { board, mediums: [m] });
    const id = await findOrCreate('standards', { name });
    await link('standard-mappings', { board, medium: m, standards: [id], ...(isActive === undefined ? {} : { isActive }) });
    return id;
  }

  async function subject({ board, medium, standard: std, name, marksOptions = [], isActive }) {
    const m = await mediumOr(medium);
    await link('board-mediums', { board, mediums: [m] });
    await link('standard-mappings', { board, medium: m, standards: [std] });
    const sid = await findOrCreate('subjects', { name });
    const r = await S('POST', '/subject-mappings', { board, medium: m, standard: std, subjects: [sid], marksOptions, ...(isActive === undefined ? {} : { isActive }) });
    let id;
    if (r.s === 201) id = r.j.data.created[0]._id;
    else if (r.s === 409) id = (await S('GET', `/subject-mappings?board=${board}&medium=${m}&standard=${std}&subject=${sid}`)).j.data.items[0]._id;
    else fail('link subject', r);
    masterOf.set(String(id), sid);
    return id;
  }

  async function chapter(subjectMapping, name, { order, isActive } = {}) {
    const master = masterOf.get(String(subjectMapping));
    if (!master) throw new Error('chapter(): unknown subject combination (create it with subject() first)');
    const r = await S('POST', '/chapters', { name, subject: master, allowDuplicate: true });
    if (r.s !== 201) fail('create chapter', r);
    const id = r.j.data._id;
    const l = await S('POST', '/chapter-mappings', { subjectMapping, chapters: [id], ...(order === undefined ? {} : { order }), ...(isActive === undefined ? {} : { isActive }) });
    if (l.s !== 201) fail('link chapter', l);
    return id;
  }

  return { standard, subject, chapter, masterOf };
};
