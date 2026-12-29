// Vergleicht den zuletzt synchronisierten Stand mit dem aktuellen lokalen Stand und erzeugt
// daraus eine Liste GEZIELTER Operationen (create/patch/delete) - Ersatz fuer das v1-Verhalten
// "einmal alles als ein Blob speichern". Jede Ebene (Karte/Sektion/Kontakt/...) hat eine
// eigene, konkrete Funktion statt eines generischen Helfers - das kostet ein paar Zeilen mehr
// Code, verhindert dafuer zuverlaessig, dass ein neues Element sowohl ueber den generischen
// "ist neu"-Zweig ALS AUCH ueber einen expliziten Rekursions-Aufruf doppelt angelegt wird
// (das ist der Fehler, der im ersten Anlauf hier drin war).

function byId(list) {
  const m = new Map();
  for (const x of (list || [])) if (x && x.id !== undefined) m.set(x.id, x);
  return m;
}

function diffFields(table, id, oldItem, newItem, fields, ops) {
  for (const f of fields) {
    const oldVal = oldItem ? (oldItem[f] ?? null) : null;
    const newVal = newItem[f] ?? null;
    if (oldVal !== newVal) {
      ops.push({ type: 'patch', table, id, field: f, expected_old: oldVal, new_value: newVal });
    }
  }
}

// Fuer Wert-Listen ohne eigene sinnvolle Kennung (Telefonnummern, E-Mails): bei jeder
// Aenderung wird die komplette Liste neu geschrieben. Fuer Listen dieser typischen Groesse
// (1-3 Eintraege) einfacher und ebenso korrekt wie ein Fein-Diff einzelner Eintraege.
function diffPlainValueList(parentId, oldList, newList, entity, ops) {
  const oldArr = (oldList || []).filter(v => v !== '');
  const newArr = (newList || []).filter(v => v !== '');
  const same = oldArr.length === newArr.length && oldArr.every((v, i) => v === newArr[i]);
  if (same) return;
  ops.push({ type: 'replace_list', entity, parentId, values: newArr });
}

// Einfache Kind-Liste, deren Eintraege NUR Skalarfelder haben (Termine, Aufgaben, eigene
// Felder) - beim Anlegen koennen alle Felder direkt mitgeschickt werden, es gibt keine
// eigene Verschachtelung darunter.
function diffSimpleChildList(oldList, newList, table, entity, parentField, parentId, fields, ops) {
  const oldMap = byId(oldList);
  const newMap = byId(newList);
  for (const [id, item] of newMap) {
    const old = oldMap.get(id);
    if (!old) {
      const createFields = {};
      if (parentField) createFields[parentField] = parentId;
      for (const f of fields) createFields[f] = item[f] ?? null;
      ops.push({ type: 'create', entity, tempId: id, fields: createFields });
    } else {
      diffFields(table, id, old, item, fields, ops);
    }
  }
  for (const [id] of oldMap) {
    if (!newMap.has(id)) ops.push({ type: 'delete', table, id });
  }
}

const CONTACT_FIELDS = ['vorname', 'nachname', 'anrede', 'role', 'notes', 'pinned', 'position'];

function diffContact(sectionId, oldC, newC, ops) {
  if (!oldC) {
    const fields = { section_id: sectionId };
    for (const f of CONTACT_FIELDS) fields[f] = newC[f] ?? null;
    ops.push({ type: 'create', entity: 'contact', tempId: newC.id, fields });
  } else {
    diffFields('contacts', newC.id, oldC, newC, CONTACT_FIELDS, ops);
  }
  diffPlainValueList(newC.id, oldC?.phones, newC.phones, 'contact_phone', ops);
  diffPlainValueList(newC.id, oldC?.emails, newC.emails, 'contact_email', ops);
}

function diffContactList(sectionId, oldList, newList, ops) {
  const oldMap = byId(oldList);
  const newMap = byId(newList);
  for (const [id, c] of newMap) diffContact(sectionId, oldMap.get(id) || null, c, ops);
  for (const [id] of oldMap) {
    if (!newMap.has(id)) ops.push({ type: 'delete', table: 'contacts', id });
  }
}

const APPOINTMENT_FIELDS = ['title', 'start_at', 'end_at', 'notes', 'create_task', 'linked_task_id', 'pinned', 'position'];
const CHECKLIST_FIELDS = ['text', 'done', 'pinned', 'position'];
const CUSTOMFIELD_FIELDS = ['name', 'value', 'type', 'pinned', 'position'];
const SECTION_FIELDS = ['name', 'locked', 'position'];
const SHOWDATE_FIELDS = ['mode', 'date', 'end_date', 'pinned', 'position'];
const CARD_SIMPLE_FIELDS = ['column_id', 'position', 'description', 'address_street', 'address_plz', 'address_city', 'placeType', 'bundeslandOverride', 'mainContactId'];

function diffSection(ownerField, ownerId, oldS, newS, ops) {
  const sid = newS.id;
  if (!oldS) {
    const fields = { [ownerField]: ownerId };
    for (const f of SECTION_FIELDS) fields[f] = newS[f] ?? null;
    ops.push({ type: 'create', entity: 'section', tempId: sid, fields });
  } else {
    diffFields('sections', sid, oldS, newS, SECTION_FIELDS, ops);
  }
  diffContactList(sid, oldS?.contacts, newS.contacts, ops);
  diffSimpleChildList(oldS?.appointments, newS.appointments, 'appointments', 'appointment', 'section_id', sid, APPOINTMENT_FIELDS, ops);
  diffSimpleChildList(oldS?.checklist, newS.checklist, 'checklist_items', 'checklist_item', 'section_id', sid, CHECKLIST_FIELDS, ops);
  diffSimpleChildList(oldS?.customFields, newS.customFields, 'custom_fields', 'custom_field', 'section_id', sid, CUSTOMFIELD_FIELDS, ops);
}

function diffSectionList(ownerField, ownerId, oldList, newList, ops) {
  const oldMap = byId(oldList);
  const newMap = byId(newList);
  for (const [id, s] of newMap) diffSection(ownerField, ownerId, oldMap.get(id) || null, s, ops);
  for (const [id] of oldMap) {
    if (!newMap.has(id)) ops.push({ type: 'delete', table: 'sections', id });
  }
}

function diffCard(oldCard, newCard, ops) {
  const cid = newCard.id;
  if (!oldCard) {
    const fields = {
      column_id: newCard.column_id, city_name: newCard.group_name, place_name: newCard.subgroup_name,
      position: newCard.position, description: newCard.description ?? '', address_street: newCard.address_street ?? '',
      address_plz: newCard.address_plz ?? '', address_city: newCard.address_city ?? '',
    };
    ops.push({ type: 'create', entity: 'card', tempId: cid, fields });
  } else {
    diffFields('cards', cid, oldCard, newCard, CARD_SIMPLE_FIELDS, ops);
    if (oldCard.group_name !== newCard.group_name) {
      ops.push({ type: 'patch', table: 'cards', id: cid, field: 'group_name', expected_old: oldCard.group_name, new_value: newCard.group_name });
    }
    if (oldCard.subgroup_name !== newCard.subgroup_name) {
      ops.push({ type: 'patch', table: 'cards', id: cid, field: 'subgroup_name', expected_old: oldCard.subgroup_name, new_value: newCard.subgroup_name });
    }
  }
  diffSectionList('card_id', cid, oldCard?.sections, newCard.sections, ops);
  diffSimpleChildList(oldCard?.show_dates, newCard.show_dates, 'show_dates', 'show_date', 'card_id', cid, SHOWDATE_FIELDS, ops);
}

function diffState(oldState, newState) {
  const ops = [];

  diffSimpleChildList(oldState.columns, newState.columns, 'columns_tbl', 'column', null, null, ['title', 'position'], ops);

  const oldCardMap = byId(oldState.cards);
  const newCardMap = byId(newState.cards);
  for (const [id, card] of newCardMap) {
    diffCard(oldCardMap.get(id) || null, card, ops);
  }
  for (const [id] of oldCardMap) {
    if (!newCardMap.has(id)) ops.push({ type: 'delete', table: 'cards', id });
  }

  const oldCities = Object.keys(oldState.cityData || {});
  const newCities = Object.keys(newState.cityData || {});
  for (const name of newCities) {
    if (!oldCities.includes(name)) ops.push({ type: 'create_city', name });
  }
  for (const name of oldCities) {
    if (!newCities.includes(name)) ops.push({ type: 'delete_city', name });
  }
  for (const name of newCities) {
    diffSectionList('city_name', name, oldState.cityData?.[name]?.sections, newState.cityData[name].sections, ops);
  }

  return ops;
}

module.exports = { diffState, diffFields, byId };
