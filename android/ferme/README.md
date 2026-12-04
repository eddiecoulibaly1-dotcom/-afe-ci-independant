# AFE-CI Ferme & Boutique — Android

This Android debug wrapper embeds the current Ferme & Boutique HTML application in WebView assets. The packaged copy is isolated from the production Supabase endpoint: the Supabase SDK bootstrap and remote client are removed, and the UI reports local/offline mode. Records remain on this Android device through WebView local storage. Export JSON backups before uninstalling or clearing app data.

Build: `gradle --no-daemon :app:assembleDebug`

Output: `app/build/outputs/apk/debug/app-debug.apk`
