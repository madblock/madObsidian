# Update the production Pi to 0.4.0

Run this block as `pi` outside the scheduled backup and import. It checks for tracked local edits, requires the fetched production branch to match the release tag and updates by fast-forward. It uses the existing virtual environment and production INI.

```sh
(
set -eu
cd /home/pi/madobsidian-app
git status --short --branch
git diff --quiet
git diff --cached --quiet
git fetch origin --tags
release=$(git rev-parse 'v0.4.0^{commit}')
test "$(git rev-parse origin/master)" = "$release"
git switch master
git merge --ff-only origin/master
test "$(git rev-parse HEAD)" = "$release"
git log -1 --format='%H %D %s'
.venv/bin/python -m pip install --no-deps -e .
cli=.venv/bin/madObsidian
"$cli" --version
test "$("$cli" --version)" = 'madObsidian 0.4.0'
base=/mnt/usb1/madObsidian
"$cli" status "$base/vault" --config "$base/config.ini"
"$cli" import "$base/vault" --dry-run --config "$base/config.ini"
)
```

Inspect the existing schedule and logs locally. Confirm that one 04:00 Europe/Moscow job calls `daily.sh`, that the script calls `backup.sh` first and that a failed backup prevents import. Check the timestamps and outcomes of both steps in a scheduled run. The first unattended success still needs evidence.

```sh
base=/mnt/usb1/madObsidian
timedatectl show -p Timezone
crontab -l
cat "$base/daily.sh"
ls -lt "$base/logs"
latest=$(find "$base/logs" -maxdepth 1 -type f -name '????-??-??.log' | sort | tail -n 1)
if [ -n "$latest" ]; then tail -n 100 "$latest"; fi
```

Keep the existing backup, configuration, vault and cron entry. The daily workflow owns the scheduled import.
