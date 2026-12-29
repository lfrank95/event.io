#!/bin/bash
# Alle Tests nacheinander; bricht nicht ab, meldet am Ende das Gesamtergebnis.
cd "$(dirname "$0")" || exit 1
rc=0
for t in test_api test_dav test_ui test_upgrade; do echo "=== $t"; python3 "$t.py" || rc=1; done
[ $rc = 0 ] && echo 'ALLES OK' || echo 'ES GIBT FEHLER'
exit $rc
