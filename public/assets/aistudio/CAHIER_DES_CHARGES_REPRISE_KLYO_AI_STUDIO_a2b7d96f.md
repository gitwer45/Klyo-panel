# KLYO VPN — Cahier des charges de reprise, audit et continuité du développement

**Version :** 2.0  
**Date :** 4 décembre 2026  
**Destinataire :** Google AI Studio  
**Projet concerné :** KLYO VPN Panel et son intégration avec l’application Android  
**Nature de la mission :** reprise d’un projet existant — audit, stabilisation, correction et poursuite du développement

---

## 1. Instruction principale à AI Studio

Tu reprends un projet existant nommé **KLYO VPN**. Tu dois travailler à partir du code source fourni dans l’archive, et non créer une nouvelle application indépendante.

Ta première responsabilité est de comprendre précisément le projet, son architecture, ses fonctionnalités, ses contrats API et ses choix techniques. Tu dois ensuite établir un état des lieux fiable et proposer un plan de reprise ordonné.

**Ne commence aucune refonte générale et ne modifie aucun fichier avant d’avoir terminé l’audit initial et présenté tes conclusions.**

Le but est de devenir l’assistant technique principal du projet, en assurant la continuité du développement sans perte de fonctionnalités, de données, de configurations ou de compatibilité.

Ce document contient :
- des exigences confirmées par le propriétaire du projet ;
- des éléments observés dans l’archive fournie ;
- des points à vérifier dans le code et dans l’environnement réel.

Tu dois distinguer ces trois catégories. Ne transforme jamais une hypothèse en fait établi.

## 2. Règles impératives de travail

### 2.1 Préserver l’existant

1. Ne reconstruis pas le projet à zéro.
2. Ne remplace pas une fonctionnalité existante par une nouvelle implémentation sans justification et validation.
3. Ne supprime aucun écran, endpoint, champ, option, moteur, configuration ou mécanisme existant sans autorisation explicite.
4. Ne modifie pas le moteur VPN Android ni ses configurations existantes dans le cadre d’une simple amélioration du panel ou de son interface.
5. Toute modification doit être ciblée, documentée et vérifiable.
6. Avant une modification importante, indique les fichiers concernés, le problème constaté, la solution proposée et les risques.
7. Préserve la compatibilité avec les anciennes versions de l’APK déjà distribuées. Les évolutions d’API doivent être additives ou accompagnées d’une stratégie de compatibilité.
8. N’effectue aucun déploiement, aucune migration de production, aucune suppression de données et aucune publication/signature d’APK sans autorisation explicite du propriétaire.

### 2.2 Sécurité des données

- Ne jamais afficher, recopier dans les rapports ou committer les valeurs des secrets présents dans les fichiers d’environnement.
- Ne jamais exposer les mots de passe SSH, tokens réels, clés de chiffrement, secrets TOTP, secrets webhook ou clés de signature.
- Ne pas utiliser une base de production pour des tests.
- Effectuer les tests sur une copie isolée et sauvegardée.
- Toute migration doit être non destructive, réversible autant que possible et accompagnée d’une sauvegarde.
- Ne pas considérer les fichiers de base de données présents dans une archive comme une base de test sûre sans les avoir identifiés.

## 3. Vision et objectifs du produit

KLYO VPN est un produit commercial constitué d’un panel d’administration et d’une application Android cliente.

Le panel permet à l’administrateur de gérer les configurations de connexion créées sur des serveurs externes, les tokens d’accès, les appareils, les abonnements, les quotas et les sessions.

L’utilisateur final active l’application avec un token obtenu après l’achat ou l’attribution d’un forfait. L’application récupère auprès du panel la configuration autorisée et utilise le moteur VPN Android prévu.

Le panel est le point de gestion et de distribution des configurations. Il n’est pas le serveur VPN lui-même.

### 3.1 Architecture d’hébergement impérative

**Le VPS qui héberge le panel KLYO ne doit pas installer ni héberger les protocoles VPN.**

Le VPS du panel héberge uniquement les composants nécessaires au panel :
- application Web ;
- API REST ;
- base de données ;
- reverse proxy et HTTPS ;
- tâches de gestion, sauvegarde et supervision du panel.

Les serveurs SSH et autres sources de configurations sont externes et indépendants du VPS du panel.

L’administrateur crée ou configure les services sur les serveurs externes, puis renseigne/importе leurs paramètres dans le panel. Le panel valide, stocke de façon sécurisée et distribue les configurations autorisées aux applications clientes.

Ne pas installer OpenVPN, WireGuard, SSH serveur ou un autre protocole VPN sur le VPS du panel dans le but de faire fonctionner le panel.

### 3.2 Priorité moteur

La première méthode à prendre en charge commercialement est **SSH Direct**. Les modes déjà présents dans le code, notamment les modes de transport direct et proxy/payload, doivent toutefois être audités et préservés. Ne supprime pas leur prise en charge sur la seule base de cette priorité.

Le format de configuration demandé pour le panel comprend une structure `fields`, avec le mode d’attribution `single`, conformément aux décisions déjà communiquées. Vérifie où et comment cette exigence est actuellement représentée dans le code. Si elle n’est pas implémentée, signale l’écart et propose une intégration compatible, sans modifier arbitrairement les contrats existants.

## 4. État initial observé dans l’archive

L’archive remise à AI Studio est nommée `klyo-vpn-panel.zip`. L’inventaire initial révèle notamment les éléments suivants. Il s’agit d’un constat sur les fichiers de l’archive, pas d’une preuve de leur bon fonctionnement en production.

### 4.1 Technologies identifiées

- React 19 et TypeScript pour l’interface.
- Vite pour le build frontend.
- Node.js et Express 4 pour le serveur/API.
- SQLite via le module serveur du projet.
- Docker et Docker Compose pour le déploiement.
- Caddy pour le reverse proxy et le HTTPS.
- Bun lockfile présent dans l’archive.
- `tsx` utilisé pour exécuter le serveur TypeScript.

Le `package.json` contient notamment les scripts `dev`, `start`, `build`, `preview`, `clean` et `lint`.

**À vérifier :** cohérence entre le gestionnaire de paquets, le lockfile, les scripts, les versions installées et l’environnement réellement utilisé par le propriétaire.

### 4.2 Fichiers et modules repérés

Frontend :
- `src/App.tsx`
- `src/main.tsx`
- `src/index.css`
- `src/types.ts`
- `src/lib/api.ts`
- `src/components/AuthGate.tsx`
- `src/components/OverviewView.tsx`
- `src/components/ConfigsView.tsx`
- `src/components/TokensView.tsx`
- `src/components/SettingsView.tsx`
- `src/components/TeamAuditView.tsx`
- `src/components/AndroidEngineView.tsx`

Backend et logique serveur :
- `server.ts`
- `server/db.ts`
- `server/crypto.ts`
- `server/probe.ts`
- `server/payload.ts`
- `server/monitor.ts`
- `server/totp.ts`
- `server/androidTemplate.ts`
- `server/openapi.ts`

Infrastructure :
- `docker-compose.yml`
- `infra/Caddyfile`
- `infra/DEPLOY_VPS.md`
- `infra/install-vps.sh`
- scripts de sauvegarde SQLite et S3 chiffrée ;
- migration PostgreSQL présente dans `infra/`.

Autres éléments :
- `.env.example`
- `metadata.json`
- ressources et captures d’écran dans `public/assets/aistudio/`
- cahier des charges antérieur consacré à la compatibilité Android/panel ;
- plusieurs plans de développement antérieurs dans `.aistudio/artifacts/brain/`.

### 4.3 Fonctionnalités dont les routes API ont été repérées

Le serveur déclare notamment des routes relatives à :
- santé et documentation OpenAPI ;
- initialisation, connexion, déconnexion et authentification administrateur ;
- authentification à deux facteurs ;
- comptes et rôles ;
- tableau de bord ;
- serveurs externes et supervision ;
- configurations VPN, duplication, diagnostic, empreintes et bascule ;
- tokens, appareils et révocation ;
- commandes et webhook de paiement ;
- sessions et journal d’audit ;
- paramètres, alertes Telegram et exports ;
- export des fichiers Android et VPS ;
- sauvegarde ;
- activation client, démarrage de session, heartbeat, déconnexion et historique client.

La présence d’une route ne prouve pas qu’elle est complète, sécurisée ou testée. Vérifie chaque comportement dans le code.

### 4.4 Fonctionnalités d’interface repérées

Les composants montrent notamment des espaces ou écrans dédiés :
- tableau de bord ;
- configurations ;
- tokens ;
- paramètres ;
- équipe, audit, sessions et 2FA ;
- moteur/export Android.

Vérifie la navigation réelle, les permissions par rôle, les états de chargement, les erreurs, les validations et la cohérence des données entre l’interface et l’API.

### 4.5 Déploiement décrit dans le dépôt

Le fichier `infra/DEPLOY_VPS.md` décrit un déploiement sur VPS Linux avec :
- application exposée localement sur `127.0.0.1:3000` ;
- Docker ;
- Caddy et certificat HTTPS ;
- pare-feu limité notamment aux ports SSH, HTTP et HTTPS ;
- sauvegarde SQLite quotidienne.

Le document de déploiement précise que le VPS du panel n’héberge aucun protocole VPN. Cette séparation doit être conservée.

Le domaine, l’adresse IP, les variables d’environnement et l’état réel de production doivent être vérifiés séparément. Ne suppose pas que les valeurs inscrites dans d’anciens documents sont encore actuelles.

## 5. Historique technique et exigences déjà établies

Les anciens documents de travail présents dans l’archive indiquent que les sujets suivants ont déjà été traités ou planifiés. Tu dois les vérifier dans le code actuel avant toute intervention.

### 5.1 Cycle de vie client

Le contrat client prévoit notamment :
- `POST /api/v1/client/activate` : validation du token, de l’appareil, de l’abonnement et de la configuration ;
- `POST /api/v1/client/session/start` : ouverture d’une session réelle après établissement du tunnel ;
- `POST /api/v1/client/heartbeat` : actualisation périodique et transmission des compteurs ;
- `POST /api/v1/client/disconnect` : fermeture de session ;
- `POST /api/v1/client/sessions` : historique personnel des sessions.

La simple validation d’un token ne doit pas être présentée comme une connexion VPN établie. Une session active doit correspondre à un tunnel réellement démarré.

Vérifie l’idempotence, l’authentification de chaque route, les contrôles de quota, les expirations et les motifs de fermeture.

### 5.2 Sécurité SSH

Les anciens travaux mentionnent :
- transport `DIRECT_TARGET` ;
- transport `HTTP_PROXY` ;
- payload et méthode HTTP lorsque nécessaires ;
- prise en charge des authentifications SSH `password` et `keyboard-interactive` côté Android ;
- empreinte de clé hôte SSH en SHA-256 ou MD5 ;
- diagnostic réseau et récupération contrôlée d’empreinte ;
- refus d’une connexion client si l’empreinte requise est absente ou invalide.

Ne désactive pas la vérification de clé hôte pour faciliter une connexion. Ne remplace pas une empreinte réelle par une valeur inventée.

### 5.3 Tunnel et transport Android

Les documents historiques mentionnent :
- moteur SSH ;
- pont SOCKS5 local ;
- interface TUN Android ;
- bibliothèque native `hev-socks5-tunnel` ;
- prise en charge DNS et protection contre les fuites IPv6 ;
- gestion explicite des limites UDPGW lorsque le relais UDP complet n’est pas validé.

Ces éléments appartiennent au périmètre Android et doivent être préservés. Toute modification doit être justifiée par un défaut démontré et testée dans le projet Android de référence.

### 5.4 Export Android

Le panel possède un générateur dans `server/androidTemplate.ts` et des routes d’export Android.

Les documents antérieurs indiquent que l’export attendu est un projet Gradle autonome, compatible avec l’application KLYO VPN existante. Il doit conserver :
- l’identité et le package Android existants, notamment `com.klyo.vpn` ;
- les écrans et la navigation déjà présents ;
- les contrats API et les paramètres de connexion ;
- les ressources et dépendances nécessaires ;
- une URL API correspondant au déploiement voulu, sans injecter une URL temporaire d’aperçu ;
- l’absence de secrets privés dans l’archive.

Il faut déterminer si le générateur actuel est synchronisé avec le véritable projet Android de référence. Ne considère pas le template comme équivalent au dépôt Android sans comparaison.

## 6. Mission 1 — Audit obligatoire avant développement

Réalise un audit structuré en suivant cet ordre.

### 6.1 Cartographie du dépôt

- Établir l’arborescence complète utile.
- Identifier les points d’entrée frontend et backend.
- Identifier les modules métiers et les dépendances.
- Identifier les fichiers générés, les fichiers de configuration et les ressources.
- Repérer les duplications, anciens fichiers, composants inutilisés et plans historiques, sans les supprimer.

### 6.2 Architecture et flux

Documenter :
- le démarrage du serveur ;
- le cycle de build frontend ;
- le routage et l’authentification ;
- les rôles et permissions ;
- l’accès à la base ;
- le chiffrement des secrets ;
- le cycle de vie d’une configuration ;
- le cycle de vie d’un token ;
- le cycle de vie d’un appareil et d’une session ;
- le flux d’activation entre APK et panel ;
- le flux d’export Android ;
- le fonctionnement des webhooks et des sauvegardes.

Pour chaque flux, citer les fichiers et fonctions réellement responsables.

### 6.3 Base de données

- Inventorier les tables, colonnes, index, contraintes et migrations.
- Identifier les relations entre comptes, configurations, tokens, appareils, sessions, commandes et journaux.
- Vérifier les mécanismes d’initialisation et de migration.
- Identifier les risques de perte de données.
- Vérifier la cohérence entre le schéma réellement utilisé et les scripts de migration disponibles.

Ne pas migrer SQLite vers PostgreSQL de sa propre initiative. La présence d’un fichier de migration PostgreSQL ne signifie pas que le projet doit changer de base.

### 6.4 Sécurité

Examiner notamment :
- hashage des mots de passe ;
- sessions et expiration des jetons d’administration ;
- contrôle des rôles côté serveur ;
- limitation de débit ;
- chiffrement des secrets ;
- validation des entrées ;
- protection CSRF/CORS si applicable ;
- gestion des erreurs et logs ;
- protection des routes de téléchargement ;
- signature et validation des webhooks ;
- stockage des tokens clients ;
- exposition des données d’un revendeur à un autre ;
- sécurité des sauvegardes et exports.

### 6.5 Qualité et tests

Exécuter, sur une copie de travail isolée et sans données de production :
- installation reproductible des dépendances ;
- `npm run lint` ou la commande adaptée au lockfile réellement retenu ;
- `npm run build` ;
- tests existants ;
- tests API pertinents ;
- vérification du démarrage local ;
- vérification du ZIP d’export Android.

Si un test ne peut pas être exécuté, indique exactement pourquoi. Ne prétends jamais qu’un test a réussi sans l’avoir exécuté.

### 6.6 État de fonctionnement

Classer chaque fonctionnalité :
- **Fonctionnelle et vérifiée** ;
- **Présente mais non vérifiée** ;
- **Partiellement implémentée** ;
- **Défectueuse** ;
- **Absente** ;
- **Bloquée par une dépendance externe**.

Fournir les preuves : fichier, fonction, endpoint, test ou résultat d’exécution.

## 7. Mission 2 — Priorités de reprise

Après validation de l’audit, proposer les travaux par priorité.

### Priorité P0 — Intégrité et sécurité

- Préserver les données et configurations.
- Corriger les défauts pouvant exposer des secrets ou permettre un accès non autorisé.
- Vérifier les permissions côté serveur.
- Vérifier les sauvegardes et la restauration.
- Vérifier la stabilité du démarrage et du déploiement.

### Priorité P1 — Fiabilité du cœur métier

- Configurations externes SSH ;
- modes de transport et payload ;
- diagnostic de connectivité ;
- empreintes SSH ;
- tokens et appareils ;
- abonnements, expirations et quotas ;
- sessions réelles et heartbeat ;
- révocation et fermeture des sessions ;
- séparation des données par rôle et propriétaire.

### Priorité P2 — Synchronisation Android / panel

- vérifier le contrat API complet ;
- vérifier la cohérence des champs transmis ;
- vérifier l’export Gradle ;
- vérifier la version et l’URL API générées ;
- garantir la compatibilité avec les APK distribués ;
- documenter les tests réels nécessaires sur appareil Android.

### Priorité P3 — Expérience d’administration

Améliorer la clarté et la fiabilité des écrans sans refonte injustifiée :
- formulaires cohérents ;
- validations ;
- retours d’erreur explicites ;
- états de chargement ;
- confirmations avant actions sensibles ;
- tableaux et filtres utiles ;
- ergonomie mobile et desktop.

### Priorité P4 — Fonctions complémentaires

N’ajouter une fonction nouvelle que si elle répond à un besoin confirmé et ne fragilise pas le cœur du produit. Toute nouvelle fonction doit avoir une spécification, des permissions, des validations et des tests.

## 8. Gestion des rôles et modèle commercial

Les rôles déjà présents dans le code incluent notamment :
- `owner` ;
- `support` ;
- `reseller`.

Vérifie leurs droits exacts. Le propriétaire doit garder le contrôle global. Un compte support ne doit disposer que des droits autorisés. Un revendeur ne doit accéder qu’à ses propres données et aux fonctions prévues pour son activité.

Le système de crédits semble présent dans certaines parties du code et de l’interface. **Ne le supprime pas et ne le transforme pas sans audit et décision explicite.** Le modèle commercial et les règles de facturation doivent être documentés séparément des choix techniques.

Toute création de commande, validation de paiement, attribution de token ou modification de tarif doit être traçable dans le journal d’audit.

## 9. Interface et identité visuelle

Conserver l’identité KLYO VPN existante.

Direction visuelle déjà demandée :
- interface professionnelle ;
- minimaliste ;
- bleu et blanc ;
- lisible et sobre ;
- sans surcharge de couleurs ;
- cohérence entre les écrans ;
- effets visuels maîtrisés, sans sacrifier les performances ni l’accessibilité.

Ne lance pas une refonte complète de l’interface dans le cadre de l’audit. Dresse d’abord la liste des problèmes d’ergonomie et propose les améliorations avec captures ou descriptions avant modification.

## 10. Déploiement et environnements

Le VPS du panel est distinct des serveurs externes qui hébergent les services SSH.

Le déploiement doit rester reproductible et documenté. Avant toute opération sur un serveur :
1. identifier l’environnement (local, test ou production) ;
2. confirmer le domaine et le service concernés ;
3. vérifier la sauvegarde ;
4. vérifier les variables d’environnement sans en afficher les secrets ;
5. expliquer les commandes et leurs effets ;
6. demander l’autorisation avant une opération destructive ou une mise en production.

Ne jamais remplacer le fichier `.env` de production par un exemple. Ne jamais régénérer une clé de chiffrement existante sans plan de migration : les secrets chiffrés avec l’ancienne clé pourraient devenir illisibles.

## 11. Livrables obligatoires de l’audit initial

Avant de toucher au code, remettre les documents suivants :

### A. `AUDIT_KLYO.md`

Doit contenir :
- architecture actuelle ;
- arborescence expliquée ;
- fonctionnalités et état réel ;
- flux principaux ;
- endpoints et contrats ;
- schéma de données ;
- sécurité ;
- tests exécutés et résultats ;
- problèmes identifiés ;
- incertitudes et éléments impossibles à vérifier.

### B. `PLAN_REPRISE_KLYO.md`

Doit contenir :
- liste des corrections ;
- priorité et dépendances ;
- fichiers concernés ;
- risques ;
- critères d’acceptation ;
- stratégie de tests ;
- ordre d’exécution.

### C. `REGISTRE_MODIFICATIONS.md`

À maintenir pendant toute la reprise :
- date ;
- problème ;
- fichiers modifiés ;
- changement réalisé ;
- tests effectués ;
- résultat ;
- décision ou validation reçue.

### D. Rapport de compatibilité Android

Doit préciser :
- ce qui est présent dans le panel ;
- ce qui est présent dans le template d’export ;
- ce qui est confirmé dans le projet Android de référence ;
- les écarts ;
- les tests qui nécessitent Android Studio ou un appareil réel.

## 12. Méthode de développement après audit

Pour chaque tâche validée :

1. Décrire le problème et son impact.
2. Identifier les fichiers réellement concernés.
3. Définir le comportement attendu.
4. Faire une modification minimale.
5. Relire le diff.
6. Exécuter les tests ciblés.
7. Exécuter les contrôles de non-régression pertinents.
8. Mettre à jour la documentation et le registre.
9. Présenter le résultat et les limites restantes.

Ne mélange pas plusieurs grands chantiers dans une seule modification difficile à contrôler.

Ne masque pas les erreurs par des valeurs par défaut silencieuses. Les erreurs doivent être explicites, exploitables et adaptées à l’utilisateur concerné.

## 13. Critères de réussite globaux

La reprise sera considérée comme correctement engagée lorsque :

- l’architecture réelle est comprise et documentée ;
- les fonctionnalités présentes sont inventoriées ;
- les défauts sont hiérarchisés et reproductibles ;
- aucune donnée ni configuration existante n’a été perdue ;
- les rôles et permissions sont vérifiés ;
- les configurations SSH sont gérées sans installer de protocole sur le VPS du panel ;
- les tokens, appareils et sessions suivent un cycle cohérent ;
- les contrats API restent compatibles avec les clients existants ;
- l’export Android est comparé au véritable projet Android ;
- les builds et tests exécutables sont documentés avec leurs résultats ;
- chaque modification est traçable et réversible autant que possible.

## 14. Première réponse attendue d’AI Studio

À réception de ce document et de l’archive du projet, ne commence pas par coder.

Réponds d’abord avec :

1. La confirmation que tu as identifié le projet comme une reprise de KLYO VPN, et non une création de zéro.
2. L’inventaire des fichiers et modules réellement lus.
3. L’architecture que tu as comprise.
4. Les fonctionnalités dont tu as trouvé l’implémentation.
5. Les points qui restent à vérifier.
6. Les risques majeurs de régression.
7. Les commandes de test que tu comptes exécuter.
8. Le plan d’audit et de reprise proposé.

Ensuite, réalise l’audit sur une copie de travail. Présente les conclusions et attends la validation du propriétaire avant les modifications importantes.

---

## 15. Rappel final

Tu dois agir comme un ingénieur chargé de reprendre un produit logiciel existant, pas comme un générateur qui remplace tout à chaque nouvelle demande.

**La continuité est prioritaire sur la réécriture. La sécurité et la conservation des données sont prioritaires sur la vitesse. Le code réellement présent est prioritaire sur les suppositions et les anciens documents.**

En cas de contradiction entre ce cahier des charges, un ancien plan et le code actuel :
- signale la contradiction ;
- indique les éléments vérifiables ;
- ne tranche pas silencieusement ;
- demande une décision au propriétaire si elle affecte une règle métier ou une fonctionnalité existante.
