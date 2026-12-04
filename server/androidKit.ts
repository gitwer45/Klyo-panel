import fs from 'node:fs';
import path from 'node:path';

export interface AndroidKitFile {
  path: string;
  label: string;
  language: string;
  content: string;
}

const ANDROID_BASE_DIR = path.resolve(process.cwd(), 'android-client');

const KIT_MANIFEST: Array<{ relPath: string; label: string; language: string }> = [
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
    label: 'Module App (BuildConfig & dépendances)',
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
    relPath: 'app/src/main/java/com/klyo/vpn/api/KlyoPanelClient.kt',
    label: 'Client API Panel (Bootstrap & Heartbeat)',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/tunnel/PayloadSocketFactory.kt',
    label: 'Moteur Socket Payload HTTP/TLS SNI (80/443)',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/tunnel/KlyoVpnService.kt',
    label: 'VpnService TUN + LocalSocks5Server + JSch',
    language: 'kotlin',
  },
  {
    relPath: 'app/src/main/java/com/klyo/vpn/ui/MainActivity.kt',
    label: 'Interface Jetpack Compose complète',
    language: 'kotlin',
  },
];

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
