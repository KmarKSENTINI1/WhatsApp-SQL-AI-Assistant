# Chat2SQL - Assistant conversationnel WhatsApp SQL Server

Chat2SQL est un assistant conversationnel intelligent via WhatsApp permettant aux utilisateurs d'interroger une base de données SQL Server en langage naturel. Le système utilise des modèles de langage (LLM - OpenAI ou Gemini) pour traduire le langage naturel en requêtes SQL Server (T-SQL) sécurisées en lecture seule.

---

## 🛠️ Architecture du Projet

Le projet respecte une architecture modulaire et propre (MVC / Clean Architecture) découpée ainsi :

```
Chat2SQL/
├── src/
│   ├── app.js                 # Configuration de l'application Express et des middlewares globaux
│   ├── server.js              # Point d'entrée de l'application et écouteur HTTP
│   │
│   ├── config/                # Fichiers de configuration centralisés
│   │   ├── db.js              # Configuration de SQL Server
│   │   ├── whatsapp.js        # Configuration de Meta WhatsApp Cloud API
│   │   └── llm.js             # Configuration OpenAI / Gemini
│   │
│   ├── routes/                # Définition des endpoints d'API (Webhooks, SQL, etc.)
│   │   ├── webhook.routes.js
│   │   └── health.routes.js
│   │
│   ├── controllers/           # Logique de traitement des requêtes HTTP (Webhooks, Chatbot)
│   │   ├── webhook.controller.js
│   │   └── chatbot.controller.js
│   │
│   ├── services/              # Logique métier et appels tiers
│   │   ├── whatsapp.service.js # Envoi des requêtes vers Meta WhatsApp Graph API
│   │   ├── llm.service.js     # Traduction Text-to-SQL (OpenAI / Gemini)
│   │   ├── sql.service.js     # Exécution sécurisée et validée de requêtes sur SQL Server
│   │   ├── chart.service.js   # Formatage des résultats en texte, tableaux ou graphiques PNG
│   │   ├── session.service.js # Gestion de l'historique conversationnel en mémoire
│   │   └── prompt.service.js  # Construction des prompts système et injection du schéma SQL
│   │
│   ├── middleware/            # Filtres et interceptations globales
│   │   ├── auth.middleware.js # Sécurité par clé d'API
│   │   ├── error.middleware.js # Capture et formatage des erreurs
│   │   ├── logger.middleware.js # Logs console détaillés des requêtes
│   │   └── validate.middleware.js # Rate Limiting (limiteur de débit)
│   │
│   └── logs/                  # Stockage des fichiers de logs physiques et des graphiques générés
```

---

## 🔑 Variables d'Environnement (`.env`)

Copiez le fichier `.env.example` vers un nouveau fichier `.env` à la racine et renseignez les variables suivantes :

```ini
PORT=3000

# Meta WhatsApp Cloud API
VERIFY_TOKEN=votre_token_de_verification_whatsapp
ACCESS_TOKEN=votre_access_token_permanent_meta
PHONE_NUMBER_ID=votre_identifiant_de_numero_de_telephone
WHATSAPP_BUSINESS_ACCOUNT_ID=votre_identifiant_de_compte_business

# Base de Données Microsoft SQL Server
DB_SERVER=localhost
DB_PORT=1433
DB_DATABASE=Chat2SQL
DB_USER=sa
DB_PASSWORD=votre_mot_de_passe_sa

# Clés d'API Intelligence Artificielle (LLM)
OPENAI_API_KEY=votre_cle_api_openai
GEMINI_API_KEY=votre_cle_api_gemini
```

---

## 🚀 Installation et Démarrage

### Prérequis
- **Node.js** (v18+)
- **SQL Server** en cours d'exécution

### Démarrage rapide
1. Installez les dépendances du projet :
   ```bash
   npm install
   ```

2. Lancez le serveur en mode développement (avec rechargement automatique `nodemon`) :
   ```bash
   npm run dev
   ```

3. Lancez le serveur en mode production :
   ```bash
   npm start
   ```

---

## 🧪 Exécution des Tests

Le backend intègre une suite de tests unitaires et de sécurité validant les validateurs SQL, les formatters, la gestion des sessions et les middlewares. Pour exécuter ces tests :
```bash
node src/utils/testRunner.js
```

---

## 🌐 Spécifications de l'API

### 1. Routes Publiques & Test

#### **GET /**
Vérification rapide de l'état du backend.
* **Réponse attendue (`200 OK`)** :
  ```json
  {
    "status": "OK",
    "message": "Chat2SQL Backend is running",
    "version": "1.0.0"
  }
  ```

#### **GET /health**
Indicateur de santé et de temps de fonctionnement du serveur.
* **Réponse attendue (`200 OK`)** :
  ```json
  {
    "status": "healthy",
    "uptime": "00:05:12",
    "uptime_seconds": 312.45,
    "timestamp": "2026-08-01T17:05:00.000Z"
  }
  ```

---

### 2. WhatsApp Webhook

#### **GET /webhook**
Utilisé par Meta pour valider l'URL de rappel (Callback URL).
* **Paramètres de requête requis** :
  - `hub.mode=subscribe`
  - `hub.verify_token=VOTRE_VERIFY_TOKEN`
  - `hub.challenge=CHAINE_DE_CHALLENGE`
* **Réponse attendue (`200 OK`)** : Retourne la valeur de `hub.challenge` brute.

#### **POST /webhook**
Réceptionne en temps réel les événements et les messages envoyés par les utilisateurs sur WhatsApp.
* **Réponse attendue (`200 OK`)** : Renvoie `EVENT_RECEIVED` après traitement.

---

## 🛡️ Règles de Sécurité SQL et Gardes-fous

Pour prévenir tout risque de corruption ou d'injection SQL indirecte :
1. **Lecture Seule** : Seules les requêtes commençant strictement par `SELECT` sont acceptées.
2. **Blacklist de mots clés** : Blocage instantané de l'exécution en cas de présence des termes `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `REPLACE`, `GRANT`, `REVOKE`, `EXEC`.
3. **Timeout d'Exécution** : Un timeout rigide de 10 secondes est configuré sur chaque requête pour éviter le blocage du thread Node.js par des requêtes de base de données lentes ou infinies.
4. **Rate Limiting** : Limitation de débit à maximum 60 requêtes par minute par adresse IP.