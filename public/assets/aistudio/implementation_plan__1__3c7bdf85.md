# KLYO VPN Panel & Application Android Indépendante

Plan d’architecture complet pour concevoir votre **Panel VPN indépendant** (gestion multi-serveurs VPS, Reverse Proxy SSH + WebSocket avec Payload HTTP/TLS, codes VPN uniques et API Partenaire pour votre future boutique) accompagné de son **application Android native**, tout en laissant la boutique KLYO actuelle strictement intacte.

---

## Revue & Décisions Confirmées

> [!IMPORTANT]
> Toutes les options ci-dessous reflètent vos choix validés et serviront de référence lors de l’importation de **`KLYO-VPL-PANEL`** dans un nouvel espace AI Studio dédié, sans aucune modification de la boutique KLYO existante.

- **Protocoles réseau** : **SSH + WebSocket Proxy (Payload HTTP/TLS)** sur les ports `80` (HTTP Upgrade) et `443` (TLS/SNI), relayés localement vers le service SSH/Dropbear et le forwarder UDP/TCP du VPS.
- **Application cliente** : **Application Android native connectée au panel** (authentification par code unique, récupération dynamique des serveurs et profils de payload sans exposer les identifiants SSH bruts).
- **Authentification des abonnés** : **Code VPN unique géré via API du panel**, automatiquement traduit côté serveur en compte tunnel isolé avec suivi de durée, limite d’appareils simultanés et compteur de données.
- **Organisation du chantier** : **Importer `KLYO-VPL-PANEL` dans un nouvel applet AI Studio** pour isoler totalement le développement du panel et de l’application mobile, puis exposer une API Partenaire prête à être branchée à votre nouvelle boutique.

---

## 1. Vision & Concept Central

- **Ce que fait la plateforme** : Vous devenez votre propre fournisseur VPN de bout en bout. Le panel orchestre vos serveurs VPS, génère et recharge des codes d’accès uniques, pilote les reverse proxies SSH/WebSocket avec vos payloads personnalisés, surveille la consommation en direct et expose une API sécurisée pour vos applications et boutiques.
- **Public cible** :
  - **Vous (Super Administrateur)** : pilotage des serveurs VPS, profils réseau/payloads par opérateur (MTN, Orange, Camtel…), création des forfaits et supervision du trafic.
  - **Boutiques / Partenaires connectés** : génération ou recharge automatique de codes via clé API (même logique `mode direct` / `wallet` / `topup` que votre boutique actuelle).
  - **Clients finaux sur Android** : saisie d’un seul code VPN dans l’app mobile et connexion en 1 clic.
- **Valeur clé** : Indépendance totale vis-à-vis de tout fournisseur tiers, maîtrise complète des marges et possibilité de pousser de nouveaux payloads ou serveurs à distance sur toutes les apps Android sans même republier d’APK.

---

## 2. Expérience Utilisateur & Design Visuel

### Parcours clés

1. **Parcours Administrateur (Panel Web)** :
   - Ajout d’un nœud VPS (IP/domaine, port agent sécurisé, capacité max) avec vérification de santé en temps réel (CPU, RAM, proxy 80/443 actif, nombre de tunnels ouverts).
   - Configuration des **Profils Réseau & Payloads** (ex. *Orange HTTP 80*, *MTN TLS SNI 443*, *Direct WebSocket*) avec éditeur structuré et test de syntaxe `[crlf]`.
   - Gestion des **Forfaits & Codes VPN** : création à l’unité ou en lot, prolongation (`topup`), suspension immédiate (déconnexion active sur le VPS) et journal des sessions.
   - Espace **API Partenaire & Webhooks** pour connecter votre future boutique indépendante.
2. **Parcours Client (Application Android Native)** :
   - Écran d’accueil épuré : saisie ou collage du **Code VPN** unique (avec scan/lien profond optionnel).
   - Tableau de bord compact : sélection automatique ou manuelle du meilleur nœud/opérateur, affichage clair de la **date d’expiration**, du **volume restant** et des **appareils autorisés**.
   - Bouton principal unique **« Connecter » / « Déconnecter »** ancré dans la zone basse accessible au pouce, avec état de tunnel en temps réel (débit montant/descendant, durée de session, latence).

### Identité Visuelle & Ergonomie

- **Direction esthétique** : Console d’infrastructure réseau sobre et haute précision (surface claire structurée + mode sombre haute lisibilité), inspirée des outils d’ingénierie télécom sans effets néon ni badges superflus.
- **Palette & Contraste (60-30-10)** :
  - *Toile dominante (60%)* : Blanc cassé froid (`#F4F6FA`) en mode jour / Ardoise profonde (`#080E1A`) en mode nuit.
  - *Surfaces structurelles (30%)* : Panneaux plats (`#FFFFFF` / `#0F172A`) bordés d’un filet `1px` discret, séparation par espacement sans cartes imbriquées.
  - *Accents fonctionnels (10%)* : Bleu réseau (`#1D4ED8`) pour les actions principales ; états sémantiques strictement associés à un libellé explicite (Vert `#16A34A` actif, Ambre `#D97706` expiration proche, Rouge `#DC2626` coupé/saturé).
- **Typographie & Chiffres tabulaires** : `Plus Jakarta Sans` pour les titres et la navigation, `DM Sans` pour les libellés denses, et `JetBrains Mono` avec `tabular-nums` pour les codes VPN, ports, débits et compteurs de données.
- **Ergonomie Mobile Android** : Zones tactiles $\ge 48\text{px}$, bouton de connexion VPN centré dans la zone inférieure naturelle du pouce, transitions rapides ($\le 200\text{ms}$ sur `transform`/`opacity`), zéro barre de télémétrie factice.

---

## 3. Décisions Produit & Compromis Techniques

1. **Architecture du Reverse Proxy SSH + WebSocket avec Payload**
   - *Approche retenue* : Sur chaque VPS, un service proxy léger (Nginx/Go WebSocket gateway) écoute sur le port `80` (HTTP) et un terminateur TLS/SNI (Stunnel/Nginx stream) écoute sur le port `443`, redirigeant vers OpenSSH/Dropbear local (`127.0.0.1:22`) accompagné d’un relais UDP (`badvpn-udpgw`) pour les appels et jeux.
   - *Pourquoi* : Le trafic apparaît comme une requête WebSocket HTTP/HTTPS standard auprès de l’opérateur télécom, tout en conservant la robustesse et la compatibilité universelle du chiffrement SSH.
   - *Alternative écartée* : Exposer directement le port `22` ou gérer uniquement des comptes Linux manuels, facilement bloqués et impossibles à limiter proprement en volume de données.

2. **Code VPN unique plutôt que couple utilisateur/mot de passe exposé**
   - *Approche retenue* : Le client ne saisit qu’un code (ex. `KLYO-94F2-88C1`). L’application interroge l’API du panel (`POST /api/client/session`), qui vérifie le code, l’empreinte appareil (`device_id`) et renvoie une configuration chiffrée éphémère + identifiants SSH internes invisibles à l’utilisateur.
   - *Pourquoi* : Empêche le partage sauvage d’un même compte sur 10 téléphones, simplifie l’usage client et permet de changer d’IP serveur sans casser les codes déjà vendus.
   - *Alternative écartée* : Distribuer des identifiants SSH en clair saisis dans des applications tierces (HTTP Custom), où l’utilisateur peut copier/revendre les identifiants et où les payloads restent statiques.

3. **Découplage Panel / Boutique via API Partenaire standardisée**
   - *Approche retenue* : Le panel expose des routes `/api/v1/partner/*` (`GET /plans`, `POST /orders`, `POST /codes/topup`, `GET /codes/:code`, Webhooks signés HMAC) alignées sur le format déjà maîtrisé par votre future boutique.
   - *Pourquoi* : Lorsque vous voudrez basculer votre boutique sur votre propre panel, il suffira de pointer l’URL partenaire et la clé API vers votre panel indépendant sans réécrire la boutique.

---

## 4. Architecture Technique & Stratégie de Données *(Référence Technique)*

### Diagramme Système Global (Boutique ↔ Panel ↔ VPS ↔ App Android)

```text
┌───────────────────────────┐         HTTPS + Clé API + HMAC          ┌──────────────────────────────────┐
│  Future Boutique Web/Bots │ ────────────────────────────────────────► │      KLYO VPN PANEL (API)        │
│   (Indépendante / KLYO)   │ ◄────────── Webhooks & Codes VPN ──────── │  Forfaits · Codes · Règles · UI  │
└───────────────────────────┘                                           └──────────┬─────────────┬─────────┘
                                                                                   │             │
                                 API Client Chiffrée (Config + Payload)            │             │ Orchestration
                         ┌─────────────────────────────────────────────────────────┘             │ Agent VPS
                         ▼                                                                       ▼
┌─────────────────────────────────────────┐     Payload HTTP/TLS     ┌──────────────────────────────────────┐
│      Application Android Native         │ ═══════════════════════► │       Serveur VPS Nœud (Ubuntu)      │
│  • Auth par Code VPN unique             │     Ports 80 / 443       │  ┌────────────────────────────────┐  │
│  • Injection Payload + SNI dynamique    │ ───────────────────────► │  │ Reverse Proxy WS / TLS (80/443)│  │
│  • Moteur Tunnel SSH + VpnService (TUN) │ ◄═══════════════════════ │  └───────────────┬────────────────┘  │
└─────────────────────────────────────────┘     Flux VPN Chiffré     │                  ▼                   │
                                                                     │  ┌────────────────────────────────┐  │
                                                                     │  │ SSH / Dropbear (127.0.0.1:22)  │  │
                                                                     │  │ + BadVPN UDP + Quota/Devices   │  │
                                                                     │  └────────────────────────────────┘  │
                                                                     └──────────────────────────────────────┘
```

### Modèle de Données Principal

- **VpsNode** : identifiant, région/pays, adresse IP ou domaine SNI, ports exposés (`80`, `443`), secret agent VPS, capacité maximale d’utilisateurs simultanés et état de santé.
- **TunnelProfile (Payload)** : nom (ex. *MTN WebSocket 80*, *Orange TLS 443*), mode (`ws_http`, `ws_tls`), modèle de payload HTTP (`GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]...`), hôte SNI, serveur associé et état actif.
- **VpnPlan** : nom commercial, durée (heures/jours/mois), quota de données (en Go ou illimité), limite d’appareils simultanés, prix gros/public.
- **VpnCode (Abonnement)** : code unique haché/chiffré, forfait lié, compte SSH technique généré sur les nœuds, date d’activation, date d’expiration, octets consommés (`bytes_up` / `bytes_down`), statut (`unused`, `active`, `expired`, `revoked`).
- **DeviceBinding** : liaison `(code_id, device_fingerprint_hash, last_ip, last_seen_at)` garantissant le respect strict du nombre d’appareils simultanés autorisés.
- **PartnerApiKey** : clé partenaire pour connecter votre future boutique avec journal d’audit et secret HMAC webhook.

### Séquence de Connexion & Mise à Jour Continue

1. **Création / Achat d’un code** : Le panel (ou votre boutique via API) crée un `VpnCode` avec sa durée et son quota. Aucun serveur n’est encore saturé tant que le code n’est pas activé, ou il est provisionné à la volée dès le premier usage.
2. **Connexion depuis l’App Android** :
   - L’utilisateur entre son `Code VPN` et appuie sur **Connecter**.
   - L’app envoie `code` + `device_id` au Panel (`POST /api/client/bootstrap`).
   - Le panel vérifie validité, expiration, quota et limite d’appareils, provisionne/synchronise instantanément l’accès sur les nœuds VPS actifs, puis retourne la liste des nœuds + profils de Payload + jeton de session chiffré.
3. **Établissement du Reverse Proxy SSH + Payload** :
   - Le moteur VPN Android ouvre une socket TCP/TLS vers `domaine-vps:443` (ou `:80`), envoie le **Payload HTTP** configuré, attend la réponse `101 Switching Protocols` du reverse proxy, puis négocie le tunnel SSH et route tout le trafic Android via `VpnService` (`tun2socks`).
4. **Télémétrie & Coupure Automatique** :
   - Un agent léger sur chaque VPS remonte toutes les 30–60 secondes la consommation réelle de chaque session active au panel et déconnecte automatiquement les sessions expirées ou hors quota.
5. **Mises à jour sans friction** :
   - L’app Android vérifie au démarrage la version minimale et la dernière version disponible via le Panel API pour proposer la mise à jour intégrée, et récupère instantanément tout nouveau Payload ajouté dans le panel.

---

## Prochaine Étape Recommandée

Dès que vous validez ce plan :
1. Créez un **nouvel applet AI Studio** en important votre dépôt GitHub **`KLYO-VPL-PANEL`** (afin de ne jamais toucher à la boutique KLYO actuelle).
2. Dans ce nouvel applet, nous inspecterons le contenu existant de `KLYO-VPL-PANEL` et construirons par étapes : le backend du Panel + scripts d’installation automatisée VPS (SSH + WebSocket Proxy + Agent), l’interface d’administration web, l’API Partenaire et le module client Android natif.
