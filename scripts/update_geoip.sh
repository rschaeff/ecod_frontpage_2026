#!/usr/bin/env bash
# Fetch the current DB-IP "IP to City Lite" and "IP to ASN Lite" databases for
# usage-statistics locations and networks.
#
#   scripts/update_geoip.sh [DEST_DIR]
#
# DEST_DIR defaults to /data/ECOD/html/geoip (sangala path; /data/ECOD0/html/geoip on
# leda is the same filesystem). It must be OUTSIDE the app directory, because deploy.sh
# rsyncs with --delete. The app reads $DEST_DIR/dbip-city-lite.mmdb (GEOIP_DB) and
# $DEST_DIR/dbip-asn-lite.mmdb (GEOIP_ASN_DB) and notices a replaced file by polling,
# so no restart is needed after an update.
#
# DB-IP Lite is CC BY 4.0: credit "IP Geolocation by DB-IP" (https://db-ip.com) wherever
# the data is shown, including maps and reports built from usage_geo_monthly.
# New editions appear early each month; run monthly (e.g. cron on the 3rd).
set -euo pipefail

DEST=${1:-/data/ECOD/html/geoip}
mkdir -p "$DEST"
WORK=$(mktemp -d "$DEST/.download.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

# install <db-ip product> <installed name> <minimum bytes>: prints the edition (YYYY-MM).
install() {
    local product=$1 name=$2 min=$3 fetched= month size
    for month in "$(date -u +%Y-%m)" "$(date -u -d "$(date -u +%Y-%m-01) -1 month" +%Y-%m)"; do
        if curl -fsS -m 600 -o "$WORK/$name.gz" "https://download.db-ip.com/free/${product}-${month}.mmdb.gz"; then
            fetched=$month
            break
        fi
        echo "  $product $month not available yet, trying the previous month" >&2
    done
    [ -n "$fetched" ] || { echo "$product: download failed" >&2; return 1; }

    gzip -t "$WORK/$name.gz"
    gunzip "$WORK/$name.gz"
    size=$(stat -c %s "$WORK/$name")
    # A real database is far larger than this; anything small is an error page.
    if [ "$size" -lt "$min" ]; then
        echo "$product: downloaded file is only $size bytes; refusing to install it" >&2
        return 1
    fi
    # The MaxMind DB metadata marker sits near the end of the file. LC_ALL=C and -F:
    # in a UTF-8 locale grep reads these bytes as an invalid pattern and never matches.
    tail -c 200000 "$WORK/$name" | LC_ALL=C grep -aqF $'\xab\xcd\xefMaxMind.com' || {
        echo "$product: downloaded file is not an MMDB database; refusing to install it" >&2
        return 1
    }
    chmod 644 "$WORK/$name"
    mv -f "$WORK/$name" "$DEST/$name"   # rename: atomic within the directory
    echo "Installed DB-IP $product $fetched -> $DEST/$name ($((size / 1048576)) MB)" >&2
    echo "$fetched"
}

city=$(install dbip-city-lite dbip-city-lite.mmdb 50000000)   # City Lite: well over 100 MB
echo "$city" > "$DEST/VERSION"         # the usage dashboard's monthly refresh reads this
asn=$(install dbip-asn-lite dbip-asn-lite.mmdb 3000000)        # ASN Lite: about 10 MB
echo "$asn" > "$DEST/VERSION.asn"
