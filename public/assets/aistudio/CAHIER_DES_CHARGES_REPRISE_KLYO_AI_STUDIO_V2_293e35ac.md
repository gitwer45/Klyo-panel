# KLYO VPN — Cahier des charges de reprise pour Google AI Studio

**Version :** 2.1  
**Date :** 4 décembre 2026  
**Mission :** reprendre le projet existant, auditer son état réel, corriger les écarts et poursuivre son développement sans régression.  
**Sources à fournir à AI Studio :** ce document + l’archive complète `klyo-vpn-panel(1).zip`.

---

# 1. Mission

Tu es chargé de reprendre **KLYO VPN**, un produit composé de deux éléments coordonnés :

1. **KLYO VPN Panel** : panel Web privé, API et base de données pour gérer les serveurs externes, configurations, clients, abonnements, tokens, appareils, sessions, ventes et paramètres.
2. **KLYO VPN Android** : application cliente qui active un token, récupère uniquement la configuration attribuée, établit le tunnel VPN et transmet au panel l’état réel de la session et la consommation.

Il s’agit d’une **reprise d’un projet existant**, pas d’une création à partir de zéro.

Ta première tâche est de lire intégralement l’archive, les deux documents de spécification et les plans de développement qui y sont inclus. Tu dois ensuite auditer le code et présenter un état des lieux. **Aucune modification importante ne doit être faite avant la remise de cet audit et la validation du propriétaire.**

Le résultat attendu est un produit réellement fonctionnel, sécurisé, testable et documenté. Une maquette, un écran décoratif, une route fictive ou une compilation seule ne constituent pas une fonctionnalité terminée.

# 2. Ordre de référence des documents

L’archive contient plusieurs documents. Ils n’ont pas tous le même rôle.

| Document | Rôle |
|---|---|
| `public/assets/aistudio/KLYO_VPN_PROMPT_COMPLET_d1872c0e.txt` | Vision produit initiale et cahier des charges général du panel et de l’application Android |
| `public/assets/aistudio/Cahier-des-charges-KLYO-VPN-APK-Panel_5ddbed46.md` | Spécification ciblée de compatibilité entre l’APK, le panel, l’API et l’export Android |
| `.aistudio/artifacts/brain/b49599d7-28c2-4cf1-bf65-554b2ce208b3/implementation_plan.md` | Plan de mise en conformité du panel, de l’API et de l’export Android |
| `.aistudio/artifacts/brain/ff142e53-6453-4bf0-af3e-cde8bd055e20/implementation_plan.md` | Plan de correction du cycle d’activation, des sessions et de synchronisation Panel/APK |

Règle de résolution des divergences :

1. Les décisions explicites les plus récentes du propriétaire priment.
2. Le cahier de compatibilité APK/Panel définit les exigences précises d’intégration.
3. Le prompt maître définit la vision et les exigences fonctionnelles générales.
4. Le code de l’archive est la référence pour constater ce qui existe réellement, mais sa présence ne prouve pas qu’une fonction est correcte.
5. Les plans de développement décrivent des décisions et travaux envisagés ou retenus ; ils ne prouvent pas à eux seuls que tout a été exécuté ou validé.

Ne supprime, ne fusionne et ne réinterprète aucune exigence en silence. Si deux sources se contredisent, expose la contradiction et demande une décision lorsqu’elle modifie le comportement du produit.

# 3. Règles non négociables

## 3.1 Préserver le projet

- Ne pas reconstruire le panel ou l’APK à zéro.
- Ne pas remplacer la stack, la base de données ou l’architecture sans justification technique et validation explicite.
- Ne pas supprimer une fonction, un écran, une option, une route, un champ ou une configuration existante.
- Ne pas modifier le moteur VPN Android pour une tâche limitée au panel ou à son interface.
- Ne pas changer le package Android `com.klyo.vpn`.
- Préserver les données, tokens, abonnements, appareils, sessions, configurations et secrets existants.
- Préserver les routes et champs API utilisés par les APK déjà distribués.
- Toute évolution d’API doit être additive ou disposer d’une stratégie de compatibilité/versionnement.
- Limiter chaque correction aux fichiers nécessaires ; conserver un diff lisible.
- Ne jamais déclarer une fonction opérationnelle sans preuve et test adaptés.

## 3.2 Ne pas intervenir en production sans autorisation

Sans validation explicite du propriétaire :
- ne pas déployer sur le VPS ;
- ne pas exécuter de migration sur la base de production ;
- ne pas supprimer ou réinitialiser de données ;
- ne pas modifier les configurations SSH de production ;
- ne pas modifier les variables d’environnement de production ;
- ne pas signer, publier ou distribuer un APK ;
- ne pas changer le domaine, les clés, les mots de passe ou les paramètres de sécurité.

Travailler d’abord sur une copie isolée du dépôt et une base de test.

## 3.3 Confidentialité

Ne jamais afficher ou enregistrer dans les rapports :
- mots de passe SSH ;
- tokens clients complets ;
- mots de passe administrateur ;
- clés de chiffrement ;
- secrets de webhook ;
- secrets TOTP ;
- clés de signature Android ;
- valeurs secrètes des fichiers `.env`.

Ne jamais committer de secret. Ne pas utiliser les données de production pour les tests. Toute migration doit être sauvegardée et réversible autant que possible.

# 4. Vision produit et architecture impérative

## 4.1 Rôle du panel

Le panel est un système de :
- gestion des serveurs externes ;
- saisie et validation manuelles des configurations ;
- gestion des clients et revendeurs ;
- gestion des abonnements, commandes et tokens ;
- attribution d’une configuration ;
- gestion des appareils et sessions ;
- suivi des quotas et de la consommation ;
- contrôle des accès, journalisation et supervision ;
- distribution sécurisée des paramètres à l’APK.

Le panel n’est pas un générateur automatique de serveurs VPN.

## 4.2 Séparation des serveurs

**Le VPS du panel ne doit installer, héberger ou exploiter aucun protocole VPN destiné aux clients.**

Il héberge uniquement les composants du panel :
- interface Web ;
- API ;
- base de données ;
- reverse proxy HTTPS ;
- supervision et sauvegardes.

Les serveurs SSH/proxy sont externes. L’administrateur les configure séparément puis saisit leurs paramètres dans le panel. L’application Android se connecte directement à ces serveurs externes.

Ne pas installer sur le VPS du panel SSH VPN, WireGuard, Xray/VLESS, OpenVPN ou un autre moteur de tunnel. Le SSH standard d’administration Linux n’est pas un service VPN commercial.

## 4.3 Premier moteur

Le premier moteur commercial est **SSH Direct + Payload HTTP CONNECT**. Les modes déjà présents dans le code doivent être préservés.

Le backend actuel utilise les valeurs :
- `DIRECT_TARGET` ;
- `HTTP_PROXY`.

Ne pas remplacer ces valeurs par d’autres enums sans migration et compatibilité. Documenter leur correspondance exacte avec les modes fonctionnels de l’application Android.

Une architecture modulaire doit permettre d’ajouter ultérieurement d’autres moteurs, notamment WireGuard, VLESS/Xray ou OpenVPN. Ne pas afficher ces moteurs comme disponibles tant qu’ils ne sont pas réellement intégrés et testés.

## 4.4 Attribution des configurations

Règle métier impérative :

**Un abonnement/token actif est associé à une configuration précise.**

- Le client ne choisit pas librement une configuration du catalogue.
- Il reçoit uniquement la configuration attribuée à son abonnement/token.
- L’API vérifie cette attribution côté serveur.
- Toute modification d’attribution est autorisée, tracée et appliquée selon une règle explicite.
- L’API ne doit jamais exposer la configuration d’un autre client.

Le format de configuration attendu doit conserver une structure `fields` et le mode d’attribution `single` conformément aux décisions communiquées par le propriétaire. Vérifier leur représentation exacte dans le code et les contrats actuels avant toute modification ; ne pas créer une seconde structure incompatible.

# 5. État réel observé dans l’archive

Les points ci-dessous sont des constats de lecture de l’archive. Ils ne certifient pas que le logiciel fonctionne en production.

## 5.1 Stack présente

| Élément | État observé |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Backend | Node.js, TypeScript, Express 4 |
| Validation | Zod |
| Base de données | SQLite via `node:sqlite` |
| ZIP/export | JSZip |
| Icônes | lucide-react |
| Déploiement décrit | Docker Compose + Caddy |
| Gestionnaire de dépendances | `bun.lock` présent |
| Scripts | `dev`, `start`, `build`, `preview`, `clean`, `lint` |

**Attention :** le prompt maître initial proposait Next.js, PostgreSQL et Prisma/Drizzle comme pistes de conception. Le code actuel utilise React/Vite, Express et SQLite. Ne migre pas vers la stack initialement proposée sans audit, justification et autorisation. La conservation de la base SQLite existante est prioritaire.

Le script `lint` de `package.json` exécute actuellement `tsc --noEmit` : ce n’est pas un linter complet. Aucun script `test` n’est déclaré dans `package.json`.

## 5.2 Modules principaux présents

Frontend :
- `src/App.tsx`
- `src/types.ts`
- `src/lib/api.ts`
- `src/components/AuthGate.tsx`
- `src/components/OverviewView.tsx`
- `src/components/ConfigsView.tsx`
- `src/components/TokensView.tsx`
- `src/components/TeamAuditView.tsx`
- `src/components/SettingsView.tsx`
- `src/components/AndroidEngineView.tsx`
- `src/index.css`

Backend :
- `server.ts`
- `server/db.ts`
- `server/crypto.ts`
- `server/probe.ts`
- `server/payload.ts`
- `server/monitor.ts`
- `server/totp.ts`
- `server/androidTemplate.ts`
- `server/openapi.ts`

Infrastructure et documentation :
- `docker-compose.yml`
- `infra/Caddyfile`
- `infra/DEPLOY_VPS.md`
- `infra/install-vps.sh`
- `infra/backup-sqlite.sh`
- `infra/backup-s3-encrypted.sh`
- `infra/postgres-migration.sql`
- `.env.example`
- `bun.lock`
- `README.md`

## 5.3 Base SQLite et tables repérées

`server/db.ts` crée ou utilise notamment les tables :
- `admin_config`
- `admin_accounts`
- `admin_sessions`
- `external_servers`
- `vpn_configs`
- `access_tokens`
- `devices`
- `vpn_sessions`
- `orders`
- `connection_logs`

Des migrations additives sont déjà présentes pour certaines colonnes, notamment `last_heartbeat_id`, `owner_account_id`, les quotas et les informations d’audit.

Ne pas réinitialiser cette base et ne pas remplacer son schéma par le modèle initial PostgreSQL sans décision explicite.

Le modèle métier cible décrit dans le prompt maître comprend aussi les entités `admin_users`, `admin_roles`, `clients`, `vpn_engines`, `vpn_configurations`, `subscriptions`, `connection_events` et `audit_logs`. Elles ne correspondent pas nécessairement à des tables distinctes dans la base actuelle. Documenter leur correspondance avec le schéma SQLite existant avant de proposer une évolution.

Relations métier à préserver : un client peut avoir plusieurs abonnements ; un abonnement appartient à un client et pointe vers une configuration précise ; une configuration peut être utilisée par plusieurs abonnements ; un client peut posséder plusieurs appareils dans la limite autorisée ; un appareil peut avoir plusieurs sessions dans le temps ; une session référence la configuration utilisée ; toute action sensible est journalisée.

## 5.4 Rôles et fonctions déjà présents

Les rôles de compte repérés dans le code sont :
- `owner` ;
- `support` ;
- `reseller`.

Le schéma et le code contiennent aussi une notion de crédits revendeur. Ne pas supprimer ou modifier ce mécanisme sans audit du fonctionnement réel et validation du propriétaire. Vérifier systématiquement l’isolation des données et des droits par rôle.

Le panel contient notamment des écrans de tableau de bord, serveurs/configurations, clients/ventes/tokens, équipe/audit, paramètres/OTA et export Android/VPS.

## 5.5 API et fonctions déjà présentes

Les routes repérées couvrent notamment :
- santé et documentation OpenAPI ;
- initialisation, connexion, déconnexion et statut d’authentification administrateur ;
- 2FA TOTP ;
- gestion des comptes et rôles ;
- tableau de bord ;
- serveurs externes, tests TCP et supervision ;
- configurations, duplication, diagnostic, empreinte SSH et bascule ;
- tokens, appareils, révocation et quotas ;
- commandes et webhook de paiement signé HMAC-SHA256 ;
- sessions et journal d’audit ;
- paramètres, OTA et alertes Telegram ;
- exports Android/VPS ;
- sauvegarde SQLite ;
- activation client, démarrage de session, heartbeat, déconnexion et historique client.

L’OpenAPI déclare la version `2.1.0`. Vérifier que la version retournée par `/api/v1/health`, le code et la documentation sont cohérents.

La présence d’un webhook de paiement ne prouve pas l’existence d’une intégration directe et opérationnelle avec un prestataire de paiement. Distinguer le mécanisme webhook existant d’une éventuelle passerelle réelle.

## 5.6 Android : source et export

Dans cette archive, le projet Android est principalement généré par `server/androidTemplate.ts`. Il n’y a pas de dépôt Android autonome séparé à la racine.

Le template contient des fichiers Gradle, manifeste, ressources et classes Kotlin, notamment :
- `EngineRegistry.kt`
- `PayloadFormatter.kt`
- `DirectPayloadSocketFactory.kt`
- `SshDirectEngine.kt`
- `KlyoApiClient.kt`
- `KlyoVpnService.kt`
- `MainActivity.kt`
- `TokenVault.kt`
- `hev/htproxy/TProxyService.kt`

Les bibliothèques natives suivantes sont présentes dans l’archive :
- `server/jniLibs/arm64-v8a/libhev-socks5-tunnel.so`
- `server/jniLibs/armeabi-v7a/libhev-socks5-tunnel.so`

Leur présence ne prouve pas leur provenance, leur licence, leur compatibilité avec le code JNI ni leur fonctionnement sur appareil réel. Vérifier ces points. Le cahier de compatibilité historique indique qu’elles manquaient dans un état antérieur ; l’archive actuelle les contient, donc ne répète pas cet ancien constat sans vérification.

Le générateur doit rester synchronisé avec le projet Android de référence. Ne pas laisser deux versions divergentes du code client.

## 5.7 Déploiement : incohérence à traiter

L’archive contient `docker-compose.yml` et `infra/install-vps.sh`. Le script d’installation vérifie la présence d’un `Dockerfile` à la racine et en a besoin pour construire l’image. **Aucun `Dockerfile` n’a été trouvé dans l’archive actuelle.**

Le guide de déploiement décrit un panel sur le port interne `3000`, derrière Caddy/HTTPS, avec une base SQLite persistée dans un volume Docker. Cette procédure ne doit pas être déclarée opérationnelle tant que l’absence du `Dockerfile` et les prérequis du conteneur ne sont pas corrigés et testés.

Le domaine `hsi.pagnol.xyz` figure dans les documents et fichiers de déploiement. Vérifier sa validité et la configuration réelle avant de l’utiliser. La génération Android doit utiliser une URL publique explicite et fiable, idéalement `APP_URL`, et ne pas injecter une URL éphémère de prévisualisation.

## 5.8 Points de vigilance déjà identifiés dans le code

À auditer en priorité :

1. `server/crypto.ts` utilise une clé de chiffrement aléatoire temporaire si `ENCRYPTION_KEY` est absente ou trop courte. Des secrets chiffrés avec cette clé peuvent devenir illisibles après redémarrage. Vérifier le comportement et imposer une configuration stable en environnement persistant, sans changer la clé d’une installation existante.
2. Le mécanisme de heartbeat stocke `last_heartbeat_id`. Vérifier l’idempotence en cas de rejeu d’un ancien heartbeat après réception d’un heartbeat plus récent, et pas seulement le doublon immédiat.
3. Vérifier que les sessions explicites et le mode legacy ne se contredisent pas, et que les anciens APK conservent leur comportement prévu.
4. Vérifier que la sonde d’empreinte SSH et les tests TCP ne peuvent pas être détournés vers des adresses internes, privées ou de métadonnées (anti-SSRF), y compris après résolution DNS.
5. Vérifier que la récupération d’empreinte SSH est réservée aux administrateurs autorisés, limitée en débit et sécurisée.
6. Vérifier la cohérence entre les routes OpenAPI, les routes réellement montées et les appels effectués par `src/lib/api.ts` et l’APK.
7. Vérifier la configuration du port `3000`, le chemin SQLite, les volumes et la persistance en Docker.
8. Vérifier le comportement réel des limites de sessions si plusieurs clients utilisent des identifiants SSH partagés. Le panel ne peut pas garantir seul une limite SSH exacte sur un serveur externe qu’il ne contrôle pas.
9. Vérifier la provenance, la licence, les ABI, les symboles JNI et le chargement de `hev-socks5-tunnel`.
10. Vérifier les fuites DNS/IPv6 sur un appareil réel avant de promettre une protection complète.

# 6. Exigences fonctionnelles complètes

## 6.1 Panel Web

Le panel doit rester professionnel, responsive et en français. Les rubriques métier attendues couvrent :
- tableau de bord ;
- configurations VPN ;
- serveurs externes ;
- clients ;
- abonnements ;
- tokens ;
- appareils ;
- sessions ;
- historique et journaux ;
- moteurs VPN ;
- administrateurs et rôles ;
- paramètres ;
- audit de sécurité.

Les menus et boutons doivent effectuer de vraies actions. Les chiffres du dashboard doivent venir de la base, jamais de données fictives.

Le dashboard doit présenter, selon les données réellement disponibles :
- clients et clients actifs ;
- abonnements actifs/expirés ;
- tokens actifs/révoqués ;
- configurations actives ;
- sessions enregistrées ;
- dernières connexions et actions administratives ;
- alertes utiles.

## 6.2 Serveurs externes

Une fiche de serveur externe comprend au minimum :
- nom interne ;
- pays/ville si connus ;
- hôte IP ou domaine ;
- fournisseur facultatif ;
- description et notes ;
- statut actif, maintenance ou désactivé ;
- informations de suivi disponibles.

Une fiche de serveur est un inventaire et un point de supervision. Elle ne déclenche aucune installation de protocole VPN.

## 6.3 Configuration manuelle

La saisie doit être effectuée champ par champ. Les champs déjà gérés par le code doivent être préservés :

- nom, région, serveur externe et statut ;
- mode de transport ;
- hôte et port SSH ;
- hôte et port proxy lorsque nécessaires ;
- nom d’utilisateur et secret SSH ;
- payload et méthode HTTP ;
- empreinte de clé d’hôte SSH ;
- port UDPGW, s’il est renseigné ;
- options TCP ;
- buffer socket ;
- keepalive ;
- timeout ;
- DNS ;
- MTU ;
- notes internes.

Les champs doivent être validés selon le mode choisi. Ne pas confondre le port SSH, le port proxy et la destination CONNECT. Les paramètres non applicables doivent être masqués ou facultatifs.

Le payload est une donnée de configuration, pas du code à exécuter. Définir aussi les règles de CRLF/en-têtes, les timeouts, les réponses proxy, les erreurs d’authentification, la fermeture des sockets, le keepalive et la reconnexion. SNI/TLS ne doit être proposé que si le transport sélectionné l’exige réellement. Les variables autorisées et leur substitution doivent être documentées. Le code actuel reconnaît notamment `[method]`, `[host]`, `[port]`, `[host_port]`, `[protocol]`, `[crlf]`, `[cr]`, `[lf]` et `[split]`. Toute extension doit rester compatible.

Une configuration utilisée par des abonnements ne doit pas être supprimée brutalement : désactivation, archivage ou bascule contrôlée doivent être privilégiés.

## 6.4 Empreinte SSH

- Une configuration distribuée à l’APK doit posséder une empreinte valide.
- Prendre en charge SHA-256 et MD5 selon le contrat existant.
- Le panel doit proposer une récupération contrôlée de l’empreinte réelle.
- L’empreinte ne doit jamais être inventée ni approuvée automatiquement à la première connexion.
- L’APK refuse une empreinte absente ou incorrecte.
- L’outil de récupération doit être authentifié, limité en débit et protégé contre les requêtes vers les réseaux internes.

## 6.5 Clients, abonnements et tokens

Le modèle métier doit couvrir :
- identité client et coordonnées facultatives ;
- statut client ;
- abonnements et historique ;
- date de début, durée et expiration ;
- statut en attente, actif, suspendu, expiré ou révoqué ;
- limite d’appareils ;
- limite de sessions ;
- quota facultatif ;
- configuration attribuée ;
- notes et journal d’événements.

Les tokens doivent :
- être générés avec un générateur cryptographiquement sûr ;
- être associés à un abonnement et à une seule configuration ;
- être stockés sous forme de hash, jamais en clair dans la base ;
- pouvoir expirer, être suspendus, révoqués et renouvelés ;
- être protégés contre la force brute ;
- ne jamais apparaître dans les logs.

Le token complet ne doit être révélé qu’au moment nécessaire à sa remise au client. Le panel peut afficher un indice masqué par la suite.

## 6.6 Appareils et sessions

- L’application génère un `installationId` aléatoire.
- Le panel associe cet identifiant au token et au client.
- Ne pas utiliser l’adresse MAC ou un identifiant matériel non fiable comme seule méthode d’identification.
- Ne pas présenter une empreinte logicielle comme une protection absolue contre le partage.
- L’administration affiche nom, statut et dernière activité.
- Un appareil peut être révoqué.
- Une activation ne doit pas être confondue avec une session VPN connectée.
- Une session active n’est créée pour les nouveaux clients explicites qu’après établissement réel du tunnel.
- Une session doit enregistrer la configuration, les dates, les compteurs et le motif de fermeture.
- Une seule session active par appareil est attendue, sauf règle explicitement documentée.
- Les sessions abandonnées expirent après absence de heartbeat.
- Les motifs doivent distinguer au minimum déconnexion utilisateur, expiration heartbeat, remplacement, quota, révocation token/appareil, configuration désactivée et mise à jour obligatoire, selon le contrat retenu.

Si des abonnés partagent un même compte SSH sur un serveur externe, expliquer les limites du contrôle de sessions. Une limite stricte côté serveur nécessite des identifiants distincts ou un mécanisme de contrôle sur le serveur externe.

## 6.7 Commandes et paiements

Préserver le mécanisme de commandes et le webhook signé existant. Vérifier :
- validation de signature HMAC-SHA256 ;
- idempotence de traitement d’une commande ;
- attribution du token après confirmation fiable du paiement ;
- journalisation de l’événement ;
- absence de génération multiple de tokens lors de webhooks rejoués.

Ne pas prétendre qu’un prestataire Mobile Money est intégré tant que ses appels, sa validation et ses tests réels ne sont pas présents.

# 7. Contrat API et cycle de vie client

## 7.1 Compatibilité

Les routes et champs consommés par les APK distribués doivent rester compatibles. Ne pas renommer ni supprimer de champ sans versionnement ou mécanisme transitoire.

Les anciens documents proposent certains noms de routes différents de ceux du code actuel. **Conserver les routes réellement utilisées et documentées par le projet**, puis maintenir à jour OpenAPI. Ne pas créer de routes concurrentes simplement pour reproduire un ancien exemple.

## 7.2 Routes client actuellement présentes

| Route | Responsabilité |
|---|---|
| `POST /api/v1/client/activate` | Valider le token, l’appareil, l’abonnement, la configuration, l’empreinte et les règles OTA ; retourner la configuration autorisée |
| `POST /api/v1/client/session/start` | Créer une session réelle après démarrage confirmé du tunnel |
| `POST /api/v1/client/heartbeat` | Maintenir la session, transmettre les deltas et contrôler quotas/révocations |
| `POST /api/v1/client/disconnect` | Fermer la session de manière idempotente |
| `POST /api/v1/client/sessions` | Retourner l’historique du token et de l’installation vérifiés |
| `GET /api/v1/client/update` | Retourner les informations OTA |

Les routes d’administration sont sous `/api/v1/admin`. Le contrat initial prévoit notamment les responsabilités de connexion, déconnexion, identité de l’administrateur et gestion des sessions ; le code comprend aussi des espaces de gestion pour comptes, serveurs, configurations, tokens, commandes, sessions, exports, paramètres et sauvegardes. Documenter les routes exactes réellement montées et les permissions de chacune.

## 7.3 Activation et session explicite

Le parcours cible est :

1. L’APK nettoie la saisie du token sans affaiblir sa validation cryptographique.
2. Il appelle l’API en HTTPS.
3. Le panel vérifie token, expiration, statut, quota, appareil, configuration, empreinte SSH et politique OTA.
4. L’API retourne uniquement la configuration autorisée.
5. Android demande l’autorisation `VpnService` si nécessaire.
6. L’APK établit le transport SSH et le tunnel TUN.
7. L’APK vérifie que le tunnel est réellement opérationnel.
8. L’APK appelle `/session/start` et reçoit un `sessionId`.
9. L’application affiche « Connecté » uniquement après confirmation du tunnel et enregistrement de session.
10. Elle transmet les heartbeats et compteurs.
11. À l’arrêt, elle ferme le tunnel puis appelle `/disconnect`.

Si l’enregistrement de session échoue après le démarrage du tunnel, l’APK applique une politique documentée : nombre de tentatives limité puis arrêt propre du tunnel si le panel ne peut pas suivre la session.

## 7.4 Compatibilité legacy

Le code accepte un mode de session `legacy` ou `explicit`. Le plan de mise en conformité mentionne aussi `schemaVersion: 3` comme capacité du nouveau client. Vérifier si ce champ est effectivement implémenté et documenté ; ne pas l’ajouter ou le modifier sans vérifier la compatibilité. Le nouveau cycle explicite ne doit pas casser les anciens APK. Vérifier précisément :
- le signal de capacité transmis à l’activation ;
- le comportement des anciens clients ;
- le comportement des nouveaux clients ;
- les sessions historiques ;
- la politique de mise à jour obligatoire.

Ne pas changer brutalement l’activation pour toutes les versions.

## 7.5 Heartbeat et quotas

La cible documentée est :
- heartbeat toutes les 30 secondes ;
- expiration après 120 secondes sans signal ;
- `heartbeatId` pour éviter le double comptage ;
- compteurs `bytesUp` et `bytesDown` ;
- contrôle du quota, de l’expiration, des révocations, de l’état de configuration et de l’OTA.

Vérifier l’idempotence pour les doublons immédiats et les rejeux tardifs. Un simple stockage du dernier identifiant peut être insuffisant si un ancien heartbeat est rejoué après un heartbeat plus récent. Proposer une solution adaptée sans modifier les compteurs de production avant validation.

# 8. Application Android

## 8.1 Parcours et écrans

L’application doit conserver l’identité KLYO VPN, le package `com.klyo.vpn`, ses écrans et ses préférences existants.

Le parcours :
- installation ;
- saisie du token ;
- validation HTTPS ;
- enregistrement/vérification de l’appareil ;
- réception de la configuration attribuée ;
- affichage de l’abonnement et de l’état ;
- autorisation Android `VpnService` ;
- établissement SSH et tunnel ;
- suivi réel de la connexion ;
- déconnexion et historique.

Les écrans minimums incluent splash screen, activation, vérification, dashboard, états de connexion, informations non sensibles de configuration, abonnement/expiration, erreurs, paramètres et informations légales/confidentialité. L’onglet Activité, s’il est fourni, doit afficher l’historique réel du panel.

Les états doivent être distincts : `DISCONNECTED`, `VALIDATING_TOKEN`, `FETCHING_CONFIGURATION`, `CONNECTING_PROXY`, `CONNECTING_SSH`, `ESTABLISHING_TUN`, `CONNECTED`, `RECONNECTING`, `ERROR` et `STOPPING`. Les messages affichés doivent rester compréhensibles et ne jamais contenir de secrets.

## 8.2 Moteur et transport

Le moteur doit rester isolé derrière une abstraction stable, par exemple `VpnEngine`, avec configuration, état, connexion, observation d’état et déconnexion. Le registre de moteurs doit identifier le moteur et la version de son schéma. Chaque moteur futur devra définir ses champs obligatoires, validations, capacités, limites, adaptateur Android et version minimale compatible.

- `DIRECT_TARGET` : connexion SSH directe selon la configuration.
- `HTTP_PROXY` : connexion au proxy puis négociation HTTP CONNECT selon le payload et les paramètres.
- Authentification SSH prise en charge par le projet à vérifier.
- Gestion des timeouts, keepalive, erreurs, fermeture des sockets et reconnexion.
- Protection du socket de connexion pour éviter que le tunnel ne capture sa propre connexion de transport.
- Aucun secret dans les logs.

Ne pas annoncer le fonctionnement du moteur à partir d’une simple connexion TCP/SSH de démonstration.

## 8.3 Véritable VPN Android

Si l’application annonce un VPN système, elle doit réellement acheminer le trafic prévu des autres applications :
- `VpnService` ;
- interface TUN ;
- pont SSH/SOCKS/tun2socks ;
- routage IPv4 ;
- IPv6 selon la portée réellement supportée ;
- DNS ;
- MTU ;
- notification persistante ;
- reconnexion et arrêt propre ;
- prévention des fuites selon le mode annoncé.

Un proxy local ou une connexion SSH seule n’est pas un VPN système.

## 8.4 UDPGW

Le relais UDPGW n’est pas considéré comme fonctionnel tant que le transport UDP complet n’est pas réalisé et testé sur appareil réel.

En attendant :
- toute configuration comportant `udpgw_port` doit être signalée comme non prise en charge ;
- le panel/API doit bloquer son activation pour l’APK ;
- l’application ne doit pas prétendre que le trafic UDP est protégé.

Ne pas retirer le champ existant sans décision. Le support UDP complet ne peut être activé qu’après preuve de bout en bout.

## 8.5 IPv6 et DNS

Le projet doit prévenir les fuites DNS et IPv6 lorsqu’il annonce une protection complète. Si le moteur ne transporte pas IPv6 jusqu’à destination, il faut bloquer le trafic IPv6 hors tunnel ou annoncer clairement la limitation.

La présence d’une route IPv6 dans TUN ne prouve pas à elle seule que le trafic IPv6 est transporté de bout en bout. Tester sur réseau dual-stack et sur appareil réel.

## 8.6 Bibliothèque native `hev-socks5-tunnel`

Vérifier :
- ABI réellement déclarées dans Gradle ;
- présence des `.so` pour chaque ABI ;
- provenance et version ;
- licence d’utilisation commerciale ;
- nom de bibliothèque et symboles JNI ;
- package attendu `hev.htproxy.TProxyService` ;
- chargement contrôlé et gestion de `UnsatisfiedLinkError` ;
- comportement si la bibliothèque est absente.

Ne pas laisser l’application planter silencieusement au démarrage du TUN.

# 9. Sécurité

## Panel/API

Vérifier et tester :
- HTTPS en production ;
- hashage robuste des mots de passe ;
- sessions administrateur et expiration ;
- RBAC côté serveur ;
- 2FA TOTP ;
- CORS restrictif ;
- protection CSRF si cookies ;
- en-têtes de sécurité ;
- limitation de débit ;
- validation stricte des entrées ;
- requêtes SQL paramétrées ;
- chiffrement des secrets au repos ;
- clé de chiffrement stable et protégée ;
- rotation des clés avec procédure de migration ;
- redaction des secrets dans les logs ;
- validation des webhooks ;
- anti-SSRF pour les sondes ;
- sauvegardes chiffrées et tests de restauration ;
- isolation des données entre propriétaire, support et revendeurs.

## Android

Vérifier :
- aucun secret administrateur dans l’APK ;
- stockage local minimal et Android Keystore lorsque nécessaire ;
- TLS correctement validé ;
- vérification stricte de l’empreinte SSH ;
- pas de confiance automatique à une nouvelle clé ;
- protection des tokens et identifiants dans les logs ;
- révocation et déconnexion propres ;
- notification de premier plan ;
- comportement après perte réseau ou indisponibilité de l’API.

Documenter les risques : vol/partage de token, compte admin compromis, fuite base, fuite identifiants SSH, serveur externe usurpé, MITM, rejeu, brute force, appareil révoqué encore connecté et API indisponible pendant un tunnel actif.

# 10. Design et expérience d’administration

La règle immédiate est la préservation de l’interface actuelle. Pas de refonte générale dans le cadre des corrections de compatibilité.

La direction visuelle retenue pour les évolutions validées est :
- professionnelle et minimaliste ;
- bleu et blanc ;
- surfaces claires et lisibles ;
- accents sémantiques sobres ;
- effets Liquid Glass équilibrés lorsqu’ils sont compatibles avec la lisibilité et les performances.

Les formulaires doivent avoir validation, chargement, succès, erreurs compréhensibles, confirmations avant actions sensibles et états vides explicites. Ne jamais exposer un token ou un mot de passe dans un message d’erreur.

# 11. Infrastructure et déploiement

Le guide actuel décrit :
- Linux VPS ;
- Docker Compose ;
- panel sur `127.0.0.1:3000` ;
- Caddy et HTTPS ;
- volume Docker pour SQLite ;
- sauvegarde SQLite quotidienne ;
- pare-feu limité aux ports nécessaires.

Avant de corriger ou d’exécuter les scripts :
1. vérifier les prérequis et versions Node/Docker ;
2. vérifier le `Dockerfile` manquant ;
3. vérifier le volume et `DB_PATH` ;
4. vérifier la persistance de `ENCRYPTION_KEY` ;
5. vérifier `APP_URL` ;
6. vérifier la restauration d’une sauvegarde ;
7. documenter rollback et mise à jour.

Ne pas migrer SQLite vers PostgreSQL simplement parce qu’un script de migration PostgreSQL existe. Une telle migration nécessite une décision, une étude, une sauvegarde et des tests dédiés.

Les livrables d’infrastructure doivent inclure un `Dockerfile` par service, `docker-compose.yml`, `.env.example` sans secret, configuration reverse proxy, guide VPS, guide sauvegarde/restauration, guide de mise à jour/rollback et liste justifiée des ports nécessaires.

# 12. Audit obligatoire avant modification

Réaliser les contrôles dans cet ordre.

## 12.1 Audit de structure et d’architecture

- lire intégralement les fichiers de spécification ;
- cartographier le dépôt ;
- identifier les points d’entrée ;
- documenter les flux frontend/API/base/Android ;
- inventorier toutes les routes et les champs ;
- identifier les fichiers sources du générateur Android ;
- comparer template et archive exportée ;
- identifier les dépendances et versions.

## 12.2 Audit de la base

- inventorier tables, colonnes, index et contraintes ;
- vérifier les migrations additives ;
- identifier les données liées ;
- vérifier les suppressions et cascades ;
- vérifier sauvegarde et restauration ;
- ne pas modifier le schéma avant validation.

## 12.3 Audit sécurité

Examiner chaque point de la section 9 et produire des preuves par fichier/fonction. Priorité particulière à la clé de chiffrement de secours, aux tokens, aux rôles, à l’anti-SSRF, aux webhooks et aux heartbeats.

## 12.4 Audit Android

- lire tout le template Kotlin ;
- vérifier les versions Gradle, AGP, Kotlin, JDK et SDK ;
- vérifier le package `com.klyo.vpn` ;
- vérifier le moteur SSH, payload, proxy, TUN, DNS, IPv4/IPv6 ;
- vérifier les fichiers `.so`, ABI et JNI ;
- vérifier les contrats API ;
- comparer le projet généré au projet Android de référence si celui-ci est fourni séparément.

## 12.5 Tests

Sur une copie isolée uniquement :
- installation reproductible des dépendances ;
- commande TypeScript (`npm run lint` ou gestionnaire réellement retenu) ;
- `npm run build` ;
- tests existants ;
- tests API ;
- démarrage local ;
- génération et extraction du ZIP Android ;
- vérification du contenu du ZIP ;
- compilation Android si Android SDK/Gradle sont disponibles.

Aucun test ne doit être déclaré réussi s’il n’a pas été exécuté. Si l’environnement ne permet pas un test Android, le signaler explicitement et fournir les étapes de vérification sur Android Studio et appareil réel.

# 13. Batterie minimale de tests fonctionnels

## Panel/API

- création, modification, duplication et désactivation de configuration ;
- validation des champs selon `DIRECT_TARGET` et `HTTP_PROXY` ;
- chiffrement/déchiffrement des secrets ;
- authentification valide/invalide ;
- refus des routes admin sans droit ;
- création client/abonnement/token ;
- attribution d’une seule configuration ;
- hashage, expiration, suspension et révocation de token ;
- refus d’un token révoqué ;
- isolation des données d’un autre client/revendeur ;
- limite et révocation d’appareils ;
- sessions et journal d’audit ;
- webhook signé, rejet signature invalide et rejeu.

## Android/API — scénarios minimums

1. Token valide : activation explicite, abonnement et configuration reçus.
2. Token inexistant : refus `401`.
3. Token expiré : refus `403`.
4. Token révoqué : refus `403`.
5. Configuration désactivée : refus explicite.
6. Empreinte SSH absente ou invalide : refus `422`.
7. Nombre maximal d’appareils atteint : refus.
8. Réactivation sur le même `installationId` : pas de doublon.
9. Démarrage de session : création uniquement après tunnel établi.
10. Heartbeat nominal et rejeu : aucun double comptage.
11. Déconnexion et historique : fermeture idempotente et historique limité au token/appareil autorisé.

## Réseau Android réel

- SSH Direct ;
- HTTP CONNECT ;
- empreinte correcte et incorrecte ;
- authentification SSH ;
- tunnel TUN ;
- trafic TCP réel ;
- DNS ;
- IPv4 ;
- IPv6 et absence de fuite ;
- UDPGW bloqué tant que non supporté ;
- changement Wi-Fi/données mobiles ;
- reconnexion ;
- arrêt forcé ;
- quota atteint ;
- token/appareil révoqué pendant une session.

# 14. Priorités de reprise

| Priorité | Travail |
|---|---|
| P0 | Sauvegarde, intégrité des données, secrets, chiffrement, authentification, rôles et sécurité |
| P1 | Corriger les défauts du backend, configurations SSH, empreintes, tokens, appareils, sessions, quotas |
| P2 | Fiabiliser le contrat API et la compatibilité legacy/explicit |
| P3 | Synchroniser le template Android, les bibliothèques natives et l’export Gradle |
| P4 | Valider le vrai tunnel Android, DNS, IPv4/IPv6, erreurs et reconnexion |
| P5 | Corriger le Dockerfile, la procédure VPS, sauvegarde/restauration et documentation |
| P6 | Améliorations UX validées sans refonte ni régression |

Ne passe pas à la priorité suivante si les tests essentiels de la précédente échouent.

# 15. Livrables obligatoires

Avant toute modification importante, fournir :

### `AUDIT_KLYO.md`
- architecture réelle ;
- inventaire des modules ;
- fonctionnalités et état de chacune ;
- routes et contrats API ;
- schéma SQLite ;
- sécurité ;
- Android et export ;
- déploiement ;
- tests réellement exécutés ;
- écarts, risques et incertitudes.

Classer chaque fonction :
- fonctionnelle et vérifiée ;
- présente mais non vérifiée ;
- partielle ;
- défectueuse ;
- absente ;
- bloquée par une dépendance externe.

### `PLAN_REPRISE_KLYO.md`
- corrections classées par priorité ;
- fichiers concernés ;
- raison de chaque changement ;
- risques et dépendances ;
- critères d’acceptation ;
- tests à exécuter.

### `REGISTRE_MODIFICATIONS.md`
Pour chaque changement : date, problème, fichiers, correction, tests, résultats et validation.

### `RAPPORT_COMPATIBILITE_ANDROID.md`
- API utilisée ;
- version et capacités client ;
- template et fichiers générés ;
- bibliothèques natives ;
- écarts avec le projet Android de référence ;
- limites de compilation et tests réels.

# 16. Méthode obligatoire pour chaque correction

1. Décrire le défaut avec preuve.
2. Identifier les fichiers et fonctions concernés.
3. Définir le résultat attendu.
4. Présenter les risques et la correction minimale.
5. Attendre l’accord du propriétaire si le changement est important ou touche une règle métier.
6. Modifier uniquement le nécessaire.
7. Examiner le diff.
8. Exécuter les tests ciblés et de non-régression.
9. Mettre à jour la documentation et le registre.
10. Présenter le résultat, les limites et les tests non exécutés.

Ne pas mélanger plusieurs grands chantiers dans une seule modification. Ne pas masquer une erreur par une valeur par défaut silencieuse.

# 17. Première réponse attendue d’AI Studio

À réception du présent document et de l’archive, **ne code pas immédiatement**.

Présente d’abord :
1. confirmation de compréhension : reprise d’un projet existant ;
2. documents de spécification lus ;
3. architecture réellement trouvée ;
4. inventaire des fonctionnalités présentes ;
5. différences entre cahier des charges et code ;
6. risques majeurs et incohérences ;
7. commandes de tests disponibles ;
8. plan d’audit et de reprise.

Réalise ensuite l’audit sur une copie isolée et fournis les quatre livrables de la section 15. Attends la validation du propriétaire avant les changements importants.

# 18. Critères de réussite

La reprise est correctement engagée lorsque :
- les spécifications ont été lues et les divergences documentées ;
- le code réel est cartographié ;
- les fonctionnalités existantes sont classées avec preuves ;
- aucune donnée ni configuration n’a été perdue ;
- le panel n’installe aucun protocole VPN ;
- les configurations SSH et empreintes sont validées ;
- l’attribution unique de configuration est respectée ;
- tokens, appareils, quotas et sessions suivent un cycle cohérent ;
- les anciens APK restent compatibles pendant la transition ;
- le tunnel Android est testé réellement avant toute promesse de protection ;
- UDPGW n’est pas annoncé comme fonctionnel sans relais validé ;
- DNS/IPv6 sont testés ;
- l’export Gradle est fidèle au code Android de référence ;
- le déploiement est reproductible et la sauvegarde restaurable ;
- chaque modification est traçable et testée.

---

## Instruction finale

**La priorité est la continuité du projet KLYO VPN.** Comprends d’abord ce qui existe, protège les données et les configurations, corrige les écarts démontrés et ne remplace jamais une fonction existante par une maquette ou une réécriture non validée.

Le fonctionnement réel, la sécurité, la compatibilité Panel/API/APK et la conservation de l’existant priment sur la vitesse de développement.
