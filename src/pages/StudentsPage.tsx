import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Pencil, Trash2, Phone, ChevronLeft, MessageCircle } from 'lucide-react';
import { useStudentsStore } from '../store/studentsStore';
import { useGoalsStore } from '../store/goalsStore';
import { useAuthStore } from '../store/authStore';
import { useTeacherProfilesStore } from '../store/teacherProfilesStore';
import { canSeeAcademics, canSeeAllStudents, canManageStudentPii, getTeacherRole } from '../data/teachers';
import { useStudentScope } from '../hooks/useStudentScope';
import { useAssignedStudentContacts } from '../hooks/useAssignedStudentContacts';
import { computeGoalStats } from '../lib/goalCalculations';
import { HALQA_LABELS } from '../lib/constants';
import { formatShortDate } from '../lib/dates';
import { distinctWhatsAppNumber } from '../lib/whatsApp';
import { SectionHeader, Card, Chip } from '../components/ui/Primitives';
import { Select, TextInput } from '../components/ui/Field';
import { IconButton, Button } from '../components/ui/Primitives';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/Modal';
import { Avatar } from '../components/ui/Avatar';
import { PhoneLink } from '../components/ui/PhoneLink';
import { StudentFormModal } from '../components/students/StudentFormModal';
import type { Student } from '../types';

type FilterMode = 'active' | 'inactive' | 'all';

function StudentCardHeader({ student, teacherId, canManageContacts, children }: {
  student: Student;
  teacherId?: string;
  canManageContacts: boolean;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    if (!teacherId || !anchor.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setNearViewport(entry.isIntersecting), {
      rootMargin: '100px',
    });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [teacherId]);
  const contacts = useAssignedStudentContacts(nearViewport ? teacherId : undefined, student.id);
  const photo = canManageContacts ? student.photo : contacts?.photo ?? undefined;
  const phone = canManageContacts ? student.guardianPhone : contacts?.phone;
  const whatsapp = distinctWhatsAppNumber(phone, canManageContacts ? student.guardianWhatsApp : contacts?.whatsApp);
  return <>
    <div ref={anchor} className="flex items-start justify-between gap-2">
      <Avatar photo={photo} name={student.fullName} size={40} className="mt-0.5" />
      {children}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
      {phone && <span className="flex items-center gap-1">
        <Phone className="size-3.5" aria-hidden="true" /> <PhoneLink phone={phone} />
      </span>}
      {whatsapp && <span className="flex items-center gap-1">
        <MessageCircle className="size-3.5" aria-hidden="true" /> واتساب <bdi dir="ltr">{whatsapp}</bdi>
      </span>}
      <span>منذ {formatShortDate(student.joinDate)}</span>
    </div>
  </>;
}

export default function StudentsPage() {
  const students = useStudentsStore((s) => s.students);
  const removeStudent = useStudentsStore((s) => s.removeStudent);
  const allGoals = useGoalsStore((s) => s.goals);
  const session = useAuthStore((s) => s.session);
  const halqa = session?.halqa ?? 'hifz';
  // المشرف المالي يرى قائمة التلاميذ فقط (لا أهداف/ملف/تعديل)
  const academics = canSeeAcademics(session?.teacherName);
  // اسم أستاذ كل تلميذ (يظهر للمدير والمشرف المالي)
  const profiles = useTeacherProfilesStore((s) => s.profiles);
  const teacherNameById = useMemo(() => new Map(profiles.map((p) => [p.id, p.name])), [profiles]);
  const showTeacher = canSeeAllStudents(session?.teacherName);
  const { scopeActive, studentIds } = useStudentScope();
  const canSeePii = canManageStudentPii(session?.teacherName);
  const teacherId = session && getTeacherRole(session.teacherName) === 'teacher' ? session.teacherId : undefined;
  const goals = useMemo(() => allGoals.filter((g) => g.type === halqa), [allGoals, halqa]);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('active');
  const [teacherFilter, setTeacherFilter] = useState('all');
  const teacherOptions = useMemo(() => {
    const assignedIds = new Set(students.map(s => s.createdBy).filter(Boolean));
    return profiles.filter(p => p.role === 'teacher' || assignedIds.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [profiles, students]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [toDelete, setToDelete] = useState<Student | null>(null);

  const filtered = useMemo(() => {
    return students
      .filter((s) => (filter === 'all' ? true : filter === 'active' ? s.active : !s.active))
      .filter((s) => !scopeActive || studentIds.has(s.id))
      .filter((s) => !showTeacher || teacherFilter === 'all' || (teacherFilter === 'unassigned' ? !s.createdBy : s.createdBy === teacherFilter))
      .filter((s) => s.fullName.toLowerCase().includes(search.trim().toLowerCase()) || s.level.includes(search.trim()))
      .sort((a, b) => a.studentNumber - b.studentNumber);
  }, [students, filter, search, scopeActive, studentIds, showTeacher, teacherFilter]);

  function openAdd() {
    setEditing(null);
    setFormOpen(true);
  }
  function openEdit(s: Student) {
    setEditing(s);
    setFormOpen(true);
  }

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="الطلاب"
        subtitle={`${academics ? `${HALQA_LABELS[halqa]} — ` : ''}${students.filter((s) => s.active).length} طالباً نشيطاً من أصل ${students.length}`}
        action={
          <Button icon={<Plus className="w-4 h-4" />} onClick={openAdd}>
            إضافة طالب
          </Button>
        }
      />

      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex flex-wrap gap-2">
          <Chip active={filter === 'active'} onClick={() => setFilter('active')}>
            النشيطون
          </Chip>
          <Chip active={filter === 'inactive'} onClick={() => setFilter('inactive')}>
            غير نشيطين
          </Chip>
          <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
            الكل
          </Chip>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto">
        {showTeacher && <label className="flex items-center gap-2 sm:w-64">
          <span className="text-sm text-ink-soft shrink-0">الأستاذ</span>
          <Select aria-label="تصفية حسب الأستاذ" value={teacherFilter} onChange={e => setTeacherFilter(e.target.value)}>
            <option value="all">جميع الأساتذة</option>
            {teacherOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="unassigned">بلا أستاذ</option>
          </Select>
        </label>}
        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-ink-soft absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <TextInput placeholder="البحث بالاسم أو المستوى..." value={search} onChange={(e) => setSearch(e.target.value)} className="ps-9" />
        </div>
        </div>
      </div>
      {showTeacher && <p className="text-sm text-ink-soft" role="status">عدد النتائج: {filtered.length}</p>}

      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="لا يوجد طلاب"
            description="لم يتم العثور على طلاب مطابقين. جرّب تغيير الفلتر أو أضف طالباً جديداً."
            action={
              <Button variant="secondary" icon={<Plus className="w-4 h-4" />} onClick={openAdd}>
                إضافة طالب
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((student) => {
            const stats = computeGoalStats(goals.filter((g) => g.studentId === student.id));
            return (
              <Card key={student.id} className="p-4 flex flex-col gap-3">
                <StudentCardHeader student={student} canManageContacts={canSeePii}
                  teacherId={student.createdBy === teacherId ? teacherId : undefined}>
                  <div className="flex-1 min-w-0">
                  {academics || canSeePii ? (
                    <Link to={`/students/${student.id}`} className="min-w-0 group flex items-start gap-2">
                      <span className="text-xs font-bold text-gold-dark tabular-nums shrink-0 mt-0.5">#{student.studentNumber}</span>
                      <span className="min-w-0">
                        <p className="font-display font-bold text-ink truncate group-hover:text-bordeaux transition-colors">
                          {student.fullName}
                        </p>
                        <p className="text-xs text-ink-soft mt-0.5">{student.level}</p>
                      </span>
                    </Link>
                  ) : (
                    <div className="min-w-0 flex items-start gap-2">
                      <span className="text-xs font-bold text-gold-dark tabular-nums shrink-0 mt-0.5">#{student.studentNumber}</span>
                      <span className="min-w-0">
                        <p className="font-display font-bold text-ink truncate">{student.fullName}</p>
                        <p className="text-xs text-ink-soft mt-0.5">{student.level}</p>
                      </span>
                    </div>
                  )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {student.starred && (
                      <span className="text-[10px] font-semibold bg-gold/20 text-gold-dark px-2 py-0.5 rounded-full">★ متميّز</span>
                    )}
                    {!student.active && (
                      <span className="text-[10px] font-semibold bg-ink/8 text-ink-soft px-2 py-0.5 rounded-full">غير نشيط</span>
                    )}
                    {student.exempt && (
                      <span className="text-[10px] font-semibold bg-teal/12 text-teal px-2 py-0.5 rounded-full">معفى</span>
                    )}
                  </div>
                </StudentCardHeader>

                {showTeacher && (
                  <p className="text-xs">
                    <span className="text-ink-soft">الأستاذ: </span>
                    {student.createdBy ? (
                      <span className="font-semibold text-ink">{teacherNameById.get(student.createdBy) ?? '—'}</span>
                    ) : (
                      <span className="font-semibold text-clay">بلا أستاذ</span>
                    )}
                  </p>
                )}

                {stats.averagePercentage !== null && (
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-line overflow-hidden">
                      <div
                        className="h-full bg-teal rounded-full"
                        style={{ width: `${Math.min(100, stats.averagePercentage)}%` }}
                      />
                    </div>
                    <span className="text-xs font-bold text-teal tabular-nums shrink-0">{stats.averagePercentage}%</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1 border-t border-line -mx-4 px-4 pt-3">
                  {academics ? (
                    <Link to={`/students/${student.id}`} className="text-xs font-semibold text-bordeaux flex items-center gap-1 hover:underline">
                      عرض الملف
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </Link>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-1">
                    <IconButton label="تعديل" onClick={() => openEdit(student)}>
                      <Pencil className="w-4 h-4" />
                    </IconButton>
                    <IconButton label="حذف" onClick={() => setToDelete(student)} className="hover:text-clay">
                      <Trash2 className="w-4 h-4" />
                    </IconButton>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <StudentFormModal open={formOpen} onClose={() => setFormOpen(false)} student={editing} />

      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && removeStudent(toDelete.id)}
        title="حذف الطالب"
        message={`هل أنت متأكد من حذف "${toDelete?.fullName}"؟ سيتم حذف جميع أهدافه وسجلّ حفظه نهائياً. لا يمكن التراجع عن هذا الإجراء.`}
        confirmLabel="حذف نهائياً"
        danger
      />
    </div>
  );
}
