# CarPricing

Une page web qui estime le **prix de vente d’une voiture d’occasion** à partir de sa carte grise (ou de sa plaque) et de son **kilométrage**, région par région, en croisant plusieurs sites d’annonces et de cotes. **Fonctionne gratuitement** avec une seule clé (Gemini), sans carte bancaire.

## Ce que ça donne

- **Le véhicule** : marque, modèle, version, **finition** (GT Line ou non), motorisation, boîte, puissance, date de 1re mise en circulation, prix neuf.
- **Équipements de série** de la finition, options courantes, points de fiabilité connus.
- **Le prix** dans la région choisie : prix de vente réaliste entre particuliers (+ fourchette), prix d’annonce du marché, prix chez un pro, reprise estimée, cote théorique.
- **Comparaison par région** (ex. Hauts-de-France contre Île-de-France et France entière).
- **Toutes les annonces trouvées**, cliquables, sur un graphe prix/kilométrage et dans un tableau triable.
- **Recommandations de l’IA** : attractivité du modèle, ce qui est recherché et pourquoi, prix d’annonce conseillé, prix plancher, canal et moment pour vendre.

## Version en ligne (le plus simple)

👉 **https://karimhx4.github.io/CarPricing/**

Rien à installer : ouvre le lien, clique sur **⚙ Réglages & clés** et suis le tuto pour coller ta clé Gemini gratuite. La recherche d’annonces (Tavily) marche sans compte ; une clé Tavily gratuite est facultative. Tout tourne dans ton navigateur : tes clés restent dans ce navigateur et ne partent que vers Google (Gemini) et Tavily. Chaque personne qui ouvre le lien utilise ses propres clés, donc personne ne consomme les tiennes.

Seules différences avec la version locale : pas de lecture de plaque (RegCheck) ni de Claude ; utilise la photo de carte grise.

La version en ligne est reconstruite et publiée automatiquement à chaque push sur `main` par GitHub Actions (`.github/workflows/pages.yml` : tests, `npm run build:web` → `docs/`, publication). Réglage unique du dépôt : **Settings → Pages → Source : GitHub Actions**.

## Version locale



```bash
npm install
npm start                 # → http://localhost:3000
```

Puis clique sur **⚙ Réglages & clés** en haut de la page : un tuto pas à pas explique comment obtenir les deux clés gratuites (Gemini et Tavily), avec un bouton **Tester** pour chacune. Les clés sont enregistrées sur ton ordinateur dans `data/settings.json` (exclu de Git) et ne sont jamais réaffichées en entier.

Tu peux aussi les mettre dans un fichier `.env` (voir `.env.example`) ; une clé saisie dans la page a priorité sur le `.env`.

Sans aucune clé, l’appli démarre en **mode démo** (annonces simulées, clairement signalées).

Le serveur n’écoute que sur ton ordinateur (`127.0.0.1`). Pour l’ouvrir depuis ton téléphone sur le même Wi-Fi : `HOST=0.0.0.0 npm start` ; les réglages restent modifiables uniquement depuis l’ordinateur.

## Ce qui est gratuit, ce qui est payant

| Besoin | Par défaut (gratuit) | Option payante |
|---|---|---|
| Identifier la voiture | **Photo de la carte grise** lue par Gemini, ou saisie manuelle | Plaque → SIV via RegCheck (`REGCHECK_USERNAME`, 10 consultations offertes puis payant) |
| Chercher les annonces | **Tavily sans compte** (~30 recherches / heure), ou avec une clé gratuite (1 000 / mois) | Claude + recherche web (`ANTHROPIC_API_KEY`) |
| Lire les pages, conseiller | **Gemini** (offre gratuite d’AI Studio) | Claude |

Une estimation sur 3 zones consomme une douzaine de recherches sans compte (environ 2 estimations par heure), ou ~25 avec une clé Tavily (~40 estimations par mois, recherches plus complètes), plus 5 appels Gemini. Les résultats sont gardés en cache 12 h (fiche : 30 jours).

Il n’existe pas, à ma connaissance, de service gratuit fiable qui donne le véhicule à partir de la seule plaque : les fichiers SIV sont revendus par des intermédiaires payants. D’où la photo de carte grise, qui contient en plus le type D.2 et le CNIT, plus précis que la plaque.

Sans Tavily, `SEARCH_PROVIDER=gemini` fait chercher Gemini lui-même via Google Search : gratuit seulement sur `gemini-2.5-flash-lite` (accès non garanti), et les liens d’annonces ne sont pas vérifiables. À garder en secours.

**Confidentialité** : sur l’offre gratuite, Google peut utiliser les contenus envoyés pour améliorer ses produits. Masque ou recadre ton nom et ton adresse sur la photo de carte grise ; l’appli ne demande que les champs techniques.

## Comment c’est calculé

1. **Identification** (`server/cartegrise.js`, `server/plate.js`) : champs techniques de la carte grise (D.1, D.2, D.2.1, D.3, B, P.1-P.6…). La finition est lue dans la version ou retrouvée en ligne à partir du type D.2 / CNIT.
2. **Annonces** (`server/research.js`, `server/search.js`) : pour chaque région, le code lance des recherches Tavily ciblées sur les sites cochés (La Centrale, Leboncoin, AutoScout24, L’argus, ParuVendu, Spoticar, Aramisauto…), puis Gemini extrait de ces pages les annonces comparables (prix, km, année, finition, vendeur, département). Toute annonce dont le lien ne vient pas d’une page réellement trouvée est rejetée. Aucun scraping direct : ces sites bloquent les robots.
3. **Modèle de prix** (`server/pricing.js`) :
   `log(prix) = b0 + b1·âge + b2·km + b3·[pro] + b4·[même finition]`, ajusté par moindres carrés rappelés vers des valeurs réalistes (stable même avec peu d’annonces), annonces aberrantes écartées (> 3 MAD), effet de chaque région estimé à partir des résidus.
4. **Du prix affiché au prix réel** : −5 % de négociation entre particuliers, −20 % sur le prix pro pour la reprise, ajustement selon l’état déclaré. Hypothèses dans `PARAMS` en haut de `pricing.js`.
5. **Conseils** : l’IA reçoit la fiche, l’estimation et quelques pages sur la demande du modèle.

## Limites
- Les **options exactes** montées sur une voiture ne sont pas publiques : il faut le VIN (case E) et le réseau de la marque. L’appli donne les équipements de série de la finition et les options courantes.
- Les annonces sont des **prix demandés**, pas des prix conclus.
- La qualité dépend du nombre d’annonces trouvées : l’indicateur de confiance l’affiche.
- Offres gratuites : quotas susceptibles de changer chez Google et Tavily.

## Structure

```
server/
  index.js       API Express + flux SSE de progression
  core.js        logique commune serveur / version en ligne
  settings.js    clés saisies dans la page (data/settings.json)
  cartegrise.js  photo de carte grise → véhicule (IA)
  plate.js       plaque → véhicule (RegCheck, option) + lecture de la finition
  research.js    fiche, annonces, conseils (quel que soit le fournisseur)
  search.js      Tavily
  llm.js         Gemini (défaut) ou Claude
  claude.js      Claude + recherche web (option payante), extraction JSON
  pricing.js     modèle de prix, régions, aberrations
  regions.js     13 régions et leurs départements
  sources.js     sites interrogés
  demo.js        données simulées du mode démo
  cache.js       cache disque
public/          page web (HTML/CSS/JS sans build), settings.js = fenêtre Réglages
web/             adaptations navigateur de la version en ligne (clés et cache en localStorage)
scripts/         build-web.mjs : construit la version en ligne dans docs/
test/            tests (npm test), sans appel réseau
```
