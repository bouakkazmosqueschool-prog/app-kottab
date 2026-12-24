# كُتّاب — تطبيق تتبع الحفظ والمراجعة

Application de suivi pédagogique pour كُتّاب مسجد بوعكاز القديم (école coranique).
Chaque enseignant se connecte, choisit sa حلقة (حفظ / مراجعة / تصحيح الألواح) et gère les objectifs de cette حلقة pour l'ensemble des élèves : المطلوب، المنجز، حالة الإنجاز، التقييم، الملاحظات — calculés automatiquement.

Interface 100% arabe, RTL. Stack : React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand + React Router + Recharts.

## Lancer en local

```bash
npm install
npm run dev       # serveur de développement
npm run build     # build de production → dist/
npm run preview   # prévisualiser le build
```

## Authentification (comptes de démonstration)

Aucun vrai serveur d'authentification — c'est une vérification locale simple à but de démonstration. 3 comptes enseignants sont pré-configurés dans `src/data/teachers.ts` (mot de passe `1234` pour les trois) :

| Enseignant | Mot de passe |
|---|---|
| محمد العلوي | 1234 |
| خديجة بنسعيد | 1234 |
| يوسف الإدريسي | 1234 |

Après connexion, l'enseignant choisit sa **حلقة** pour la session (حفظ / مراجعة / تصحيح الألواح). **حلقة الإجازة** et **حلقة تصحيح التلاوة** sont proposées uniquement à عبد الحق فضلي. Cette حلقة correspond exactement à un type d'objectif (`GoalType`) et détermine :
- quels objectifs il peut créer (`الأهداف`) et saisir (`تسجيل الإنجاز`)
- ce qu'affichent `لوحة التحكم`، `التلاميذ` et la fiche élève (scopés à sa حلقة)
- La page `التقارير` reste transversale : elle propose un filtre "الحلقة" (par défaut la حلقة de l'enseignant connecté, mais peut être changé vers "الكل" pour comparer).

La liste des élèves elle-même n'est **pas** cloisonnée par حلقة : tous les enseignants voient le même annuaire d'élèves, seuls leurs objectifs/résultats sont filtrés.

Pour retrouver l’unité choisie à la réouverture de `تسجيل الإنجاز`, appliquer `supabase/add-goal-achievement-unit.sql` avant de publier le frontend correspondant. Les anciennes saisies gardent l’unité de leur objectif jusqu’à leur prochain enregistrement.

## Base de données : Supabase (PostgreSQL)

L'application utilise désormais **Supabase** comme source de vérité (plus de localStorage pour les données métier — seul le mode sombre reste local à chaque navigateur). Synchronisation temps réel entre appareils via Supabase Realtime.

### Mise en place (à faire une seule fois)

1. **Créer le schéma** : ouvre `supabase/schema.sql`, colle tout son contenu dans Supabase Dashboard → SQL Editor → Run. Si la base existe déjà, exécute aussi `supabase/add-ijaza-halqa.sql`, puis `supabase/add-tajwid-halqa.sql`, une seule fois.
2. **Désactiver la confirmation d'email** : Dashboard → Authentication → Sign In / Providers → Email → décoche "Confirm email" (nécessaire car les comptes enseignants utilisent des emails techniques, pas de vraies boîtes mail).
3. **Créer les comptes enseignants** : depuis ton poste, `npm install` puis `node supabase/seed-teachers.mjs` (une seule fois).
4. **(Optionnel) Peupler avec les données de démo** : `npx tsx supabase/seed-data.ts`.
5. **Variables d'environnement** : copie `.env.example` vers `.env.local` et renseigne `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (Dashboard → Settings → API). Sur Cloudflare Pages/Workers, ajoute ces mêmes variables dans Settings → Environment variables du projet.

### Affectation des professeurs

Exécuter `supabase/add-student-teacher-assignment.sql` dans le SQL Editor du projet après la mise en place du schéma et des règles de gestion des élèves. Le contrôle PostgreSQL réserve l’affectation au directeur et au compte superviseur `ahmed.zemmouri@kottab.local`.

### Accès public des parents

Appliquer `supabase/add-student-whatsapp.sql` après `supabase/add-pii-encryption.sql`, puis déployer le frontend correspondant. La migration vérifie le chiffrement des coordonnées existantes sans réécrire de fiche. Le directeur et Zemmouri peuvent gérer le téléphone, la photo et le numéro WhatsApp. Sans numéro distinct, le partage WhatsApp utilise le téléphone du parent.

Pour la lecture des coordonnées par le professeur affecté, appliquer `supabase/add-assigned-student-contacts.sql` après la migration WhatsApp, puis déployer uniquement la fonction Edge `assigned-student-contacts` avant le frontend. La fonction valide le jeton de l’utilisateur et déchiffre les champs autorisés côté serveur avec la clé existante du Vault.

Pour permettre au professeur affecté de corriger les numéros, appliquer ensuite `supabase/allow-assigned-student-contact-edits.sql`, redéployer `assigned-student-contacts`, puis publier le frontend. La migration installe les fonctions sans réécrire les fiches. La fonction Edge chiffre les numéros et la RPC vérifie l’affectation au moment de l’écriture. La photo reste consultable par le professeur.

### Pointage des professeurs

La borne propose le pointage facial volontaire et la gestion des inscriptions. Le compte **تسجيل حضور** reste le dernier choix de connexion. Il est distinct du superviseur.

1. Sur une base neuve uniquement, appliquer `supabase/add-teacher-clock.sql` après le schéma métier. Sur une borne existante conserver le compte et les journées. Appliquer ensuite `supabase/teacher-clock-face.sql` en dernier. Cette migration retire les RPC de pointage et de gestion des anciens codes. Les anciens hachages restent inaccessibles dans le schéma privé. Ne pas rejouer les migrations historiques de la borne après activation.
2. Sur une borne existante réappliquer `supabase/teacher-clock-face.sql` pour retirer l’ancien secret de gestion. Pour créer uniquement un nouveau compte de borne, définir `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` et `QTUB_CLOCK_PASSWORD` sur un poste administrateur puis exécuter `node supabase/provision-teacher-clock.mjs`.
3. `npm ci` puis `npm run build` ou `npm run dev` copie les trois réseaux de @vladmandic/face-api 1.7.15 et les binaires WebAssembly de TensorFlow.js 4.22.0 dans /clock-models. Servir les fichiers .wasm avec le type application/wasm et les fichiers .mjs en JavaScript. Le build vérifie le SHA-384 des [poids ONNX Anti-Spoof-MN3](https://github.com/openvinotoolkit/open_model_zoo/blob/master/models/public/anti-spoof-mn3/model.yml) dans public/anti-spoof (licences incluses). Le premier chargement de la borne télécharge environ 24 Mo supplémentaires. Les modèles sont préchargés sans ouvrir la caméra. La première analyse précède la demande du jeton. Si le serveur indique une expiration avant identification, la borne tente une seule nouvelle vérification avec de nouvelles images. Aucun pointage n’est renvoyé automatiquement. Servir en HTTPS sur une borne contrôlée, autoriser la caméra et désactiver les enregistrements de session et la journalisation des corps de requête. Contrôler que le rôle qtub_clock_kiosk ne peut lire aucune table privée, appeler les rapports ou exécuter teacher_clock_punch.
4. Sur /teacher-clock/enroll, le professeur sélectionne son profil libre, consent et lance le scan. Surveiller la première inscription car la borne ne peut pas vérifier le lien entre une personne inconnue et un profil libre. Tout remplacement exige une suppression préalable par le directeur authentifié dans le registre quotidien, puis une nouvelle inscription avec consentement. Le retrait invalide les tickets associés et conserve les journées.
5. Sur /teacher-clock, démarrer le scan seul, regarder la caméra, vérifier le nom et choisir l’action en restant devant la caméra. La borne présente uniquement les actions compatibles avec la journée. Le serveur vérifie à nouveau la transition après confirmation. En cas d’échec recommencer. Aucun nom à choisir ni code de secours. Les tickets sont à usage unique (40 s pour le scan, 20 s pour confirmer dont 9 s de choix visible). Les images restent en mémoire locale pendant l’analyse. Supabase compare les vecteurs de 128 valeurs, conserve uniquement la référence d’inscription et son horodatage dans la table privée faces, et ne renvoie aucun vecteur. En cas de doute, une empreinte SHA-256 lie le dernier vecteur à un défi temporaire de 28 secondes. Elle est effacée à sa consommation ou lors du nettoyage des tickets de plus de 40 secondes à la prochaine requête.
6. Tester hors production avec `node --experimental-strip-types --test tests/teacherFace.test.ts tests/teacherClock.test.ts tests/teacherClockMonthly.test.ts tests/faceMotion.test.ts tests/webcamQuality.test.ts`. Les seuils de distance (0,43 et écart minimal 0,08) sont provisoires. Valider sur le matériel cible avant usage courant. La borne demande une image de 1280 × 720 si disponible, attend une exposition stable et utilise la résolution native pour le contrôle de présence. En cas de seconde capture, les sourcils et la mâchoire servent à réduire le fond visible si le cadrage obtenu reste valide. Le navigateur calcule sur trois images les scores anti-présentation, l’orientation du visage et les écarts de luminosité après compensation d’une translation. Le serveur distingue une image figée des scores suspects (deux valeurs sous 0,10 ou les trois sous 0,35). Pour le pointage uniquement, si les trois images restent ambiguës, la borne observe les deux yeux pendant 1,65 seconde au maximum. Elle compense les déplacements du nez et les changements de lumière. Un clignement bref peut suffire si le serveur confirme les changements simultanés des yeux, leur retour à l’état initial, la stabilité du nez et la continuité des trois vecteurs. Cette vérification remplace alors la rotation. À défaut, si les scores sont faibles et que le délai le permet, la borne reprend une série avec suivi du même visage. La seconde série exige un mouvement. Si les scores restent faibles, ou si la moyenne ou le score de retour de face est inférieur à 0,35, le serveur exige aussi une fermeture puis réouverture des deux yeux après la rotation. Il vérifie la variation relative de l’ouverture et les écarts de luminosité locaux compensés autour de chaque œil, le retour au cadrage initial et la continuité des vecteurs. Seules les mesures numériques sont transmises. Après un contrôle des yeux validé, le ticket de confirmation temporaire contient une empreinte du vecteur validé. Au clic, même si le classifieur reste défavorable, le serveur exige un nouveau vecteur distinct, proche du précédent et correspondant au même profil. Les autres tickets gardent le seuil de 0,35 au clic. Sans clignement validé, un score minimum inférieur à 0,75, une moyenne inférieure à 0,90 ou une variation insuffisante déclenchent une demande aléatoire de tourner la tête à gauche ou à droite puis de revenir au centre. Aucune ouverture de bouche. Le pointage exige toujours un choix explicite et une nouvelle image contrôlée. Ces seuils expérimentaux doivent être évalués sur la caméra cible. Les calculs du navigateur supposent une borne maîtrisée. Une photo, une vidéo, une caméra virtuelle ou un client modifié peuvent tromper une vérification 2D. La borne ne fournit pas de preuve matérielle de présence.

Les pointages utilisent l’heure du serveur et le jour d’Afrique/Casablanca. Un départ sans pause est permis. Une pause commencée doit être terminée avant le départ. Le rapport journalier est en lecture seule pour Abdelhak Fadli et Mohamed Zemmouri.

Après le schéma principal, exécuter `supabase/add-public-student-access.sql` dans le SQL Editor de Supabase, puis déployer l'application. Ce script attribue un UUID public distinct à chaque élève existant et aux futurs élèves.

Chaque fiche élève affiche le lien `/public-student/<uuid>` avec copie et régénération. La régénération remplace le jeton en base : l'ancien lien ne permet plus de charger les données. La page parent est accessible sans compte, en lecture seule (objectifs, mémorisation, présences et paiements). Les téléphones, photos, notes internes et identifiants de comptes sont exclus. Toute personne possédant ce lien peut consulter cette page.

Pour publier une remarque destinée au parent, appliquer `supabase/add-student-parent-notice.sql` avant le frontend. Un professeur peut publier sur les fiches qui lui sont affectées. Le directeur et le superviseur peuvent publier sur toutes les fiches. Le lien parent affiche la remarque publiée pour l’élève associé à son jeton.

Les jetons restent dans une table sans accès direct pour `anon` ou `authenticated`. Une fonction réservée aux utilisateurs connectés vérifie le propriétaire de l'élève ou le rôle de gestion avant de lire ou régénérer son lien. L'accès anonyme passe uniquement par une fonction recherchant le jeton exact ; les règles RLS des tables métier restent inchangées.

### Notifications mobiles du directeur

Les alertes Android pour **عبد الحق فضلي** concernent uniquement les absences et les paiements. La cloche dans la barre supérieure permet d'activer les notifications sur chaque appareil et d'envoyer un test. La mise en service du serveur, des secrets et des déclencheurs est décrite dans [`supabase/admin-push-setup.md`](supabase/admin-push-setup.md).

### Authentification

Chaque enseignant de `src/data/teachers.ts` est mappé à un email technique (ex: `abdelhaq.fadli@kottab.local`), invisible pour l'utilisateur qui ne voit que son nom arabe dans la liste déroulante de connexion. L'authentification réelle passe par **Supabase Auth** (`supabase.auth.signInWithPassword`). Le choix de la حلقة reste une décision libre à chaque connexion (pas stockée en base), donc les règles RLS autorisent tout utilisateur **authentifié** à lire/écrire — elles ne filtrent pas par حلقة (décision assumée, voir historique du projet).

### Sécurité (RLS)

Row Level Security est activé sur toutes les tables : lecture/écriture réservées aux utilisateurs connectés (`auth.role() = 'authenticated'`). Sans session valide, la clé publique (`anon`) seule ne permet ni lecture ni écriture.

### Structure des tables

- `teacher_profiles` — nom arabe lié à chaque compte `auth.users`
- `students`, `goals`, `memorization_records` — mêmes champs que les types TypeScript (`src/types.ts`), en `snake_case`
- `app_settings` — ligne unique partagée (nom du kuttab, période par défaut)

### Ajouter un nouvel enseignant

1. Ajoute `{ name, email }` dans `src/data/teachers.ts` **et** dans `supabase/seed-teachers.mjs` (les deux listes doivent rester identiques)
2. Relance `node supabase/seed-teachers.mjs`

## Structure

```
src/
  types.ts              Types de domaine (dont Teacher, AuthSession, Halqa)
  data/                  Sourates (114), enseignants de démo, données de démo
  store/                 5 stores Zustand (persist → localStorage), dont authStore
  lib/                   Dates (mois marocains), calculs, constantes, CSV, export/import
  components/ui/         Composants réutilisables (boutons, cartes, modales, badges...)
  components/layout/     Sidebar, Topbar, RequireAuth, gabarit
  components/{goals,memorization,students}/  Formulaires métier
  pages/                 LoginPage + 6 pages + fiche élève
```

