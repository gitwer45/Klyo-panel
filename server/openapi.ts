export function buildOpenApiSpec(serverUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'KLYO VPN Panel API',
      version: '2.1.0',
      description:
        'API complète du panel de gestion KLYO VPN (Auth RBAC + 2FA TOTP, Configurations SSH Direct/HTTP Proxy, Cycle client Android v1 idempotent, API Partenaire HMAC et Export Gradle).',
    },
    servers: [{ url: serverUrl || 'https://panel.klyo-vpn.example' }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'HMAC-Token' },
        PartnerKeyAuth: { type: 'apiKey', in: 'header', name: 'X-Partner-Key' },
      },
    },
    paths: {
      '/api/health': {
        get: {
          summary: 'Vérification santé panel, clé de chiffrement & SQLite WAL',
          responses: { '200': { description: 'Service opérationnel' } },
        },
      },
      '/api/v1/health': {
        get: {
          summary: 'Vérification santé v1 (compatibilité monitoring & client)',
          responses: { '200': { description: 'Service opérationnel' } },
        },
      },
      '/api/admin/auth/login': {
        post: {
          summary: 'Connexion administrateur / support / revendeur (avec support challenge TOTP 2FA)',
          responses: { '200': { description: 'Jeton session ou challenge 2FA requis' } },
        },
      },
      '/api/admin/ssh-configs': {
        get: {
          summary: 'Liste des configurations SSH externes (fields + assignmentMode single)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Configurations SSH' } },
        },
        post: {
          summary: 'Créer une configuration SSH Direct / HTTP Proxy (mot de passe chiffré AES-256-GCM)',
          security: [{ BearerAuth: [] }],
          responses: {
            '201': { description: 'Configuration créée' },
            '422': { description: 'Empreinte manquante ou UDPGW non supporté à l’activation' },
          },
        },
      },
      '/api/admin/ssh-configs/{id}': {
        patch: {
          summary: 'Mettre à jour une configuration SSH',
          security: [{ BearerAuth: [] }],
          responses: {
            '200': { description: 'Configuration mise à jour' },
            '422': { description: 'Empreinte manquante ou UDPGW bloqué' },
          },
        },
        delete: {
          summary: 'Supprimer une configuration SSH inutilisée',
          security: [{ BearerAuth: [] }],
          responses: {
            '200': { description: 'Configuration supprimée' },
            '409': { description: 'Suppression refusée : codes ou sessions actives liés' },
          },
        },
      },
      '/api/admin/ssh-configs/{id}/probe-fingerprint': {
        post: {
          summary: 'Sondage contrôlé anti-SSRF de l’empreinte clé hôte SSH réelle (SHA-256 & MD5)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Résultat sonde SSH' } },
        },
      },
      '/api/admin/nodes/{id}/probe': {
        post: {
          summary: 'Sondage contrôlé TCP/TLS/WS et empreinte clé hôte SSH du nœud VPS externe',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Rapport complet du nœud et empreinte SSH' } },
        },
      },
      '/api/admin/android-kit/export.zip': {
        get: {
          summary: 'Export autonome du projet Gradle Android Studio (.zip) sans secrets',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Archive ZIP du projet Android com.klyo.vpn' } },
        },
      },
      '/api/admin/backup/sqlite': {
        get: {
          summary: 'Téléchargement sauvegarde SQLite cohérente (owner uniquement)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Fichier .db' } },
        },
      },
      '/api/v1/client/update': {
        get: {
          summary: 'Politique de mise à jour APK Android (version minimale, URL APK, annonce)',
          responses: { '200': { description: 'Politique APK' } },
        },
      },
      '/api/v1/client/activate': {
        post: {
          summary: 'Activation code VPN Android (installation_id/device_id) + attribution single SSH/WS',
          responses: {
            '200': { description: 'Configuration autorisée, empreintes nœuds et sessionToken client' },
            '422': { description: 'Empreinte clé hôte SSH manquante ou UDPGW non supporté' },
          },
        },
      },
      '/api/v1/client/session/start': {
        post: {
          summary: 'Ouverture réelle d’une session tunnel après handshake réussi (idempotent sur client_session_uuid, mono-session par appareil)',
          responses: {
            '200': { description: 'Session démarrée' },
            '422': { description: 'Configuration inactive, empreinte manquante ou UDPGW bloqué' },
          },
        },
      },
      '/api/v1/client/heartbeat': {
        post: {
          summary: 'Mise à jour télémétrie octets (idempotente via heartbeat_id) et vérification expiration/quota/révocation',
          responses: {
            '200': { description: 'Session autorisée' },
            '403': { description: 'Code expiré, révoqué, appareil dissocié ou configuration désactivée' },
          },
        },
      },
      '/api/v1/client/disconnect': {
        post: {
          summary: 'Fermeture propre de la session tunnel avec motif',
          responses: { '200': { description: 'Session fermée' } },
        },
      },
      '/api/v1/client/sessions': {
        get: {
          summary: 'Historique personnel des sessions du code client authentifié',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Liste des sessions' } },
        },
        post: {
          summary: 'Historique personnel des sessions (compatibilité POST APK)',
          responses: { '200': { description: 'Liste des sessions' } },
        },
      },
      '/api/v1/partner/orders': {
        post: {
          summary: 'Génération de code VPN par boutique partenaire',
          security: [{ PartnerKeyAuth: [] }],
          responses: { '201': { description: 'Code VPN provisionné' } },
        },
      },
    },
  };
}
