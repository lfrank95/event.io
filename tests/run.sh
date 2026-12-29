#!/bin/bash
# Alle Tests nacheinander; bricht nicht ab, meldet am Ende das Gesamtergebnis.
cd "$(dirname "$0")" || exit 1
rc=0
for t in test_api test_dav test_ui test_upgrade 'test_upgrade --paket28'; do echo "=== $t"; set -- $t; python3 "$1.py" $2 || rc=1; done
[ $rc = 0 ] && echo 'ALLES OK' || echo 'ES GIBT FEHLER'
exit $rc
