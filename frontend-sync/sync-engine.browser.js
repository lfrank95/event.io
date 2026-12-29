// ============================================================================
// Synchronisations-Engine v2 - ersetzt das v1-Verhalten "kompletten Zustand als
// ein JSON-Blob speichern" durch gezielte, einzelne API-Aufrufe pro Aenderung,
// plus einen WebSocket-Kanal fuer sofortige Aktualisierungen von anderen Browsern.
// Jede Funktion hier wurde einzeln (isoliert, mit vielen Testfaellen inkl. eines
// 200-Runden-Zufallstests) geprueft, bevor sie hier eingebunden wurde.
// ============================================================================

function syncById(list) {
  const m = new Map();
  for (const x of (list || [])) if (x && x.id !== undefined) m.set(x.id, x);
  return m;
}

function syncDiffFields(table, id, oldItem, newItem, fields, ops) {
  for (const f of fields) {
    const oldVal = oldItem ? (oldItem[f] ?? null) : null;
    const newVal = newItem[f] ?? null;
    const differs = (oldVal !== null && typeof oldVal === 'object') || (newVal !== null && typeof newVal === 'object')
      ? JSON.stringify(oldVal) !== JSON.stringify(newVal)   // Listen (z. B. Show-Termine "dates") per Inhalt vergleichen
      : oldVal !== newVal;
    if (differs) {
      ops.push({ type: 'patch', table, id, field: f, expected_old: oldVal, new_value: newVal });
    }
  }
}

function syncDiffPlainValueList(parentId, oldList, newList, entity, ops) {
  const oldArr = (oldList || []).filter(v => v !== '');
  const newArr = (newList || []).filter(v => v !== '');
  const same = oldArr.length === newArr.length && oldArr.every((v, i) => v === newArr[i]);
  if (same) return;
  ops.push({ type: 'replace_list', entity, parentId, values: newArr, expected_old: oldArr });
}

function syncDiffSimpleChildList(oldList, newList, table, entity, parentField, parentId, fields, ops) {
  const oldMap = syncById(oldList);
  const newMap = syncById(newList);
  for (const [id, item] of newMap) {
    const old = oldMap.get(id);
    if (!old) {
      const createFields = {};
      if (parentField) createFields[parentField] = parentId;
      for (const f of fields) createFields[f] = item[f] ?? null;
      ops.push({ type: 'create', entity, tempId: id, fields: createFields });
    } else {
      syncDiffFields(table, id, old, item, fields, ops);
    }
  }
  for (const [id] of oldMap) {
    if (!newMap.has(id)) ops.push({ type: 'delete', table, id });
  }
}

const SYNC_CONTACT_FIELDS = ['vorname', 'nachname', 'anrede', 'role', 'notes', 'pinned', 'position'];
const SYNC_APPOINTMENT_FIELDS = ['title', 'start_at', 'end_at', 'notes', 'create_task', 'linked_task_id', 'pinned', 'position'];
const SYNC_CHECKLIST_FIELDS = ['text', 'done', 'pinned', 'position'];
const SYNC_CUSTOMFIELD_FIELDS = ['name', 'value', 'type', 'pinned', 'position'];
const SYNC_SECTION_FIELDS = ['name', 'locked', 'position'];
const SYNC_SHOWDATE_FIELDS = ['mode', 'date', 'end_date', 'dates', 'pinned', 'position'];
const SYNC_CARD_SIMPLE_FIELDS = ['column_id', 'position', 'description', 'address_street', 'address_plz', 'address_city', 'placeType', 'bundeslandOverride', 'mainContactId'];

function syncDiffContact(sectionId, oldC, newC, ops) {
  if (!oldC) {
    const fields = { section_id: sectionId };
    for (const f of SYNC_CONTACT_FIELDS) fields[f] = newC[f] ?? null;
    ops.push({ type: 'create', entity: 'contact', tempId: newC.id, fields });
  } else {
    syncDiffFields('contacts', newC.id, oldC, newC, SYNC_CONTACT_FIELDS, ops);
  }
  syncDiffPlainValueList(newC.id, oldC?.phones, newC.phones, 'contact_phone', ops);
  syncDiffPlainValueList(newC.id, oldC?.emails, newC.emails, 'contact_email', ops);
}

function syncDiffContactList(sectionId, oldList, newList, ops) {
  const oldMap = syncById(oldList);
  const newMap = syncById(newList);
  for (const [id, c] of newMap) syncDiffContact(sectionId, oldMap.get(id) || null, c, ops);
  for (const [id] of oldMap) { if (!newMap.has(id)) ops.push({ type: 'delete', table: 'contacts', id }); }
}

// Dateien werden NICHT ueber diesen Mechanismus angelegt/geloescht - das passiert direkt
// beim Hochladen bzw. beim Klick auf "entfernen" (echte Binaerdaten lassen sich nicht
// sinnvoll "diffen"). Hier wird nur die Umbenennung (das einzige nachtraeglich aenderbare
// Feld) fuer bereits bekannte Dateien erkannt.
function syncDiffFilesList(oldList, newList, ops) {
  const oldMap = syncById(oldList);
  const newMap = syncById(newList);
  for (const [id, item] of newMap) {
    const old = oldMap.get(id);
    if (old) syncDiffFields('files', id, old, item, ['name', 'position'], ops);
  }
}

function syncDiffSection(ownerField, ownerId, oldS, newS, ops) {
  const sid = newS.id;
  if (!oldS) {
    const fields = { [ownerField]: ownerId };
    for (const f of SYNC_SECTION_FIELDS) fields[f] = newS[f] ?? null;
    ops.push({ type: 'create', entity: 'section', tempId: sid, fields });
  } else {
    syncDiffFields('sections', sid, oldS, newS, SYNC_SECTION_FIELDS, ops);
  }
  syncDiffContactList(sid, oldS?.contacts, newS.contacts, ops);
  syncDiffSimpleChildList(oldS?.appointments, newS.appointments, 'appointments', 'appointment', 'section_id', sid, SYNC_APPOINTMENT_FIELDS, ops);
  syncDiffSimpleChildList(oldS?.checklist, newS.checklist, 'checklist_items', 'checklist_item', 'section_id', sid, SYNC_CHECKLIST_FIELDS, ops);
  syncDiffSimpleChildList(oldS?.customFields, newS.customFields, 'custom_fields', 'custom_field', 'section_id', sid, SYNC_CUSTOMFIELD_FIELDS, ops);
  syncDiffFilesList(oldS?.files, newS.files, ops);
}

function syncDiffSectionList(ownerField, ownerId, oldList, newList, ops) {
  const oldMap = syncById(oldList);
  const newMap = syncById(newList);
  for (const [id, s] of newMap) syncDiffSection(ownerField, ownerId, oldMap.get(id) || null, s, ops);
  for (const [id] of oldMap) { if (!newMap.has(id)) ops.push({ type: 'delete', table: 'sections', id }); }
}

function syncDiffCard(oldCard, newCard, ops) {
  const cid = newCard.id;
  if (!oldCard) {
    const fields = {
      column_id: newCard.column_id, city_name: newCard.group_name, place_name: newCard.subgroup_name,
      position: newCard.position, description: newCard.description ?? '', address_street: newCard.address_street ?? '',
      address_plz: newCard.address_plz ?? '', address_city: newCard.address_city ?? '',
    };
    ops.push({ type: 'create', entity: 'card', tempId: cid, fields });
  } else {
    syncDiffFields('cards', cid, oldCard, newCard, SYNC_CARD_SIMPLE_FIELDS, ops);
    if (oldCard.group_name !== newCard.group_name) {
      ops.push({ type: 'patch', table: 'cards', id: cid, field: 'group_name', expected_old: oldCard.group_name, new_value: newCard.group_name });
    }
    if (oldCard.subgroup_name !== newCard.subgroup_name) {
      ops.push({ type: 'patch', table: 'cards', id: cid, field: 'subgroup_name', expected_old: oldCard.subgroup_name, new_value: newCard.subgroup_name });
    }
  }
  syncDiffSectionList('card_id', cid, oldCard?.sections, newCard.sections, ops);
  syncDiffSimpleChildList(oldCard?.show_dates, newCard.show_dates, 'show_dates', 'show_date', 'card_id', cid, SYNC_SHOWDATE_FIELDS, ops);
}

// Vergleicht den zuletzt synchronisierten Stand mit dem aktuellen und erzeugt eine
// geordnete Liste gezielter Operationen (Reihenfolge respektiert bereits Abhaengigkeiten).
// Einstellungen (Organisationsname, Mail-Vorlage, CalDAV/CardDAV/SMTP-Zugangsdaten, ...) -
// eine einzelne Zeile in der Datenbank, KEIN compare-and-swap noetig wie bei Karten (kaum
// Konfliktrisiko, meist genau eine Person bearbeitet Einstellungen). Objektfelder
// (syncConfig) werden per JSON-Textvergleich erkannt.
const SYNC_SETTINGS_SIMPLE_FIELDS = ['orgName', 'portfolioLink', 'mailTemplate', 'sortMode', 'auditLogEnabled'];
function syncDiffSettings(oldState, newState, ops) {
  for (const f of SYNC_SETTINGS_SIMPLE_FIELDS) {
    const oldVal = oldState[f] ?? null;
    const newVal = newState[f] ?? null;
    if (oldVal !== newVal) {
      ops.push({ type: 'patch_settings', field: f, value: newVal, expected_old: oldVal });
    }
  }
  const oldSyncConfig = JSON.stringify(oldState.syncConfig ?? {});
  const newSyncConfig = JSON.stringify(newState.syncConfig ?? {});
  if (oldSyncConfig !== newSyncConfig) {
    ops.push({ type: 'patch_settings', field: 'syncConfig', value: newState.syncConfig ?? {}, expected_old: oldState.syncConfig ?? {} });
  }
}

function syncDiffState(oldState, newState) {
  const ops = [];
  syncDiffSettings(oldState, newState, ops);
  syncDiffSimpleChildList(oldState.columns, newState.columns, 'columns_tbl', 'column', null, null, ['title', 'position', 'color'], ops);

  // WICHTIG: neue Staedte MUESSEN vor neuen Karten angelegt werden - eine Karte verweist per
  // Fremdschluessel auf ihre Stadt, die Datenbank lehnt das sonst ab. Bei Loeschungen
  // umgekehrt: Karten vor ihrer Stadt loeschen.
  //
  // Eine "neue Stadt" wird NICHT nur an neuen cityData-Schluesseln erkannt, sondern auch an
  // neuen group_name-Werten auf Karten - eine ganz neu angelegte Stadt bekommt beim "ersten
  // Platz hinzufuegen" naemlich noch KEINEN eigenen cityData-Eintrag (der entsteht erst, wenn
  // spaeter die Stadt-Detailansicht geoeffnet wird, siehe getCityData()). Ohne diese
  // Ergaenzung waere so eine Stadt NIE als "muss angelegt werden" erkannt worden.
  const oldCities = new Set([
    ...Object.keys(oldState.cityData || {}),
    ...(oldState.cards || []).map(c => c.group_name).filter(Boolean),
  ]);
  const newCities = new Set([
    ...Object.keys(newState.cityData || {}),
    ...(newState.cards || []).map(c => c.group_name).filter(Boolean),
  ]);
  for (const name of newCities) { if (!oldCities.has(name)) ops.push({ type: 'create_city', name, columnId: newState.cityData?.[name]?.column_id ?? null }); }

  const oldCardMap = syncById(oldState.cards);
  const newCardMap = syncById(newState.cards);
  for (const [id, card] of newCardMap) syncDiffCard(oldCardMap.get(id) || null, card, ops);
  for (const [id] of oldCardMap) { if (!newCardMap.has(id)) ops.push({ type: 'delete', table: 'cards', id }); }

  for (const name of oldCities) { if (!newCities.has(name)) ops.push({ type: 'delete_city', name }); }
  for (const name of Object.keys(newState.cityData || {})) {
    syncDiffSectionList('city_name', name, oldState.cityData?.[name]?.sections, newState.cityData[name].sections, ops);
  }
  return ops;
}

// Fuehrt die Operationen sequentiell aus und schreibt dabei temporaere (lokale) IDs auf die
// echten, vom Server vergebenen IDs um - $apiCall: (action, body) => Promise<Antwort>.
async function syncExecuteOps(ops, apiCall) {
  const idMap = new Map();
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
        await apiCall('create_city', { name: op.name, column_id: op.columnId ?? null });
      } else if (op.type === 'delete_city') {
        await apiCall('delete_city', { name: op.name });
      } else if (op.type === 'replace_list') {
        const res = await apiCall('replace_list', { entity: op.entity, parent_id: resolve(op.parentId), values: op.values, expected_old: op.expected_old });
        if (res && res.conflict) errors.push({ op, conflict: res.current_value });
      } else if (op.type === 'patch_settings') {
        const res = await apiCall('patch_settings', { field: op.field, value: op.value, expected_old: op.expected_old });
        if (res && res.conflict) errors.push({ op, conflict: res.current_value });
      }
    } catch (e) {
      errors.push({ op, error: e.message });
    }
  }
  return { idMap, errors };
}

// ---- Eingehende WebSocket-Nachrichten (Aenderungen von ANDEREN Browsern) ----

function syncBuildIndex(state) {
  const byTableId = new Map();
  for (const col of state.columns || []) byTableId.set('columns_tbl:' + col.id, { item: col, parentList: state.columns });
  const indexSection = (sec, parentList) => {
    byTableId.set('sections:' + sec.id, { item: sec, parentList });
    for (const c of sec.contacts || []) byTableId.set('contacts:' + c.id, { item: c, parentList: sec.contacts });
    for (const a of sec.appointments || []) byTableId.set('appointments:' + a.id, { item: a, parentList: sec.appointments });
    for (const k of sec.checklist || []) byTableId.set('checklist_items:' + k.id, { item: k, parentList: sec.checklist });
    for (const f of sec.customFields || []) byTableId.set('custom_fields:' + f.id, { item: f, parentList: sec.customFields });
  };
  for (const card of state.cards || []) {
    byTableId.set('cards:' + card.id, { item: card, parentList: state.cards });
    for (const sec of card.sections || []) indexSection(sec, card.sections);
    for (const sd of card.show_dates || []) byTableId.set('show_dates:' + sd.id, { item: sd, parentList: card.show_dates });
  }
  for (const cityName of Object.keys(state.cityData || {})) {
    for (const sec of state.cityData[cityName].sections || []) indexSection(sec, state.cityData[cityName].sections);
  }
  return byTableId;
}

// Wendet eine ankommende Nachricht an - gibt true (neu rendern), false (nichts geaendert)
// oder den String 'needs_full_resync' zurueck (bei neu angelegten Elementen von anderer
// Seite - der Einfachheit halber wird dafuer einmal der komplette Stand neu geholt, statt
// das neue Element chirurgisch an der richtigen Stelle einzufuegen).
function syncApplyIncoming(state, index, message) {
  const { type, payload } = message;
  if (type === 'patch') {
    const entry = index.get(payload.table + ':' + payload.id);
    if (!entry) return false;
    entry.item[payload.field] = payload.value;
    return true;
  }
  if (type === 'delete') {
    const entry = index.get(payload.table + ':' + payload.id);
    if (!entry) return false;
    const idx = entry.parentList.indexOf(entry.item);
    if (idx !== -1) entry.parentList.splice(idx, 1);
    index.delete(payload.table + ':' + payload.id);
    return true;
  }
  if (type === 'delete_city') { delete state.cityData[payload.name]; return true; }
  if (type === 'create_city') {
    if (!state.cityData[payload.name]) state.cityData[payload.name] = { sections: [], column_id: payload.column_id ?? null };
    return true;
  }
  if (type === 'replace_list') {
    const contactEntry = index.get('contacts:' + payload.parent_id);
    if (!contactEntry) return false;
    contactEntry.item[payload.entity === 'contact_phone' ? 'phones' : 'emails'] = payload.values;
    return true;
  }
  if (type === 'create') return 'needs_full_resync';
  return false;
}
