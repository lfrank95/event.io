// Baut Nachschlage-Tabellen (Tabellenname+ID -> das JS-Objekt UND sein Elternteil) aus dem
// aktuellen Zustand auf - noetig, um eine ankommende "patch"/"delete"-Nachricht (die nur
// Tabelle+ID kennt) schnell dem richtigen, tief verschachtelten Objekt zuzuordnen, ohne bei
// jeder Nachricht den kompletten Baum zu durchsuchen.
function buildIndex(state) {
  const byTableId = new Map(); // "table:id" -> { item, parentList }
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

// Wendet EINE ankommende Nachricht auf den lokalen Zustand an. Gibt true zurueck, wenn
// tatsaechlich etwas geaendert wurde (Aufrufer soll dann neu rendern), sonst false.
// "index" ist das Ergebnis von buildIndex() - vom Aufrufer bei Bedarf neu aufgebaut (z.B.
// nach jeder "create"-Nachricht, da die IDs sich dabei aendern koennen).
function applyIncoming(state, index, message) {
  const { type, payload } = message;

  if (type === 'patch') {
    const entry = index.get(payload.table + ':' + payload.id);
    if (!entry) return false; // kennen wir (noch) nicht lokal - naechster Vollabgleich holt es nach
    // Feldnamen-Uebersetzung wie in der API (group_name/subgroup_name/placeType/... vs interne Spalten)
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

  if (type === 'delete_city') {
    delete state.cityData[payload.name];
    return true;
  }

  if (type === 'create_city') {
    if (!state.cityData[payload.name]) state.cityData[payload.name] = { sections: [] };
    return true;
  }

  if (type === 'replace_list') {
    // payload.entity ist 'contact_phone'/'contact_email', payload.parent_id die Kontakt-ID -
    // der Kontakt selbst muss lokal schon bekannt sein (wurde vorher per 'create' angelegt).
    const contactEntry = index.get('contacts:' + payload.parent_id);
    if (!contactEntry) return false;
    const field = payload.entity === 'contact_phone' ? 'phones' : 'emails';
    contactEntry.item[field] = payload.values;
    return true;
  }

  if (type === 'create') {
    // Ein von ANDERER Seite neu angelegtes Element - der Einfachheit halber wird hier NICHT
    // versucht, es chirurgisch an der richtigen Stelle einzufuegen (das waere je nach
    // Entitaet unterschiedlich kompliziert), sondern signalisiert, dass ein voller Abgleich
    // noetig ist. Bei der Geschwindigkeit des WebSocket-Kanals (sofort statt Sekunden
        // Wartezeit) ist das kein spuerbarer Nachteil.
    return 'needs_full_resync';
  }

  return false;
}

module.exports = { buildIndex, applyIncoming };
