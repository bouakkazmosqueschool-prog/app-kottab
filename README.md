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

1. Appliquer `supabase/add-teacher-clock.sql`, puis `supabase/teacher-clock-four-digit-pins.sql` dans Supabase. La seconde migration requiert un registre de codes vide afin de préserver les codes existants. Le rôle `qtub_clock_kiosk` n’hérite d’aucun droit métier et ne peut accéder directement aux tables. Les trois fonctions historiques qui renvoient uniquement le rôle du demandeur renvoient faux pour la borne. Réexécuter la vérification des droits lors de toute migration qui ajoute une fonction au schéma public.
2. Fournir `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` et `QTUB_CLOCK_PASSWORD` (au moins douze caractères) dans l’environnement d’un poste d’administration, puis exécuter `node supabase/provision-teacher-clock.mjs`. Ne réutiliser ni le mot de passe de la maquette ni celui d’un professeur. Ce script crée le compte Supabase dédié sans profil enseignant.
3. Pour enregistrer ou renouveler des codes personnels, retirer `QTUB_CLOCK_PASSWORD` de l’environnement et exécuter `node supabase/provision-teacher-clock.mjs <fichier-prive>`. Le fichier est un tableau JSON d’objets `{"email":"…","pin":"…"}`. Les codes sont des chaînes distinctes de quatre chiffres qui conservent les zéros initiaux. Garder ce fichier hors du dépôt et ne jamais exposer les codes, le mot de passe ni la clé d’administration dans les journaux.
4. Avant d’ouvrir la borne, vérifier que le JWT émis pour le compte dédié porte le rôle `qtub_clock_kiosk`. Tester que la liste des professeurs est accessible et que les tables et RPC métier refusent ce JWT, en tenant compte des schémas exposés configurés sur le projet.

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

