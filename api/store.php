<?php
declare(strict_types=1);

// ============================================================================
// Speichern und Laden. Der Browser schickt Pakete kleiner Schritte (ops); ein Paket wird ganz oder gar nicht verarbeitet.
//
//   add  {t, id: -5, d: {...}}          neuer Eintrag, die negative ID vergibt der Browser vorlaeufig
//   set  {t, id, c: {feld: [alt, neu]}} Felder aendern - nur, wenn in der Datenbank noch "alt" steht
//   val  {p, f, old, new}               Wert eines Feldes an einem Platz
//   del  {t, id} / back {t, id}         loeschen (nur markieren) / zurueckholen
//   pref {k, old, new}                  Einstellung
//
// Jeder Schritt kann w mitbringen: wann das eingegeben wurde (Uhr des Browsers, now im Paket gleicht sie ab). Aenderungen, die laenger
// gewartet haben (offline), holen Geloeschtes zurueck, statt zu verschwinden. Haben zwei dasselbe Feld geaendert, bleibt die erste
// Fassung stehen und beide landen in clashes, bis jemand entscheidet.
//
// Alle Schreibvorgaenge laufen ueber eine einzige gesperrte Zeile (meta) nacheinander ab. Das haelt die Reihenfolge fuer alle
// Browser eindeutig (rev) und macht Verklemmungen unmoeglich; bei der Groesse dieser App kostet es nichts.
// ============================================================================

// Oeffentlicher Name => [Spalte, Art]. Arten: s<n> Text, b Ja/Nein, d Datum, i Zahl, r Verweis, k Kategorie (leer = von selbst erkennen, 0 = keine), j Liste/Objekt.
// '!' = der letzte gewinnt (keine Konfliktpruefung), '+' = nur beim Anlegen
const ITEMS = [
    'col' => ['columns_tbl', ['title' => ['title', 's100'], 'color' => ['color', 's20'], 'cal' => ['in_calendar', 'b'], 'con' => ['in_contacts', 'b'], 'pos' => ['position', 'i', '!']]],
    'field' => ['fields_tbl', ['name' => ['name', 's150'], 'type' => ['type', 's10'], 'always' => ['always_show', 'b'], 'board' => ['on_board', 'b'], 'head' => ['in_head', 'b'], 'sum' => ['in_sum', 'b'], 'kind' => ['kind', 's10'], 'k' => ['aliases', 's500'], 'pos' => ['position', 'i', '!']]],
    'term' => ['terms', ['t' => ['term', 's200'], 'k' => ['aliases', 's500'], 'in' => ['places', 'j'], 'o' => ['origin', 's100'], 'c' => ['color', 's10']]],
    'cat' => ['cats', ['n' => ['name', 's60'], 'c' => ['color', 's20'], 'w' => ['words', 's500']]],
    'place' => ['places', ['kind' => ['kind', 's10', '+'], 'col' => ['column_id', 'r'], 'city' => ['city', 's150'], 'place' => ['place', 's150'], 'note' => ['note', 's20000'], 'at' => ['touched', 'i', '!'], 'plan' => ['plan_json', 'j', '!']]],
    'task' => ['tasks', ['p' => ['place_id', 'r'], 'text' => ['text', 's500'], 'done' => ['done', 'b'], 'date' => ['due', 'd'], 'from' => ['time_from', 's5'], 'to' => ['time_to', 's5'], 'bis' => ['due_by', 'b'], 'cat' => ['cat_id', 'k']]],
    'event' => ['events', ['p' => ['place_id', 'r'], 'title' => ['title', 's200'], 'date' => ['date', 'd'], 'end' => ['end_date', 'd'], 'from' => ['time_from', 's5'], 'to' => ['time_to', 's5'], 'done' => ['done', 'b'], 'cat' => ['cat_id', 'k']]],
    'show' => ['shows', ['p' => ['place_id', 'r'], 'date' => ['date', 'd'], 'end' => ['end_date', 'd'], 'from' => ['time_from', 's5'], 'to' => ['time_to', 's5'], 'note' => ['note', 's500']]],
    'person' => ['people', ['p' => ['place_id', 'r'], 'anrede' => ['anrede', 's30'], 'name' => ['name', 's200'], 'org' => ['org', 's200'], 'role' => ['role', 's150'], 'job' => ['job', 's300'], 'tel' => ['tel', 's400'], 'mail' => ['mail', 's500'], 'main' => ['main', 'b']]],
    'file' => ['docs', ['p' => ['place_id', 'r'], 'name' => ['name', 's200'], 'tags' => ['tags', 'j'], 'ext' => ['ext', 's10', '+'], 'size' => ['size', 'i', '+'], 'cat' => ['cat_id', 'k']]],
    // Haken, die nicht an einer Aufgabe haengen: k 'pay' + Feld f = bezahlt (back = Kaution zurueck am), k 'plak:Plakate aufstellen' = erledigt
    'mark' => ['marks', ['p' => ['place_id', 'r'], 'f' => ['field_id', 'r'], 'k' => ['kind', 's100'], 'date' => ['date', 'd'], 'back' => ['back', 'd']]],
    // Zwei Fassungen desselben Feldes; legt nur der Server an, der Browser loescht sie nach der Entscheidung
    'clash' => ['clashes', ['p' => ['place_id', 'r'], 't' => ['item_type', 's10', '+'], 'i' => ['item_id', 'i', '+'], 'f' => ['field', 's20', '+'], 'a' => ['cur', 'j', '+'], 'b' => ['other', 'j', '+']]],
];
const PREFS = ['org' => ['org_name', 's150'], 'words' => ['words', 'j'], 'hide' => ['hidden', 'j'], 'learn' => ['learn', 'b']];

// Wert aus dem Browser oder der Datenbank -> einheitliche Form, in der verglichen und verschickt wird
function item_out(string $kind, $v)
{
    switch ($kind[0]) {
        case 'b': return $v ? 1 : 0;
        case 'i': return (int)$v;
        case 'r': case 'k': return $v === null || $v === '' ? null : (int)$v;
        case 'd': return $v === null ? '' : substr((string)$v, 0, 10);
        case 'j': $x = is_string($v) ? json_decode($v, true) : $v; return is_array($x) ? $x : [];
        default: return str_replace("\r\n", "\n", (string)$v);
    }
}
class BadValue extends RuntimeException {}
function item_db(string $kind, $v)
{
    $v = item_out($kind, $v);
    if ($kind[0] === 's') { if (is_array($v) || mb_strlen($v) > (int)substr($kind, 1)) throw new BadValue('Die Eingabe ist zu lang (höchstens ' . substr($kind, 1) . ' Zeichen).'); return $v; }
    if ($kind[0] === 'd') { if ($v === '') return null; [$y, $m, $d] = array_map('intval', explode('-', $v . '-0-0')); if (!preg_match('/^\d{4}-\d\d-\d\d$/', $v) || !checkdate($m, $d, $y)) throw new BadValue('Ungültiges Datum.'); return $v; }
    if ($kind[0] === 'j') return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $v;
}
function same_value($a, $b): bool { return is_array($a) || is_array($b) ? json_encode($a) === json_encode($b) : $a === $b; }

function item_select(string $t, string $join = ''): string
{
    $s = 'x.`id`';
    foreach (ITEMS[$t][1] as $f => $x) $s .= ", x.`{$x[0]}` AS `$f`";
    return "SELECT $s FROM `" . ITEMS[$t][0] . "` x$join";
}
function item_row(string $t, array $r): array
{
    $o = ['id' => (int)$r['id']];
    foreach (ITEMS[$t][1] as $f => $x) $o[$f] = item_out($x[1], $r[$f]);
    return $o;
}

function load_state(PDO $pdo, bool $admin): array
{
    $pdo->beginTransaction();   // ein in sich stimmiger Schnappschuss, rev gehoert genau dazu
    $out = ['rev' => (int)$pdo->query('SELECT rev FROM meta WHERE id = 1')->fetchColumn()];
    foreach (['col' => ' ORDER BY x.position, x.id', 'field' => ' ORDER BY x.position, x.id', 'term' => ' ORDER BY x.id', 'cat' => ' ORDER BY x.id', 'place' => ' ORDER BY x.id'] as $t => $order) {
        $out[$t] = array_map(fn($r) => item_row($t, $r), $pdo->query(item_select($t) . ' WHERE x.deleted_at IS NULL' . $order)->fetchAll());
    }
    $alive = ' JOIN places p ON p.id = x.place_id AND p.deleted_at IS NULL';
    foreach (['task', 'event', 'show', 'person', 'file', 'mark', 'clash'] as $t) {
        $out[$t] = array_map(fn($r) => item_row($t, $r), $pdo->query(item_select($t, $alive) . ' WHERE x.deleted_at IS NULL ORDER BY x.id')->fetchAll());
    }
    $out['val'] = array_map(fn($r) => ['p' => (int)$r['place_id'], 'f' => (int)$r['field_id'], 'v' => (string)$r['value']],
        $pdo->query("SELECT x.* FROM place_values x$alive JOIN fields_tbl f ON f.id = x.field_id AND f.deleted_at IS NULL WHERE x.value <> ''")->fetchAll());
    $s = $pdo->query('SELECT * FROM settings WHERE id = 1')->fetch();
    $pdo->commit();
    foreach (PREFS as $k => $x) $out['pref'][$k] = item_out($x[1], $s[$x[0]]);
    $out['mail'] = ['template' => (string)$s['mail_template'], 'link' => (string)$s['portfolio_link']];
    if ($admin) $out['sync'] = (object)sync_config_decode((string)$s['sync_config']);   // Zugangsdaten nur fuer Admins
    $out['version'] = app_version();
    return $out;
}

// ---------- Pakete ----------
function apply_batch(PDO $pdo, string $bid, array $ops, string $who, float $now = 0): array
{
    if ($bid === '' || strlen($bid) > 64) json_error('Ungültiges Paket.', 400);
    if (count($ops) > 5000) json_error('Zu viele Änderungen auf einmal.', 400);
    $pdo->beginTransaction();
    $rev = (int)$pdo->query('SELECT rev FROM meta WHERE id = 1 FOR UPDATE')->fetchColumn();
    $st = $pdo->prepare('SELECT result FROM op_batches WHERE bid = ?'); $st->execute([$bid]);
    if ($old = $st->fetchColumn()) { $pdo->rollBack(); return json_decode($old, true); }   // schon verarbeitet: nur die Antwort ging verloren
    $c = new Batch($pdo, $who, $rev + 1, $now);
    $res = [];
    $ops = array_map(fn($op) => is_array($op) ? $op : [], $ops);
    $c->revive($ops);
    foreach ($ops as $op) {
        try { $res[] = $c->run($op); }
        catch (BadValue $e) { $res[] = ['error' => $e->getMessage()]; }
    }
    $changed = $c->events !== [];
    if ($changed) $pdo->prepare('UPDATE meta SET rev = ? WHERE id = 1')->execute([++$rev]);
    $answer = ['rev' => $rev, 'changed' => $changed, 'map' => (object)$c->map, 'res' => $res] + ($c->clashes ? ['clash' => $c->clashes] : []);
    $pdo->prepare('INSERT INTO op_batches (bid, result) VALUES (?, ?)')->execute([$bid, json_encode($answer)]);
    if (random_int(1, 200) === 1) $pdo->exec('DELETE FROM op_batches WHERE created_at < NOW() - INTERVAL 40 DAY');
    $pdo->commit();
    if ($changed) notify_change('ops', ['rev' => $rev, 'by' => explode(':', $bid)[0], 'user' => $who, 'ev' => $c->events]);
    return $answer;
}

class Batch
{
    public array $map = []; public array $events = []; public array $clashes = [];
    private array $names = []; private array $op = [];
    private const LABEL = ['title' => 'Titel', 'text' => 'Text', 'name' => 'Name', 'date' => 'Datum', 'done' => 'Haken', 'end' => 'Ende', 'from' => 'Uhrzeit', 'to' => 'Uhrzeit bis', 'bis' => 'Frist', 'anrede' => 'Anrede', 'org' => 'Firma / Behörde', 'role' => 'Position', 'job' => 'Zuständig für', 'tel' => 'Telefon', 'mail' => 'E-Mail', 'main' => 'Hauptkontakt', 'tags' => 'Stand', 'city' => 'Stadt', 'place' => 'Platz', 'note' => 'Notiz', 'color' => 'Farbe', 'cal' => 'Im Kalender', 'con' => 'Kontakte aufs Handy', 'type' => 'Art', 'k' => 'Kürzel', 't' => 'Begriff', 'in' => 'Taucht auf bei', 'c' => 'Farbe', 'always' => 'Immer', 'board' => 'Board', 'head' => 'Kopfzeile', 'sum' => 'Summe', 'kind' => 'Bedeutung', 'o' => 'Herkunft', 'n' => 'Name', 'w' => 'Erkannt an', 'cat' => 'Kategorie', 'col' => 'Spalte'];
    private const LATE = 10000;   // was laenger als 10 Sekunden gewartet hat, war offline
    // $now: Uhr des Browsers beim Absenden (0 = unbekannt)
    public function __construct(private PDO $pdo, private string $who, private int $rev, private float $now) {}

    // Wann wurde das eingegeben? w ist eine Zeit oder je Feld eine
    private function when(string $f = ''): int
    {
        $w = $this->op['w'] ?? null; if (is_array($w)) $w = $w[$f] ?? ($f === '' && $w ? min($w) : null);
        $server = (int)floor(microtime(true) * 1000);
        return is_numeric($w) && $this->now > 0 ? $server - (int)max(0, min($this->now - $w, 60 * 86400000)) : $server;
    }
    private function late(): bool { return $this->when() < microtime(true) * 1000 - self::LATE; }
    private function mark(string $t, int $id, string $f, int $p): void
    {
        $this->q('REPLACE INTO edits (t, item_id, field, place_id, who, at, rev) VALUES (?, ?, ?, ?, ?, ?, ?)', [$t, $id, $f, $p, $this->who, $this->when($f), $this->rev]);
    }
    private function last(string $t, int $id, string $f): array
    {
        $r = $this->q("SELECT who, at FROM edits WHERE t = ? AND item_id = ? AND field IN (?, '') ORDER BY field = '' LIMIT 1", [$t, $id, $f])->fetch();
        return $r ? ['who' => $r['who'], 'at' => (int)$r['at']] : ['who' => '', 'at' => 0];
    }
    // Beide Fassungen festhalten. $a gilt im Moment, $b steht zur Wahl.
    private function clash(int $p, string $t, int $id, string $f, array $a, array $b): void
    {
        foreach ($this->q('SELECT other FROM clashes WHERE item_type = ? AND item_id = ? AND field = ? AND deleted_at IS NULL', [$t, $id, $f])->fetchAll(PDO::FETCH_COLUMN) as $o) if (same_value(json_decode($o, true)['v'] ?? null, $b['v'])) return;
        $js = fn($x) => json_encode($x, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $this->q('INSERT INTO clashes (place_id, item_type, item_id, field, cur, other) VALUES (?, ?, ?, ?, ?, ?)', [$p, $t, $id, $f, $js($a), $js($b)]);
        $row = $this->row('clash', (int)$this->pdo->lastInsertId());
        $this->events[] = ['o' => 'add', 't' => 'clash', 'row' => $row]; $this->clashes[] = $row;
        $this->say('clash', $row, $this->what('clash', $row) . ' entstanden');
    }
    private function gone(string $t, int $id): bool { return (bool)$this->q('SELECT 1 FROM `' . ITEMS[$t][0] . '` WHERE id = ? AND deleted_at IS NOT NULL', [$id])->fetchColumn(); }

    // Offline eingetragen, inzwischen von jemand anderem geloescht: zurueckholen, bevor das Paket verarbeitet wird, und zur Entscheidung vorlegen
    public function revive(array $ops): void
    {
        $seen = [];
        foreach ($ops as $op) {
            $this->op = $op; $t = $op['t'] ?? ''; $o = $op['o'] ?? '';
            if (!$this->late()) continue;
            $child = isset(ITEMS[$t][1]['p']) && !in_array($t, ['mark', 'clash'], true); $p = 0; $id = 0;
            if ($o === 'val') $p = (int)$op['p'];
            elseif ($o === 'add' && isset(ITEMS[$t][1]['p'])) $p = (int)($op['d']['p'] ?? 0);
            elseif ($o === 'set' && ($child || $t === 'place') && array_diff(array_keys((array)$op['c']), ['at', 'plan', 'pos'])) {
                $id = (int)$op['id'];
                $p = $t === 'place' ? $id : (int)$this->q('SELECT place_id FROM `' . ITEMS[$t][0] . '` WHERE id = ?', [$id])->fetchColumn();
            } else continue;
            foreach ([['place', $p], [$t, $child && $o === 'set' ? $id : 0]] as [$k, $i]) {
                if ($i <= 0 || isset($seen["$k$i"]) || !$this->gone($k, $i)) continue;
                $seen["$k$i"] = 1;
                $by = $this->last($k, $i, 'del'); $this->back($k, $i);
                $this->clash($p, $k, $i, 'del', ['v' => 'del'] + $by, ['v' => 'edit', 'who' => $this->who, 'at' => $this->when()]);
            }
        }
        $this->op = [];
    }

    private function id($v): int { $v = (int)$v; return $v < 0 ? (int)($this->map[(string)$v] ?? 0) : $v; }
    private function q(string $sql, array $a = []): PDOStatement { $s = $this->pdo->prepare($sql); $s->execute($a); return $s; }
    private function row(string $t, int $id, bool $deleted = false): ?array
    {
        $r = $this->q(item_select($t) . ' WHERE x.id = ? AND x.deleted_at IS ' . ($deleted ? 'NOT NULL' : 'NULL'), [$id])->fetch();
        return $r ? item_row($t, $r) : null;
    }
    private function type($t): string { if (!isset(ITEMS[$t])) throw new BadValue('Unbekannte Art.'); return $t; }

    public function run(array $op): array
    {
        $this->op = $op;
        switch ($op['o'] ?? '') {
            case 'add': return $this->add($this->type($op['t'] ?? ''), (int)$op['id'], (array)$op['d']);
            case 'set': return $this->set($this->type($op['t'] ?? ''), $this->id($op['id']), (array)$op['c']);
            case 'del': return $this->del($this->type($op['t'] ?? ''), $this->id($op['id']), (int)($op['rev'] ?? 0));
            case 'back': return $this->back($this->type($op['t'] ?? ''), $this->id($op['id']));
            case 'val': return $this->val($this->id($op['p']), $this->id($op['f']), (string)($op['old'] ?? ''), (string)($op['new'] ?? ''));
            case 'pref': return $this->pref((string)($op['k'] ?? ''), $op['old'] ?? null, $op['new'] ?? null);
        }
        throw new BadValue('Unbekannter Schritt.');
    }

    // Verweise pruefen: der Platz/die Spalte muss es (noch) geben
    private function ref(string $field, $v): ?int
    {
        if ($v === null) return null;
        $id = $this->id($v);
        return $this->row(['col' => 'col', 'f' => 'field'][$field] ?? 'place', $id) ? $id : 0;
    }
    // Gibt es die gewaehlte Kategorie nicht mehr, wird wieder von selbst erkannt
    private function cat($v): ?int
    {
        if ($v === null || (int)$v === 0) return $v === null ? null : 0;
        $id = $this->id($v);
        return $this->row('cat', $id) ? $id : null;
    }

    private function add(string $t, int $tmp, array $d): array
    {
        if ($t === 'file') throw new BadValue('Dateien kommen über den Upload.');
        if ($t === 'clash') throw new BadValue('Das legt nur der Server an.');
        $cols = []; $vals = [];
        foreach (ITEMS[$t][1] as $f => $x) {
            if ($f === 'at') $v = $this->now($t, 0);
            elseif (!isset($d[$f]) && $x[1] !== 'j') continue;   // Vorgabe der Datenbank
            elseif ($x[1] === 'r') { $v = $this->ref($f, $d[$f] ?? null); if ($v === 0) return ['gone' => 1]; }
            elseif ($x[1] === 'k') $v = $this->cat($d[$f] ?? null);
            else $v = item_db($x[1], $d[$f] ?? null);
            $cols[] = "`{$x[0]}`"; $vals[] = $v;
        }
        if (in_array($t, ['event', 'show'], true) && !in_array('`date`', $cols, true)) throw new BadValue('Der Termin braucht ein Datum.');
        $this->q('INSERT INTO `' . ITEMS[$t][0] . '` (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($vals), '?')) . ')', $vals);
        $id = (int)$this->pdo->lastInsertId();
        $this->map[(string)$tmp] = $id;
        $row = $this->row($t, $id);
        if ($t === 'place' || isset($row['p'])) $this->mark($t, $id, '', $t === 'place' ? $id : $row['p']);
        $this->events[] = ['o' => 'add', 't' => $t, 'row' => $row];
        $this->say($t, $row, $this->what($t, $row) . ($t === 'mark' ? '' : ' angelegt'));
        return ['ok' => 1, 'row' => $row];
    }

    private function set(string $t, int $id, array $c): array
    {
        $row = $this->row($t, $id);
        if (!$row) return ['gone' => 1];
        $sql = []; $vals = []; $now = []; $conflict = []; $words = []; $pid = $t === 'place' ? $id : (int)($row['p'] ?? 0);
        foreach ($c as $f => $pair) {
            $x = ITEMS[$t][1][$f] ?? null;
            if (!$x || ($x[2] ?? '') === '+' || !is_array($pair)) throw new BadValue('Dieses Feld gibt es nicht.');
            if ($x[1] === 'r') { $new = $this->ref($f, $pair[1]); if ($new === 0) return ['gone' => 1]; $old = $pair[0] === null ? null : $this->id($pair[0]); }
            elseif ($x[1] === 'k') { $new = $this->cat($pair[1]); $old = $pair[0] === null ? null : $this->id($pair[0]); }
            else { $db = item_db($x[1], $pair[1]); $new = item_out($x[1], $db); $old = item_out($x[1], $pair[0]); }
            if ($f === 'at') $new = $new > $row['at'] ? $this->now($t, $row['at']) : $new;   // Uhr des Servers, damit die Sortierung bei allen gleich ist; aelter = Rueckgaengig
            if (in_array($t, ['event', 'show'], true) && $f === 'date' && $new === '') throw new BadValue('Der Termin braucht ein Datum.');
            if (same_value($row[$f], $new)) { $now[$f] = $new; continue; }
            if (($x[2] ?? '') !== '!' && !same_value($row[$f], $old)) {
                $conflict[$f] = $row[$f];
                if ($pid) $this->clash($pid, $t, $id, $f, ['v' => $row[$f]] + $this->last($t, $id, $f), ['v' => $new, 'who' => $this->who, 'at' => $this->when($f)]);
                continue;
            }
            $sql[] = "`{$x[0]}` = ?"; $vals[] = item_db($x[1], $new); $now[$f] = $new;
            $words[$f] = [$row[$f], $new];
        }
        if ($sql) {
            $vals[] = $id;
            $this->q('UPDATE `' . ITEMS[$t][0] . '` SET ' . implode(', ', $sql) . ' WHERE id = ?', $vals);
            if ($pid) foreach ($words as $f => $_) if (!in_array($f, ['at', 'plan'], true)) $this->mark($t, $id, $f, $pid);
            $this->events[] = ['o' => 'set', 't' => $t, 'id' => $id, 'c' => array_map(fn($p) => $p[1], $words)];
            if ($s = $this->changes($t, $row, $words)) $this->say($t, $row, $s);
        }
        return ['ok' => 1, 'c' => (object)$now] + ($conflict ? ['conflict' => $conflict] : []);
    }

    private function del(string $t, int $id, int $rev): array
    {
        $row = $this->row($t, $id);
        if (!$row) return ['ok' => 1];   // schon weg - genau das war gewollt
        $pid = $t === 'place' ? $id : (int)($row['p'] ?? 0);
        // offline geloescht, inzwischen hat aber jemand etwas daran geaendert: stehen lassen und fragen
        if ($rev && $pid && !in_array($t, ['mark', 'clash'], true) && $this->late()) {
            $e = $this->q("SELECT who, at FROM edits WHERE rev > ? AND field <> 'del' AND " . ($t === 'place' ? 'place_id = ?' : 't = ? AND item_id = ?') . ' ORDER BY rev DESC LIMIT 1', $t === 'place' ? [$rev, $id] : [$rev, $t, $id])->fetch();
            if ($e) { $this->clash($pid, $t, $id, 'del', ['v' => 'edit', 'who' => $e['who'], 'at' => (int)$e['at']], ['v' => 'del', 'who' => $this->who, 'at' => $this->when()]); return ['kept' => 1]; }
        }
        if ($t === 'col' && $this->q("SELECT 1 FROM places WHERE column_id = ? AND kind = 'place' AND deleted_at IS NULL LIMIT 1", [$id])->fetchColumn()) throw new BadValue('In der Spalte liegen noch Plätze.');
        $this->q('UPDATE `' . ITEMS[$t][0] . '` SET deleted_at = NOW() WHERE id = ?', [$id]);
        if ($pid && $t !== 'clash') $this->mark($t, $id, 'del', $pid);
        $this->events[] = ['o' => 'del', 't' => $t, 'id' => $id];
        if ($t === 'clash') { $this->say($t, $row, $this->what($t, $row) . ' geklärt'); return ['ok' => 1]; }
        $this->say($t, $row, $t === 'mark' ? ($row['k'] === 'pay' ? $this->fieldName($row['f']) . ' wieder offen' : $this->quote(substr($row['k'], 5)) . ' wieder geöffnet') : $this->what($t, $row) . ' gelöscht');
        return ['ok' => 1];
    }

    private function back(string $t, int $id): array
    {
        $row = $this->row($t, $id, true);
        if (!$row) return $this->row($t, $id) ? ['ok' => 1, 'row' => $this->row($t, $id)] : ['gone' => 1];
        if (isset($row['p']) && !$this->row('place', $row['p'])) return ['gone' => 1];
        $this->q('UPDATE `' . ITEMS[$t][0] . '` SET deleted_at = NULL WHERE id = ?', [$id]);
        if ($t === 'place' && $row['kind'] === 'place' && !$this->row('col', (int)$row['col'])) $this->q('UPDATE places SET column_id = (SELECT id FROM columns_tbl WHERE deleted_at IS NULL ORDER BY position, id LIMIT 1) WHERE id = ?', [$id]);
        $row = $this->row($t, $id);
        // ein Platz oder Feld bringt vieles mit zurueck - die anderen Browser laden dann einmal neu
        $this->events[] = in_array($t, ['place', 'field'], true) ? ['o' => 'reload'] : ['o' => 'add', 't' => $t, 'row' => $row];
        $this->say($t, $row, $this->what($t, $row) . ($t === 'mark' ? '' : ' wiederhergestellt'));
        return ['ok' => 1, 'row' => $row];
    }

    private function val(int $p, int $f, string $old, string $new): array
    {
        $place = $this->row('place', $p); $field = $this->row('field', $f);
        if (!$place || !$field) return ['gone' => 1];
        item_db('s5000', $new);
        $cur = (string)($this->q('SELECT value FROM place_values WHERE place_id = ? AND field_id = ?', [$p, $f])->fetchColumn() ?: '');
        if ($cur === $new) return ['ok' => 1, 'v' => $new];
        if ($cur !== $old) { $this->clash($p, 'place', $p, 'v' . $f, ['v' => $cur] + $this->last('val', $p, (string)$f), ['v' => $new, 'who' => $this->who, 'at' => $this->when()]); return ['conflict' => ['v' => $cur]]; }
        $this->mark('val', $p, (string)$f, $p);
        $this->q('INSERT INTO place_values (place_id, field_id, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [$p, $f, $new]);
        $this->events[] = ['o' => 'val', 'p' => $p, 'f' => $f, 'v' => $new];
        $show = fn($v) => $v === 'true' ? 'Ja' : ($v === 'false' ? 'Nein' : ($v !== '' && $v[0] === '{' ? str_replace('.', ',', (string)(json_decode($v, true)['v'] ?? '')) . ' €' : $this->date($v)));
        $this->say('place', $place, $field['name'] . ': ' . ($new === '' ? 'geleert (vorher ' . $this->quote($show($cur)) . ')' : ($cur === '' ? $this->quote($show($new)) : $this->quote($show($cur)) . ' → ' . $this->quote($show($new)))));
        return ['ok' => 1, 'v' => $new];
    }

    private function pref(string $k, $old, $new): array
    {
        if (!isset(PREFS[$k])) throw new BadValue('Unbekannte Einstellung.');
        [$col, $kind] = PREFS[$k];
        $db = item_db($kind, $new); $new = item_out($kind, $db);
        $cur = item_out($kind, $this->q("SELECT `$col` FROM settings WHERE id = 1")->fetchColumn());
        if (same_value($cur, $new)) return ['ok' => 1, 'v' => $new];
        if (!same_value($cur, item_out($kind, $old))) return ['conflict' => ['v' => $cur]];
        $this->q("UPDATE settings SET `$col` = ? WHERE id = 1", [$db]);
        $this->events[] = ['o' => 'pref', 'k' => $k, 'v' => $new];
        $this->say('', [], ['org' => 'Name der Organisation', 'words' => 'Eigene Wörter', 'hide' => 'Ausgeblendete Vorschläge', 'learn' => 'Lernen aus Karten'][$k] . ' geändert');
        return ['ok' => 1, 'v' => $new];
    }

    private function now(string $t, int $after): int { return max((int)floor(microtime(true) * 1000), $after + 1, (int)$this->pdo->query('SELECT COALESCE(MAX(touched), 0) + 1 FROM places WHERE touched < ' . ((time() + 60) * 1000))->fetchColumn()); }

    // ---------- Verlauf ----------
    private function quote(string $s): string { return '„' . (mb_strlen($s) > 200 ? mb_substr($s, 0, 200) . '…' : $s) . '“'; }
    private function date(string $s): string { return preg_match('/^(\d{4})-(\d\d)-(\d\d)$/', $s, $m) ? "$m[3].$m[2].$m[1]" : $s; }
    private function fieldName(?int $id): string { return (string)$this->q('SELECT name FROM fields_tbl WHERE id = ?', [$id])->fetchColumn(); }
    private function placeName(array $p): string { return $p['kind'] === 'city' ? $p['city'] . ' (ganze Stadt)' : $p['city'] . ' – ' . $p['place']; }
    private function what(string $t, array $r): string
    {
        $n = ['col' => 'title', 'field' => 'name', 'term' => 't', 'cat' => 'n', 'task' => 'text', 'event' => 'title', 'file' => 'name'][$t] ?? '';
        if ($t === 'place') return $r['kind'] === 'city' ? 'Stadt-Karte' : 'Platz';
        if ($t === 'person') return 'Kontakt ' . $this->quote($r['name'] ?: ($r['org'] ?: ($r['role'] ?: 'ohne Namen')));
        if ($t === 'clash') return 'Zwei Fassungen: ' . ($r['f'] === 'del' ? 'geändert und gelöscht' : ($r['f'][0] === 'v' && ctype_digit(substr($r['f'], 1)) ? $this->fieldName((int)substr($r['f'], 1)) : (self::LABEL[$r['f']] ?? $r['f']))) . ($r['f'] !== 'del' && is_scalar($r['a']['v']) && is_scalar($r['b']['v']) ? ' (' . $this->quote($this->date((string)$r['a']['v'])) . ' oder ' . $this->quote($this->date((string)$r['b']['v'])) . ')' : '');
        if ($t === 'mark') return $r['k'] === 'pay' ? $this->fieldName($r['f']) . ' bezahlt' . ($r['back'] !== '' ? ', Kaution zurück' : '') : $this->quote(substr($r['k'], 5)) . ' erledigt';
        if ($t === 'show') return 'Vorstellung am ' . $this->date($r['date']) . ($r['end'] !== '' ? ' bis ' . $this->date($r['end']) : '') . ($r['from'] !== '' ? ', ' . $r['from'] . ' Uhr' : '');
        return ['col' => 'Spalte', 'field' => 'Feld', 'term' => 'Vorschlag', 'cat' => 'Kategorie', 'task' => 'Aufgabe', 'event' => 'Termin', 'file' => 'Datei'][$t] . ' ' . $this->quote((string)$r[$n]) . ($t === 'event' ? ' am ' . $this->date($r['date']) : '');
    }
    private function changes(string $t, array $r, array $c): string
    {
        unset($c['at'], $c['plan'], $c['pos']);
        if (!$c) return '';
        if ($t === 'mark') return isset($c['back']) ? $this->fieldName($r['f']) . ($c['back'][1] !== '' ? ': Kaution zurück' : ': Kaution steht noch aus') : '';
        if (isset($c['done'])) { $s = $this->what($t, $r) . ($c['done'][1] ? ' erledigt' : ' wieder geöffnet'); unset($c['done']); if (!$c) return $s; }
        $label = ['date' => $t === 'task' ? 'Frist' : 'Datum'] + self::LABEL;
        $cat = fn($v) => $v === null ? 'automatisch' : ($v ? (string)$this->q('SELECT name FROM cats WHERE id = ?', [$v])->fetchColumn() : 'keine');
        $out = [];
        foreach ($c as $f => [$a, $b]) {
            if ($f === 'note' && $t === 'place') { $out[] = 'Notiz geändert'; continue; }
            if ($f === 'col') { $n = fn($i) => $i ? (string)$this->q('SELECT title FROM columns_tbl WHERE id = ?', [$i])->fetchColumn() : '–'; $out[] = 'von ' . $this->quote($n($a)) . ' nach ' . $this->quote($n($b)) . ' verschoben'; continue; }
            $s = fn($v) => $f === 'cat' ? $cat($v) : (is_array($v) ? (implode(', ', array_filter($v, 'is_string')) ?: '–') : (ITEMS[$t][1][$f][1] === 'b' ? ($v ? 'Ja' : 'Nein') : ($v === '' || $v === null ? '–' : $this->date((string)$v))));
            $out[] = ($label[$f] ?? $f) . ': ' . $s($a) . ' → ' . $s($b);
        }
        return ($t === 'place' ? '' : $this->what($t, $r) . ': ') . implode(', ', $out);
    }
    private function say(string $t, array $r, string $text): void
    {
        if ($t === 'term' && str_contains($text, 'angelegt') && count($this->events) > 30) return;
        $pid = $t === 'place' ? $r['id'] : ($r['p'] ?? null); $label = 'Einstellungen';
        if ($pid) { if (!isset($this->names[$pid]) || $t === 'place') { $p = $t === 'place' ? $r : ($this->row('place', $pid) ?? null); $this->names[$pid] = $p ? $this->placeName($p) : ''; } $label = $this->names[$pid]; }
        $this->q('INSERT INTO journal (username, place_id, label, text) VALUES (?, ?, ?, ?)', [$this->who, $pid, $label, $text]);
    }
}

function journal(PDO $pdo, ?int $place, string $find, int $before, int $limit): array
{
    $w = []; $a = [];
    if ($place) { $w[] = 'place_id = ?'; $a[] = $place; }
    if ($find !== '') { $w[] = '(username LIKE ? OR label LIKE ? OR text LIKE ?)'; $x = '%' . addcslashes($find, '%_\\') . '%'; array_push($a, $x, $x, $x); }
    if ($before) { $w[] = 'id < ?'; $a[] = $before; }
    $s = $pdo->prepare('SELECT id, UNIX_TIMESTAMP(created_at) AS ts, username AS who, place_id AS p, label, text FROM journal' . ($w ? ' WHERE ' . implode(' AND ', $w) : '') . ' ORDER BY id DESC LIMIT ' . min(200, max(1, $limit)));
    $s->execute($a);
    return array_map(fn($r) => ['id' => (int)$r['id'], 'ts' => (int)$r['ts'], 'p' => $r['p'] === null ? null : (int)$r['p']] + $r, $s->fetchAll());
}

// ---------- Dateien ----------
const FILE_TYPES = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'odt', 'ods', 'csv', 'txt'];
function add_file(PDO $pdo, array $f, array $post, string $who, string $by): array
{
    if ($f['size'] > 25 * 1024 * 1024) json_error('Die Datei ist zu groß (höchstens 25 MB).');
    $ext = strtolower(pathinfo((string)$f['name'], PATHINFO_EXTENSION));
    if (!in_array($ext, FILE_TYPES, true)) json_error('Dieser Dateityp ist nicht erlaubt.');
    $base = uploads_base();
    if (!$base) json_error('Upload-Ordner fehlt auf dem Server.', 500);
    $sub = date('Y') . '/' . date('m');
    if (!is_dir("$base/$sub") && !@mkdir("$base/$sub", 0755, true) && !is_dir("$base/$sub")) json_error('Datei konnte nicht gespeichert werden.', 500);
    $stored = $sub . '/' . bin2hex(random_bytes(12)) . '.' . $ext;
    if (!move_uploaded_file($f['tmp_name'], "$base/$stored")) json_error('Datei konnte nicht gespeichert werden.', 500);
    try {
        $tags = json_decode((string)($post['tags'] ?? '[]'), true);
        $pdo->beginTransaction();
        $rev = (int)$pdo->query('SELECT rev FROM meta WHERE id = 1 FOR UPDATE')->fetchColumn() + 1;
        $key = substr('up:' . (string)($post['key'] ?? ''), 0, 64);
        $st = $pdo->prepare('SELECT result FROM op_batches WHERE bid = ?'); $st->execute([$key]);
        if ($key !== 'up:' && ($old = $st->fetchColumn())) { $pdo->rollBack(); @unlink("$base/$stored"); return json_decode($old, true); }
        $st = $pdo->prepare("SELECT CONCAT(city, IF(place = '', ' (ganze Stadt)', CONCAT(' – ', place))) FROM places WHERE id = ? AND deleted_at IS NULL"); $st->execute([(int)($post['p'] ?? 0)]);
        $label = $st->fetchColumn();
        if ($label === false) throw new BadValue('Den Platz gibt es nicht mehr.');
        $name = mb_substr(trim((string)($post['name'] ?? '')) ?: pathinfo((string)$f['name'], PATHINFO_FILENAME), 0, 200);
        $pdo->prepare('INSERT INTO docs (place_id, name, tags, ext, size, stored_filename) VALUES (?, ?, ?, ?, ?, ?)')->execute([(int)$post['p'], $name, json_encode(is_array($tags) ? array_values(array_filter($tags, 'is_string')) : [], JSON_UNESCAPED_UNICODE), $ext, (int)$f['size'], $stored]);
        $id = (int)$pdo->lastInsertId();
        $row = item_row('file', $pdo->query(item_select('file') . " WHERE x.id = $id")->fetch());
        $pdo->prepare('INSERT INTO journal (username, place_id, label, text) VALUES (?, ?, ?, ?)')->execute([$who, (int)$post['p'], $label, "Datei „{$name}“ hochgeladen"]);
        if ($key !== 'up:') $pdo->prepare('INSERT INTO op_batches (bid, result) VALUES (?, ?)')->execute([$key, json_encode(['rev' => $rev, 'row' => $row])]);
        $pdo->prepare('UPDATE meta SET rev = ? WHERE id = 1')->execute([$rev]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        @unlink("$base/$stored");
        if ($e instanceof BadValue) json_error($e->getMessage(), 404);
        throw $e;
    }
    notify_change('ops', ['rev' => $rev, 'by' => $by, 'user' => $who, 'ev' => [['o' => 'add', 't' => 'file', 'row' => $row]]]);
    return ['rev' => $rev, 'row' => $row];
}
function app_version(): string { return trim((string)@file_get_contents('/opt/eventorg/VERSION')) ?: 'dev'; }

function send_file(PDO $pdo, int $id, bool $inline): void
{
    $s = $pdo->prepare('SELECT name, tags, ext, stored_filename FROM docs WHERE id = ? AND deleted_at IS NULL'); $s->execute([$id]);
    $r = $s->fetch(); $path = $r ? stored_path($r['stored_filename']) : null;
    if (!$path) json_error('Datei nicht gefunden.', 404);
    $tags = implode(', ', array_filter((array)json_decode($r['tags'], true), 'is_string'));
    $name = str_replace(['/', '\\'], '-', $r['name'] . ($tags !== '' ? " ($tags)" : '')) . '.' . $r['ext'];
    $mime = ['jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif', 'webp' => 'image/webp', 'pdf' => 'application/pdf', 'txt' => 'text/plain; charset=utf-8'][$r['ext']] ?? 'application/octet-stream';
    header("Content-Type: $mime"); header('Cache-Control: private, no-cache');
    header('Content-Disposition: ' . ($inline && $mime !== 'application/octet-stream' ? 'inline' : 'attachment') . '; filename="' . preg_replace('/[^\x20-\x7E]|["\\\\]/', '_', $name) . '"; filename*=UTF-8\'\'' . rawurlencode($name));
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
}

// Endgueltig loeschen, was vor ueber 30 Tagen geloescht wurde (Sync-Dienst, einmal am Tag)
function purge_deleted(PDO $pdo, int $days = 30): int
{
    $old = "deleted_at < NOW() - INTERVAL $days DAY"; $n = 0;
    $files = $pdo->query("SELECT d.stored_filename FROM docs d JOIN places p ON p.id = d.place_id WHERE d.$old OR p.$old")->fetchAll(PDO::FETCH_COLUMN);
    foreach (['tasks', 'events', 'shows', 'people', 'docs', 'marks', 'clashes', 'places', 'terms', 'cats', 'fields_tbl', 'columns_tbl'] as $t) {
        try { $n += (int)$pdo->exec("DELETE FROM `$t` WHERE $old"); } catch (PDOException $e) { error_log("Aufraeumen $t: " . $e->getMessage()); }
    }
    foreach ($files as $f) if ($p = stored_path((string)$f)) @unlink($p);
    $pdo->exec('DELETE FROM edits WHERE at < ' . ((time() - 400 * 86400) * 1000));
    $pdo->exec('DELETE FROM journal WHERE created_at < NOW() - INTERVAL 2 YEAR');
    return $n;
}
