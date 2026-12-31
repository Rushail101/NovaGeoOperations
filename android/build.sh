#!/bin/sh
# Builds the Android app. Needs: apt-get install aapt apksigner zipalign dalvik-exchange libandroid-23-java, a JDK, and the signing key.
# KEY=/path/to/nova-geo.p12 PASS=... sh android/build.sh out.apk
# Raise versionCode in AndroidManifest.xml for every new version, and always sign with the same key, or phones refuse the update.
set -e
cd "$(dirname "$0")"; OUT=$1; T=$(mktemp -d); J=/usr/lib/android-sdk/platforms/android-23/android.jar
aapt package -f -M AndroidManifest.xml -S res -I $J -J "$T" -F "$T/a.apk" -0 arsc
mkdir "$T/c"; javac -nowarn --release 8 -classpath $J -d "$T/c" $(find src "$T" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$T/classes.dex" "$T/c"
(cd "$T" && aapt add a.apk classes.dex >/dev/null)
zipalign -f -p 4 "$T/a.apk" "$T/b.apk"
apksigner sign --ks "$KEY" --ks-pass "pass:$PASS" --ks-key-alias novageo --out "$OUT" "$T/b.apk"; rm -rf "$T" "$OUT.idsig"
