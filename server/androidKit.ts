import fs from 'node:fs';
import path from 'node:path';
import { buildZipArchive, type ZipEntryInput } from './zipBuilder';

export interface AndroidKitFile {
  path: string;
  label: string;
  language: string;
  content: string;
}

const ANDROID_BASE_DIR = path.resolve(process.cwd(), 'android-client');

const KIT_MANIFEST: Array<{ relPath: string; label: string; language: string }> = [
  {
    relPath: 'gradle/wrapper/gradle-wrapper.properties',
    label: 'Gradle Wrapper 8.9 (Android Studio)',
    language: 'properties',
  },
  {
    relPath: 'settings.gradle.kts',
    label: 'Configuration projet Gradle racine',
    language: 'kotlin',
  },
  {
    relPath: 'build.gradle.kts',
    label: 'Plugins AGP & Kotlin Compose',
    language: 'kotlin',
  },
  {
    relPath: 'gradle.properties',
    label: 'Propriétés Gradle & KLYO_PANEL_URL',
    language: 'properties',
  },
  {
    relPath: 'app/build.gradle.kts',
    label: 'Module App (NDK ABI, jniLibs & BuildConfig)',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/AndroidManifest.xml',
    label: 'Manifest & Permission BIND_VPN_SERVICE',
    language: 'xml',
  },
  {
    relPath: 'app/src/main/res/values/strings.xml',
    label: 'Ressources chaînes Android',
    language: 'xml',
  },
  {
    relPath: 'app/src/main/java/hev/htproxy/TProxyService.kt',
    label: 'Pont JNI hev-socks5-tunnel (TProxyService)',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/api/KlyoPanelClient.kt',
    label: 'Client API Panel v1 (/api/v1/client/*, heartbeat_id & update)',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/tunnel/PayloadSocketFactory.kt',
    label: 'Moteur Socket Payload HTTP Proxy / TLS SNI (101/200 & [split])',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/tunnel/KlyoVpnService.kt',
    label: 'VpnService TUN + JNI TProxy + Pinning SSH + keyboard-interactive',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/ui/MainActivity.kt',
    label: 'Interface Jetpack Compose & installation_id persistant',
    language: 'kotlin',
  },
];

export function isPreviewOrLocalUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.run.app') ||
      h.endsWith('.web.app') ||
      h.includes('ais-') ||
      u.protocol !== 'https:'
    );
  } catch {
    return true;
  }
}

export function loadAndroidKitFiles(): AndroidKitFile[] {
  return KIT_MANIFEST.map((item) => {
    const resolved = path.resolve(ANDROID_BASE_DIR, item.relPath);
    if (!resolved.startsWith(ANDROID_BASE_DIR + path.sep)) {
      throw new Error('Invalid Android kit path');
    }
    const content = fs.existsSync(resolved) ? fs.readFileSync(resolved, 'utf8') : '';
    return {
      path: `android-client/${item.relPath}`,
      label: item.label,
      language: item.language,
      content,
    };
  });
}

export function exportAndroidProjectZip(publicApiUrl: string): Buffer {
  const safeApiUrl = publicApiUrl.trim().replace(/\/+$/, '');
  const files = loadAndroidKitFiles();
  const entries: ZipEntryInput[] = files.map((file) => {
    const zipRelPath = file.path.replace(/^android-client\//, 'klyo-android-app/');
    let content = file.content;
    if (zipRelPath.endsWith('gradle.properties')) {
      content = content.replace(
        /^KLYO_PANEL_URL=.*$/m,
        `KLYO_PANEL_URL=${safeApiUrl}`
      );
    }
    if (zipRelPath.endsWith('app/build.gradle.kts')) {
      content = content.replace(
        'https://panel.klyo-vpn.net',
        safeApiUrl
      );
    }
    return { name: zipRelPath, content };
  });

  entries.push({
    name: 'klyo-android-app/README_ANDROID.md',
    content: [
      '# KLYO VPN Android (Projet autonome com.klyo.vpn)',
      '',
      `URL API configurée : ${safeApiUrl}`,
      '',
      '## Pré-requis binaire natif TUN (`libhev-socks5-tunnel.so`)',
      '- Le pont Kotlin JNI `hev.htproxy.TProxyService` est inclus et appelé par `KlyoVpnService.kt`.',
      '- Avant de générer l’APK sous Android Studio, copiez les binaires compilés `libhev-socks5-tunnel.so` dans :',
      '  - `app/src/main/jniLibs/arm64-v8a/libhev-socks5-tunnel.so`',
      '  - `app/src/main/jniLibs/armeabi-v7a/libhev-socks5-tunnel.so`',
      '- Si ces fichiers `.so` manquent au lancement, l’application intercepte `UnsatisfiedLinkError` proprement et affiche un message explicite au lieu de crasher.',
      '',
      '## Notes techniques intégrées',
      '- Contrat API : `/api/v1/client/activate`, `/api/v1/client/session/start`, `/api/v1/client/heartbeat` (idempotent via `heartbeat_id`), `/api/v1/client/disconnect`, `/api/v1/client/sessions`, `/api/v1/client/update`.',
      '- Identifiant d’appareil persistant : `installation_id` UUID généré localement et stocké dans `SharedPreferences` (`klyo_prefs`).',
      '- Vérification stricte de clé hôte SSH (SHA-256 / MD5) via `HostKeyRepository` dans `KlyoVpnService.kt` (aucun `StrictHostKeyChecking=no`).',
      '- Authentification SSH `password` et `keyboard-interactive` (`UIKeyboardInteractive`).',
      '- Protection contre les fuites IPv6 sur l’interface TUN (`allowFamily` / route dédiée) et DNS configurables.',
      '- Note UDPGW : le relais UDP complet nécessite un binaire natif `badvpn-udpgw` actif ; toute config avec `udpgwPort > 0` est refusée par sécurité (TCP/DNS uniquement via SOCKS5 `ChannelDirectTCPIP`).',
      '- Aucun secret privé n’est inclus dans cette archive.',
      '',
    ].join('\n'),
  });

  return buildZipArchive(entries);
}
