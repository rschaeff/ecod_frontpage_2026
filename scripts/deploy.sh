#!/bin/bash
# Deploy ECOD Next.js app to production directory
# Usage: ./scripts/deploy.sh [--restart]
#
# Deploys the standalone build from the dev directory to the
# production deployment directory.
#
# Two instances are served from this one source tree, so the target is
# overridable via PROD_DIR:
#
#   PROD_DIR=/data/ECOD/html/ecod_app ./scripts/deploy.sh --restart   # /ecod  (production)
#   ./scripts/deploy.sh --restart                                     # /ecod2 (default)
#
# NOTE: the default is still ecod2_app for backward compatibility, but since the
# cutover /ecod is the production site and /ecod2 only a redirect. Pass PROD_DIR
# explicitly for anything that matters.
#
# Both BASE_PATH and PORT live in each target's .env.production, which is
# preserved across deploys. This script patches neither -- it only reads them to
# check the build matches the target and to report where it is going.

set -e

DEV_DIR="/home/rschaeff/dev/ecod_frontpage_2026"
PROD_DIR="${PROD_DIR:-/data/ECOD/html/ecod2_app}"

# The standalone build nests by the app's path relative to the inferred workspace
# root. Next <= 16.1 inferred $HOME (there is a stray ~/package-lock.json), giving
# .next/standalone/dev/ecod_frontpage_2026; Next 16.4 roots at the project, so the
# server sits at .next/standalone directly. Accept whichever this build produced.
STANDALONE_APP="$DEV_DIR/.next/standalone"
if [ ! -f "$STANDALONE_APP/server.js" ] && \
   [ -f "$DEV_DIR/.next/standalone/dev/ecod_frontpage_2026/server.js" ]; then
    STANDALONE_APP="$DEV_DIR/.next/standalone/dev/ecod_frontpage_2026"
fi

# Check that a standalone build exists
if [ ! -f "$STANDALONE_APP/server.js" ]; then
    echo "Error: No standalone build found under $DEV_DIR/.next/standalone"
    echo "Run 'npm run build' with output: 'standalone' in next.config.ts first."
    exit 1
fi

# Check that the build was made for THIS target.
#
# next.config.ts reads basePath from process.env.BASE_PATH, and Next bakes it
# into the build -- into every emitted asset URL, not just the server config.
# So a build is specific to one instance, and deploying an /ecod2 build to the
# /ecod tree serves a site whose every route 404s. Nothing downstream catches
# it: the server starts cleanly and reports Ready.
#
# The target's own BASE_PATH is the authority, since .env.production is
# preserved across deploys and is what start.sh feeds the running server.
BUILT_BASE=$(sed -n 's/.*"basePath": *"\([^"]*\)".*/\1/p' \
    "$STANDALONE_APP/.next/required-server-files.json" | head -1)
WANT_BASE=$(sed -n 's/^BASE_PATH=//p' "$PROD_DIR/.env.production" 2>/dev/null | head -1)
# Reported only. Like BASE_PATH, the authority is the target's .env.production —
# this script does not set the port anywhere.
TARGET_PORT=$(sed -n 's/^PORT=//p' "$PROD_DIR/.env.production" 2>/dev/null | head -1)

if [ "$BUILT_BASE" != "$WANT_BASE" ]; then
    echo "Error: build/target mismatch."
    echo "  build was made with basePath '$BUILT_BASE'"
    echo "  $PROD_DIR expects BASE_PATH '$WANT_BASE'"
    echo ""
    echo "Rebuild for this target first:"
    echo "  BASE_PATH='$WANT_BASE' npm run build"
    exit 1
fi

# Pre-flight: the build's node_modules must not enumerate fewer files than the tree that
# is currently deployed and serving.
#
# rsync walks directories with readdir. On sangala a stale NFS directory cache has silently
# under-reported entries, so rsync copied an incomplete node_modules and --delete removed
# the rest from the target. The deploy reported success and the server then died with
# `Cannot find module './helpers/cached-route-matcher-provider'` (2026-09-27, production
# down). Nothing in the deploy output hinted at it.
#
# The live tree is the reference: it is known-good because it is serving, and it needs no
# hardcoded count that would rot on the next Next upgrade. Counting here uses readdir on
# purpose — the point is to compare what rsync will actually see against a healthy deploy.
#
# This runs BEFORE the server is stopped, so a refusal costs no downtime.
SRC_NM=$(find "$STANDALONE_APP/node_modules" -type f 2>/dev/null | wc -l)
DST_NM=$(find "$PROD_DIR/node_modules" -type f 2>/dev/null | wc -l)

if [ "$DST_NM" -gt 0 ] && [ "$SRC_NM" -lt "$DST_NM" ] && [ -z "$ALLOW_NODE_MODULES_SHRINK" ]; then
    echo "Error: the build's node_modules enumerates fewer files than the live deployment."
    echo "  build: $SRC_NM files  ($STANDALONE_APP/node_modules)"
    echo "  live:  $DST_NM files  ($PROD_DIR/node_modules)"
    echo ""
    echo "Refusing to deploy. rsync would copy the short tree and --delete the remainder,"
    echo "leaving a server that starts and then fails with MODULE_NOT_FOUND."
    echo ""
    echo "This is more often a stale NFS directory cache on this host than a bad build."
    echo "The files may be present but unlistable here — compare these two:"
    echo "  find $STANDALONE_APP/node_modules/next/dist -name '*.js' | wc -l"
    echo "  stat $STANDALONE_APP/node_modules/next/dist/server/route-matcher-providers/helpers/cached-route-matcher-provider.js"
    echo "If stat succeeds while find does not list it, the build is fine and the cache is not."
    echo ""
    echo "Remedy: mv .next aside (a rename works when rm -rf will not), rebuild, re-run."
    echo "For a genuine dependency removal, re-run with ALLOW_NODE_MODULES_SHRINK=1."
    exit 1
fi

echo "Deploying to $PROD_DIR (basePath '$BUILT_BASE', port ${TARGET_PORT:-unset})..."
echo "  node_modules pre-flight: $SRC_NM files (live: $DST_NM)"

# Snapshot the live deployment so a bad deploy can be undone.
#
# node_modules is included deliberately. Snapshots taken by hand before this covered only
# .next/server.js/.env.production/start.sh, and when a deploy shipped a short node_modules
# (see the pre-flight above) they could not restore it — recovery meant rsyncing a 158 MB
# unpruned `next` from the dev install as a stopgap. A snapshot that cannot roll back the
# thing most likely to break is not a snapshot.
#
# Lives OUTSIDE $PROD_DIR: the rsync below runs --delete against the prod root and would
# otherwise reap it. Taken before the server stops — nothing is writing these files.
if [ -z "$SKIP_SNAPSHOT" ] && [ -f "$PROD_DIR/server.js" ]; then
    SNAP="${PROD_DIR}_rollback-$(date +%Y%m%d-%H%M%S)"
    echo "  Snapshotting live deployment -> $SNAP"
    mkdir -p "$SNAP"
    for item in .next node_modules server.js .env.production start.sh; do
        [ -e "$PROD_DIR/$item" ] && cp -a "$PROD_DIR/$item" "$SNAP/$item"
    done
    # The env file carries database credentials; do not widen them in the copy.
    [ -f "$SNAP/.env.production" ] && chmod 600 "$SNAP/.env.production"
    echo "    $(du -sh "$SNAP" | cut -f1)"

    # Retain only the newest few; at ~80 MB each these accumulate fast.
    #
    # Enumerated with find/-printf rather than `ls -dt`: this feeds `rm -rf`, and parsing
    # ls output is exactly where a shell alias or a locale-dependent format turns a delete
    # into a delete of something else. The prefix is re-checked per path for the same reason.
    KEEP="${ROLLBACK_KEEP:-3}"
    find "$(dirname "$PROD_DIR")" -maxdepth 1 -type d \
         -name "$(basename "$PROD_DIR")_rollback-*" -printf '%T@\t%p\n' 2>/dev/null |
        sort -rn | cut -f2- | tail -n +$((KEEP + 1)) |
        while IFS= read -r old; do
            case "$old" in
                "${PROD_DIR}"_rollback-*)
                    echo "    pruning old snapshot: $(basename "$old")"
                    rm -rf "$old"
                    ;;
                *) echo "    refusing to prune unexpected path: $old" >&2 ;;
            esac
        done
fi

# Create directory structure
mkdir -p "$PROD_DIR/logs"

# Stop the server if running
if [ -f "$PROD_DIR/start.sh" ]; then
    "$PROD_DIR/start.sh" stop 2>/dev/null || true
fi

# Deploy standalone server + minimal node_modules
echo "  Copying standalone server..."
# --delete keeps the target clean of files dropped from the build, but must not
# reap the dated .bak-* copies kept beside it as rollback points.
#
# .env.local is excluded because Next copies it into the standalone output, which
# would ship the development env file -- database and EPP credentials included --
# into the production tree, where it also shadows .env.production for every key
# the two share. Nothing has broken only because start.sh exports .env.production
# into the real environment first and Next will not override real variables with
# .env file values; that is a thin margin to be relying on. The target's config is
# .env.production alone.
rsync -a --delete \
    --exclude='logs' \
    --exclude='.next-server.pid' \
    --exclude='.env.production' \
    --exclude='start.sh' \
    --exclude='*.bak-*' \
    --exclude='.next.bak-*' \
    --exclude='.env.local' \
    "$STANDALONE_APP/" "$PROD_DIR/"

# Deploy the .next build output (static assets, server chunks)
echo "  Copying .next/ build output..."
rsync -a --delete "$DEV_DIR/.next/static/" "$PROD_DIR/.next/static/"

# Deploy public assets
echo "  Copying public/ assets..."
rsync -a --delete "$DEV_DIR/public/" "$PROD_DIR/public/"

# Deploy data files (Pfam clans lookup, etc.)
if [ -d "$DEV_DIR/data" ]; then
    echo "  Copying data/ files..."
    mkdir -p "$PROD_DIR/data"
    rsync -a "$DEV_DIR/data/" "$PROD_DIR/data/"
fi

# Copy env file (only if not present, preserve local edits)
if [ ! -f "$PROD_DIR/.env.production" ]; then
    cp "$DEV_DIR/.env.production" "$PROD_DIR/.env.production"
    echo "  Created .env.production (new install)"
else
    echo "  .env.production already exists (preserved)"
fi

# Copy start script
cp "$DEV_DIR/scripts/start-production.sh" "$PROD_DIR/start.sh"
chmod +x "$PROD_DIR/start.sh"

# Patch the start script for this production directory. APP_DIR only: the port
# is NOT patched. start.sh takes it from the target's own .env.production, the
# same file server.js binds from, so there is one source of truth. Patching a
# PORT= line here used to overwrite that (the hardened script's
# `PORT="${PORT:-3000}"` matches ^PORT=), which is how an /ecod2 deploy came to
# carry port 3004 and die on EADDRINUSE against the /ecod instance.
sed -i "s|APP_DIR=.*|APP_DIR=\"$PROD_DIR\"|" "$PROD_DIR/start.sh"

# Workaround: Turbopack mangles external module names in standalone builds.
# Create symlinks so the mangled names resolve to the real packages.
echo "  Fixing Turbopack module references..."
cd "$PROD_DIR/node_modules"
# ESM externals load through e.y("..."), CommonJS ones (e.g. maxmind) through
# e.x("...", ...); matching only e.y left maxmind unlinked and took /api down.
for mangled in $(grep -ohP 'e\.[xy]\("\K[^"]+-[0-9a-f]{16}(?=")' "$PROD_DIR/.next/server/chunks/"*.js 2>/dev/null | sort -u); do
    # Extract base package name (strip the hash suffix)
    base=$(echo "$mangled" | sed 's/-[0-9a-f]\{16\}$//')
    if [ -d "$base" ] && [ ! -e "$mangled" ]; then
        ln -sf "$base" "$mangled"
        echo "    Linked $mangled -> $base"
    fi
done
cd "$DEV_DIR"

echo ""
echo "Deploy complete."
echo ""
echo "To start/restart the production server:"
echo "  $PROD_DIR/start.sh restart"

# Auto-restart if --restart flag is passed
if [ "$1" = "--restart" ]; then
    echo ""
    "$PROD_DIR/start.sh" start
fi
