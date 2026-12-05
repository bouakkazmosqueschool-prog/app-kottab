/**
 * Types de domaine de l'application Kuttab.
 *
 * Ces types définissent le "contrat" de données de l'application.
 * Ils sont volontairement indépendants de la couche de stockage
 * (voir src/store) afin qu'on puisse remplacer localStorage par
 * Firebase/Firestore sans changer l'UI. Voir README.md.
 */

/** Type d'objectif demandé à un(e) élève — correspond aussi à la حلقة de l'enseignant */
export type GoalType = 'hifz' | 'murajaa' | 'alwah' | 'ijaza' | 'tajwid';

/** Une حلقة correspond exactement à un type de travail (حفظ / مراجعة / ألواح) */
export type Halqa = GoalType;

/** Unité de mesure d'un objectif */
export type GoalUnit = 'aya' | 'thumn' | 'rub' | 'nisf' | 'hizb';

/** Type de période de suivi */
export type PeriodType = 'week' | 'month' | 'custom';

/** État d'avancement calculé automatiquement (jamais stocké tel quel) */
export type GoalStatus =
  | 'pending' // لم يُسجَّل بعد (المنجز غير مدخل)
  | 'incomplete' // غير تام (المنجز < المطلوب)
  | 'completed' // تم (المنجز = المطلوب)
  | 'completed_plus'; // تم بزيادة (المنجز > المطلوب)

/** Compte enseignant (authentification simple, données de démonstration) */
export interface Teacher {
  id: string;
  name: string;
  password: string;
}

/**
 * دور المستخدم:
 *  - teacher: أستاذ عادي، يرى تلاميذه فقط (+ الأهداف/الإنجاز/التقارير الخاصة بهم)
 *  - super_admin: المدير (عبد الحق فضلي) يرى كل شيء
 *  - supervisor: المشرف المالي (محمد الزموري) يرى كل التلاميذ ويسجّل الأداءات فقط
 */
export type TeacherRole = 'teacher' | 'super_admin' | 'supervisor';

/** Session active : enseignant connecté + حلقة choisie pour cette session */
export interface AuthSession {
  teacherId: string;
  teacherName: string;
  halqa: Halqa;
  role: TeacherRole;
}

/** أداء (دفعة) شهرية لتلميذ — المبلغ حرّ يُدخله المشرف المالي */
export interface Payment {
  id: string;
  studentId: string;
  /** الشهر بصيغة yyyy-mm */
  period: string;
  amount: number;
  /** تاريخ التسجيل yyyy-mm-dd */
  paidAt: string;
  /** معرّف حساب من سجّل الأداء (المشرف المالي) */
  recordedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string;
  /** رقم تسلسلي ثابت يُسند مرة واحدة عند التسجيل (لا يتغيّر أبداً، حتى بعد حذف طلاب آخرين) */
  studentNumber: number;
  fullName: string;
  level: string;
  guardianPhone?: string;
  guardianWhatsApp?: string;
  /** صورة مصغَّرة للتلميذ (data URL) مخزَّنة في قاعدة البيانات */
  photo?: string;
  birthDate?: string; // ISO yyyy-mm-dd
  joinDate: string; // ISO yyyy-mm-dd
  notes?: string;
  active: boolean;
  /** معفى من الأداء الشهري (لا يُطالَب بالدفع ويُستثنى من التنبيهات) */
  exempt: boolean;
  /** طالب متميّز (star) — يُستعمل في الفلتر العام */
  starred: boolean;
  /**
   * أيام حضور التلميذ (فهارس getDay: السبت=6 ... الخميس=4، والجمعة=5 عطلة).
   * قائمة فارغة تعني الحضور في كل أيام العمل (السبت→الخميس) — الوضع الافتراضي.
   */
  attendanceDays: number[];
  /** معرّف حساب الأستاذ الذي أنشأ الطالب (auth.users.id) — أساس العزل بين الأساتذة */
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  id: string;
  studentId: string;
  type: GoalType;
  unit: GoalUnit;
  targetAmount: number;
  /** null tant que l'enseignant n'a pas encore saisi le réalisé */
  achievedAmount: number | null;
  /** Unité choisie dans الإنجاز. La quantité enregistrée reste exprimée dans l’unité de l’objectif. */
  achievedUnit?: GoalUnit | null;
  periodType: PeriodType;
  periodLabel: string;
  startDate: string; // ISO yyyy-mm-dd
  endDate: string; // ISO yyyy-mm-dd
  /** Nom de l'enseignant qui a créé/saisi cet objectif (تتبع الأستاذ) */
  teacherName?: string;
  /** Description libre optionnelle (ex: "من سورة البقرة إلى آل عمران") */
  rangeDescription?: string;
  notes?: string;
  /** معرّف حساب الأستاذ الذي أنشأ الهدف (auth.users.id) — أساس العزل بين الأساتذة */
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** حالة حضور تلميذ في يوم معيّن */
export type AttendanceStatus = 'present' | 'absent';

/** سجلّ حضور/غياب تلميذ ليوم واحد */
export interface Attendance {
  id: string;
  studentId: string;
  /** yyyy-mm-dd */
  date: string;
  status: AttendanceStatus;
  recordedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemorizationRecord {
  id: string;
  studentId: string;
  surahId: number; // 1..114
  startVerse: number;
  endVerse: number;
  date: string; // ISO yyyy-mm-dd
  notes?: string;
  createdAt: string;
}

export type Revelation = 'meccan' | 'medinan';

export interface Surah {
  id: number; // 1..114
  name: string; // اسم السورة بالعربية
  transliteration: string;
  versesCount: number;
  revelation: Revelation;
}

export type AppTheme = 'classic' | 'sage' | 'blue' | 'slate';

export interface AppSettings {
  schoolName: string;
  defaultPeriodType: PeriodType;
  darkMode: boolean;
  theme: AppTheme;
}
