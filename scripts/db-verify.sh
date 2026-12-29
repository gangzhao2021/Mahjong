#!/usr/bin/env bash
# Read a trusted archive only. No production connection, port or host volume.
set -euo pipefail
if [[ $# -ne 1 ]]; then echo 'Usage: pnpm db:verify <backup-directory>' >&2; exit 2; fi
archive="$1/game.dump"
expected=$(cat "$1/sha256")
actual=$(shasum -a 256 < "$archive" | awk '{print $1}')
if [[ "$actual" != "$expected" ]]; then echo 'Backup checksum mismatch' >&2; exit 1; fi

# A private cluster with a local socket only. The dump is streamed on stdin.
docker run --rm --network none --user postgres -i "${POSTGRES_IMAGE:-postgres:17}" bash -euc '
  initdb -D /tmp/drill --auth-local=trust --auth-host=reject </dev/null >/dev/null
  pg_ctl -D /tmp/drill -l /tmp/server.log -o "-k /tmp -c listen_addresses=" -w start </dev/null >/dev/null
  export PGHOST=/tmp PGDATABASE=postgres
  pg_restore --exit-on-error --no-owner --no-acl -d postgres
  psql -X -v ON_ERROR_STOP=1 -c "
    SELECT (SELECT max(version) FROM schema_migrations) AS version,
           (SELECT count(*) FROM players) AS players,
           (SELECT count(*) FROM identities) AS identities,
           (SELECT count(*) FROM wallets) AS wallets,
           (SELECT count(*) FROM ledger) AS entries,
           (SELECT count(*) FROM hand_history) AS hands,
           (SELECT count(*) FROM active_games) AS checkpoints;"
  broken=$(psql -XAt -v ON_ERROR_STOP=1 -c "
    SELECT count(*) FROM players p
    LEFT JOIN wallets w ON w.player_id = p.id
    LEFT JOIN (SELECT player_id, sum(amount) AS total FROM ledger GROUP BY player_id) l ON l.player_id = p.id
    WHERE w.balance IS NULL OR w.balance IS DISTINCT FROM l.total
       OR NOT EXISTS (SELECT 1 FROM identities i WHERE i.player_id = p.id);")
  if [[ "$broken" != 0 ]]; then echo "Inconsistent player records: $broken" >&2; exit 1; fi
  echo "Isolated restore and account checks passed."
' < "$archive"
