// Fuehrt die von diffState() erkannten Operationen sequentiell aus (nicht parallel - die
// Reihenfolge stellt sicher, dass z.B. eine Karte existiert, bevor ihre Sektionen angelegt
// werden). $apiCall ist eine austauschbare Funktion (echt: fetch gegen die API; im Test:
// eine Mock-Funktion) mit der Signatur (action, body) => Promise<response>.
async function executeOps(ops, apiCall) {
  const idMap = new Map(); // tempId (aus der Diff-Engine) -> echte, vom Server vergebene ID
  const resolve = (val) => (idMap.has(val) ? idMap.get(val) : val);
  const errors = [];

  for (const op of ops) {
    try {
      if (op.type === 'patch') {
        const id = resolve(op.id);
        const res = await apiCall('patch', { table: op.table, id, field: op.field, expected_old: op.expected_old, new_value: op.new_value });
        if (res && res.conflict) errors.push({ op, conflict: res.current_value });
      } else if (op.type === 'create') {
        const fields = {};
        for (const k of Object.keys(op.fields)) fields[k] = resolve(op.fields[k]);
        const res = await apiCall('create', { entity: op.entity, ...fields });
        idMap.set(op.tempId, res.id);
      } else if (op.type === 'delete') {
        await apiCall('delete', { table: op.table, id: resolve(op.id) });
      } else if (op.type === 'create_city') {
        await apiCall('create_city', { name: op.name });
      } else if (op.type === 'delete_city') {
        await apiCall('delete_city', { name: op.name });
      } else if (op.type === 'replace_list') {
        await apiCall('replace_list', { entity: op.entity, parent_id: resolve(op.parentId), values: op.values });
      }
    } catch (e) {
      errors.push({ op, error: e.message });
    }
  }
  return { idMap, errors };
}

module.exports = { executeOps };
